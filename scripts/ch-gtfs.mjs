// Extraction de quelques lignes du GTFS national suisse (~350 Mo zippé, stop_times ≈ 4,4 Go).
// Le zip est lu en flux avec `unzip -p` (outil système) : on ne garde que les courses des lignes voulues.
// Le sous-ensemble est mis en cache dans data/cache/ch-<nom>.json et le zip supprimé ensuite.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { createWriteStream } from 'node:fs';
import { mkdir, readFile, writeFile, rm, stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { gzipSync, gunzipSync } from 'node:zlib';

const CACHE = new URL('../data/cache/', import.meta.url);
const REFRESH = process.argv.includes('--refresh');

// Une ligne CSV (pas de retour à la ligne dans les champs dans ce GTFS)
function splitCsv(line) {
  const out = []; let field = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"') { if (line[i + 1] === '"') { field += '"'; i++; } else q = false; } else field += c; }
    else if (c === '"') q = true;
    else if (c === ',') { out.push(field); field = ''; }
    else field += c;
  }
  out.push(field);
  return out;
}

/** Lit un fichier du zip ligne par ligne ; `keep(row)` décide si la ligne est gardée ; `quick(line)` peut l'écarter avant parsing. */
async function scan(zipPath, file, keep, quick) {
  const proc = spawn('unzip', ['-p', zipPath, file]);
  const rl = createInterface({ input: proc.stdout, crlfDelay: Infinity });
  let header = null; const rows = [];
  for await (const line of rl) {
    if (!header) { header = splitCsv(line.replace(/^﻿/, '')); continue; }
    if (!line || (quick && !quick(line))) continue;
    const vals = splitCsv(line);
    const row = Object.fromEntries(header.map((h, i) => [h, vals[i] ?? '']));
    if (keep(row)) rows.push(row);
  }
  await new Promise((res, rej) => proc.on('close', code => (code === 0 ? res() : rej(new Error(`unzip ${file} → code ${code}`)))));
  return rows;
}
const firstField = line => line.slice(1, line.indexOf('"', 1)); // les champs sont entre guillemets

async function download(url, dest) {
  console.log(`↓ ${url} (≈350 Mo, patience…)`);
  const res = await fetch(url, { headers: { 'User-Agent': 'grenzr/0.1' } });
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  await pipeline(Readable.fromWeb(res.body), createWriteStream(dest));
}

const sec = t => { const [h, m, s] = t.split(':').map(Number); return h * 3600 + m * 60 + (s || 0); };
const hms = n => [Math.floor(n / 3600), Math.floor(n / 60) % 60, n % 60].map(x => String(x).padStart(2, '0')).join(':');

/**
 * @param feed  { name, url }
 * @param wanted [{ id, agencyIds:[...], codes:[...], routeTypes:[...] }] — `id` = identifiant de route canonique
 *               (plusieurs routes GTFS peuvent être regroupées sous un même id, ex. TER + K200 + C12)
 */
