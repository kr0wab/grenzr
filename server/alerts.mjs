// Infos trafic : flux GTFS-RT « service alerts » (SNCF, Fluo 68, Suisse) + articles Distribus.
// Chaque alerte est rattachée à nos lignes, arrêts ou courses ; celles qui ne touchent pas notre réseau sont ignorées.
// Rafraîchissement paresseux (à la demande), sans bloquer les réponses une fois le premier chargement fait.
import GtfsRt from 'gtfs-realtime-bindings';
import { SOURCES } from './config.mjs';
import { network, timetable, lineById } from './departures.mjs';

const { transit_realtime: RT } = GtfsRt;
const SRC = SOURCES.alerts;
const UA = { 'User-Agent': 'grenzr (infos trafic)' };

// ---------- index de notre réseau ----------
const tripIdx = new Map();          // id de course (et ids fusionnés du GTFS suisse) → index
const tripsByNum = new Map();       // numéro de train → [index]
const stationOfQuay = new Map();    // quai (et sloid suisse sans le quai) → index d'arrêt
// GTFS suisse : route « 91-8-A-j27-1 » ↔ courses « .ojp-91-8-A.1.TA.123.j27 » (même racine, à l'année près)
const chRouteKey = id => /^\.ojp-(.+?)\.\d+\.TA\./.exec(id)?.[1] ?? null;
const lineOfChRoute = new Map();
timetable.trips.forEach((t, i) => {
  tripIdx.set(t.id, i);
  for (const a of t.alt ?? []) tripIdx.set(a, i);
  for (const id of [t.id, ...(t.alt ?? [])]) { const k = chRouteKey(id); if (k) lineOfChRoute.set(k, t.line); }
  if (t.num) (tripsByNum.get(t.num) ?? tripsByNum.set(t.num, []).get(t.num)).push(i);
  for (const [si, , q] of t.stops) {
    if (!q) continue;
    stationOfQuay.set(String(q), si);
    const sloid = /^(ch:1:sloid:\d+)/.exec(q)?.[1];
    if (sloid) stationOfQuay.set(sloid, si);
  }
});
const distribusByCode = new Map(network.lines.filter(l => l.id.startsWith('D:')).map(l => [String(l.label ?? l.code).toLowerCase(), l.id]));

