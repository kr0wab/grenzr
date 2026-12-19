// Enrichissements du build, mis en cache dans data/cache/ :
//   - commune et pays réel de chaque arrêt (geo.api.gouv.fr, geo.admin.ch, Nominatim en dernier recours) ;
//   - tracés réels des lignes depuis OpenStreetMap (relations route=bus/tram/train lues dans des extraits Geofabrik).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { OSM_EXTRACTS, CH_LINES } from '../server/config.mjs';
import { routeRelations, downloadExtract, removeExtract } from './osm-pbf.mjs';

const CACHE = new URL('../data/cache/', import.meta.url);
const UA = { 'User-Agent': 'grenzr/0.1 (build script)' };
const REFRESH = process.argv.includes('--refresh');
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function readCache(name) {
  if (REFRESH) return null;
  try { return JSON.parse(await readFile(new URL(name, CACHE), 'utf8')); } catch { return null; }
}
async function writeCache(name, data) {
  await mkdir(CACHE, { recursive: true });
  await writeFile(new URL(name, CACHE), JSON.stringify(data));
}
async function getJson(url, init = {}, tries = 3) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, { ...init, headers: { ...UA, ...init.headers }, signal: AbortSignal.timeout(120_000) });
      if (!res.ok) throw new Error(`${url.slice(0, 80)} → HTTP ${res.status}`);
      return await res.json();
    } catch (e) {
      if (i >= tries) throw e;
      await sleep(1500 * i); // erreurs passagères (504…)
    }
  }
}

// ---------- géométrie (mètres, projection locale) ----------
const K_LAT = 110540, K_LON = 111320 * Math.cos(47.58 * Math.PI / 180);
const xy = ([lat, lon]) => [lon * K_LON, lat * K_LAT];
function distToSegment(p, a, b) {
  const [px, py] = xy(p), [ax, ay] = xy(a), [bx, by] = xy(b);
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}
function distToLines(p, lines) {
  let best = Infinity;
  for (const line of lines) for (let i = 1; i < line.length; i++) best = Math.min(best, distToSegment(p, line[i - 1], line[i]));
  return best;
}
// Douglas-Peucker
function simplify(pts, tol = 6) {
  if (pts.length < 3) return pts;
  let idx = 0, max = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = distToSegment(pts[i], pts[0], pts.at(-1));
    if (d > max) { max = d; idx = i; }
  }
  if (max <= tol) return [pts[0], pts.at(-1)];
  return [...simplify(pts.slice(0, idx + 1), tol).slice(0, -1), ...simplify(pts.slice(idx), tol)];
}