export async function loadChSubset(feed, wanted) {
  const cacheFile = new URL(`ch-${feed.name}.json.gz`, CACHE);
  const key = JSON.stringify(wanted);
  if (!REFRESH) {
    try { const c = JSON.parse(gunzipSync(await readFile(cacheFile))); if (c.key === key) return c.gtfs; } catch { /* pas de cache */ }
  }
  await mkdir(new URL('tmp/', CACHE), { recursive: true });
  const zip = fileURLToPath(new URL(`tmp/ch-${feed.name}.zip`, CACHE));
  if (REFRESH || !(await stat(zip).catch(() => null))) await download(feed.url, zip);

  console.log(`  GTFS suisse ${feed.name} : extraction…`);
  const routeMap = new Map(); // route_id d'origine → id canonique
  const routes = await scan(zip, 'routes.txt', r => {
    const w = wanted.find(w => w.agencyIds.includes(r.agency_id) && w.codes.includes(r.route_short_name) && w.routeTypes.includes(r.route_type));
    if (w) routeMap.set(r.route_id, w.id);
    return !!w;
  });
  const trips = await scan(zip, 'trips.txt', t => routeMap.has(t.route_id), line => routeMap.has(firstField(line)));
  const tripIds = new Set(trips.map(t => t.trip_id));
  const serviceIds = new Set(trips.map(t => t.service_id));
  const freq = await scan(zip, 'frequencies.txt', f => tripIds.has(f.trip_id));
  console.log(`  ${routes.length} routes, ${trips.length} courses, ${freq.length} fréquences ; lecture de stop_times (long)…`);
  const stopTimes = await scan(zip, 'stop_times.txt', () => true, line => tripIds.has(firstField(line)));
  const stopIds = new Set(stopTimes.map(s => s.stop_id));
  let stops = await scan(zip, 'stops.txt', s => stopIds.has(s.stop_id));
  const parentIds = new Set(stops.map(s => s.parent_station).filter(Boolean));
  stops = stops.concat(await scan(zip, 'stops.txt', s => parentIds.has(s.stop_id) && !stopIds.has(s.stop_id)));
  const calendar = await scan(zip, 'calendar.txt', c => serviceIds.has(c.service_id), line => serviceIds.has(firstField(line)));
  const calendarDates = await scan(zip, 'calendar_dates.txt', c => serviceIds.has(c.service_id), line => serviceIds.has(firstField(line)));

  // Courses définies par fréquence → courses explicites
  const outTrips = [], outStopTimes = [];
  const stByTrip = Map.groupBy(stopTimes, s => s.trip_id);
  for (const t of trips) {
    const st = (stByTrip.get(t.trip_id) ?? []).sort((a, b) => a.stop_sequence - b.stop_sequence);
    const fs = freq.filter(f => f.trip_id === t.trip_id);
    const base = { ...t, route_id: routeMap.get(t.route_id) };
    if (!fs.length) { outTrips.push(base); outStopTimes.push(...st); continue; }
    const t0 = sec(st[0].departure_time);
    let n = 0;
    for (const f of fs) for (let s = sec(f.start_time); s < sec(f.end_time); s += +f.headway_secs) {
      const id = `${t.trip_id}#${n++}`;
      outTrips.push({ ...base, trip_id: id });
      for (const x of st) outStopTimes.push({ ...x, trip_id: id,
        arrival_time: hms(sec(x.arrival_time) - t0 + s), departure_time: hms(sec(x.departure_time) - t0 + s) });
    }
  }

  const gtfs = {
    routes: wanted.filter(w => routes.some(r => routeMap.get(r.route_id) === w.id))
      .map(w => ({ route_id: w.id, route_short_name: w.codes[0], route_long_name: '', route_type: '0', route_color: '', route_text_color: '' })),
    trips: outTrips, stop_times: outStopTimes, stops, calendar, calendar_dates: calendarDates,
  };
  await writeFile(cacheFile, gzipSync(JSON.stringify({ key, gtfs })));
  await rm(zip, { force: true });
  console.log(`  ✓ ${outTrips.length} courses gardées (cache ch-${feed.name}.json.gz)`);
  return gtfs;
}

/**
 * Le GTFS suisse a presque une course par jour de circulation. On ne garde que la fenêtre
 * [aujourd'hui − 1 j, + `days` j] et on fusionne les courses identiques (même ligne, sens, arrêts et heures)
 * en une seule, dont le service est la liste explicite de ses dates (calendar_dates seulement).
 */
