// Calcul d'itinéraire via Transitous (MOTIS, https://transitous.org), service communautaire gratuit.
// Le navigateur passe par ce serveur : cache, User-Agent identifié, et rapprochement avec notre réseau
// (pastilles, couleurs et noms de lignes, noms d'arrêts).
import { network } from './departures.mjs';
import { SOURCES } from './config.mjs';
import { fare } from './fares.mjs';

const UA = { 'User-Agent': 'grenzr/0.1 (prototype)' };
const PLAN_TTL = 60_000, GEOCODE_TTL = 10 * 60_000;
const cache = new Map();
async function cached(url, ttl) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < ttl) return hit.body;
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`Transitous : HTTP ${res.status}`);
  const body = await res.json();
  cache.set(url, { at: Date.now(), body });
  if (cache.size > 500) cache.delete(cache.keys().next().value);
  return body;
}

// distance approximative en mètres
const dist = (a, b) => {
  const k = Math.cos((a[0] * Math.PI) / 180);
  return Math.hypot((a[0] - b[0]) * 111_320, (a[1] - b[1]) * 111_320 * k);
};
const coords = s => [s.lat, s.lon];

// polyligne encodée (Google), précision 6 chez MOTIS → [[lat, lon], …]
function decode(str, precision = 6) {
  const f = 10 ** precision, out = [];
  let i = 0, lat = 0, lon = 0;
  while (i < str.length) {
    for (const k of [0, 1]) {
      let shift = 0, result = 0, b;
      do { b = str.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
      const d = result & 1 ? ~(result >> 1) : result >> 1;
      if (k === 0) lat += d; else lon += d;
    }
    out.push([lat / f, lon / f]);
  }
  return out;
}

// arrêt de notre réseau le plus proche (≤ 150 m), pour reprendre nos noms
const stations = network.stations.filter(s => s.lines.length);
function nearestStation(lat, lon, max = 150) {
  let best = null, bd = max;
  for (const s of stations) { const d = dist([lat, lon], coords(s)); if (d < bd) { bd = d; best = s; } }
  return best;
}

// Ligne de notre réseau correspondant à une étape : même numéro (ou « T » + numéro pour les trams suisses),
// et des arrêts proches du départ et de l'arrivée de l'étape. Sans numéro (TER…), seuls les arrêts comptent.
const lineStops = new Map(network.lines.map(l => [l.id, [...new Set(l.directions.flat())].map(i => coords(network.stations[i]))]));
const near = (lid, p, max = 300) => lineStops.get(lid).some(q => dist(p, q) < max);
const MODE = { BUS: 'bus', COACH: 'bus', TRAM: 'tram', SUBWAY: 'tram', RAIL: 'train', REGIONAL_RAIL: 'train', REGIONAL_FAST_RAIL: 'train', HIGHSPEED_RAIL: 'train', LONG_DISTANCE: 'train', NIGHT_RAIL: 'train', SUBURBAN: 'train', METRO: 'train', FERRY: 'bus' };
function matchLine(leg) {
  const short = (leg.routeShortName ?? '').trim();
  const mode = MODE[leg.mode] ?? 'bus';
  const from = [leg.from.lat, leg.from.lon], to = [leg.to.lat, leg.to.lon];
  const sameLabel = l => { const lab = String(l.label ?? l.code); return lab === short || lab === `T${short}` || lab === short.replace(/\s+/g, ''); };
  const candidates = network.lines.filter(l => (short ? sameLabel(l) : l.mode === mode) && near(l.id, from) && near(l.id, to));
  return candidates.find(l => l.mode === mode) ?? candidates[0] ?? null;
}

const place = (p) => {
  const s = p.name === 'START' || p.name === 'END' ? null : nearestStation(p.lat, p.lon);
  const around = s ?? nearestStation(p.lat, p.lon, 2000);   // pays et commune, pour le calcul du prix
  return { name: s?.name ?? p.name, stationId: s ? String(s.id) : null, lat: p.lat, lon: p.lon, country: around?.country, commune: around?.commune };
};

function mapLeg(leg) {
  const base = {
    mode: leg.mode === 'WALK' ? 'walk' : MODE[leg.mode] ?? 'bus',
    from: place(leg.from), to: place(leg.to),
    start: leg.startTime, end: leg.endTime,
    scheduledStart: leg.scheduledStartTime, scheduledEnd: leg.scheduledEndTime,
    duration: leg.duration, distance: leg.distance ?? null,
    realtime: !!leg.realTime, cancelled: !!leg.cancelled,
    path: leg.legGeometry ? decode(leg.legGeometry.points, +leg.legGeometry.precision || 6) : [],
  };
  if (leg.mode === 'WALK') return base;
  const l = matchLine(leg);
  return {
    ...base,
    lineId: l?.id ?? null,
    label: l ? (l.label ?? l.code) : (leg.routeShortName || (MODE[leg.mode] === 'train' ? (/SNCF/i.test(leg.agencyName ?? '') ? 'TER' : 'Train') : '?')),
    color: l?.color ?? (leg.routeColor || (/SNCF/i.test(leg.agencyName ?? '') ? (network.lines.find(x => x.label === 'TER')?.color ?? '666666') : '666666')),
    textColor: l?.textColor ?? (leg.routeTextColor || 'FFFFFF'),
    headsign: leg.headsign ?? '',
    operator: l?.operator ?? leg.agencyName ?? '',
    agency: leg.agencyName ?? '',
    stops: (leg.intermediateStops ?? []).length,
  };
}

export async function route({ from, to, time, arriveBy, cursor, passes = [] }) {
  const q = new URLSearchParams({ fromPlace: from, toPlace: to, numItineraries: '5', detailedTransfers: 'false' });
  if (time) q.set('time', time);
  if (arriveBy) q.set('arriveBy', 'true');
  if (cursor) q.set('pageCursor', cursor);
  const d = await cached(`${SOURCES.transitous}/api/v4/plan?${q}`, PLAN_TTL);
  return {
    itineraries: (d.itineraries ?? []).map(it => {
      const legs = it.legs.map(mapLeg);
      return { start: it.startTime, end: it.endTime, duration: it.duration, transfers: it.transfers, legs, fare: fare(legs, it.startTime, passes) };
    }),
    // trajet uniquement à pied, quand il est raisonnable
    walk: d.direct?.[0] && d.direct[0].duration <= 45 * 60 ? { duration: d.direct[0].duration, distance: d.direct[0].legs?.[0]?.distance ?? null } : null,
    earlier: d.previousPageCursor ?? null,
    later: d.nextPageCursor ?? null,
    attribution: 'Itinéraires : Transitous (MOTIS), données ouvertes des réseaux',
  };
}

// Autocomplétion d'adresses, lieux et arrêts, centrée sur Saint-Louis
export async function geocode(text) {
  const q = new URLSearchParams({ text, place: '47.59,7.55', placeBias: '5', language: 'fr' });
  const d = await cached(`${SOURCES.transitous}/api/v1/geocode?${q}`, GEOCODE_TTL);
  return d.filter(r => dist([47.59, 7.5], [r.lat, r.lon]) < 60_000).slice(0, 8).map(r => {
    const city = r.areas?.find(a => a.default)?.name ?? '';
    const s = r.type === 'STOP' ? nearestStation(r.lat, r.lon, 120) : null;
    return {
      type: r.type === 'STOP' ? 'stop' : r.type === 'ADDRESS' ? 'address' : 'place',
      name: s?.name ?? r.name,
      city: s?.commune ?? city, country: r.country, lat: r.lat, lon: r.lon,
    };
  });
}
