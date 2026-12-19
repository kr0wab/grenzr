// Zone DistriFlex (transport à la demande Distribus) : communes de Saint-Louis Agglomération
// sans arrêt de ligne régulière Distribus. Contours : API Géo (geo.api.gouv.fr).
// DistriFlex n'est publié dans aucun jeu de données ouvert : la zone est déduite du réseau.
// Usage : node scripts/distriflex.mjs  →  data/distriflex.json
import { readFileSync, writeFileSync } from 'node:fs';

const EPCI = '200066058'; // CA Saint-Louis Agglomération
const network = JSON.parse(readFileSync(new URL('../data/network.json', import.meta.url)));
const res = await fetch(`https://geo.api.gouv.fr/epcis/${EPCI}/communes?fields=nom,code,contour,population&format=json`);
if (!res.ok) throw new Error(`API Géo : HTTP ${res.status}`);
const communes = await res.json();

// point dans polygone (ray casting) ; GeoJSON = [lon, lat]
const inRing = (lon, lat, ring) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
const polygons = g => g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
const inGeom = (lon, lat, g) => polygons(g).some(([outer, ...holes]) => inRing(lon, lat, outer) && !holes.some(h => inRing(lon, lat, h)));

// arrêts des lignes régulières Distribus (préfixe D:), quel que soit le sens
const served = new Set();
for (const l of network.lines.filter(l => l.id.startsWith('D:')))
  for (const dir of l.directions) for (const i of dir) served.add(i);
const stops = [...served].map(i => network.stations[i]);

const out = communes.map(c => ({
  code: c.code, nom: c.nom, population: c.population,
  regular: stops.some(s => inGeom(s.lon, s.lat, c.contour)),
  contour: c.contour,
}));
writeFileSync(new URL('../data/distriflex.json', import.meta.url), JSON.stringify({
  generatedAt: new Date().toISOString(),
  source: 'API Géo (geo.api.gouv.fr), communes de la CA Saint-Louis Agglomération ; desserte régulière déduite du GTFS Distribus',
  communes: out,
}));
console.log(`${out.length} communes, ${out.filter(c => !c.regular).length} sans ligne régulière :`);
console.log(out.filter(c => !c.regular).map(c => c.nom).join(', '));
