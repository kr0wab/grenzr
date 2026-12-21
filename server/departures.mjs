// Prochains départs : horaires théoriques (timetable.json) + temps réel Distribus (GTFS-RT).
import { readFileSync } from 'node:fs';
import GtfsRt from 'gtfs-realtime-bindings';
import { SOURCES, LINE_NAMES } from './config.mjs';
import { createSchedule, serviceDays, expectedTime } from '../public/lib/schedule.js';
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
const schedule = createSchedule(network, timetable);
const { lineById, serviceActive, stationIndex } = schedule;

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

// lineId / dir (facultatifs) : seulement les départs de cette ligne, dans ce sens (fiche ouverte depuis une ligne, favori)
// now : heure choisie (fiche arrêt) ; alertsFor(tripIdx, ymd) : infos trafic d'une course, voir server/alerts.mjs
export async function departures(stationIdx, opts = {}) {
  return schedule.departures(stationIdx, { ...opts, rt: await realtime() });
}

export { network, timetable, lineById, realtime, serviceActive, serviceDays, expectedTime, stationIndex };
