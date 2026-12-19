// Lecture d'extraits OpenStreetMap .osm.pbf (Geofabrik) sans dépendance, pour remplacer Overpass.
// On n'extrait que les relations route=* voulues, avec la géométrie de leurs chemins (comme « out geom »).
//
// Format PBF : suite de [longueur BlobHeader sur 4 octets][BlobHeader][Blob zlib] ; chaque bloc contient
// soit des nœuds, soit des chemins, soit des relations (dans cet ordre dans le fichier).
// Passe 1 : relations (et repérage des blocs de chemins / nœuds) ; passe 2 : chemins voulus ; passe 3 : nœuds voulus.
import { openSync, readSync, closeSync, createWriteStream } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { inflateSync } from 'node:zlib';

// ---------- mini-décodeur protobuf ----------
class Pb {
  constructor(buf, pos = 0, end = buf.length) { this.b = buf; this.p = pos; this.e = end; }
  more() { return this.p < this.e; }
  varint() { // jusqu'à 64 bits, en Number (les ids OSM restent < 2^53)
    let r = 0, m = 1, c;
    do { c = this.b[this.p++]; r += (c & 0x7f) * m; m *= 128; } while (c & 0x80);
    return r;
  }
  svarint() { const n = this.varint(); return n % 2 ? -(n + 1) / 2 : n / 2; }
  key() { const k = this.varint(); return [Math.floor(k / 8), k & 7]; }
  bytes() { const l = this.varint(); const s = this.p; this.p += l; return [s, this.p]; }
  sub() { const [s, e] = this.bytes(); return new Pb(this.b, s, e); }
  skip(wt) {
    if (wt === 0) this.varint(); else if (wt === 1) this.p += 8; else if (wt === 2) this.bytes(); else if (wt === 5) this.p += 4;
    else throw new Error(`type protobuf inconnu ${wt}`);
  }
  packed(fn) { const s = this.sub(), out = []; while (s.more()) out.push(fn.call(s)); return out; }
}

function* blobs(fd) {
  const head = Buffer.alloc(4);
  let pos = 0;
  while (readSync(fd, head, 0, 4, pos) === 4) {
    const hl = head.readUInt32BE(0);
    const hb = Buffer.alloc(hl); readSync(fd, hb, 0, hl, pos + 4);
    let type = '', size = 0;
    for (const p = new Pb(hb); p.more();) {
      const [f, wt] = p.key();
      if (f === 1) { const [s, e] = p.bytes(); type = hb.toString('utf8', s, e); } else if (f === 3) size = p.varint(); else p.skip(wt);
    }
    yield { type, offset: pos + 4 + hl, size };
    pos += 4 + hl + size;
  }
}
function readBlock(fd, { offset, size }) {
  const buf = Buffer.alloc(size); readSync(fd, buf, 0, size, offset);
  let raw = null, zlib = null;
  for (const p = new Pb(buf); p.more();) {
    const [f, wt] = p.key();
    if (f === 1) { const [s, e] = p.bytes(); raw = buf.subarray(s, e); } else if (f === 3) { const [s, e] = p.bytes(); zlib = buf.subarray(s, e); } else p.skip(wt);
  }
  return raw ?? inflateSync(zlib);
}
/** Découpe un PrimitiveBlock : table de chaînes, paramètres de coordonnées, groupes (par type). */
function primitiveBlock(buf) {
  const strings = [], groups = [];
  let gran = 100, latOff = 0, lonOff = 0;
  for (const p = new Pb(buf); p.more();) {
    const [f, wt] = p.key();
    if (f === 1) { for (const s = p.sub(); s.more();) { const [, w] = s.key(); const [a, b] = s.bytes(); strings.push(buf.toString('utf8', a, b)); void w; } }
    else if (f === 2) groups.push(p.sub());
    else if (f === 17) gran = p.varint(); else if (f === 19) latOff = p.varint(); else if (f === 20) lonOff = p.varint();
    else p.skip(wt);
  }
  return { strings, groups, gran, latOff, lonOff };
}
/** Contenu d'un groupe : [numéro de champ, sous-lecteur] (2 = nœuds denses, 3 = chemin, 4 = relation). */
function* groupItems(g) {
  while (g.more()) { const [f, wt] = g.key(); if (wt === 2) yield [f, g.sub()]; else g.skip(wt); }
}

