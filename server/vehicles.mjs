// Véhicules en circulation : position estimée sur le tracé d'après les horaires,
// décalée du retard temps réel quand il existe, ou position GPS (cars Fluo 68).
//
// Pour que la carte anime les véhicules sans interroger le serveur à chaque image, chaque véhicule
// est renvoyé avec son trajet des prochaines minutes : une liste de points [lat, lon, heure].
import GtfsRt from 'gtfs-realtime-bindings';
import { SOURCES } from './config.mjs';
import { network, timetable, lineById, realtime, serviceActive, serviceDays, expectedTime } from './departures.mjs';

const { transit_realtime: RT } = GtfsRt;
const WINDOW = 150;        // secondes de trajet envoyées en avance
const GPS_MAX_AGE = 300;   // une position GPS plus vieille que ça est ignorée

// ---------- géométrie (mètres approchés, suffisant à l'échelle de la région) ----------
const M_LAT = 111_200, M_LON = 111_200 * Math.cos(47.6 * Math.PI / 180);
const dist = (a, b) => Math.hypot((b[0] - a[0]) * M_LAT, (b[1] - a[1]) * M_LON);

// Les tracés sont des listes de morceaux (chemins OSM), pas forcément dans l'ordre. On les chaîne en partant
// du morceau le plus proche du premier arrêt, puis en prenant à chaque fois le morceau dont un bout est le plus
// près d'une extrémité de la ligne en cours (à la fin, ou au début s'il s'y raccroche mieux), retourné si besoin.
// Un morceau à plus de STRAY de tout le reste est un chemin parasite : on l'écarte.
const STRAY = 1000;
function chain(segments, start) {
  const left = (segments ?? []).filter(seg => seg?.length > 1).map(seg => [...seg]);
  if (!left.length) return [];
  const startDist = seg => Math.min(dist(start, seg[0]), dist(start, seg.at(-1)));
  left.sort((a, b) => startDist(a) - startDist(b));
  let first = left.shift();
  if (dist(start, first.at(-1)) < dist(start, first[0])) first.reverse();
  const out = first;
  while (left.length) {
    let best = null;
    left.forEach((seg, i) => {
      const options = [
        { gap: dist(out.at(-1), seg[0]), atEnd: true, rev: false },
        { gap: dist(out.at(-1), seg.at(-1)), atEnd: true, rev: true },
        { gap: dist(out[0], seg.at(-1)), atEnd: false, rev: false },
        { gap: dist(out[0], seg[0]), atEnd: false, rev: true },
      ];
      for (const o of options) if (!best || o.gap < best.gap) best = { ...o, i };
    });
    if (best.gap > STRAY) break;   // tout ce qui reste est loin : chemins parasites
    const seg = left.splice(best.i, 1)[0];
    if (best.rev) seg.reverse();
    if (best.atEnd) out.push(...(best.gap < 1 ? seg.slice(1) : seg));
    else out.unshift(...(best.gap < 1 ? seg.slice(0, -1) : seg));
  }
  return out;
}
const cumulative = pts => pts.reduce((acc, p, i) => (acc.push(i ? acc[i - 1] + dist(pts[i - 1], p) : 0), acc), []);

// Abscisse curviligne du point de la ligne le plus proche de p
function project(pts, cum, p) {
  let best = { d: Infinity, m: 0 };
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const ax = 0, ay = 0, bx = (b[1] - a[1]) * M_LON, by = (b[0] - a[0]) * M_LAT;
    const px = (p[1] - a[1]) * M_LON, py = (p[0] - a[0]) * M_LAT;
    const len2 = bx * bx + by * by;
    const t = len2 ? Math.max(0, Math.min(1, (px * bx + py * by) / len2)) : 0;
    const d = Math.hypot(px - (ax + t * bx), py - (ay + t * by));
    if (d < best.d) best = { d, m: cum[i] + t * (cum[i + 1] - cum[i]) };
  }
  return best;
}
function slice(pts, cum, m0, m1) {
  const at = m => {
    let i = cum.findIndex(c => c >= m);
    if (i <= 0) return pts[Math.max(i, 0)];
    const f = (m - cum[i - 1]) / (cum[i] - cum[i - 1] || 1);
    return [pts[i - 1][0] + f * (pts[i][0] - pts[i - 1][0]), pts[i - 1][1] + f * (pts[i][1] - pts[i - 1][1])];
  };
  return [at(m0), ...pts.filter((_, i) => cum[i] > m0 && cum[i] < m1), at(m1)];
}