export function compactWindow(gtfs, { days = 90, from = new Date(Date.now() - 86400_000) } = {}) {
  const ymd = d => d.toISOString().slice(0, 10).replaceAll('-', '');
  const window = Array.from({ length: days + 1 }, (_, i) => new Date(from.getTime() + i * 86400_000));
  const cal = new Map(gtfs.calendar.map(c => [c.service_id, c]));
  const exc = Map.groupBy(gtfs.calendar_dates, c => c.service_id);
  const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const activeDates = new Map();
  const datesOf = sid => {
    if (activeDates.has(sid)) return activeDates.get(sid);
    const c = cal.get(sid), ex = new Map((exc.get(sid) ?? []).map(e => [e.date, e.exception_type]));
    const out = [];
    for (const d of window) {
      const k = ymd(d), e = ex.get(k);
      const on = e ? e === '1' : !!c && k >= c.start_date && k <= c.end_date && c[DAYS[d.getUTCDay()]] === '1';
      if (on) out.push(k);
    }
    activeDates.set(sid, out);
    return out;
  };
  const stByTrip = Map.groupBy(gtfs.stop_times, s => s.trip_id);
  const groups = new Map();
  for (const t of gtfs.trips) {
    const dates = datesOf(t.service_id);
    if (!dates.length) continue;
    const st = (stByTrip.get(t.trip_id) ?? []).sort((a, b) => a.stop_sequence - b.stop_sequence);
    const k = [t.route_id, t.direction_id, t.trip_headsign, ...st.map(s => `${s.stop_id}@${s.departure_time}`)].join('|');
    if (!groups.has(k)) groups.set(k, { trip: t, st, dates: new Set(), ids: new Set() });
    dates.forEach(d => groups.get(k).dates.add(d));
    groups.get(k).ids.add(t.trip_id.replace(/#\d+$/, ''));
  }
  // services partagés : même ensemble de dates → même service
  const svc = new Map(), out = { routes: gtfs.routes, stops: gtfs.stops, trips: [], stop_times: [], calendar: [], calendar_dates: [] };
  for (const { trip, st, dates, ids } of groups.values()) {
    const dk = [...dates].sort().join(',');
    if (!svc.has(dk)) {
      const id = `w${svc.size}`; svc.set(dk, id);
      for (const d of dk.split(',')) out.calendar_dates.push({ service_id: id, date: d, exception_type: '1' });
    }
    // identifiants des courses fusionnées : les infos trafic suisses (GTFS-SA) visent la course d'un jour précis
    ids.delete(trip.trip_id);
    out.trips.push({ ...trip, service_id: svc.get(dk), alt_ids: [...ids] });
    out.stop_times.push(...st);
  }
  return out;
}

/** Coupe les courses des routes `routeIds` aux arrêts situés dans `bbox` (ex. TER Strasbourg–Bâle → Mulhouse–Bâle). */
export function cropToBbox(gtfs, routeIds, bbox) {
  const ids = new Set(routeIds);
  const stopsById = new Map(gtfs.stops.map(s => [s.stop_id, s]));
  const inside = id => {
    const s = stopsById.get(id); if (!s) return false;
    const lat = +s.stop_lat, lon = +s.stop_lon;
    return lat > bbox.minLat && lat < bbox.maxLat && lon > bbox.minLon && lon < bbox.maxLon;
  };
  const cropTrips = new Set(gtfs.trips.filter(t => ids.has(t.route_id)).map(t => t.trip_id));
  const stop_times = gtfs.stop_times.filter(s => !cropTrips.has(s.trip_id) || inside(s.stop_id));
  const count = new Map(); for (const s of stop_times) count.set(s.trip_id, (count.get(s.trip_id) ?? 0) + 1);
  // une course qui ne garde qu'un seul arrêt dans la zone ne sert à rien
  const trips = gtfs.trips.filter(t => (count.get(t.trip_id) ?? 0) >= 2);
  const kept = new Set(trips.map(t => t.trip_id));
  return { ...gtfs, trips, stop_times: stop_times.filter(s => kept.has(s.trip_id)) };
}

/** Fusionne plusieurs sous-ensembles (années d'horaire) : ids de services préfixés, courses dédoublonnées. */
export function mergeChSubsets(subsets) {
  const out = { routes: [], trips: [], stop_times: [], stops: [], calendar: [], calendar_dates: [] };
  const seenTrips = new Set(), seenStops = new Set(), seenRoutes = new Set();
  // le plus récent d'abord : en cas de doublon, sa version de la course l'emporte
  [...subsets].reverse().forEach((g, i) => {
    const p = `y${subsets.length - 1 - i}:`;
    for (const r of g.routes) if (!seenRoutes.has(r.route_id)) { seenRoutes.add(r.route_id); out.routes.push(r); }
    const kept = new Set();
    for (const t of g.trips) if (!seenTrips.has(t.trip_id)) { seenTrips.add(t.trip_id); kept.add(t.trip_id); out.trips.push({ ...t, service_id: p + t.service_id }); }
    for (const s of g.stop_times) if (kept.has(s.trip_id)) out.stop_times.push(s);
    for (const s of g.stops) if (!seenStops.has(s.stop_id)) { seenStops.add(s.stop_id); out.stops.push(s); }
    for (const c of g.calendar) out.calendar.push({ ...c, service_id: p + c.service_id });
    for (const c of g.calendar_dates) out.calendar_dates.push({ ...c, service_id: p + c.service_id });
  });
  return out;
}