function decodeRelation(p, strings) {
  let id = 0, keys = [], vals = [], roles = [], memids = [], types = [];
  while (p.more()) {
    const [f, wt] = p.key();
    if (f === 1) id = p.varint();
    else if (f === 2) keys = p.packed(Pb.prototype.varint);
    else if (f === 3) vals = p.packed(Pb.prototype.varint);
    else if (f === 8) roles = p.packed(Pb.prototype.varint);
    else if (f === 9) { let acc = 0; memids = p.packed(Pb.prototype.svarint).map(d => (acc += d)); }
    else if (f === 10) types = p.packed(Pb.prototype.varint);
    else p.skip(wt);
  }
  const tags = Object.fromEntries(keys.map((k, i) => [strings[k], strings[vals[i]]]));
  return { id, tags, members: memids.map((ref, i) => ({ type: ['node', 'way', 'relation'][types[i]], ref, role: strings[roles[i]] })) };
}
function decodeWay(p) {
  let id = 0, refs = [];
  while (p.more()) {
    const [f, wt] = p.key();
    if (f === 1) id = p.varint();
    else if (f === 8) { let acc = 0; refs = p.packed(Pb.prototype.svarint).map(d => (acc += d)); }
    else p.skip(wt);
  }
  return { id, refs };
}
function* denseNodes(p, blk) {
  let ids = [], lats = [], lons = [];
  while (p.more()) {
    const [f, wt] = p.key();
    if (f === 1) ids = p.packed(Pb.prototype.svarint);
    else if (f === 8) lats = p.packed(Pb.prototype.svarint);
    else if (f === 9) lons = p.packed(Pb.prototype.svarint);
    else p.skip(wt);
  }
  let id = 0, lat = 0, lon = 0;
  for (let i = 0; i < ids.length; i++) {
    id += ids[i]; lat += lats[i]; lon += lons[i];
    yield [id, (blk.latOff + blk.gran * lat) * 1e-9, (blk.lonOff + blk.gran * lon) * 1e-9];
  }
}

/**
 * Relations d'itinéraire de plusieurs extraits PBF, au format { id, tags, members:[{type, ref, role, geometry}] }.
 * `keep(tags)` choisit les relations ; les membres d'une relation qui traverse deux extraits sont recollés par id.
 */
export function routeRelations(files, keep) {
  const rels = new Map(), wayBlocks = [], nodeBlocks = [];
  for (const file of files) {
    const fd = openSync(file, 'r');
    for (const b of blobs(fd)) {
      if (b.type !== 'OSMData') continue;
      const blk = primitiveBlock(readBlock(fd, b));
      const kinds = new Set();
      for (const g of blk.groups) for (const [f, item] of groupItems(g)) {
        kinds.add(f);
        if (f === 4) { const r = decodeRelation(item, blk.strings); if (keep(r.tags) && !rels.has(r.id)) rels.set(r.id, r); }
        else if (f !== 2 && f !== 3) continue;
        else break; // groupe de nœuds ou de chemins : on revient plus tard
      }
      if (kinds.has(3)) wayBlocks.push([file, b]);
      if (kinds.has(2) || kinds.has(1)) nodeBlocks.push([file, b]);
    }
    closeSync(fd);
  }
  const wantWays = new Set([...rels.values()].flatMap(r => r.members.filter(m => m.type === 'way').map(m => m.ref)));
  const ways = new Map();
  for (const [file, b] of wayBlocks) {
    const fd = openSync(file, 'r');
    const blk = primitiveBlock(readBlock(fd, b));
    for (const g of blk.groups) for (const [f, item] of groupItems(g)) if (f === 3) { const w = decodeWay(item); if (wantWays.has(w.id)) ways.set(w.id, w.refs); }
    closeSync(fd);
  }
  const wantNodes = new Set([...ways.values()].flat());
  const nodes = new Map();
  for (const [file, b] of nodeBlocks) {
    const fd = openSync(file, 'r');
    const blk = primitiveBlock(readBlock(fd, b));
    for (const g of blk.groups) for (const [f, item] of groupItems(g)) if (f === 2) for (const [id, lat, lon] of denseNodes(item, blk)) if (wantNodes.has(id)) nodes.set(id, [+lat.toFixed(6), +lon.toFixed(6)]);
    closeSync(fd);
  }
  return [...rels.values()].map(r => ({
    ...r,
    members: r.members.map(m => {
      if (m.type !== 'way') return m;
      const geometry = ways.get(m.ref)?.map(n => nodes.get(n)).filter(Boolean);
      return geometry?.length > 1 ? { ...m, geometry } : m;
    }),
  }));
}

/** Télécharge un extrait (une fois par build avec --refresh) ; renvoie le chemin local. */
export async function downloadExtract(url, dir) {
  await mkdir(dir, { recursive: true });
  const dest = `${dir}/${url.split('/').pop()}`;
  try { if ((await stat(dest)).size > 0) return dest; } catch {}
  console.log(`↓ ${url}`);
  const res = await fetch(url, { headers: { 'User-Agent': 'grenzr/0.1 (build script)' } });
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  await pipeline(Readable.fromWeb(res.body), createWriteStream(`${dest}.part`));
  const { rename } = await import('node:fs/promises');
  await rename(`${dest}.part`, dest);
  return dest;
}
export const removeExtract = path => rm(path, { force: true });
