// Mode hors ligne, côté téléphone.
//
// Deux niveaux :
// - pour tous : le service worker (sw.js) ouvre l'app sans réseau et garde les derniers départs consultés ;
// - avec l'autorisation « hors ligne » (jeton signé, gratuit pour l'instant, peut devenir payant) :
//   tous les horaires sont gardés ici (IndexedDB) et les départs sont calculés sur le téléphone
//   (même calcul que le serveur : lib/schedule.js).
import { createSchedule } from './lib/schedule.js';

const TOKEN_KEY = 'tf.offline.token';
const ENABLED_KEY = 'tf.offline.enabled';   // l'usager peut refuser le téléchargement des horaires
const CHECK_KEY = 'tf.offline.checkedAt';
const CHECK_EVERY = 6 * 3600_000;           // vérification de version au plus toutes les 6 h
const DEPS_TIMEOUT = 4000;                  // au-delà, on considère le réseau inutilisable

const listeners = new Set();
const status = {
  online: navigator.onLine,       // faux dès qu'une requête échoue ; vrai dès qu'une réussit
  access: null,                   // 'free' | 'paid' (réglage serveur), null tant qu'inconnu
  pack: null,                     // { version, generatedAt, savedAt, size }
  syncing: false,
  error: null,
};
const emit = () => listeners.forEach(fn => { try { fn(status); } catch {} });
export const onOfflineChange = fn => { listeners.add(fn); return () => listeners.delete(fn); };
export const offlineStatus = () => status;
function setOnline(v) { if (status.online !== v) { status.online = v; emit(); } }
addEventListener('online', () => { setOnline(true); sync(); });
addEventListener('offline', () => setOnline(false));

const ls = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} },
};

// ---------- autorisation ----------
// Le téléphone lit la date de fin sans vérifier la signature (c'est le serveur qui la vérifie) :
// l'accès hors ligne ne doit jamais dépendre du réseau.
function tokenPayload(t = ls.get(TOKEN_KEY)) {
  try { return JSON.parse(atob(t.split('.')[0].replace(/-/g, '+').replace(/_/g, '/'))); } catch { return null; }
}
export function entitlement() {
  const p = tokenPayload();
  if (!p?.features?.includes('offline')) return { ok: false };
  const now = Date.now() / 1000;
  return { ok: now < p.exp + (p.grace ?? 0), expiresAt: new Date(p.exp * 1000), inGrace: now >= p.exp, source: p.src };
}
async function refreshToken() {
  const p = tokenPayload();
  if (p && p.exp - Date.now() / 1000 > 7 * 86400) return;   // encore plus d'une semaine : rien à faire
  const t = ls.get(TOKEN_KEY);
  const res = await fetch('/api/offline/token', { headers: t ? { Authorization: `Bearer ${t}` } : {} });
  const d = await res.json().catch(() => ({}));
  if (d.access) status.access = d.access;
  if (res.ok && d.token) ls.set(TOKEN_KEY, d.token);
  // 402 (mode payant, pas d'abonnement) : on garde un éventuel ancien jeton, il expirera tout seul
}

// ---------- stockage (IndexedDB) ----------
const DB = 'grenzr-offline', STORE = 'kv';
function idb(mode, fn) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => { open.result.close(); resolve(req?.result); };
      tx.onerror = () => { open.result.close(); reject(tx.error); };
    };
  });
}
const idbGet = k => idb('readonly', s => s.get(k));
const idbPut = (k, v) => idb('readwrite', s => s.put(v, k));
const idbDel = k => idb('readwrite', s => s.delete(k));

let schedule = null;   // calcul local, construit à la première demande
let packData = null;
async function loadPack() {
  if (packData) return packData;
  packData = await idbGet('pack').catch(() => null);
  if (packData) status.pack = { version: packData.version, generatedAt: packData.generatedAt, savedAt: packData.savedAt, size: packData.size };
  return packData;
}
function getSchedule() {
  if (!schedule && packData) schedule = createSchedule(packData.network, packData.timetable);
  return schedule;
}

export const offlineEnabled = () => ls.get(ENABLED_KEY) !== '0';
export async function setOfflineEnabled(on) {
  ls.set(ENABLED_KEY, on ? null : '0');
  if (!on) { await idbDel('pack').catch(() => {}); packData = null; schedule = null; status.pack = null; emit(); }
  else await sync({ force: true });
}

