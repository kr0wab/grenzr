// Favoris de l'usager, mémorisés dans le navigateur (aucun compte, rien n'est envoyé au serveur).
// Trois sortes : { type: 'stop', id, line?, dir? } (dir absent : les deux sens), { type: 'line', id }, { type: 'trip', from, to } (lieux nommés).
// Un arrêt ajouté depuis la fiche d'une ligne garde cette ligne et son sens (line, dir) :
// seuls les départs de cette ligne dans ce sens sont affichés.
// name : nom choisi par l'usager (facultatif). L'ordre de la liste est celui de l'affichage ;
// un nouveau favori se place en tête. On ajoute depuis les fiches (étoile) ; on renomme, déplace
// et supprime seulement dans Réglages.
const KEY = 'tf.favorites';

export const loadFavs = () => {
  try { const v = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(v) ? v : []; } catch { return []; }
};
export const saveFavs = list => { try { localStorage.setItem(KEY, JSON.stringify(list)); } catch {} };

// lieu d'un trajet : arrêt (par son id) ou point (coordonnées arrondies à ~10 m)
const placeKey = p => (p.stationId ? `s${p.stationId}` : `${(+p.lat).toFixed(4)},${(+p.lon).toFixed(4)}`);
export const favKey = f => (f.type === 'trip' ? `trip:${placeKey(f.from)}>${placeKey(f.to)}` : `${f.type}:${f.id}${f.line ? `@${f.line}/${f.dir ?? '*'}` : ''}`);
export const isFav = f => loadFavs().some(x => favKey(x) === favKey(f));

export function addFav(f) {
  const list = loadFavs();
  if (list.some(x => favKey(x) === favKey(f))) return false;
  saveFavs([{ ...f, added: Date.now() }, ...list]);
  return true;
}
// lieu enregistrable dans un trajet : sans « Ma position », qui change à chaque fois
export const tripPlace = p => p && p.kind !== 'me' && { name: p.name, sub: p.sub, lat: p.lat, lon: p.lon, kind: p.kind, ...(p.stationId ? { stationId: p.stationId } : {}) };
