// Vélos et autopartage en temps réel (GBFS), limités à la zone de la webapp.
import { SOURCES, inBbox, countryOf } from './config.mjs';

const CONTACT = SOURCES.sharedmobilityContact;

const PROVIDERS = [
  { id: 'velospot', label: 'Velospot (PubliBike)', kind: 'bike', url: SOURCES.gbfs.velospot,
    headers: () => (CONTACT ? { Authorization: CONTACT } : null), freeFloating: true,
    note: 'Vélos et VAE, à rendre dans n’importe quelle station Velospot (Huningue, Weil, Bâle).' },
  { id: 'velo-fluo', label: 'Vélo Fluo Grand Est', kind: 'bike', url: SOURCES.gbfs.veloFluo,
    note: 'VAE en boucle fermée : retour à la même station.' },
  { id: 'citiz', label: 'Citiz', kind: 'car', url: SOURCES.gbfs.citiz,
    note: 'Autopartage sur réservation, réductions pour les abonnés Distribus.' },
];

const text = v => (Array.isArray(v) ? (v.find(t => t.language?.startsWith('fr')) ?? v[0])?.text : v);

async function getJson(url, headers = {}) {
  const res = await fetch(url, { headers: { 'User-Agent': 'grenzr/0.1', ...headers }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  return res.json();
}

async function loadProvider(p) {
  const headers = p.headers ? p.headers() : {};
  if (headers === null) throw new Error('Adresse de contact sharedmobility.ch manquante (server/config.mjs)');
  const root = await getJson(p.url, headers);
  // GBFS v2 : data.<langue>.feeds — GBFS v3 : data.feeds
  const feedList = root.data.feeds ?? Object.values(root.data)[0].feeds;
  const feeds = Object.fromEntries(feedList.map(f => [f.name, f.url]));
  const [info, status] = await Promise.all([
    getJson(feeds.station_information, headers),
    feeds.station_status ? getJson(feeds.station_status, headers) : null,
  ]);
  const st = new Map((status?.data.stations ?? []).map(s => [String(s.station_id), s]));
  const stations = info.data.stations
    .filter(s => inBbox(s.lat, s.lon))
    .map(s => {
      const live = st.get(String(s.station_id));
      return {
        provider: p.id, providerLabel: p.label, kind: p.kind, note: p.note,
        id: String(s.station_id), name: text(s.name), lat: s.lat, lon: s.lon, country: countryOf(s.lat, s.lon),
        available: live ? (live.num_vehicles_available ?? live.num_bikes_available ?? null) : null,
        renting: live ? live.is_renting !== false && live.is_renting !== 0 : null,
      };
    });
  let freeVehicles = [];
  if (p.freeFloating && (feeds.free_bike_status || feeds.vehicle_status)) {
    const fb = await getJson(feeds.free_bike_status ?? feeds.vehicle_status, headers);
    freeVehicles = (fb.data.bikes ?? fb.data.vehicles ?? [])
      .filter(b => b.lat && inBbox(b.lat, b.lon) && countryOf(b.lat, b.lon) !== 'CH' && !b.station_id)
      .map(b => ({ provider: p.id, providerLabel: p.label, lat: b.lat, lon: b.lon }));
  }
  return { stations, freeVehicles };
}

let cache = { at: 0, data: null };
export async function mobility() {
  if (cache.data && Date.now() - cache.at < 60_000) return cache.data;
  const results = await Promise.allSettled(PROVIDERS.map(loadProvider));
  const data = { updatedAt: new Date().toISOString(), stations: [], freeVehicles: [], errors: [] };
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') { data.stations.push(...r.value.stations); data.freeVehicles.push(...r.value.freeVehicles); }
    else { data.errors.push({ provider: PROVIDERS[i].id, message: r.reason.message }); console.warn(PROVIDERS[i].id, r.reason.message); }
  });
  // On ne garde pas les stations purement bâloises : seulement côté France / Allemagne
  data.stations = data.stations.filter(s => s.country !== 'CH');
  cache = { at: Date.now(), data };
  return data;
}
