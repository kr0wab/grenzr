// Télécharge les GTFS (Distribus, ligne 220 RVL, cars Fluo 68, GTFS suisse) et produit :
//   data/network.json   → lignes, arrêts, tracés simplifiés (pour le front)
//   data/timetable.json → services et courses (pour le calcul des départs côté serveur)
import { unzipSync, strFromU8 } from 'fflate';
import { mkdir, writeFile } from 'node:fs/promises';
import { SOURCES, FLUO_LINES, CROSS_BORDER_LINES, isSchoolLine, countryOf, STATION_EXTRAS, STOP_ALIASES } from '../server/config.mjs';
import { addCommunes, addShapes } from './enrich.mjs';
import { loadChSubset, mergeChSubsets, compactWindow, cropToBbox } from './ch-gtfs.mjs';
import { CH_FEEDS, CH_LINES, CH_WINDOW_DAYS, RAIL_BBOX } from '../server/config.mjs';

const OUT = new URL('../data/', import.meta.url);

// ---------- utilitaires ----------
function parseCsv(text) {
  text = text.replace(/^﻿/, '');
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const [head, ...body] = rows;
  return body.map(r => Object.fromEntries(head.map((h, i) => [h.trim(), r[i] ?? ''])));
}

async function loadGtfs(url, wanted) {
  console.log(`↓ ${url}`);
  const res = await fetch(url, { headers: { 'User-Agent': 'grenzr/0.1' } });
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  const files = unzipSync(new Uint8Array(await res.arrayBuffer()), {
    filter: f => wanted.includes(f.name.replace(/^.*\//, '')),
  });
  const out = {};
  for (const [name, bytes] of Object.entries(files)) out[name.replace(/^.*\//, '').replace('.txt', '')] = parseCsv(strFromU8(bytes));
  return out;
}

const toSec = t => { const [h, m, s] = t.split(':').map(Number); return h * 3600 + m * 60 + (s || 0); };
const dist = (a, b) => {
  const dx = (a.lon - b.lon) * 111320 * Math.cos(a.lat * Math.PI / 180), dy = (a.lat - b.lat) * 110540;
  return Math.hypot(dx, dy);
};
const contrast = hex => {
  if (!hex) return 'FFFFFF';
  const [r, g, b] = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16));
  return (0.299 * r + 0.587 * g + 0.114 * b) > 150 ? '000000' : 'FFFFFF';
};
// « SAINT-LOUIS Saint-Louis Gare - BÂLE Schifflände » → « Saint-Louis Gare ⇄ Bâle Schifflände »
const titleCase = w => w.toLowerCase().replace(/(^|[-\s'])(\p{L})/gu, (_, p, c) => p + c.toUpperCase());
function prettyRouteName(name) {
  return name.split(/\s+-\s+/).map(part => part.split(/\s*\/\s*/).map(seg => {
    const m = seg.match(/^((?:[\p{Lu}][\p{Lu}'-]*\s?)+?)\s+(.*)$/u); // COMMUNE en capitales + arrêt
    if (!m || m[1] !== m[1].toUpperCase()) return seg;
    const commune = titleCase(m[1].trim()), stop = m[2];
    return stop.toLowerCase().startsWith(commune.toLowerCase()) ? stop : `${commune} ${stop}`;
  }).join(' / ')).join(' ⇄ ');
}
const FILES = ['agency.txt', 'routes.txt', 'trips.txt', 'stop_times.txt', 'stops.txt', 'calendar.txt', 'calendar_dates.txt'];

// ---------- modèle commun ----------
const stations = [];          // {id, name, lat, lon, country, quays:[], lines:Set}
const quayToStation = new Map();
const lines = [];
const services = {};          // id → {days:[7 bools lun..dim], start, end, add:[], remove:[]}
const trips = [];             // {id, line, headsign, service, stops:[[stationIdx, depSec, quayId]]}

// « Basel, Barfüsserplatz » ≈ « Barfüsserplatz » ; « Leymen, Station (F) » → « station »
const stopKey = n => n.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\(\w\)/g, '').split(',').at(-1).trim();
const sameName = (a, b) => { const x = stopKey(a), y = stopKey(b); return x === y || x.includes(y) || y.includes(x); };

function addStation(name, lat, lon, quayIds, { mergeRadius = 0, mergeByName = false } = {}) {
  if (mergeRadius) {
    // les stations déjà créées (Distribus d'abord) sont la référence ; un autre réseau s'y rattache s'il est proche
    const near = stations.find(s => dist(s, { lat, lon }) < mergeRadius && (!mergeByName || sameName(s.name, name)));
    if (near) { quayIds.forEach(q => { near.quays.push(q); quayToStation.set(q, near.idx); }); return near.idx; }
  }
  const idx = stations.length;
  stations.push({ idx, id: quayIds[0], name, lat, lon, country: countryOf(lat, lon), quays: [...quayIds], lines: new Set() });
  quayIds.forEach(q => quayToStation.set(q, idx));
  return idx;
}

function addServices(gtfs, prefix, usedIds) {
  for (const c of gtfs.calendar ?? []) {
    const id = prefix + c.service_id;
    if (!usedIds.has(id)) continue;
    services[id] = {
      days: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map(d => c[d] === '1'),
      start: c.start_date, end: c.end_date, add: [], remove: [],
    };
  }
  for (const d of gtfs.calendar_dates ?? []) {
    const id = prefix + d.service_id;
    if (!usedIds.has(id)) continue;
    services[id] ??= { days: Array(7).fill(false), start: d.date, end: d.date, add: [], remove: [] };
    (d.exception_type === '1' ? services[id].add : services[id].remove).push(d.date);
  }
}

function buildLine({ gtfs, route, prefix, meta, mergeRadius, mergeByName }) {
  const routeTrips = gtfs.trips.filter(t => t.route_id === route.route_id);
  const tripIds = new Set(routeTrips.map(t => t.trip_id));
  const byTrip = new Map();
  for (const st of gtfs.stop_times) if (tripIds.has(st.trip_id)) {
    if (!byTrip.has(st.trip_id)) byTrip.set(st.trip_id, []);
    byTrip.get(st.trip_id).push(st);
  }
  const stopById = new Map(gtfs.stops.map(s => [s.stop_id, s]));
  const stationOfQuay = qid => {
    if (quayToStation.has(qid)) return quayToStation.get(qid);
    // alias explicite sur le quai ou sur sa station parente (ex. gare SNCF du GTFS suisse → gare Distribus)
    const alias = STOP_ALIASES[qid] ?? STOP_ALIASES[stopById.get(qid)?.parent_station];
    if (alias && quayToStation.has(alias)) {
      const i = quayToStation.get(alias); stations[i].quays.push(qid); quayToStation.set(qid, i); return i;
    }
    const q = stopById.get(qid);
    const parent = (q.parent_station && stopById.get(q.parent_station)) || null;
    const ref = parent ?? q;
    const name = ref.stop_name.replace(/\s+Bstg\s*\d+$/i, '');
    // les quais d'une même station parente partagent l'index
    if (parent && quayToStation.has(parent.stop_id)) { const i = quayToStation.get(parent.stop_id); stations[i].quays.push(qid); quayToStation.set(qid, i); return i; }
    const idx = addStation(name, +ref.stop_lat, +ref.stop_lon, parent ? [parent.stop_id, qid] : [qid], { mergeRadius, mergeByName });
    return idx;
  };

  const lineId = prefix + route.route_id;
  const patterns = {}; // sens → (suite d'arrêts → nb de courses)
  const usedServices = new Set();
  for (const t of routeTrips) {
    const seq = (byTrip.get(t.trip_id) ?? []).sort((a, b) => a.stop_sequence - b.stop_sequence);
    if (seq.length < 2) continue;
    const stops = seq.map(st => [stationOfQuay(st.stop_id), toSec(st.departure_time || st.arrival_time), st.stop_id]);
    const service = prefix + t.service_id;
    usedServices.add(service);
    trips.push({ id: t.trip_id, line: lineId, headsign: t.trip_headsign || stations[stops.at(-1)[0]].name, service, stops,
      // GTFS suisse : numéro de train (infos trafic SNCF) et ids des courses fusionnées (infos trafic suisses)
      ...(prefix === 'C:' && t.trip_short_name ? { num: t.trip_short_name } : {}),
      ...(t.alt_ids?.length ? { alt: t.alt_ids } : {}) });
    const dir = t.direction_id || '0';
    const key = stops.map(s => s[0]).join(',');
    (patterns[dir] ??= new Map()).set(key, (patterns[dir].get(key) ?? 0) + 1);
  }
  // Parcours type par sens : le plus fréquent pondéré par sa longueur (écarte déviations rares et services partiels)
  const directions = Object.fromEntries(Object.entries(patterns).map(([dir, m]) => {
    const [best] = [...m].sort(([a, na], [b, nb]) => nb * b.split(',').length - na * a.split(',').length)[0];
    return [dir, best.split(',').map(Number)];
  }));
  // Trains : certaines courses sont découpées en segments à la frontière (TER Mulhouse → Saint-Louis | Saint-Louis → Bâle).
  // On prolonge le parcours type par le segment le plus fréquent qui commence/finit à son terminus.
  if (meta.mode === 'train') {
    const all = Object.values(patterns).flatMap(m => [...m].map(([k, n]) => [k.split(',').map(Number), n]));
    for (const dir of Object.keys(directions)) {
      const ext = (atEnd) => {
        const seq = directions[dir];
        const anchor = atEnd ? seq.at(-1) : seq[0], other = atEnd ? seq[0] : seq.at(-1);
        const d = (a, b) => Math.hypot(stations[a].lat - stations[b].lat, (stations[a].lon - stations[b].lon) * 0.67);
        const cands = all.filter(([s]) => (atEnd ? s[0] : s.at(-1)) === anchor && s.length > 1
          && !s.some(x => x !== anchor && seq.includes(x))
          && d(atEnd ? s.at(-1) : s[0], other) > d(anchor, other)); // le segment doit s'éloigner, pas revenir en arrière
        return cands.sort((a, b) => b[1] - a[1])[0]?.[0];
      };
      const before = ext(false);
      if (before) directions[dir] = [...before.slice(0, -1), ...directions[dir]];
      const after = ext(true); // calculé après « before » pour ne pas boucler vers un arrêt déjà ajouté
      if (after) directions[dir] = [...directions[dir], ...after.slice(1)];
    }
  }
  addServices(gtfs, prefix, usedServices);
  // toutes les stations desservies (y compris par les variantes courtes), pas seulement les parcours types

  const quayUse = new Map(); // station → (quai → nb de passages) pour cette ligne
  for (const t of trips) if (t.line === lineId) for (const [i, , q] of t.stops) {
    const m = quayUse.get(i) ?? quayUse.set(i, new Map()).get(i); m.set(q, (m.get(q) ?? 0) + 1);
  }
  const quayPos = new Map([...quayUse].map(([i, m]) => {
    const q = stopById.get([...m].sort((a, b) => b[1] - a[1])[0][0]);
    return [i, q && q.stop_lat ? [+(+q.stop_lat).toFixed(6), +(+q.stop_lon).toFixed(6)] : null];
  }).filter(([, p]) => p));
  const color = (route.route_color || meta.color || '666666').toUpperCase();
  lines.push({
    id: lineId,
    code: route.route_short_name,
    label: meta.label ?? route.route_short_name, // affiché (« T8 » pour les trams suisses, distinct du bus 8)
    name: meta.name ?? prettyRouteName(route.route_long_name),
    mode: meta.mode ?? (route.route_type === '0' ? 'tram' : 'bus'),
    category: meta.category,
    operator: meta.operator,
    color, textColor: (route.route_text_color || contrast(color)).toUpperCase(),
    directions: Object.values(directions),
    // position réelle des arrêts de la ligne (quai le plus utilisé à chaque station) : une station fusionnée
    // (gare de Saint-Louis, Schifflände…) a une seule position, parfois à 100–200 m de l'arrêt de cette ligne
    stopPos: Object.values(directions).map(d => d.map(i => quayPos.get(i) ?? [stations[i].lat, stations[i].lon])),
    realtime: meta.realtime ?? false,
    note: meta.note,
  });
}

// ---------- 1. Distribus ----------
const distribus = await loadGtfs(SOURCES.distribusGtfs, FILES);
// d'abord les stations parentes, pour que tous les quais s'y rattachent
const dStops = new Map(distribus.stops.map(s => [s.stop_id, s]));
for (const s of distribus.stops) if (s.location_type === '1') addStation(s.stop_name, +s.stop_lat, +s.stop_lon, [s.stop_id]);
for (const s of distribus.stops) if (s.location_type !== '1' && s.parent_station && quayToStation.has(s.parent_station)) {
  const i = quayToStation.get(s.parent_station); stations[i].quays.push(s.stop_id); quayToStation.set(s.stop_id, i);
}
let kept = 0, skipped = [];
for (const route of distribus.routes) {
  if (isSchoolLine(route.route_short_name)) { skipped.push(route.route_short_name); continue; }
  const cross = CROSS_BORDER_LINES[route.route_short_name];
  buildLine({
    gtfs: distribus, route, prefix: 'D:',
    meta: {
      category: cross ? 'transfrontaliere' : 'agglo',
      operator: cross?.operator ?? 'Distribus',
      mode: cross?.mode,
      realtime: route.route_short_name !== 'T3', // le GTFS-RT Distribus ne couvre pas le tram
      note: cross?.note,
    },
  });
  kept++;
}
console.log(`Distribus : ${kept} lignes gardées, ${skipped.length} scolaires ignorées (${skipped.join(', ')})`);

// ---------- 2. Ligne 220 « FREUND » (GTFS RVL / NVBW) ----------
const rvl = await loadGtfs(SOURCES.rvlGtfs, FILES);
const r220 = rvl.routes.find(r => r.route_id === SOURCES.rvl220RouteId) ?? rvl.routes.find(r => r.route_short_name === '220');
if (!r220) throw new Error('Ligne 220 introuvable dans le GTFS RVL');
buildLine({
  gtfs: rvl, route: r220, prefix: 'R:', mergeRadius: 120,
  meta: { ...CROSS_BORDER_LINES['220'], category: 'transfrontaliere', name: 'Lörrach ⇄ Weil-Haltingen ⇄ Huningue ⇄ Saint-Louis ⇄ EuroAirport' },
});
console.log('Ligne 220 ajoutée');

// ---------- 2b. Cars départementaux Fluo 68 (870, 871) ----------
// Mêmes identifiants de stations parentes que Distribus : les arrêts se rattachent tout seuls (gare 8770…).
const fluo = await loadGtfs(SOURCES.fluo68Gtfs, [...FILES, 'shapes.txt']);
const fluoShapes = new Map();
for (const p of fluo.shapes ?? []) (fluoShapes.get(p.shape_id) ?? fluoShapes.set(p.shape_id, []).get(p.shape_id)).push(p);
for (const [code, meta] of Object.entries(FLUO_LINES)) {
  const route = fluo.routes.find(r => r.route_short_name === code);
  if (!route) { console.warn(`  car ${code} introuvable dans le GTFS Fluo 68`); continue; }
  buildLine({ gtfs: fluo, route, prefix: 'F:', mergeRadius: 60, meta: { ...meta, category: 'departementales', mode: 'bus', realtime: true } });
  // tracé fourni par le GTFS (shapes.txt) : celui d'une course qui suit le parcours type de chaque sens
  const line = lines.at(-1), shapeOf = new Map(fluo.trips.map(t => [t.trip_id, t.shape_id]));
  line.presetShapes = line.directions.map(dir => {
    const t = trips.find(t => t.line === line.id && t.stops.map(s => s[0]).join() === dir.join());
    const pts = (fluoShapes.get(shapeOf.get(t?.id)) ?? []).sort((a, b) => a.shape_pt_sequence - b.shape_pt_sequence);
    return pts.length > 1 ? [pts.map(p => [+(+p.shape_pt_lat).toFixed(6), +(+p.shape_pt_lon).toFixed(6)])] : null;
  });
}
console.log(`Fluo 68 : cars ${Object.keys(FLUO_LINES).join(', ')} ajoutés`);

// ---------- 3. Lignes du GTFS suisse : trams en correspondance, TER, trains vers l'Allemagne ----------
// (dans l'ordre de CH_LINES : les trams d'abord, pour que les alias de gares puissent viser leurs arrêts)
const chSubsets = [];
for (const feed of CH_FEEDS) chSubsets.push(await loadChSubset(feed, CH_LINES.map(({ id, agencyIds, codes, routeTypes }) => ({ id, agencyIds, codes, routeTypes }))));
let ch = mergeChSubsets(chSubsets);
ch = cropToBbox(ch, CH_LINES.filter(l => l.crop && !l.bbox).map(l => l.id), RAIL_BBOX);
for (const l of CH_LINES.filter(l => l.bbox)) ch = cropToBbox(ch, [l.id], l.bbox); // zone propre à la ligne (S3)
ch = compactWindow(ch, { days: CH_WINDOW_DAYS });
for (const l of CH_LINES) {
  const route = ch.routes.find(r => r.route_id === l.id);
  if (!route) { console.warn(`  ligne ${l.label} introuvable dans le GTFS suisse`); continue; }
  buildLine({
    gtfs: ch, route, prefix: 'C:', mergeRadius: 150, mergeByName: true,
    meta: { category: l.category, mode: l.mode, label: l.label, operator: l.operator, color: l.color, name: l.name, note: l.note, realtime: false },
  });
}
console.log(`GTFS suisse : ${CH_LINES.length} lignes, ${ch.trips.length} courses sur ${CH_WINDOW_DAYS} jours`);

// ---------- enrichissements : communes, pays réel, tracés OSM ----------
// ---------- rattachement arrêt ↔ ligne ----------
// Un arrêt est rattaché à une ligne s'il est sur un parcours type, ou s'il est desservi au moins un jour sur quatre
// où la ligne circule (variantes courtes, services du soir…). Les arrêts des seules déviations temporaires
// (Carnaval de Bâle, travaux, courses de dépôt) ne le sont pas : leurs départs restent visibles à l'arrêt ces jours-là,
// mais la ligne n'y apparaît pas comme une desserte habituelle.
const REGULAR_SHARE = 0.25;
const ymdUTC = d => d.toISOString().slice(0, 10).replace(/-/g, '');
const windowDays = Array.from({ length: CH_WINDOW_DAYS + 2 }, (_, i) => new Date(Date.now() + (i - 1) * 86400_000));
const daysOfService = new Map();
function serviceDays(id) {
  if (daysOfService.has(id)) return daysOfService.get(id);
  const sv = services[id], out = [];
  for (const d of windowDays) {
    const ymd = ymdUTC(d), wd = (d.getUTCDay() + 6) % 7; // lundi = 0
    const on = sv.add.includes(ymd) || (ymd >= sv.start && ymd <= sv.end && sv.days[wd] && !sv.remove.includes(ymd));
    if (on) out.push(ymd);
  }
  daysOfService.set(id, out);
  return out;
}
for (const line of lines) {
  const lineSvc = new Set(), bySta = new Map();
  for (const t of trips) if (t.line === line.id) {
    lineSvc.add(t.service);
    for (const [i] of t.stops) (bySta.get(i) ?? bySta.set(i, new Set()).get(i)).add(t.service);
  }
  const days = svcs => new Set([...svcs].flatMap(serviceDays)).size;
  const lineDays = days(lineSvc), onPattern = new Set(line.directions.flat()), occasional = [];
  for (const [i, svcs] of bySta) {
    if (onPattern.has(i) || (lineDays && days(svcs) / lineDays >= REGULAR_SHARE)) stations[i].lines.add(line.id);
    else occasional.push(stations[i].name);
  }
  if (occasional.length) console.log(`  ${line.label ?? line.code} : ${occasional.length} arrêt(s) de déviation non rattaché(s) (${occasional.slice(0, 6).join(', ')}${occasional.length > 6 ? '…' : ''})`);
}
// on garde aussi les arrêts sans ligne régulière : les courses déviées y passent
const servedIdx = new Set(trips.flatMap(t => t.stops.map(([i]) => i)));
const usedStations = stations.filter(s => servedIdx.has(s.idx));
const remap = new Map(usedStations.map((s, i) => [s.idx, i]));
const outLines = lines.map(l => ({ ...l, directions: l.directions.map(d => d.map(i => remap.get(i))) }));
await addCommunes(usedStations);
await addShapes(outLines, usedStations);

// « Basel, Hüningerstrasse » → « Hüningerstrasse » quand la commune est déjà connue
// « FOLGENSBOURG - Cesarhof » → « Cesarhof », « KEMBS NORD » → « Kembs Nord »
function shortName(s) {
  let n = s.name;
  if (s.commune) {
    const c = s.commune.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace('Œ', 'OE');
    const up = n.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
    for (const sep of [', ', ' - ']) if (up.startsWith(c + sep)) { n = n.slice(c.length + sep.length); break; }
    // préfixe COMMUNE en capitales mal orthographié (« WALDIGHOFEN - Eglise », commune Waldighoffen)
    if (n === s.name) n = n.replace(/^[\p{Lu}' -]{4,} - (?=\S)/u, '');
  }
  n = n.replace(/\s*\((F|D|CH)\)$/, ''); // « Station (F) » : le pays est déjà affiché par un drapeau
  return n === n.toUpperCase() && /\p{L}{3}/u.test(n) ? titleCase(n) : n;
}
const round = ([lat, lon]) => [+lat.toFixed(5), +lon.toFixed(5)];
const CATEGORY_ORDER = ['transfrontaliere', 'agglo', 'departementales', 'correspondance', 'trains-de'];

// ---------- sortie ----------
const network = {
  generatedAt: new Date().toISOString(),
  sources: SOURCES.attribution,
  lines: outLines.map(l => ({ ...l, shapes: l.shapes.map(dir => dir.map(part => part.map(round))) }))
    .sort((a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category)
      || a.code.localeCompare(b.code, 'fr', { numeric: true })),
  stations: usedStations.map(s => ({
    id: s.id, name: shortName(s), commune: s.commune ?? null, lat: +s.lat.toFixed(6), lon: +s.lon.toFixed(6), country: s.country,
    lines: [...s.lines], ...(STATION_EXTRAS[s.id] ?? {}),
  })),
};
const timetable = {
  services,
  trips: trips.map(t => ({ ...t, stops: t.stops.map(([si, sec, q]) => [remap.get(si), sec, q]) })),
};
await mkdir(OUT, { recursive: true });
await writeFile(new URL('network.json', OUT), JSON.stringify(network));
await writeFile(new URL('timetable.json', OUT), JSON.stringify(timetable));
console.log(`✓ ${network.lines.length} lignes, ${network.stations.length} arrêts, ${timetable.trips.length} courses, ${Object.keys(services).length} services`);
