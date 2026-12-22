// Serveur HTTP minimal : fichiers statiques + API JSON.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { brotliCompressSync, gzipSync, constants as zlibConstants } from 'node:zlib';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SOURCES, STATION_EXTRAS } from './config.mjs';
import { departures, stationIndex, network } from './departures.mjs';
import { mobility } from './mobility.mjs';
import { vehicles } from './vehicles.mjs';
import { distriflex } from './distriflex.mjs';
import { route, geocode } from './route.mjs';
import { PASS_COVER } from './fares.mjs';
import { alertIndex, alertsSummary, publicAlert, tripAlerts } from './alerts.mjs';
import { offlineApi } from './offline.mjs';

const PORT = Number(process.env.PORT ?? 3000);
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const STATIC = [
  ['/vendor/leaflet/', join(ROOT, 'node_modules/leaflet/dist/')],
  ['/', join(ROOT, 'public/')],
];
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.jpg': 'image/jpeg', '.xml': 'application/xml; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };

// Réponses compressées (brotli, sinon gzip) quand le navigateur l'accepte : l'API n'est pas compressée par
// Firebase Hosting, et son volume (véhicules toutes les 30 s, réseau) pèse sur le transfert gratuit (360 Mo/jour).
function send(res, status, headers, body) {
  const accept = res.req?.headers['accept-encoding'] ?? '';
  const enc = body.length < 1024 ? null : /\bbr\b/.test(accept) ? 'br' : /\bgzip\b/.test(accept) ? 'gzip' : null;
  if (enc) {
    body = enc === 'br' ? brotliCompressSync(body, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 5 } }) : gzipSync(body);
    headers = { ...headers, 'Content-Encoding': enc };
  }
  res.writeHead(status, { ...headers, Vary: 'Accept-Encoding', 'Content-Length': body.length });
  res.end(body);
}
const json = (res, status, body) =>
  send(res, status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, Buffer.from(JSON.stringify(body)));

// Tableaux suisses autorisés (gare de Saint-Louis, EuroAirport)
const CH_BOARDS = new Set(Object.values(STATION_EXTRAS).map(e => e.chBoard?.id).filter(Boolean));
const chCache = new Map();
async function chBoard(id) {
  const hit = chCache.get(id);
  if (hit && Date.now() - hit.at < 60_000) return hit.data;
  const res = await fetch(`${SOURCES.chStationboard}?id=${encodeURIComponent(id)}&limit=12`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`transport.opendata.ch → HTTP ${res.status}`);
  const raw = await res.json();
  const data = {
    station: raw.station?.name,
    attribution: 'Timetable data: opentransportdata.swiss',
    departures: (raw.stationboard ?? []).map(e => ({
      line: `${e.category} ${e.number ?? ''}`.trim(),
      to: e.to,
      scheduled: e.stop.departure,
      delayMin: e.stop.delay ?? null,
      platform: e.stop.prognosis?.platform ?? e.stop.platform ?? null,
    })),
  };
  chCache.set(id, { at: Date.now(), data });
  return data;
}

