// Service worker : l'app s'ouvre sans réseau (gratuit, pour tous).
// - fichiers de l'app : réseau d'abord (mises à jour immédiates), copie locale si le réseau ne répond pas ;
// - réseau des lignes, DistriFlex : idem ;
// - départs : réseau d'abord ; sans réseau, les derniers départs consultés, marqués x-sw-cached-at
//   (l'app préfère alors les calculer elle-même si les horaires complets sont sur le téléphone) ;
// - tuiles de la carte et police : copie locale d'abord, nombre de tuiles limité.
// Le paquet d'horaires complet (/api/offline/pack) n'est PAS géré ici : l'app le garde dans IndexedDB.
const VERSION = 'v1';
const SHELL = 'shell-v2', DATA = `data-${VERSION}`, TILES = 'tiles-v1', FONTS = 'fonts-v1';
const KEEP = [SHELL, DATA, TILES, FONTS];
const MAX_TILES = 1500;          // ~25 Mo : la région aux zooms habituels
const NET_TIMEOUT = 3500;        // réseau « présent mais inutilisable » (une barre à la frontière) : on n'attend pas plus

const PRECACHE = [
  '/', '/index.html', '/mentions-legales.html', '/style.css', '/manifest.json',
  '/app.js', '/settings.js', '/favorites.js', '/destinations.js', '/info.js', '/offline.js', '/lib/schedule.js',
  '/vendor/leaflet/leaflet.js', '/vendor/leaflet/leaflet.css',
  '/vendor/leaflet/images/layers.png', '/vendor/leaflet/images/layers-2x.png',
  '/brand/icon2.svg', '/brand/icon2-180.png', '/brand/icon2-512.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => !KEEP.includes(k)).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

// Réseau d'abord, copie locale en secours. markCached : la réponse de secours porte la date de sa mise en cache.
async function networkFirst(req, cacheName, { markCached = false, key = req } = {}) {
  const cache = await caches.open(cacheName);
  try {
    const res = await withTimeout(fetch(req), NET_TIMEOUT);
    if (res.ok) {
      const copy = res.clone();
      const headers = new Headers(copy.headers);
      headers.set('x-sw-stored-at', new Date().toISOString());
      cache.put(key, new Response(await copy.blob(), { status: copy.status, statusText: copy.statusText, headers }));
    }
    return res;
  } catch (err) {
    const hit = await cache.match(key, { ignoreVary: true });
    if (!hit) throw err;
    if (!markCached) return hit;
    const headers = new Headers(hit.headers);
    headers.set('x-sw-cached-at', hit.headers.get('x-sw-stored-at') ?? '');
    return new Response(hit.body, { status: hit.status, headers });
  }
}

async function cacheFirst(req, cacheName, max) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === 'opaque') {
    await cache.put(req, res.clone());
    if (max) trim(cache, max);
  }
  return res;
}
let trimming = false;
async function trim(cache, max) {
  if (trimming) return;
  trimming = true;
  try {
    const keys = await cache.keys();   // ordre d'insertion : on retire les plus anciennes
    for (const k of keys.slice(0, Math.max(0, keys.length - max))) await cache.delete(k);
  } finally { trimming = false; }
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.origin === self.location.origin) {
    const p = url.pathname;
    // page à part : ne doit pas remplacer l'app, gardée sous la clé '/'
    if (p === '/mentions-legales' || p === '/mentions-legales.html') return e.respondWith(networkFirst(req, SHELL, { key: '/mentions-legales.html' }));
    // page de présentation : hors de l'app, elle ne doit pas prendre sa place dans la copie hors ligne
    if (p.startsWith('/decouvrir') || p === '/sitemap.xml' || p === '/robots.txt') return;
    if (req.mode === 'navigate') return e.respondWith(networkFirst(req, SHELL, { key: '/' }));
    if (p === '/api/network' || p === '/api/distriflex') return e.respondWith(networkFirst(req, DATA));
    if (p === '/api/departures') return e.respondWith(networkFirst(req, DATA, { markCached: true }));
    if (p.startsWith('/api/')) return;   // temps réel, itinéraires, paquet hors ligne : réseau seulement
    return e.respondWith(networkFirst(req, SHELL));
  }
  if (url.hostname === 'server.arcgisonline.com') return e.respondWith(cacheFirst(req, TILES, MAX_TILES));
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') return e.respondWith(cacheFirst(req, FONTS));
});
