// Prochains départs : horaires théoriques (timetable.json) + temps réel Distribus (GTFS-RT).
import { readFileSync } from 'node:fs';
import GtfsRt from 'gtfs-realtime-bindings';
import { SOURCES, LINE_NAMES } from './config.mjs';

const TZ = 'Europe/Paris';
const { transit_realtime: RT } = GtfsRt;

const network = JSON.parse(readFileSync(new URL('../data/network.json', import.meta.url)));
// version de l'app (package.json), affichée sur la page « À propos »
network.version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version;
const timetable = JSON.parse(readFileSync(new URL('../data/timetable.json', import.meta.url)));
for (const l of network.lines) {
  const n = LINE_NAMES[l.label ?? l.code];
  if (!n) continue;
  l.name = n[2] ?? n[0].join(' ⇄ ');
  l.dirLabels = [n[0].at(-1), n[1].at(-1)];
}
const lineById = new Map(network.lines.map(l => [l.id, l]));

// index : station → [[tripIdx, position]]
const byStation = network.stations.map(() => []);
timetable.trips.forEach((t, ti) => t.stops.forEach(([si], pos) => {
  if (pos < t.stops.length - 1) byStation[si].push([ti, pos]); // pas de « départ » au terminus
}));

// ---------- dates locales ----------
const parts = (date) => Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', weekday: 'short',
}).formatToParts(date).map(p => [p.type, p.value]));
const tzOffsetSec = (date) => {
  const p = parts(date);
  return (Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(date.getTime() / 1000) * 1000) / 1000;
};
// Début du « jour de service » GTFS = midi local − 12 h
function serviceDayStart(ymd) {
  const noonUtc = Date.UTC(+ymd.slice(0, 4), ymd.slice(4, 6) - 1, +ymd.slice(6, 8), 12);
  return noonUtc / 1000 - tzOffsetSec(new Date(noonUtc)) - 12 * 3600;
}
const ymdOf = (date) => { const p = parts(date); return `${p.year}${p.month}${p.day}`; };
const WEEKDAY = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

function serviceActive(id, ymd, weekday) {
  const s = timetable.services[id];
  if (!s) return false;
  if (s.remove.includes(ymd)) return false;
  if (s.add.includes(ymd)) return true;
  return ymd >= s.start && ymd <= s.end && s.days[weekday];
}

// ---------- temps réel ----------
let rtCache = { at: 0, trips: new Map(), ok: false, feedTime: null };
async function realtime() {
  if (Date.now() - rtCache.at < 30_000) return rtCache;
  // deux flux : Distribus (bus de l'agglo) et Fluo 68 (cars 870/871) ; l'un peut tomber sans l'autre
  const feeds = await Promise.allSettled([SOURCES.distribusGtfsRt, SOURCES.fluo68GtfsRt].map(async url => {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`${url.split('/').pop()} → HTTP ${res.status}`);
    return RT.FeedMessage.decode(new Uint8Array(await res.arrayBuffer()));
  }));
  try {
    const ok = feeds.filter(f => f.status === 'fulfilled').map(f => f.value);
    feeds.filter(f => f.status === 'rejected').forEach(f => console.warn('GTFS-RT indisponible :', f.reason.message));
    if (!ok.length) throw new Error('aucun flux');
    const feed = { entity: ok.flatMap(f => f.entity), header: ok[0].header };
    const trips = new Map();
    for (const e of feed.entity) {
      const tu = e.tripUpdate;
      if (!tu?.trip?.tripId) continue;
      trips.set(tu.trip.tripId, {
        cancelled: tu.trip.scheduleRelationship === RT.TripDescriptor.ScheduleRelationship.CANCELED,
        updates: new Map((tu.stopTimeUpdate ?? []).map(u => [u.stopId, Number((u.departure ?? u.arrival)?.time ?? 0) || null])),
      });
    }
    rtCache = { at: Date.now(), trips, ok: true, feedTime: Number(feed.header.timestamp) * 1000 };
  } catch (err) {
    console.warn('GTFS-RT indisponible :', err.message);
    rtCache = { ...rtCache, at: Date.now(), ok: false };
  }
  return rtCache;
}

