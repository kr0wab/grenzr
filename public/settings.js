// Abonnements qu'un usager peut déclarer (page Réglages), mémorisés
// dans le navigateur et envoyés à /api/route (couverture : PASS_COVER dans server/fares.mjs).
export const PASSES = [
  { group: 'Distribus', items: [
    { id: 'distribus-mois', name: 'Distribus mensuel', sub: 'Adulte, senior ou junior' },
    { id: 'distribus-an', name: 'Distribus annuel', sub: 'Adulte, senior ou junior' },
    { id: 'distripass-tnw', name: 'Distripass-TNW', sub: 'Distribus + TNW, mensuel ou annuel' },
    { id: 'distribus-multi', name: 'Carte Multivoyages', sub: '12 voyages Distribus' },
    { id: 'distribus-multi-inflex', name: 'Carte Multivoyages Inflex', sub: '6 voyages France ⇄ Suisse' },
  ] },
  { group: 'Suisse', items: [
    { id: 'tnw-uabo', name: 'U-Abo TNW', sub: 'Mensuel ou annuel, trinational' },
    { id: 'cff-ga', name: 'Abonnement général (AG)', sub: 'CFF' },
    { id: 'cff-demi', name: 'Demi-tarif', sub: 'CFF' },
  ] },
  { group: 'Allemagne', items: [
    { id: 'deutschlandticket', name: 'Deutschlandticket', sub: 'Valable sur la 220' },
    { id: 'rvl-mois', name: 'Abonnement RVL', sub: 'Mensuel ou annuel' },
    { id: 'regiocard', name: 'RegioCard / RegioCardPlus', sub: 'Trinational, mensuel' },
  ] },
  { group: 'Région Grand Est', items: [
    { id: 'fluo-abo', name: 'Abonnement Fluo / TER', sub: 'Mensuel ou annuel' },
    { id: 'alsaplus', name: 'Alsa+ 24h', sub: 'Journée' },
  ] },
];

const KEY = 'tf.passes';
export const loadPasses = () => { try { return JSON.parse(localStorage.getItem(KEY)) ?? []; } catch { return []; } };
export const savePasses = ids => localStorage.setItem(KEY, JSON.stringify(ids));
export const passById = id => PASSES.flatMap(g => g.items).find(p => p.id === id);