// Tracé d'un sens de ligne, avec la position de chaque arrêt du sens dessus (mis en cache)
const dirCache = new Map();
function direction(line, dir) {
  const key = `${line.id}|${dir}`;
  if (dirCache.has(key)) return dirCache.get(key);
  const stops = line.directions[dir].map((si, k) => line.stopPos?.[dir]?.[k] ?? [network.stations[si].lat, network.stations[si].lon]);
  let pts = chain(line.shapes[dir] ?? line.shapes[0], stops[0]);
  let cum = cumulative(pts);
  let proj = stops.map(p => project(pts, cum, p));
  // tracé dessiné dans l'autre sens (une seule relation OSM pour les deux sens) : on le retourne
  const backwards = proj.filter((p, k) => k && p.m < proj[k - 1].m).length > proj.length / 2;
  if (backwards) { pts = [...pts].reverse(); cum = cumulative(pts); proj = stops.map(p => project(pts, cum, p)); }
  const out = { stations: line.directions[dir], stops, pts, cum, proj };
  dirCache.set(key, out);
  return out;
}

// Morceau de tracé entre deux arrêts successifs d'une course ; trait droit si le tracé ne colle pas
const legCache = new Map();
function leg(line, dir, ka, kb, a, b) {
  const key = `${line.id}|${dir}|${ka ?? a.join()}|${kb ?? b.join()}`;
  if (legCache.has(key)) return legCache.get(key);
  let pts = [a, b];
  if (dir !== null) {
    // arrêt absent de la liste du sens (variante, terminus partiel) : on le projette quand même sur le tracé
    const d = direction(line, dir);
    const pa = ka !== null ? d.proj[ka] : project(d.pts, d.cum, a);
    const pb = kb !== null ? d.proj[kb] : project(d.pts, d.cum, b);
    const along = pb.m - pa.m;
    if (pa.d < 150 && pb.d < 150 && along > 0 && along < 3 * dist(a, b) + 300) pts = slice(d.pts, d.cum, pa.m, pb.m);
  }
  const out = { pts, cum: cumulative(pts) };
  legCache.set(key, out);
  return out;
}

// Sens de la ligne suivi par une course, et rang de chacun de ses arrêts dans ce sens
const planCache = new Map();
function plan(ti) {
  if (planCache.has(ti)) return planCache.get(ti);
  const trip = timetable.trips[ti], line = lineById.get(trip.line);
  let best = { dir: null, ranks: trip.stops.map(() => null), found: 0 };
  line.directions.forEach((stations, dir) => {
    let from = 0, found = 0;
    const ranks = trip.stops.map(([si]) => {
      const k = stations.indexOf(si, from);
      if (k < 0) return null;
      from = k + 1; found++;
      return k;
    });
    if (found > best.found) best = { dir, ranks, found };
  });
  const legs = trip.stops.slice(0, -1).map(([sa], i) => {
    const sb = trip.stops[i + 1][0];
    const a = best.dir !== null && best.ranks[i] !== null ? direction(line, best.dir).stops[best.ranks[i]] : [network.stations[sa].lat, network.stations[sa].lon];
    const b = best.dir !== null && best.ranks[i + 1] !== null ? direction(line, best.dir).stops[best.ranks[i + 1]] : [network.stations[sb].lat, network.stations[sb].lon];
    return leg(line, best.dir, best.ranks[i], best.ranks[i + 1], a, b);
  });
  const out = { dir: best.dir, legs };
  planCache.set(ti, out);
  return out;
}