// Heure prévue d'un passage : mise à jour exacte sur ce quai, sinon retard du dernier quai mis à jour avant lui.
function expectedTime(trip, pos, dayStart, rt) {
  const u = rt.trips.get(trip.id);
  if (!u) return null;
  if (u.cancelled) return { cancelled: true };
  const quay = trip.stops[pos][2];
  if (u.updates.get(quay)) return { time: u.updates.get(quay) };
  for (let p = pos - 1; p >= 0; p--) {
    const t = u.updates.get(trip.stops[p][2]);
    if (t) return { time: dayStart + trip.stops[pos][1] + (t - (dayStart + trip.stops[p][1])) };
  }
  return null;
}

// Jours de service à examiner : la veille (courses après minuit) et aujourd'hui
function serviceDays(now, offsets = [-1, 0]) {
  return offsets.map(off => {
    const d = new Date(now.getTime() + off * 86400_000);
    const ymd = ymdOf(d);
    return { ymd, weekday: WEEKDAY[parts(d).weekday], start: serviceDayStart(ymd) };
  });
}

// Sens de la ligne suivi par une course : celui qui contient le plus de ses arrêts, dans l'ordre
const dirCache = new Map();
function tripDirection(ti) {
  if (dirCache.has(ti)) return dirCache.get(ti);
  const trip = timetable.trips[ti], line = lineById.get(trip.line);
  let best = { dir: 0, found: -1 };
  line.directions.forEach((stations, dir) => {
    let from = 0, found = 0;
    for (const [si] of trip.stops) { const k = stations.indexOf(si, from); if (k >= 0) { from = k + 1; found++; } }
    if (found > best.found) best = { dir, found };
  });
  dirCache.set(ti, best.dir);
  return best.dir;
}

// lineId / dir (facultatifs) : seulement les départs de cette ligne, dans ce sens (fiche ouverte depuis une ligne, favori)
// alertsFor(tripIdx, ymd) (facultatif) : infos trafic d'une course, voir server/alerts.mjs
export async function departures(stationIdx, { limit = 12, horizonMin = 180, now = new Date(), lineId = null, dir = null, alertsFor = null } = {}) {
  const nowSec = Math.floor(now.getTime() / 1000);
  const rt = await realtime();
  const collect = (days, from, to) => {
    const out = [];
    for (const [ti, pos] of byStation[stationIdx] ?? []) {
      const trip = timetable.trips[ti];
      if (lineId && lineById.get(trip.line)?.id !== lineId) continue;
      if (dir != null && tripDirection(ti) !== dir) continue;
      for (const day of days) {
        const sched = day.start + trip.stops[pos][1];
        if (sched < from || sched > to) continue;
        if (!serviceActive(trip.service, day.ymd, day.weekday)) continue;
        const exp = expectedTime(trip, pos, day.start, rt);
        const best = exp?.time ?? sched;
        if (best < nowSec - 60) continue;
        const line = lineById.get(trip.line);
        out.push({
          line: line.label ?? line.code, lineId: line.id, dir: tripDirection(ti), color: line.color, textColor: line.textColor, mode: line.mode,
          headsign: trip.headsign,
          scheduled: new Date(sched * 1000).toISOString(),
          expected: exp?.time ? new Date(exp.time * 1000).toISOString() : null,
          delayMin: exp?.time ? Math.round((exp.time - sched) / 60) : null,
          cancelled: !!exp?.cancelled,
          realtime: !!exp,
          ...(alertsFor ? { alerts: alertsFor(ti, day.ymd) } : {}),
          _sort: best,
        });
      }
    }
    return out.sort((a, b) => a._sort - b._sort);
  };
  let out = collect(serviceDays(now), nowSec - 30 * 60, nowSec + horizonMin * 60);
  // Rien dans la fenêtre : les 3 prochains départs, jusqu'à une semaine (nuit, week-end, jours fériés)
  const later = !out.length;
  if (later) out = collect(serviceDays(now, [-1, 0, 1, 2, 3, 4, 5, 6, 7]), nowSec, nowSec + 8 * 86400).slice(0, 3);
  return {
    later,
    station: network.stations[stationIdx],
    realtimeOk: rt.ok,
    realtimeFeedTime: rt.feedTime ? new Date(rt.feedTime).toISOString() : null,
    departures: out.slice(0, limit).map(({ _sort, ...d }) => d),
  };
}

export const stationIndex = (id) => network.stations.findIndex(s => String(s.id) === String(id));
export { network, timetable, lineById, realtime, serviceActive, serviceDays, expectedTime };