// ---------- communes ----------
async function lookupCommune(lat, lon) {
  const fr = await getJson(`https://geo.api.gouv.fr/communes?lat=${lat}&lon=${lon}&fields=nom,code&format=json`);
  if (fr.length) return { commune: fr[0].nom, country: 'FR' };
  const ch = await getJson('https://api3.geo.admin.ch/rest/services/api/MapServer/identify?geometryType=esriGeometryPoint'
    + `&geometry=${lon},${lat}&sr=4326&layers=all:ch.swisstopo.swissboundaries3d-gemeinde-flaeche.fill&tolerance=0`
    + '&returnGeometry=false&imageDisplay=100,100,96&mapExtent=7.3,47.4,7.8,47.8');
  if (ch.results?.length) {
    const r = ch.results.find(x => x.attributes?.is_current_jahr) ?? ch.results[0];
    return { commune: r.attributes.gemname, country: 'CH' };
  }
  await sleep(1100); // politique d'usage Nominatim : 1 requête/s
  const n = await getJson(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=10&lat=${lat}&lon=${lon}`);
  const a = n.address ?? {};
  return { commune: a.city ?? a.town ?? a.village ?? a.municipality ?? null, country: a.country_code?.toUpperCase() ?? null };
}

export async function addCommunes(stations) {
  const cache = (await readCache('communes.json')) ?? {};
  const key = s => `${s.lat.toFixed(5)},${s.lon.toFixed(5)}`;
  const todo = stations.filter(s => !cache[key(s)]);
  console.log(`Communes : ${stations.length - todo.length} en cache, ${todo.length} à chercher`);
  for (let i = 0; i < todo.length; i += 6) {
    await Promise.all(todo.slice(i, i + 6).map(async s => {
      try { cache[key(s)] = await lookupCommune(s.lat, s.lon); }
      catch (e) { console.warn(`  commune introuvable pour ${s.name} : ${e.message}`); }
    }));
  }
  await writeCache('communes.json', cache);
  let missing = 0;
  for (const s of stations) {
    const c = cache[key(s)];
    if (c?.commune) { s.commune = c.commune; s.country = c.country ?? s.country; } else missing++;
  }
  if (missing) console.warn(`  ${missing} arrêt(s) sans commune`);
}

// ---------- tracés OSM ----------
// Quelles relations OSM peuvent correspondre à une ligne
const OSM_MATCH = {
  T3: { route: 'tram', ref: '3', network: /TNW/ },
  220: { route: 'bus', ref: '220', network: /.*/ },
};
const matchFor = l => (l.mode === 'train' ? { route: 'train', ref: l.label, network: /.*/ } : null)
  ?? OSM_MATCH[l.code]
  ?? (l.category === 'correspondance' ? { route: l.mode === 'bus' ? 'bus' : 'tram', ref: l.code, network: /TNW/ } : { route: 'bus', ref: l.code, network: /Distribus/ });
const sameRef = (a, b) => (a ?? '').replace(/\s+/g, '').toUpperCase() === (b ?? '').replace(/\s+/g, '').toUpperCase();
// Les relations ferroviaires vont jusqu'à Strasbourg ou Freiburg : on ne garde que la partie dans la région
const RAIL_CLIP = { minLat: 47.50, maxLat: 47.76, minLon: 7.30, maxLon: 7.75 };
function clipWays(ways, b = RAIL_CLIP) {
  const out = [];
  for (const w of ways) {
    let cur = [];
    for (const p of w) {
      if (p[0] > b.minLat && p[0] < b.maxLat && p[1] > b.minLon && p[1] < b.maxLon) cur.push(p);
      else if (cur.length) { if (cur.length > 1) out.push(cur); cur = []; }
    }
    if (cur.length > 1) out.push(cur);
  }
  return out;
}

async function osmRelations(lines) {
  const refs = [...new Set(lines.map(l => matchFor(l).ref))].sort().join('|');
  const cached = await readCache('osm-routes.json');
  // le cache n'est valable que pour la même liste de numéros de lignes
  if (cached?.refs === refs) return cached.rels;
  const busTram = new Set(lines.filter(l => l.mode !== 'train').map(l => matchFor(l).ref));
  // trains : « RE7 » ou « RE 7 » selon les contributeurs OSM
  const trains = lines.filter(l => l.mode === 'train').map(l => matchFor(l).ref.replace(/^([A-Z]+)\s*(\d+)$/, '$1 ?$2'));
  const trainRe = new RegExp(`^(${trains.join('|') || '(?!)'})$`);
  const keep = t => t.type === 'route' && (
    (/^(bus|tram)$/.test(t.route) && busTram.has(t.ref) && /Distribus|TNW|Lörrach/.test(t.network ?? ''))
    || (t.route === 'train' && trainRe.test(t.ref ?? '')));
  const dir = fileURLToPath(new URL('tmp/osm/', CACHE));
  const files = [];
  for (const url of OSM_EXTRACTS) files.push(await downloadExtract(url, dir));
  console.log('Lecture des extraits OSM…');
  const inBox = ([lat, lon]) => lat > 47.48 && lat < 47.75 && lon > 7.30 && lon < 7.75;
  const elements = routeRelations(files, keep)
    .filter(r => r.members.some(m => m.geometry?.some(inBox))); // comme le filtre bbox d'Overpass
  for (const f of files) await removeExtract(f);
  const data = { elements: elements.map(r => ({ ...r, members: r.members.map(m => m.geometry ? { ...m, geometry: m.geometry.map(([lat, lon]) => ({ lat, lon })) } : m) })) };
  const rels = data.elements.map(r => ({
    id: r.id, tags: r.tags,
    ways: r.members.filter(m => m.type === 'way' && !/platform|stop/.test(m.role) && m.geometry)
      .map(m => m.geometry.map(g => [+g.lat.toFixed(6), +g.lon.toFixed(6)])),
  })).filter(r => r.ways.length);
  await writeCache('osm-routes.json', { refs, rels });
  return rels;
}

// ---------- tracés ferroviaires officiels (lignes sans relation OSM exploitable) ----------
// rfn : codes ligne SNCF Réseau (formes-des-lignes-du-rfn) ; ch : segments du réseau ferré OFT (ch.bav.schienennetz), dans l'ordre
const OFFICIAL_RAIL = {
  TER: { rfn: ['115000'], ch: ['BSSJ_BSW_510', 'BSW_BS_510'] }, // Strasbourg–Saint-Louis–frontière, puis St. Johann → Bâle SBB
};
async function officialRail(spec) {
  const key = JSON.stringify(spec);
  const cache = (await readCache('rail-shapes.json')) ?? {};
  if (cache[key]) return cache[key];
  const parts = [];
  for (const code of spec.rfn ?? []) {
    const j = await getJson(`https://ressources.data.sncf.com/api/explore/v2.1/catalog/datasets/formes-des-lignes-du-rfn/records?where=code_ligne%3D%22${code}%22&limit=50`);
    for (const r of j.results) {
      const g = r.geo_shape.geometry;
      for (const l of g.type === 'MultiLineString' ? g.coordinates : [g.coordinates]) parts.push(l.map(([lon, lat]) => [+lat.toFixed(6), +lon.toFixed(6)]));
    }
  }
  for (const seg of spec.ch ?? []) {
    const j = await getJson(`https://api3.geo.admin.ch/rest/services/api/MapServer/find?layer=ch.bav.schienennetz&searchText=${seg}&searchField=nom_segment&contains=false&returnGeometry=true&sr=4326&geometryFormat=geojson`);
    const g = j.results[0]?.geometry;
    if (!g) throw new Error(`segment ferroviaire suisse introuvable : ${seg}`);
    for (const l of g.type === 'MultiLineString' ? g.coordinates : [g.coordinates]) parts.push(l.map(([lon, lat]) => [+lat.toFixed(6), +lon.toFixed(6)]));
  }
  // un seul tracé continu : chaque morceau est orienté pour partir de la fin du précédent
  const d2 = (a, b) => (a[0] - b[0]) ** 2 + ((a[1] - b[1]) * 0.67) ** 2;
  const line = [...parts[0]];
  if (parts[1] && Math.min(d2(line[0], parts[1][0]), d2(line[0], parts[1].at(-1))) < Math.min(d2(line.at(-1), parts[1][0]), d2(line.at(-1), parts[1].at(-1)))) line.reverse();
  for (const p of parts.slice(1)) line.push(...(d2(line.at(-1), p[0]) <= d2(line.at(-1), p.at(-1)) ? p : [...p].reverse()));
  cache[key] = line;
  await writeCache('rail-shapes.json', cache);
  return line;
}
/** Portion du tracé entre le premier et le dernier arrêt d'un sens, orientée dans le sens de circulation. */
function trimToStops(line, pts) {
  const near = p => line.reduce((b, q, i) => { const d = (p[0] - q[0]) ** 2 + ((p[1] - q[1]) * 0.67) ** 2; return d < b.d ? { i, d } : b; }, { i: 0, d: Infinity }).i;
  const a = near(pts[0]), b = near(pts.at(-1));
  return a <= b ? line.slice(a, b + 1) : line.slice(b, a + 1).reverse();
}