// ---------- positions GPS Fluo 68 ----------
let gpsCache = { at: 0, byTrip: new Map() };
async function gps() {
  if (Date.now() - gpsCache.at < 30_000) return gpsCache;
  try {
    const res = await fetch(SOURCES.fluo68GtfsRtVehicles, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const feed = RT.FeedMessage.decode(new Uint8Array(await res.arrayBuffer()));
    const byTrip = new Map();
    for (const e of feed.entity) {
      const v = e.vehicle;
      if (!v?.trip?.tripId || !v.position) continue;
      byTrip.set(v.trip.tripId, { lat: v.position.latitude, lon: v.position.longitude, bearing: v.position.bearing ?? null, time: Number(v.timestamp) || null });
    }
    gpsCache = { at: Date.now(), byTrip };
  } catch (err) {
    console.warn('Positions Fluo 68 indisponibles :', err.message);
    gpsCache = { ...gpsCache, at: Date.now() };
  }
  return gpsCache;
}

// ---------- véhicules ----------
const round = x => Math.round(x * 1e5) / 1e5;

export async function vehicles(now = new Date()) {
  const nowSec = Math.floor(now.getTime() / 1000);
  const [rt, positions] = await Promise.all([realtime(), gps()]);
  const out = [];
  for (const day of serviceDays(now)) {
    timetable.trips.forEach((trip, ti) => {
      const first = day.start + trip.stops[0][1], last = day.start + trip.stops.at(-1)[1];
      // marge de 30 min pour les retards ; le détail est vérifié plus bas avec les heures prévues
      if (last + 1800 < nowSec || first > nowSec) return;
      if (!serviceActive(trip.service, day.ymd, day.weekday)) return;

      // heure de passage à chaque arrêt : temps réel s'il existe, sinon horaire, jamais en arrière
      let realtimeUsed = false, cancelled = false;
      const times = [];
      trip.stops.forEach(([, sec], pos) => {
        const exp = expectedTime(trip, pos, day.start, rt);
        if (exp?.cancelled) cancelled = true;
        if (exp?.time) realtimeUsed = true;
        times.push(Math.max(exp?.time ?? day.start + sec, times.at(-1) ?? 0));
      });
      if (cancelled || nowSec < times[0] || nowSec >= times.at(-1)) return;

      const line = lineById.get(trip.line);
      const p = plan(ti);
      let k = times.findLastIndex(t => t <= nowSec);
      if (k >= p.legs.length) return;

      // trajet des prochaines minutes, à vitesse constante entre deux arrêts
      const path = [];
      for (let i = k; i < p.legs.length && times[i] <= nowSec + WINDOW; i++) {
        const { pts, cum } = p.legs[i], len = cum.at(-1) || 1, t0 = times[i], dt = times[i + 1] - times[i];
        pts.forEach((pt, j) => {
          const point = [round(pt[0]), round(pt[1]), Math.round((t0 + dt * cum[j] / len) * 10) / 10];
          const prev = path.at(-1);
          // l'arrêt d'arrivée d'un tronçon est aussi le départ du suivant : on ne le garde qu'une fois
          if (prev && prev[0] === point[0] && prev[1] === point[1] && prev[2] === point[2]) return;
          path.push(point);
        });
      }
      const delay = realtimeUsed ? Math.round((times[k + 1] - (day.start + trip.stops[k + 1][1])) / 60) : null;
      const g = positions.byTrip.get(trip.id);
      const fix = g && (!g.time || nowSec - g.time < GPS_MAX_AGE) ? g : null;

      out.push({
        id: `${trip.id}@${day.ymd}`,
        lineId: line.id, label: line.label ?? line.code, color: line.color, textColor: line.textColor, mode: line.mode,
        dir: p.dir, headsign: trip.headsign,
        realtime: realtimeUsed || !!fix, delayMin: delay, gps: !!fix,
        path: fix ? [[round(fix.lat), round(fix.lon), nowSec]] : path,
        bearing: fix?.bearing ?? null,
        // arrêts restants [id, nom, heure] : bulle d'information et véhicules attendus à un arrêt
        rest: trip.stops.slice(k + 1).map(([si], j) => [String(network.stations[si].id), network.stations[si].name, times[k + 1 + j]]),
        // dernier arrêt desservi [id, heure] : position entre deux arrêts dans la liste de la ligne
        prev: [String(network.stations[trip.stops[k][0]].id), times[k]],
      });
    });
  }
  return { now: nowSec, realtimeOk: rt.ok, vehicles: out };
}