// Télécharge les horaires s'ils ont changé (ou s'ils manquent). Silencieux : ne bloque jamais l'app.
export async function sync({ force = false } = {}) {
  if (status.syncing || !offlineEnabled()) return;
  if (!force && Date.now() - Number(ls.get(CHECK_KEY) ?? 0) < CHECK_EVERY && (await loadPack())) return;
  status.syncing = true; status.error = null; emit();
  try {
    await refreshToken();
    const st = await fetch('/api/offline/status').then(r => r.json());
    status.access = st.access;
    const current = await loadPack();
    if (entitlement().ok && current?.version !== st.version) {
      const res = await fetch('/api/offline/pack', { headers: { Authorization: `Bearer ${ls.get(TOKEN_KEY) ?? ''}` } });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? `HTTP ${res.status}`);
      const text = await res.text();
      const d = JSON.parse(text);
      const rec = { ...d, savedAt: new Date().toISOString(), size: st.size ?? text.length };
      await idbPut('pack', rec);
      packData = rec; schedule = null;
      status.pack = { version: rec.version, generatedAt: rec.generatedAt, savedAt: rec.savedAt, size: rec.size };
    }
    ls.set(CHECK_KEY, String(Date.now()));
    setOnline(true);
  } catch (e) {
    status.error = e.message;
    if (e instanceof TypeError) setOnline(false);   // échec réseau (pas une erreur du serveur)
  } finally {
    status.syncing = false; emit();
  }
}

// ---------- départs ----------
const fetchTimeout = (url, ms) => {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  return fetch(url, { signal: ctl.signal }).finally(() => clearTimeout(t));
};
const ymd = d => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(d).replace(/-/g, '');

// Départs calculés sur le téléphone ; null si les horaires complets ne sont pas disponibles ici
// at : heure choisie sur la fiche arrêt (null : maintenant)
export async function localDepartures(stationId, only = null, at = null) {
  if (!entitlement().ok || !(await loadPack())) return null;
  const sch = getSchedule();
  const idx = sch.stationIndex(stationId);
  if (idx < 0) return null;
  const dir = only?.dir === '' || only?.dir == null ? null : Number(only.dir);
  const r = sch.departures(idx, { lineId: only?.line ?? null, dir, ...(at ? { now: at } : {}) });
  // lignes de l'arrêt dont les horaires connus s'arrêtent avant aujourd'hui (GTFS Fluo publié par mois…)
  const today = ymd(at ?? new Date());
  const lines = only?.line ? [only.line] : packData.network.stations[idx].lines;
  const stale = lines.map(id => ({ id, until: sch.lineValidUntil(id) })).filter(x => x.until && x.until < today);
  return { ...r, offline: { source: 'local', generatedAt: packData.generatedAt, stale } };
}

// Départs : serveur (avec temps réel) si le réseau répond ; sinon calcul local ; sinon derniers départs consultés.
// Le résultat porte `offline` quand il ne vient pas du serveur à l'instant.
export async function getDepartures(url, stationId, only = null, at = null) {
  // déjà hors ligne : réponse immédiate depuis le téléphone, sans attendre l'échec du réseau
  // (le contrôle toutes les 30 s rétablit le mode en ligne)
  if (!status.online) {
    const local = await localDepartures(stationId, only, at).catch(() => null);
    if (local) return local;
  }
  let cached = null;
  try {
    const res = await fetchTimeout(url, DEPS_TIMEOUT);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const cachedAt = res.headers.get('x-sw-cached-at');
    if (cachedAt == null) { setOnline(true); return data; }
    cached = { ...data, offline: { source: 'snapshot', at: cachedAt || null } };   // copie du service worker
  } catch { /* réseau absent ou trop lent */ }
  setOnline(false);
  return (await localDepartures(stationId, only, at).catch(() => null)) ?? cached ?? Promise.reject(new Error('hors ligne'));
}

// ---------- démarrage ----------
export async function initOffline() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(err => console.warn('Service worker :', err));
  await loadPack();
  emit();
  // le navigateur se croit souvent en ligne (une barre de réseau, Wi-Fi sans Internet) : on vérifie,
  // puis toutes les 30 s tant qu'on est hors ligne, pour retirer le bandeau et mettre à jour dès le retour du réseau
  const probe = () => fetchTimeout('/api/health', DEPS_TIMEOUT)
    .then(r => { const was = status.online; setOnline(r.ok); if (r.ok && !was) sync(); })
    .catch(() => setOnline(false));
  probe();
  setInterval(() => { if (!status.online && !document.hidden) probe(); }, 30_000);
  // après le premier affichage, pour ne pas ralentir le démarrage
  setTimeout(() => sync(), 2000);
}

// Réseau des lignes gardé avec les horaires : secours si l'app démarre sans réseau ni copie du service worker
export async function cachedNetwork() {
  return (await loadPack().catch(() => null))?.network ?? null;
}