/** Ajoute à chaque ligne `shapes` (un multi-tracé par sens) et `osm` (ids des relations retenues). */
export async function addShapes(lines, stations) {
  // les lignes dont le GTFS fournit déjà les tracés (shapes.txt) ne passent pas par OSM
  const rels = await osmRelations(lines.filter(l => !l.presetShapes));
  let ok = 0, ko = [], off = [], gtfs = [], joined = [];
  for (const line of lines) {
    const preset = line.presetShapes; delete line.presetShapes;
    if (preset) {
      line.shapes = preset.map((s, i) => s?.map(w => simplify(w)) ?? [line.directions[i].map(j => [stations[j].lat, stations[j].lon])]);
      line.osm = preset.map(() => null);
      gtfs.push(line.label ?? line.code);
      ok++;
      continue;
    }
    const m = matchFor(line);
    const cands = rels.filter(r => r.tags.route === m.route && sameRef(r.tags.ref, m.ref) && m.network.test(r.tags.network ?? ''))
      .map(r => (m.route === 'train' ? { ...r, ways: clipWays(r.ways, CH_LINES.find(c => `C:${c.id}` === line.id)?.bbox) } : r)).filter(r => r.ways.length);
    line.shapes = []; line.osm = [];
    for (const [k, dir] of line.directions.entries()) {
      // positions des quais de la ligne si connues (plus justes que la position de la station fusionnée)
      const pts = line.stopPos?.[k] ?? dir.map(i => [stations[i].lat, stations[i].lon]);
      let best = null;
      for (const c of cands) {
        // proximité des arrêts au tracé + pénalité pour les tracés trop longs (autres variantes)
        const stopFit = pts.reduce((s, p) => s + Math.min(distToLines(p, c.ways), 1000), 0) / pts.length;
        const sample = c.ways.flat().filter((_, i) => i % 5 === 0);
        const extra = sample.reduce((s, p) => s + Math.min(distToLines(p, [pts]), 2000), 0) / sample.length;
        // sens : les membres d'une relation OSM sont ordonnés, le premier arrêt doit être près des premiers chemins
        const nearestWay = p => c.ways.reduce((b, w, i) => { const d = distToLines(p, [w]); return d < b.d ? { i, d } : b; }, { i: 0, d: Infinity }).i;
        const reversed = nearestWay(pts[0]) > nearestWay(pts.at(-1));
        // bonus si les terminus OSM (from/to) correspondent aux nôtres
        const norm = s => (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
        const first = norm(stations[dir[0]].name), last = norm(stations[dir.at(-1)].name);
        const fromOk = first && norm(c.tags.from).includes(first), toOk = last && norm(c.tags.to).includes(last);
        const score = stopFit + 0.2 * extra + (reversed ? 40 : 0) - (fromOk ? 40 : 0) - (toOk ? 40 : 0);
        if (!best || score < best.score) best = { c, score, stopFit };
      }
      const official = !(best && best.stopFit < 120) && OFFICIAL_RAIL[line.label]
        ? trimToStops(await officialRail(OFFICIAL_RAIL[line.label]), pts) : null;
      const officialFit = official && pts.reduce((s, p) => s + Math.min(distToLines(p, [official]), 1000), 0) / pts.length;
      // Trains : OSM découpe parfois une ligne en plusieurs relations (S6 : Bâle SBB ⇄ Bad Bf, puis Bad Bf ⇄ Zell).
      // Si un arrêt reste loin du tracé retenu, on lui ajoute la relation de même numéro qui comble le trou.
      if (best && m.route === 'train') {
        const worst = ways => Math.max(...pts.map(p => distToLines(p, ways)));
        let w0 = worst(best.c.ways);
        if (w0 > 300) {
          const extra = cands.filter(c => c !== best.c).map(c => ({ c, w: worst([...best.c.ways, ...c.ways]) })).sort((a, b) => a.w - b.w)[0];
          if (extra && extra.w < 150) {
            best = { ...best, c: { ...best.c, ways: [...best.c.ways, ...extra.c.ways] }, extraId: extra.c.id };
            w0 = extra.w;
          }
        }
      }
      if (best && best.stopFit < 120) {
        const ways = best.c.ways.map(w => simplify(w));
        // tracé OSM arrêté un peu avant le terminus (603/604 : Totentanz au lieu de Schifflände) : on le prolonge
        // jusqu'au quai par un court segment, si l'écart est entre 25 et 400 m
        for (const p of [pts[0], pts.at(-1)]) {
          const gap = distToLines(p, ways);
          if (gap > 25 && gap < 400) {
            const near = ways.flat().reduce((b, q) => { const d = distToLines(p, [[q, q]]); return d < b.d ? { q, d } : b; }, { q: null, d: Infinity }).q;
            ways.push([near, p]);
            joined.push(`${line.label ?? line.code} (${Math.round(gap)} m)`);
          }
        }
        line.shapes.push(ways);
        line.osm.push(best.extraId ? [best.c.id, best.extraId] : best.c.id);
      } else if (official && officialFit < 120) {
        line.shapes.push([simplify(official)]);
        line.osm.push(null);
        off.push(`${line.label} (écart moyen ${Math.round(officialFit)} m)`);
      } else {
        line.shapes.push([pts]); // repli : arrêt à arrêt
        line.osm.push(null);
        ko.push(`${line.code}${best ? ` (écart moyen ${Math.round(best.stopFit)} m)` : ' (aucune relation)'}`);
      }
    }
    ok++;
  }
  console.log(`Tracés OSM : ${lines.length} lignes traitées${ko.length ? `, repli arrêt-à-arrêt pour ${ko.join(', ')}` : ', tous les sens trouvés'}${off.length ? `, tracé officiel SNCF Réseau / OFT pour ${[...new Set(off)].join(', ')}` : ''}${gtfs.length ? `, tracé du GTFS pour ${gtfs.join(', ')}` : ''}`);
  if (joined.length) console.log(`  tracés prolongés jusqu'au terminus : ${joined.join(', ')}`);
}