async function api(req, res, url) {
  const p = url.pathname;
  // ping de maintien en éveil (Cloud Scheduler) : réponse immédiate, aucun appel externe
  if (p === '/api/health') return json(res, 200, { ok: true, uptime: Math.round(process.uptime()) });
  if (p === '/api/network') return json(res, 200, network);
  if (p.startsWith('/api/offline/')) return offlineApi(req, res, p, json);
  if (p === '/api/departures') {
    const idx = stationIndex(url.searchParams.get('station'));
    if (idx < 0) return json(res, 404, { error: 'Arrêt inconnu' });
    const lineId = url.searchParams.get('line') || null;
    const dir = url.searchParams.has('dir') ? Number(url.searchParams.get('dir')) : null;
    // at (facultatif) : horaires à partir de cette date (sélecteur de la fiche arrêt), de la veille à +92 jours
    const at = url.searchParams.get('at');
    const atMs = at ? Date.parse(at) : null;
    if (at && (Number.isNaN(atMs) || atMs < Date.now() - 2 * 86400_000 || atMs > Date.now() + 92 * 86400_000)) return json(res, 400, { error: 'at invalide' });
    const ai = await alertIndex();
    const seen = new Map();
    const keep = list => list.map(a => (seen.set(a.id, a), a.id));
    const data = await departures(idx, { ...(atMs ? { now: new Date(atMs) } : {}), lineId, dir: Number.isInteger(dir) ? dir : null, alertsFor: (ti, ymd) => keep(tripAlerts(ai, ti, ymd)) });
    data.departures.forEach(d => { if (!d.alerts?.length) delete d.alerts; });
    // infos trafic de la fiche : celles de l'arrêt, puis des lignes qui le desservent (ou de la seule ligne filtrée)
    const lines = lineId ? [lineId] : network.stations[idx].lines;
    const board = [...(ai.byStation.get(idx) ?? []), ...lines.flatMap(l => ai.byLine.get(l) ?? [])];
    data.alerts = [...new Map(board.map(a => [a.id, a])).values()].map(publicAlert);
    data.tripAlerts = [...seen.values()].filter(a => !data.alerts.some(b => b.id === a.id)).map(publicAlert);
    return json(res, 200, data);
  }
  if (p === '/api/route') {
    const ll = /^-?\d+(\.\d+)?,-?\d+(\.\d+)?$/;
    const from = url.searchParams.get('from'), to = url.searchParams.get('to');
    if (!ll.test(from ?? '') || !ll.test(to ?? '')) return json(res, 400, { error: 'from et to attendus au format lat,lon' });
    const time = url.searchParams.get('time');
    if (time && Number.isNaN(Date.parse(time))) return json(res, 400, { error: 'time invalide' });
    try {
      const passes = (url.searchParams.get('passes') ?? '').split(',').filter(id => id in PASS_COVER || id === 'cff-demi').slice(0, 20);
      return json(res, 200, await route({ from, to, time, arriveBy: url.searchParams.get('arriveBy') === '1', cursor: url.searchParams.get('cursor'), passes }));
    } catch (e) { return json(res, 502, { error: e.message }); }
  }
  if (p === '/api/geocode') {
    const q = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
    if (q.length < 3) return json(res, 200, []);
    try { return json(res, 200, await geocode(q)); } catch (e) { return json(res, 502, { error: e.message }); }
  }
  if (p === '/api/alerts') return json(res, 200, await alertsSummary());
  if (p === '/api/distriflex') return json(res, 200, await distriflex());
  if (p === '/api/mobility') return json(res, 200, await mobility());
  if (p === '/api/vehicles') return json(res, 200, await vehicles());
  if (p === '/api/ch-board') {
    const id = url.searchParams.get('id');
    if (!CH_BOARDS.has(id)) return json(res, 400, { error: 'Tableau non autorisé' });
    return json(res, 200, await chBoard(id));
  }
  return json(res, 404, { error: 'Not found' });
}

async function serveStatic(res, pathname) {
  for (const [prefix, dir] of STATIC) {
    if (!pathname.startsWith(prefix)) continue;
    let rel = pathname.slice(prefix.length) || 'index.html';
    if (rel === 'mentions-legales') rel += '.html';   // même adresse courte que sur Firebase Hosting (firebase.json)
    if (rel === 'decouvrir') rel = 'decouvrir.html';   // même adresse que sur Firebase Hosting (firebase.json)
    const file = normalize(join(dir, rel));
    if (!file.startsWith(dir)) break;
    try {
      const body = await readFile(file);
      const type = TYPES[extname(file)] ?? 'application/octet-stream';
      const hdr = { 'Content-Type': type, ...(rel === 'sw.js' ? { 'Cache-Control': 'no-cache' } : {}) };
      return /^(text|application\/json|image\/svg)/.test(type) ? send(res, 200, hdr, body)
        : (res.writeHead(200, { 'Content-Type': type }), res.end(body));
    } catch { /* essaie le préfixe suivant */ }
  }
  // page 404 pour une navigation, texte simple pour un fichier manquant (image, script…)
  if (res.req.headers.accept?.includes('text/html')) {
    const page = await readFile(join(ROOT, 'public/404.html')).catch(() => null);
    if (page) return send(res, 404, { 'Content-Type': TYPES['.html'] }, page);
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Introuvable');
}

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) await api(req, res, url);
    else await serveStatic(res, decodeURIComponent(url.pathname));
  } catch (err) {
    console.error(err);
    json(res, 502, { error: err.message });
  }
}).listen(PORT, () => console.log(`→ http://localhost:${PORT}`));
