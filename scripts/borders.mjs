// Frontières réelles de la zone (à relancer seulement si la zone change) : npm run borders
//   → server/borders.json : contours de la France (Haut-Rhin) et de la Suisse (Bâle-Ville, Bâle-Campagne, Soleure, Jura),
//     découpés à BORDERS_BOX (zone et terminus du tram 10, des trains) et simplifiés (~2 m). Tout le reste de la zone est l'Allemagne.
// Source : OpenStreetMap via Nominatim (une requête par territoire).
import { writeFile } from 'node:fs/promises';
import { BORDERS_BOX as box } from '../server/config.mjs';

// Haut-Rhin ; Bâle-Ville (avec Riehen, Bettingen), Bâle-Campagne, Soleure (Leimental, tram 10), Jura
const AREAS = { FR: ['R7403'], CH: ['R1699639', 'R1686366', 'R1701133', 'R1697347'] };

// Découpe d'un anneau [lon, lat] par le rectangle (Sutherland–Hodgman)
function clip(ring) {
  const edges = [
    [p => p[0] >= box.minLon, (a, b) => cut(a, b, 0, box.minLon)],
    [p => p[0] <= box.maxLon, (a, b) => cut(a, b, 0, box.maxLon)],
    [p => p[1] >= box.minLat, (a, b) => cut(a, b, 1, box.minLat)],
    [p => p[1] <= box.maxLat, (a, b) => cut(a, b, 1, box.maxLat)],
  ];
  let out = ring;
  for (const [inside, inter] of edges) {
    const src = out; out = [];
    for (let i = 0; i < src.length; i++) {
      const cur = src[i], prev = src[(i + src.length - 1) % src.length];
      if (inside(cur)) { if (!inside(prev)) out.push(inter(prev, cur)); out.push(cur); }
      else if (inside(prev)) out.push(inter(prev, cur));
    }
    if (!out.length) break;
  }
  return out;
}
function cut(a, b, k, v) {
  const t = (v - a[k]) / (b[k] - a[k]);
  return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
}
const round = p => [+p[0].toFixed(5), +p[1].toFixed(5)];

const out = {};
for (const [country, ids] of Object.entries(AREAS)) {
  out[country] = [];
  for (const id of ids) {
    const url = `https://nominatim.openstreetmap.org/lookup?osm_ids=${id}&format=geojson&polygon_geojson=1&polygon_threshold=0.00002`;
    const res = await fetch(url, { headers: { 'User-Agent': 'grenzr-build/1.0' } });
    if (!res.ok) throw new Error(`${id} : HTTP ${res.status}`);
    const g = (await res.json()).features[0].geometry;
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
    // anneaux extérieurs seulement (pas d'enclave étrangère dans la zone)
    for (const [outer] of polys) {
      const ring = clip(outer).map(round);
      if (ring.length >= 3) out[country].push(ring);
    }
    await new Promise(r => setTimeout(r, 1200));   // 1 requête par seconde (règles Nominatim)
  }
  console.log(`${country} : ${out[country].length} contour(s), ${out[country].reduce((n, r) => n + r.length, 0)} points`);
}
await writeFile(new URL('../server/borders.json', import.meta.url), JSON.stringify(out));
console.log('✓ server/borders.json');