// ---------- texte ----------
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', laquo: '«', raquo: '»', hellip: '…', eacute: 'é', egrave: 'è', agrave: 'à', ccedil: 'ç' };
export function htmlToText(html = '') {
  return html
    .replace(/<(style|script)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h\d|tr)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m)
    .replace(/[ \t\r\f\v ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
const pickLang = (ts) => {
  const tr = ts?.translation ?? [];
  return (tr.find(t => t.language?.startsWith('fr')) ?? tr.find(t => t.language?.startsWith('de')) ?? tr.find(t => !t.language) ?? tr[0])?.text ?? '';
};

// ---------- flux GTFS-RT ----------
async function fetchFeed(url, headers = {}) {
  const res = await fetch(url, { headers: { ...UA, ...headers }, redirect: 'follow', signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return RT.FeedMessage.decode(new Uint8Array(await res.arrayBuffer()));
}

/** Convertit un flux en alertes rattachées à notre réseau. `match(entity)` → {lines, stations, trips} partiels. */
function fromFeed(feed, source, match) {
  const now = Date.now() / 1000;
  const out = [];
  for (const e of feed.entity) {
    const a = e.alert;
    if (!a) continue;
    // en cours, ou qui commence dans les 7 jours (travaux annoncés) : `from` = début de la prochaine période
    const periods = (a.activePeriod ?? []).map(p => ({ start: Number(p.start) || 0, end: Number(p.end) || Infinity }));
    const current = !periods.length || periods.some(p => p.start <= now && p.end >= now);
    const next = current ? null : periods.filter(p => p.start > now && p.start < now + 7 * 86400).sort((x, y) => x.start - y.start)[0];
    if (!current && !next) continue;
    const lines = new Set(), stations = new Set(), trips = new Map();
    for (const ie of a.informedEntity ?? []) {
      const m = match(ie);
      m.lines?.forEach(l => lines.add(l));
      m.stations?.forEach(s => stations.add(s));
      for (const ti of m.trips ?? []) {
        // course d'un jour précis (startDate) ou tous les jours de la période
        const day = ie.trip?.startDate || null;
        if (!trips.has(ti)) trips.set(ti, new Set());
        trips.get(ti).add(day);
      }
    }
    if (!lines.size && !stations.size && !trips.size) continue;
    let title = htmlToText(pickLang(a.headerText)).replace(/^[\p{Extended_Pictographic}\uFE0F\u200D\s]+/u, '').replace(/\s*:\s*$/, '');
    let text = htmlToText(pickLang(a.descriptionText));
    // titre vide ou générique (« Plus d'infos ») : première phrase du texte
    if (title.length < 4 || /^plus d.infos$/i.test(title)) {
      const first = text.split(/\n|(?<=\.)\s/)[0];
      title = first.length > 90 ? `${first.slice(0, 90).replace(/\s+\S*$/, '')}…` : first;
    } else {
      // texte qui répète le titre en première ligne
      const norm = x => x.replace(/\s+/g, ' ').trim().toLowerCase();
      const [head, ...rest] = text.split('\n');
      if (norm(head) === norm(title)) text = rest.join('\n').trim();
    }
    const until = (next ?? periods.find(p => p.start <= now && p.end >= now))?.end;
    out.push({
      id: `${source}:${e.id}`, source, title, text,
      url: pickLang(a.url) || null,
      from: next ? new Date(next.start * 1000).toISOString() : null,
      until: until && until !== Infinity ? new Date(until * 1000).toISOString() : null,
      lines, stations, trips,
    });
  }
  return out;
}

const tripsOf = id => (tripIdx.has(id) ? [tripIdx.get(id)] : []);
const stationsOf = id => (id && stationOfQuay.has(String(id)) ? [stationOfQuay.get(String(id))] : []);

const sources = {
  // SNCF : courses OCESN<numéro>F (numéro de train), arrêts StopArea:OCE87xxxxxx (code UIC à 8 chiffres)
  sncf: { ttl: 5 * 60_000, async load() {
    const feed = await fetchFeed(SRC.sncf);
    return fromFeed(feed, 'sncf', ie => {
      const num = /^OCE\D*(\d+)/.exec(ie.trip?.tripId ?? '')?.[1];
      const trips = num ? (tripsByNum.get(num) ?? []).filter(i => timetable.trips[i].line === 'C:TER') : [];
      const uic = /OCE.*?(87\d{5})\d\b/.exec(ie.stopId ?? '')?.[1];
      return { trips, stations: uic ? stationsOf(uic) : [] };
    });
  } },
  // Fluo 68 : ids du GTFS régional (lignes F:<route_id>, courses et quais tels quels)
  fluo68: { ttl: 2 * 60_000, async load() {
    const feed = await fetchFeed(SRC.fluo68);
    return fromFeed(feed, 'fluo68', ie => ({
      lines: ie.routeId && lineById.has(`F:${ie.routeId}`) ? [`F:${ie.routeId}`] : [],
      trips: ie.trip?.tripId ? tripsOf(ie.trip.tripId) : [],
      stations: stationsOf(ie.stopId),
    }));
  } },
  // Suisse (GTFS-SA, ~13 Mo pour tout le pays) : courses (ids du jour) et arrêts (sloid)
  ch: { ttl: 5 * 60_000, async load() {
    if (!SRC.chKey) return [];
    const feed = await fetchFeed(SRC.ch, { Authorization: `Bearer ${SRC.chKey}` });
    return fromFeed(feed, 'ch', ie => ({
      lines: (l => (l ? [l] : []))(lineOfChRoute.get(ie.routeId?.replace(/-j\d+-\d+$/, ''))),
      trips: ie.trip?.tripId ? tripsOf(ie.trip.tripId) : [],
      stations: stationsOf(ie.stopId),
    }));
  } },
  // Distribus : articles listés sur /infos-trafic, lignes concernées dans field_lines (« ligne-603-… »)
  distribus: { ttl: 15 * 60_000, async load() {
    const res = await fetch(SRC.distribus, { headers: UA, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const html = await res.text();
    const paths = [...new Set([...html.matchAll(/href="(\/infos-trafic\/\d{4}\/[^"?#]+)"/g)].map(m => m[1]))].slice(0, 20);
    const maxAge = Date.now() - 180 * 86400_000; // les articles plus vieux que six mois sont des informations permanentes
    const items = await Promise.all(paths.map(async path => {
      try {
        const r = await fetch(`${new URL(path, SRC.distribus)}?_format=json`, { headers: UA, signal: AbortSignal.timeout(15_000) });
        if (!r.ok) return null;
        const j = await r.json();
        if (j.status?.[0]?.value === false) return null;
        const created = j.created?.[0]?.value;
        if (created && Date.parse(created) < maxAge) return null;
        const lines = new Set();
        for (const l of j.field_lines ?? []) {
          const code = /\/ligne-([0-9a-z]+)/i.exec(l.url ?? '')?.[1]?.toLowerCase();
          if (code && distribusByCode.has(code)) lines.add(distribusByCode.get(code));
        }
        const linked = (j.field_lines ?? []).length > 0;
        if (linked && !lines.size) return null; // seulement des lignes que nous ne montrons pas (scolaires)
        return {
          id: `distribus:${j.nid?.[0]?.value ?? path}`, source: 'distribus',
          title: htmlToText(j.title?.[0]?.value ?? ''), text: htmlToText(j.body?.[0]?.value ?? ''),
          url: new URL(path, SRC.distribus).href, published: created ?? null, until: null,
          lines, stations: new Set(), trips: new Map(), network: !linked,
        };
      } catch { return null; }
    }));
    return items.filter(Boolean);
  } },
};

// ---------- cache et index ----------
const state = Object.fromEntries(Object.keys(sources).map(k => [k, { at: 0, items: [], ok: null, pending: null }]));
let index = null;

function rebuildIndex() {
  const byLine = new Map(), byStation = new Map(), byTrip = new Map(), all = [];
  for (const s of Object.values(state)) for (const a of s.items) {
    all.push(a);
    a.lines.forEach(l => (byLine.get(l) ?? byLine.set(l, []).get(l)).push(a));
    a.stations.forEach(si => (byStation.get(si) ?? byStation.set(si, []).get(si)).push(a));
    a.trips.forEach((days, ti) => (byTrip.get(ti) ?? byTrip.set(ti, []).get(ti)).push([a, days]));
  }
  index = { byLine, byStation, byTrip, all };
}

function refresh(name) {
  const s = state[name];
  if (s.pending) return s.pending;
  s.pending = sources[name].load()
    .then(items => { s.items = items; s.ok = true; })
    .catch(err => { console.warn(`Infos trafic ${name} indisponibles :`, err.message); s.ok = false; })
    .finally(() => { s.at = Date.now(); s.pending = null; rebuildIndex(); });
  return s.pending;
}

/** Index à jour : attend le premier chargement (au plus 6 s), ensuite rafraîchit en arrière-plan. */
export async function alertIndex() {
  const stale = Object.keys(sources).filter(k => Date.now() - state[k].at > sources[k].ttl);
  const jobs = stale.map(refresh);
  if (!index) {
    await Promise.race([Promise.allSettled(jobs), new Promise(r => setTimeout(r, 6000))]);
    if (!index) rebuildIndex();
  }
  return index;
}

/** Forme envoyée au navigateur. */
export const publicAlert = (a) => ({
  id: a.id, source: a.source, title: a.title, text: a.text, url: a.url, from: a.from ?? null, until: a.until, published: a.published ?? null,
  lines: [...a.lines], network: !!a.network,
  // numéros des trains visés, quand l'alerte ne concerne qu'un ou deux trains (train complet, supprimé…)
  trains: (nums => (nums.length <= 2 ? nums : []))([...new Set([...a.trips.keys()].map(ti => timetable.trips[ti].num).filter(Boolean))]),
});

/** Alertes d'une course un jour donné (ymd). */
export function tripAlerts(idx, ti, ymd) {
  return (idx.byTrip.get(ti) ?? []).filter(([, days]) => days.has(null) || days.has(ymd)).map(([a]) => a);
}

/** Vue d'ensemble : alertes de ligne et de réseau (les alertes de course ou d'arrêt seul restent sur les fiches). */
export async function alertsSummary() {
  const idx = await alertIndex();
  return {
    sources: Object.fromEntries(Object.entries(state).map(([k, s]) => [k, s.ok])),
    alerts: idx.all.filter(a => a.lines.size || a.network).map(publicAlert),
  };
}
