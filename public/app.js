import { PASSES, loadPasses, savePasses, passById } from './settings.js';
import { PRACTICAL, DISCOVER } from './destinations.js';

const $ = (sel, el = document) => el.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const timeFmt = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
const FLAGS = { FR: '', CH: 'CH', DE: 'DE' };
const flag = c => (FLAGS[c] ? `<span class="flag" title="${c === 'CH' ? 'Suisse' : 'Allemagne'}">${FLAGS[c]}</span>` : '');
// « 603 » s'affiche « 60 » en petit + « 3 » en grand : les lignes 60x se lisent comme 3, 4, 8 du réseau
const labelHtml = t => { const m = /^60(\d)$/.exec(t ?? ''); return m ? `<small>60</small>${m[1]}` : esc(t); };
const badge = l => `<span class="badge ${l.mode}" style="background:#${l.color};color:#${l.textColor}">${labelHtml(l.label ?? l.code ?? l.line)}</span>`;
const miniBadge = l => `<span class="badge mini ${l.mode}" title="Correspondance ${esc(l.label)}" style="background:#${l.color};color:#${l.textColor}">${labelHtml(l.label)}</span>`;

// ---------- état ----------
const state = { network: null, lineById: new Map(), stationById: new Map(), activeTab: 'route', refreshTimer: null };

// ---------- carte ----------
// zoom arrière limité à la région (Mulhouse, Ferrette, Bad Bellingen, Steinen restent visibles) ; on ne sort pas du cadre
const map = L.map('map', {
  zoomControl: false, minZoom: 10,   // zoom placé en bas à droite, avec le bouton « cible » (voir LocateControl) maxZoom: 17,   // 17 : tuiles du niveau 16 agrandies (Esri s'arrête à 16)
  maxBounds: [[47.40, 7.10], [47.85, 7.95]], maxBoundsViscosity: 1,
}).setView([47.595, 7.54], 12);
// fond épuré sombre (Esri Dark Gray, sans clé) : thème « Rhin de nuit », les lignes colorées ressortent ; noms des lieux par-dessus
map.attributionControl.setPrefix(false);   // pas de lien « Leaflet » (facultatif) ; les crédits du fond restent obligatoires
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/';
// thème clair / sombre (Réglages) : posé sur <html data-theme> avant l'affichage (index.html), mémorisé dans le navigateur
const isDark = () => document.documentElement.dataset.theme !== 'light';
// Isotype Grenzr (le G dont la barre est un pont), dessiné à la couleur du texte (currentColor)
const G_PATH = 'M366 719C313.333 719 264.667 710 220 692C175.333 673.333 136.333 647.667 103 615C70.3333 582.333 45 544.333 27 501C9 457 0 409.333 0 358C0 307.333 9 260.333 27 217C45.6667 173 71.6667 135 105 103C138.333 70.3334 177.333 45 222 27C267.333 9 316 0 368 0C404.667 0 440 5.00002 474 15C508 25 538.667 39 566 57C593.333 75 616 95.3334 634 118L514.8 231.99C499.87 217.23 484.4 204.93 468.4 195.09C452.93 185.25 436.67 177.6 419.6 172.13C402.53 166.66 384.93 163.93 366.8 163.93C340.13 163.93 315.33 168.85 292.4 178.69C270 188.53 250.27 202.2 233.2 219.69C216.67 237.18 203.6 257.68 194 281.19C184.4 304.7 179.6 330.39 179.6 358.27C179.6 385.06 184.4 410.48 194 434.53C204.13 458.58 218 479.63 235.6 497.67C253.2 515.71 273.47 529.92 296.4 540.31C319.87 550.15 344.67 555.07 370.8 555.07C390.53 555.07 408.93 552.06 426 546.05C443.07 540.04 458.27 531.84 471.6 521.45C484.93 510.52 495.07 497.94 502 483.73C509.47 469.52 513.2 454.21 513.2 437.81V389H238.5C238.5 389 352.5 276.5 463.5 276.5C574.5 276.5 682 389 682 389C682.667 397 683 404 683 410C683 456 675 498 659 536C643 573.333 620.333 605.667 591 633C562.333 660.333 528.667 681.667 490 697C452 711.667 410.667 719 366 719Z';
const gSvg = cls => `<svg class="${cls}" viewBox="0 0 683 719" aria-hidden="true"><path fill="currentColor" d="${G_PATH}"/></svg>`;
const esriUrl = part => `${ESRI}World_${isDark() ? 'Dark' : 'Light'}_Gray_${part}/MapServer/tile/{z}/{y}/{x}`;
const baseTiles = L.tileLayer(esriUrl('Base'), {
  maxZoom: 17, maxNativeZoom: 16, attribution: 'Fond &copy; Esri, HERE, Garmin, &copy; contributeurs OpenStreetMap',
}).addTo(map);
map.createPane('labels').style.cssText = 'z-index: 450; pointer-events: none'; // noms au-dessus des lignes, sans bloquer les clics
const labelTiles = L.tileLayer(esriUrl('Reference'), { maxZoom: 17, maxNativeZoom: 16, pane: 'labels' }).addTo(map);
// couleur de fond des marqueurs et du liseré des trajets : celle du fond de carte
const mapGround = () => (isDark() ? '#171412' : '#FFFFFF');
function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem('tf.theme', theme); } catch {}
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#FFFFFF' : '#171412');
  baseTiles.setUrl(esriUrl('Base')); labelTiles.setUrl(esriUrl('Reference'));
}
const layers = {
  // tracés masqués sur la vue d'ensemble (case « Lignes » du sélecteur) ; une ligne ouverte a toujours le sien
  lines: L.layerGroup(),
  highlight: L.layerGroup().addTo(map),
  stations: L.layerGroup().addTo(map),
  mobility: L.layerGroup().addTo(map),
  vehicles: L.layerGroup().addTo(map),
};
new ResizeObserver(() => map.invalidateSize()).observe(document.getElementById('map'));

// ---------- volet mobile : trois positions (réduit, normal, plein écran) ----------
// - réduit : seulement la poignée et les onglets, la carte prend le reste de l'écran (glisser vers le bas) ;
// - normal : moitié carte, moitié volet ;
// - plein écran : à la saisie dans un champ d'itinéraire ou dans la recherche d'arrêt, pour voir les suggestions
//   au-dessus du clavier (ou en glissant vers le haut).
// Changer d'onglet, ouvrir une fiche ou choisir un itinéraire ramène à la position normale.
const sheetApp = $('.app'), sheetPanel = $('#panel'), sheetHandle = $('#sheet-handle');
const isMobile = matchMedia('(max-width: 760px)');
const sheetMode = () => sheetApp.classList.contains('sheet-collapsed') ? 'collapsed' : sheetApp.classList.contains('sheet-full') ? 'full' : 'half';
function setSheet(mode) {
  if (sheetMode() === mode) { sheetPanel.style.transform = ''; return; }
  const before = sheetPanel.getBoundingClientRect().top;   // inclut le décalage du glissement en cours
  sheetApp.classList.toggle('sheet-collapsed', mode === 'collapsed');
  sheetApp.classList.toggle('sheet-full', mode === 'full');
  if (mode === 'collapsed') sheetApp.style.setProperty('--peek', `${sheetPanel.offsetHeight}px`);
  sheetHandle.setAttribute('aria-expanded', String(mode !== 'collapsed'));
  sheetHandle.setAttribute('aria-label', mode === 'collapsed' ? 'Afficher le volet' : 'Réduire le volet pour agrandir la carte');
  map.invalidateSize();   // tout de suite : un recadrage qui suit (fitBounds) doit voir la bonne taille
  // animation : le volet repart de là où il était
  const after = sheetPanel.getBoundingClientRect().top;
  sheetPanel.classList.add('dragging');
  sheetPanel.style.transform = `translateY(${before - after}px)`;
  sheetPanel.getBoundingClientRect();
  sheetPanel.classList.remove('dragging');
  sheetPanel.style.transform = '';
}
const expandSheet = () => setSheet('half');
// champs de saisie : volet en plein écran au focus (mobile seulement)
const SHEET_FULL_FIELDS = '#route-from, #route-to, #stop-search';
sheetPanel.addEventListener('focusin', e => { if (isMobile.matches && e.target.matches(SHEET_FULL_FIELDS)) setSheet('full'); });

let sheetDrag = null, sheetSkipClick = false;
sheetHandle.addEventListener('pointerdown', e => {
  if (!isMobile.matches || e.button > 0) return;
  sheetDrag = { y: e.clientY, t: e.timeStamp, dy: 0, top: sheetPanel.getBoundingClientRect().top };
  sheetHandle.setPointerCapture(e.pointerId);
  sheetPanel.classList.add('dragging');
});
sheetHandle.addEventListener('pointermove', e => {
  if (!sheetDrag) return;
  const raw = e.clientY - sheetDrag.y, mode = sheetMode();
  // plein écran : vers le bas seulement ; normal : dans les deux sens, jusqu'en haut de l'écran ;
  // réduit : vers le haut, freiné (le volet est court)
  sheetDrag.dy = mode === 'full' ? Math.max(0, raw)
    : mode === 'half' ? Math.max(-(sheetDrag.top - 10), raw)
    : -Math.min(80, Math.sqrt(Math.max(0, -raw)) * 6);
  sheetPanel.style.transform = `translateY(${sheetDrag.dy}px)`;
});
function endSheetDrag(e) {
  if (!sheetDrag) return;
  const { dy, t } = sheetDrag, speed = dy / Math.max(1, e.timeStamp - t);   // px/ms, > 0 vers le bas
  sheetDrag = null;
  sheetPanel.classList.remove('dragging');
  if (Math.abs(dy) < 6) { sheetPanel.style.transform = ''; return; }   // simple appui : géré par « click »
  sheetSkipClick = true;
  const down = dy > 80 || speed > 0.5, up = dy < -80 || speed < -0.5;
  const mode = sheetMode();
  if (mode === 'full') setSheet(down ? 'half' : 'full');
  else if (mode === 'half') setSheet(down ? 'collapsed' : up ? 'full' : 'half');
  else setSheet(dy < -20 || speed < -0.3 ? 'half' : 'collapsed');
}
sheetHandle.addEventListener('pointerup', endSheetDrag);
sheetHandle.addEventListener('pointercancel', endSheetDrag);
// toucher la poignée : réduit ⇄ normal, plein écran → normal
sheetHandle.addEventListener('click', () => {
  if (sheetSkipClick) { sheetSkipClick = false; return; }
  setSheet(sheetMode() === 'half' ? 'collapsed' : 'half');
});
// cercles des arrêts masqués en dessous du zoom de départ (12), quand on voit toute la région.
// Simple classe CSS, pour ne pas toucher au sélecteur de calques ni au mode « ligne sélectionnée ».
const STOPS_MIN_ZOOM = 12;   // sans les tracés, les arrêts restent visibles dès le zoom de départ
const syncStopDots = () => map.getContainer().classList.toggle('hide-stops', map.getZoom() < STOPS_MIN_ZOOM);
map.on('zoomend', syncStopDots);
syncStopDots();
// pastilles « vélos / autos disponibles » sur les pictos : seulement de près, pour ne pas charger la carte
const MOBILITY_COUNT_ZOOM = 15;
const syncMobilityCounts = () => map.getContainer().classList.toggle('show-mobility-counts', map.getZoom() >= MOBILITY_COUNT_ZOOM);
map.on('zoomend', syncMobilityCounts);
syncMobilityCounts();
const layerControl = L.control.layers(null, { 'Lignes': layers.lines, 'Arrêts': layers.stations, 'Vélos & autos': layers.mobility }, { collapsed: true }).addTo(map);

function drawNetwork() {
  const { lines, stations } = state.network;
  // les lignes de l'agglo d'abord, les transfrontalières par-dessus
  for (const l of [...lines].reverse()) {
    // tracé OSM (multi-segments) du premier sens ; repli arrêt-à-arrêt intégré au build
    const style = {
      transfrontaliere: { weight: 5, opacity: .8 },
      agglo: { weight: 3, opacity: .75 },
      departementales: { weight: 3, opacity: .75, dashArray: '10 4' }, // cars Fluo : tirets longs
      correspondance: { weight: 3, opacity: .7, dashArray: '6 6' }, // trams suisses : en pointillé
      'trains-de': { weight: 4, opacity: .7, dashArray: '1 7', lineCap: 'round' }, // trains DE : pointillé fin
    }[l.category];
    L.polyline(l.shapes[0], { color: `#${l.color}`, ...style })
      .on('click', () => openLine(l.id))
      .bindTooltip(`Ligne ${l.label}`, { sticky: true })
      .addTo(layers.lines);
  }
  for (const s of stations.filter(s => s.lines.length)) { // arrêts sans desserte régulière (déviations) : pas sur la carte
    L.circleMarker([s.lat, s.lon], { radius: 4, color: '#171412', weight: 1.5, fillColor: '#F2ECE6', fillOpacity: 1, className: 'stop-dot' })
      .bindTooltip(`${esc(s.name)}${s.commune ? `<br><small>${esc(s.commune)}</small>` : ''}`)
      .on('click', () => openStation(s.id))
      .addTo(layers.stations);
  }
}

// ---------- onglets ----------
function showTab(tab) {
  expandSheet();
  state.activeTab = tab;
  closeDetail();
  // calques de l'onglet AVANT son rendu : l'itinéraire affiché par renderRoute masque les calques (focusLine)
  // et doit mémoriser ceux choisis par l'usager, pas ceux de l'onglet Lignes qu'on quitte
  applyMapMode(tab);
  for (const b of document.querySelectorAll('.tabs button')) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  for (const v of ['lines', 'route', 'mobility', 'settings']) $(`#view-${v}`).hidden = v !== tab;
  if (tab === 'mobility') renderMobility();
  if (tab === 'settings') renderSettings();
  if (tab === 'route') renderRoute();
}
// Carte selon l'onglet :
// - Itinéraire (et Réglages) : les calques choisis par l'utilisateur, sélecteur visible ; Itinéraire recentre sur le point bleu
// - Lignes : tracés + arrêts, vue d'ensemble, sans vélos/autos ni sélecteur
// - Vélos & autos : seulement les stations vélos/autos, sans bus, arrêts ni sélecteur
const MODE_LAYERS = () => [layers.lines, layers.stations, layers.mobility, layers.vehicles, flexLayer];
let userLayers = null;   // choix du sélecteur, mémorisés quand on quitte Itinéraire / Réglages
function applyMapMode(tab) {
  const moved = state.mapMode !== tab;   // recadrage seulement en changeant d'onglet, pas au retour d'une fiche
  state.mapMode = tab;
  const free = tab === 'route' || tab === 'settings';
  if (free) {
    if (userLayers) { for (const g of MODE_LAYERS()) userLayers.has(g) ? map.addLayer(g) : map.removeLayer(g); userLayers = null; }
    if (moved && tab === 'route' && state.user) map.setView([state.user.lat, state.user.lon], Math.max(map.getZoom(), 16));
  } else {
    if (!userLayers) userLayers = new Set(MODE_LAYERS().filter(g => map.hasLayer(g)));
    const show = tab === 'lines' ? [layers.lines, layers.stations, layers.vehicles] : [layers.mobility];
    for (const g of MODE_LAYERS()) show.includes(g) ? map.addLayer(g) : map.removeLayer(g);
    if (moved && tab === 'lines') map.setView([47.595, 7.54], 12);
  }
  layerControl.getContainer().style.display = free ? '' : 'none';
}
document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => showTab(b.dataset.tab)));

// Ordre des lignes, partout (liste, arrêts, correspondances) : bus, cars Fluo, trams, trains ;
// dans « Bus », 60x se range à la place de x (1, 2, 603, 604, 5, 6, 608, 9…15, puis 220) ; TER en tête des trains
const LINE_KINDS = ['bus', 'car', 'tram', 'train'];
const kind = l => (l.mode === 'train' ? 'train' : l.mode === 'tram' ? 'tram' : l.category === 'departementales' ? 'car' : 'bus');
const num = l => { const t = String(l.label ?? l.code), m = /^60(\d)$/.exec(t); return m ? +m[1] + .5 : +(t.match(/\d+/)?.[0] ?? 999); };
const rank = l => (kind(l) === 'train' ? (l.label === 'TER' ? -1 : state.network.lines.indexOf(l)) : num(l));
const byLineOrder = (a, b) => LINE_KINDS.indexOf(kind(a)) - LINE_KINDS.indexOf(kind(b)) || rank(a) - rank(b);
const sortLineIds = ids => ids.map(id => state.lineById.get(id)).filter(Boolean).sort(byLineOrder);

function renderLines() {
  const { lines, stations } = state.network;
  const group = (k, title) => `
    <h2>${title}</h2>
    <ul class="list">${lines.filter(l => kind(l) === k).sort(byLineOrder).map(l => `
      <li><button class="row" data-line="${esc(l.id)}">${badge(l)}
        <span class="txt"><span class="title">${esc(l.name)}</span></span>
      </button></li>`).join('')}
    </ul>`;
  $('#view-lines').innerHTML = `
    <input class="search" id="stop-search" type="search" placeholder="Rechercher un arrêt…" autocomplete="off">
    <ul class="list" id="stop-results"></ul>
    ${group('bus', 'Bus')}
    ${group('car', 'Cars Fluo')}
    ${group('tram', 'Trams')}
    ${group('train', 'Trains')}
    ${state.flex ? `<h2>À la demande</h2>
    <ul class="list"><li><button class="row" data-flex>${badge(FLEX_BADGE)}
      <span class="txt"><span class="title">${esc(state.flex.name)}</span>
      <span class="sub">${esc(state.flex.tagline)}</span></span></button></li></ul>` : ''}`;
  $('#view-lines').addEventListener('click', e => {
    const l = e.target.closest('[data-line]'); if (l) openLine(l.dataset.line);
    if (e.target.closest('[data-flex]')) openFlex();
    const s = e.target.closest('[data-station]'); if (s) openStation(s.dataset.station);
  });
  $('#stop-search').addEventListener('input', e => {
    const q = e.target.value.trim().toLowerCase();
    const fold = t => (t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const words = fold(q).split(/\s+/).filter(Boolean);
    // « centre michelbach » trouve « Centre » à Michelbach-le-Haut : chaque mot doit être dans le nom ou la commune
    const res = q.length < 2 ? [] : stations.filter(s => s.lines.length && words.every(w => fold(`${s.name} ${s.commune}`).includes(w))).slice(0, 12);
    $('#stop-results').innerHTML = res.map(s => `
      <li><button class="row" data-station="${esc(s.id)}">
        <span class="txt"><span class="title">${esc(s.name)} ${flag(s.country)}</span>
        <span class="sub">${esc(s.commune ?? '')} · ${sortLineIds(s.lines).map(l => l.label).join(' · ')}</span></span>
      </button></li>`).join('');
  });
}

// prix recalculés avec les nouveaux abonnements si des itinéraires sont déjà affichés
const refreshRoutePrices = () => { if (state.route?.data) search(); };

// ---------- réglages : abonnements de l'usager (mémorisés dans le navigateur) + crédits ----------
function renderSettings() {
  const mine = loadPasses().filter(passById);
  const options = PASSES.map(g => {
    const free = g.items.filter(p => !mine.includes(p.id));
    return free.length ? `<optgroup label="${esc(g.group)}">${free.map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</optgroup>` : '';
  }).join('');
  $('#view-settings').innerHTML = `
    <h2>Mes abonnements</h2>
    <p class="meta">Indiquez vos abonnements : les prix des trajets en tiennent compte.</p>
    ${mine.length ? `<ul class="list pass-list">${mine.map(id => { const p = passById(id); return `
      <li class="pass"><span class="txt"><span class="title">${esc(p.name)}</span><span class="sub">${esc(p.sub)}</span></span>
        <button class="pass-remove" data-remove="${esc(id)}" aria-label="Retirer ${esc(p.name)}" title="Retirer">×</button></li>`; }).join('')}</ul>`
      : ''}
    ${options ? `<form class="pass-add">
      <select class="search" aria-label="Abonnement à ajouter"><option value="">Choisir un abonnement…</option>${options}</select>
      <button type="submit" class="pass-add-btn" disabled>Ajouter</button></form>` : ''}
    <h2>Affichage</h2>
    <label class="theme-switch"><span><span class="title">Mode sombre</span><span class="sub">Carte et interface sombres</span></span>
      <input type="checkbox" role="switch" class="switch" id="theme-toggle" ${isDark() ? 'checked' : ''}></label>
    <h2>Crédits</h2>
    <ul class="credits-list">${state.network.sources.map(s => `<li>${esc(s)}</li>`).join('')}</ul>`;
  const v = $('#view-settings');
  v.querySelector('#theme-toggle').addEventListener('change', e => setTheme(e.target.checked ? 'dark' : 'light'));
  v.querySelectorAll('[data-remove]').forEach(b => b.addEventListener('click', () => {
    savePasses(loadPasses().filter(id => id !== b.dataset.remove)); renderSettings(); refreshRoutePrices();
  }));
  const form = v.querySelector('.pass-add');
  if (form) {
    const sel = form.querySelector('select'), btn = form.querySelector('button');
    sel.addEventListener('change', () => { btn.disabled = !sel.value; });
    form.addEventListener('submit', e => {
      e.preventDefault();
      if (!sel.value) return;
      savePasses([...loadPasses(), sel.value]); renderSettings(); refreshRoutePrices();
    });
  }
}

// ---------- détails ----------
// back : { label, go } pour revenir à la fiche d'où l'on vient (arrêt, itinéraire) ; sinon retour à l'onglet
// flèche retour dessinée (le caractère « ← » sort trop fin avec certaines polices, sur Android notamment)
const BACK_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5M11 6l-6 6 6 6"/></svg>';
function openDetail(html, back = null) {
  expandSheet();   // avant les recadrages de la carte (fitBounds) qui suivent
  clearInterval(state.refreshTimer);
  for (const v of ['lines', 'route', 'mobility', 'settings']) $(`#view-${v}`).hidden = true;
  const d = $('#view-detail');
  d.hidden = false;
  d.innerHTML = `<button class="back" id="back" aria-label="Retour${back?.label ? ` : ${esc(back.label)}` : ''}" title="Retour${back?.label ? ` : ${esc(back.label)}` : ''}">${BACK_ICON}</button>${html}`;
  d.scrollTop = 0;
  $('#back').addEventListener('click', () => (back ? back.go() : showTab(state.activeTab)));
  return d;
}
// Ligne sélectionnée : on masque le reste de la carte (lignes, arrêts, vélos et autos), puis on le rétablit
// tel que l'utilisateur l'avait laissé (cases du sélecteur de calques).
function focusLine(on) {
  if (on && !state.hiddenLayers) {
    state.hiddenLayers = [layers.lines, layers.stations, layers.mobility].filter(g => map.hasLayer(g));
    state.hiddenLayers.forEach(g => map.removeLayer(g));
  } else if (!on && state.hiddenLayers) {
    state.hiddenLayers.forEach(g => map.addLayer(g));
    state.hiddenLayers = null;
  }
}
function closeDetail() {
  clearInterval(state.refreshTimer);
  setVehicleFocus(null);
  layers.highlight.clearLayers();
  focusLine(false);
  $('#view-detail').hidden = true;
}

function openLine(id, dirIdx = 0, { keepView = false, back = null } = {}) {
  const l = state.lineById.get(id);
  const { stations } = state.network;
  const dir = l.directions[dirIdx];
  const d = openDetail(`
    <h3>${badge(l)} ${esc(l.name)}</h3>
    <p class="meta">${esc(l.operator)} · ${({ tram: 'Tram', train: 'Train', bus: 'Bus' })[l.mode] ?? 'Bus'}${l.realtime ? ' · temps réel' : ' · horaires théoriques'}</p>
    ${l.note ? `<div class="note">${esc(l.note)}</div>` : ''}
    <div class="dir-switch">${l.directions.map((d, i) => `<button data-dir="${i}" aria-pressed="${i === dirIdx}">→ ${esc(l.dirLabels?.[i] ?? stations[d.at(-1)].name)}</button>`).join('')}</div>
    <ol class="stops" style="--c:#${l.color}">${dir.map((i, k) => {
      // commune affichée seulement quand elle change (séparateur avec le nom, et le pays)
      const s = stations[i], prev = k ? stations[dir[k - 1]] : null;
      const sep = s.commune && s.commune !== prev?.commune
        ? `<li class="commune-sep" aria-hidden="true"><span>${esc(s.commune)}</span> ${flag(s.country)}</li>` : '';
      return `${sep}
      <li data-station-id="${esc(s.id)}"><button data-station="${esc(s.id)}" aria-label="${esc(s.name)}${s.commune ? `, ${esc(s.commune)}` : ''}">${esc(s.name)}
        <span class="transfers">${sortLineIds(s.lines.filter(x => x !== id)).map(miniBadge).join('')}</span></button></li>`;
    }).join('')}
    </ol>`, back);
  d.querySelectorAll('[data-dir]').forEach(b => b.addEventListener('click', () => openLine(id, +b.dataset.dir, { back })));
  // un arrêt ouvert depuis la ligne revient à la ligne (dans le même sens, avec son propre retour)
  const toLine = { label: `Ligne ${l.label ?? l.code}`, go: () => openLine(id, dirIdx, { back }) };
  d.querySelectorAll('[data-station]').forEach(b => b.addEventListener('click', () => openStation(b.dataset.station, { back: toLine })));
  layers.highlight.clearLayers();
  focusLine(true);
  setVehicleFocus({ type: 'line', id });   // les véhicules de cette ligne apparaissent sur la carte
  const shape = L.polyline(l.shapes[dirIdx] ?? l.shapes[0], { color: `#${l.color}`, weight: 8, opacity: 1 }).addTo(layers.highlight);
  // arrêts dessinés à la position du quai de cette ligne (la station fusionnée peut être à 100–200 m)
  dir.forEach((i, k) => L.circleMarker(l.stopPos?.[dirIdx]?.[k] ?? [stations[i].lat, stations[i].lon], { radius: 5, color: `#${l.color}`, weight: 3, fillColor: mapGround(), fillOpacity: 1 })
    .bindTooltip(esc(stations[i].name)).on('click', () => openStation(stations[i].id, { back: toLine })).addTo(layers.highlight));
  if (!keepView) map.fitBounds(shape.getBounds(), { padding: [30, 30] });
}

async function openStation(id, { back = null } = {}) {
  const s = state.stationById.get(String(id));
  const d = openDetail(`
    <h3>${esc(s.name)} ${flag(s.country)}</h3>
    ${s.commune ? `<p class="meta">${esc(s.commune)}</p>` : ''}
    <p class="meta">${sortLineIds(s.lines).map(badge).join(' ')}</p>
    <p class="route-shortcuts"><button data-route="from">Partir d’ici</button><button data-route="to">Y aller</button></p>
    <h2>Prochains départs</h2>
    <div id="deps"><p class="empty">Chargement…</p></div>
    ${s.chBoard ? `<h2>${esc(s.chBoard.label)}</h2><div id="chdeps"><p class="empty">Chargement…</p></div>` : ''}`, back);
  // une ligne ouverte depuis cet arrêt revient ici
  const toStation = { label: s.name, go: () => openStation(s.id, { back }) };
  d.querySelectorAll('[data-route]').forEach(b => b.addEventListener('click', () => routeFromStation(s, b.dataset.route)));
  d.querySelectorAll('.meta .badge').forEach((b, i) => { b.style.cursor = 'pointer'; b.addEventListener('click', () => openLine(sortLineIds(s.lines)[i].id, 0, { back: toStation })); });
  layers.highlight.clearLayers();
  focusLine(false);
  setVehicleFocus({ type: 'station', id: String(s.id) });   // les véhicules attendus à cet arrêt
  L.circleMarker([s.lat, s.lon], { radius: 9, color: getComputedStyle(document.documentElement).getPropertyValue('--accent-text').trim(), weight: 3, fillOpacity: .2 }).addTo(layers.highlight);
  map.setView([s.lat, s.lon], Math.max(map.getZoom(), 15));

  // Clic sur un départ : même fiche de ligne qu'avec les badges ci-dessus, mais dans le sens du départ,
  // et sans changer le cadrage de la carte
  d.querySelector('#deps').addEventListener('click', e => {
    if (e.target.closest('[data-flex]')) return openFlex();
    const row = e.target.closest('.dep[data-key]');
    if (!row) return;
    const [lineId, dir] = row.dataset.key.split('|');
    openLine(lineId, +dir, { keepView: true, back: toStation });
  });
  d.querySelector('#deps').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.target.closest('.dep[data-key]')?.click(); } });

  const load = async () => {
    try {
      const r = await fetch(`/api/departures?station=${encodeURIComponent(s.id)}`).then(r => r.json());
      if ($('#deps')) $('#deps').innerHTML = (!r.departures.length ? '<p class="empty">Aucun départ prévu cette semaine.</p>'
        : r.departures.map(depRow).join(''))
        + ((r.later || !r.departures.length) ? flexHint(s) : '')
        + (r.realtimeOk ? '' : '<p class="note">Temps réel Distribus indisponible : horaires théoriques.</p>');
    } catch { $('#deps') && ($('#deps').innerHTML = '<p class="empty">Impossible de charger les départs.</p>'); }
    if (s.chBoard) {
      try {
        const r = await fetch(`/api/ch-board?id=${encodeURIComponent(s.chBoard.id)}`).then(r => r.json());
        $('#chdeps') && ($('#chdeps').innerHTML = (r.departures ?? []).slice(0, 8).map(x => `
          <div class="dep"><span class="badge" style="background:var(--line-hi);color:var(--ink)">${esc(x.line)}</span>
          <span class="to">${esc(x.to)}${x.platform ? ` · voie ${esc(x.platform)}` : ''}</span>
          <span class="when ${x.delayMin > 0 ? 'late' : ''}">${timeFmt.format(new Date(x.scheduled))}${x.delayMin > 0 ? `<small>Retard ${x.delayMin} min</small>` : ''}</span></div>`).join('')
          + `<p class="meta">${esc(r.attribution ?? '')}</p>`);
      } catch { $('#chdeps') && ($('#chdeps').innerHTML = '<p class="empty">Tableau indisponible.</p>'); }
    }
  };
  await load();
  state.refreshTimer = setInterval(load, 30_000);
}

// « demain », « lun. »… devant l'heure quand le départ n'est pas aujourd'hui
const dayFmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', timeZone: 'Europe/Paris' });
const ymdFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' });
function dayLabel(d) {
  const day = ymdFmt.format(d), today = ymdFmt.format(new Date());
  if (day === today) return '';
  if (day === ymdFmt.format(new Date(Date.now() + 86400_000))) return 'demain ';
  return dayFmt.format(d) + ' ';
}

function depRow(x) {
  const sched = new Date(x.scheduled);
  const exp = x.expected ? new Date(x.expected) : sched;
  const mins = Math.round((exp - Date.now()) / 60000);
  const rel = mins <= 0 ? 'à l’instant' : mins < 60 ? `${mins} min` : dayLabel(exp) + timeFmt.format(exp);
  let sub = x.realtime ? (x.delayMin > 0 ? `Retard ${x.delayMin} min` : 'à l’heure') : '';
  if (x.cancelled) sub = 'supprimé';
  const cls = x.cancelled ? '' : x.delayMin > 0 ? 'late' : x.realtime ? 'rt' : '';
  return `<div class="dep ${x.cancelled ? 'cancelled' : ''}" data-key="${esc(x.lineId)}|${x.dir ?? 0}" role="button" tabindex="0" title="Voir la ligne dans ce sens">${badge(x)}
    <span class="to">${esc(x.headsign)}</span>
    <span class="when ${cls}" title="${timeFmt.format(sched)} prévu">${rel}<small>${sub}</small></span></div>`;
}

// ---------- mobilités ----------
let mobilityData = null;
async function loadMobility() {
  try { mobilityData = await fetch('/api/mobility').then(r => r.json()); }
  catch { mobilityData = { stations: [], freeVehicles: [], errors: [{ provider: 'réseau', message: 'injoignable' }] }; }
  layers.mobility.clearLayers();
  for (const s of mobilityData.stations) {
    const icon = L.divIcon({ className: '', html: mobilityPin(s), iconSize: [28, 28], iconAnchor: [14, 14] });
    L.marker([s.lat, s.lon], { icon, title: s.name })
      .bindPopup(`<strong>${esc(s.providerLabel)}</strong><br>${esc(cleanName(s.name))}<br>${s.available ?? '?'} ${s.kind === 'car' ? 'voiture(s)' : 'vélo(s)'} disponible(s)`)
      .addTo(layers.mobility);
  }
  for (const v of mobilityData.freeVehicles) {
    L.circleMarker([v.lat, v.lon], { radius: 4, color: '#0f766e', fillOpacity: .8 }).bindTooltip(`${v.providerLabel} (flotte libre)`).addTo(layers.mobility);
  }
  if (state.activeTab === 'mobility' && $('#view-detail').hidden) renderMobility();
}
// Pictos des vélos et autos : cercle à la couleur du service, vélo ou auto en blanc
// Le nombre de véhicules libres s'affiche en pastille quand on zoome de près (MOBILITY_COUNT_ZOOM)
const PROVIDER_COLORS = { velospot: '#A3238E', 'velo-fluo': '#0069B4', citiz: '#00A99D' };
const PICTOS = {
  bike: `<circle cx="8.6" cy="16.4" r="3.4"/><circle cx="19.4" cy="16.4" r="3.4"/>
    <path d="M8.6 16.4l3.4-5.8h5.7l1.7 5.8M12 10.6l2.7 5.8H8.6M17.7 10.6l-.7-2h2M11 8.6h2.4"/>`,
  car: `<path d="M7 17.5v-3.2l1.8-4.1c.3-.7.9-1.1 1.6-1.1h7.2c.7 0 1.3.4 1.6 1.1l1.8 4.1v3.2z"/>
    <path d="M7.8 14.3h12.4"/><circle cx="10.2" cy="19" r="1.4"/><circle cx="17.8" cy="19" r="1.4"/>`,
};
function mobilityPin(s) {
  const color = PROVIDER_COLORS[s.provider] ?? (s.kind === 'car' ? '#7c3aed' : '#0f766e');
  return `<div class="mobility-pin"><svg viewBox="0 0 28 28" width="28" height="28" aria-hidden="true">
    <circle cx="14" cy="14" r="13" fill="${color}" stroke="#fff" stroke-width="2"/>
    <g fill="none" stroke="#fff" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round">${PICTOS[s.kind] ?? PICTOS.bike}</g>
  </svg><span class="mobility-count" style="color:${color};border-color:${color}">${s.available ?? '?'}</span></div>`;
}
const cleanName = n => n.replace(/\s+-\s+Basel$/, '');

function renderMobility() {
  const el = $('#view-mobility');
  if (!mobilityData) { el.innerHTML = '<p class="empty">Chargement…</p>'; return; }
  const byProv = Map.groupBy(mobilityData.stations, s => s.providerLabel);
  el.innerHTML = [...byProv].map(([label, list]) => `
    <h2>${esc(label)}</h2>
    <p class="meta">${esc(list[0].note ?? '')}</p>
    <ul class="list">${list.map(s => `
      <li><button class="row" data-lat="${s.lat}" data-lon="${s.lon}">
        <span class="mob-pin ${s.kind} ${s.provider}">${s.available ?? '?'}</span>
        <span class="txt"><span class="title">${esc(cleanName(s.name))} ${flag(s.country)}</span>
        <span class="sub">${s.available ?? '?'} ${s.kind === 'car' ? 'voiture(s)' : 'vélo(s)'} disponible(s)</span></span>
      </button></li>`).join('')}</ul>`).join('')
    + (mobilityData.freeVehicles.length ? `<p class="meta">+ ${mobilityData.freeVehicles.length} vélo(s) Velospot en flotte libre côté France/Allemagne (sur la carte).</p>` : '')
    + (mobilityData.errors.length ? `<div class="note">Indisponible : ${mobilityData.errors.map(e => esc(e.provider)).join(', ')}</div>` : '')
    + `<p class="meta">Mis à jour à ${timeFmt.format(new Date(mobilityData.updatedAt))}</p>`;
  el.querySelectorAll('[data-lat]').forEach(b => b.addEventListener('click', () => map.setView([+b.dataset.lat, +b.dataset.lon], 17)));
}

// ---------- véhicules en mouvement ----------
// Le serveur envoie, pour chaque véhicule, son trajet des prochaines minutes ([lat, lon, heure]) ;
// la carte le fait avancer toute seule entre deux appels.
// Pas de véhicules sur la vue d'ensemble : seulement ceux de la ligne ou de l'arrêt ouvert.
// Sans temps réel, la position est estimée d'après les horaires ; l'encart de la carte dit lequel des deux on voit.
const vehicles = new Map();   // id → { data, marker }
let clockOffset = 0;          // écart entre l'horloge du serveur et celle de l'appareil (s)
const STATION_HORIZON = 30 * 60;   // à un arrêt : véhicules attendus dans les 30 prochaines minutes
state.vehicleFocus = null;

const vehiclePanel = L.control({ position: 'bottomleft' });
vehiclePanel.onAdd = () => {
  const el = L.DomUtil.create('div', 'vehicle-panel');
  el.hidden = true;
  el.innerHTML = `<div class="vehicle-status"><span class="vehicle-dot"></span><span class="vehicle-count"></span></div>`;
  L.DomEvent.disableClickPropagation(el);
  return el;
};
vehiclePanel.addTo(map);

function setVehicleFocus(focus) {
  state.vehicleFocus = focus;
  // les véhicules ne sont chargés que pour une ligne ou un arrêt ouvert : on rattrape tout de suite si les données ont vieilli
  if (focus && Date.now() - vehiclesLoadedAt > 25_000) loadVehicles();
  moveVehicles();
}
// Heure d'arrivée du véhicule à l'arrêt ouvert, ou null s'il n'y passe pas bientôt
function arrivalAtFocus(v, now) {
  const f = state.vehicleFocus;
  if (f?.type !== 'station') return null;
  const hit = v.rest.find(([id, , t]) => id === f.id && t >= now - 30);
  return hit && hit[2] <= now + STATION_HORIZON ? hit[2] : null;
}
const inFocus = (v, now) => state.vehicleFocus?.type === 'line' ? v.lineId === state.vehicleFocus.id : arrivalAtFocus(v, now) !== null;

// Pictos des véhicules : cercle à la couleur de la ligne, picto dans sa couleur de texte (comme les badges)
const VEHICLE_PICTOS = {
  bus: `<rect x="8" y="7" width="12" height="13" rx="2"/><path d="M8 13h12M8 10h12"/><circle cx="11" cy="17" r=".6"/><circle cx="17" cy="17" r=".6"/><path d="M10 20v1.5M18 20v1.5"/>`,
  tram: `<rect x="9" y="8" width="10" height="12" rx="2.5"/><path d="M9 13.5h10M12 8l-1-2h6l-1 2"/><circle cx="12" cy="17" r=".6"/><circle cx="16" cy="17" r=".6"/><path d="M10.5 20l-1.5 2M17.5 20l1.5 2"/>`,
  train: `<path d="M9 18V10a3 3 0 0 1 3-3h4a3 3 0 0 1 3 3v8z"/><path d="M9 13h10"/><circle cx="12" cy="16" r=".6"/><circle cx="16" cy="16" r=".6"/><path d="M11 18l-2 3M17 18l2 3"/>`,
};
function vehiclePicto(v, size = 28) {
  return `<span class="veh-picto ${v.realtime ? 'rt' : ''}" style="--c:#${v.color}"><svg viewBox="0 0 28 28" width="${size}" height="${size}" aria-hidden="true">
    <circle cx="14" cy="14" r="13" fill="#${v.color}" stroke="#fff" stroke-width="2"/>
    <g fill="none" stroke="#${v.textColor || 'fff'}" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round">${VEHICLE_PICTOS[v.mode] ?? VEHICLE_PICTOS.bus}</g>
  </svg></span>`;
}
function vehicleIcon(v) {
  return L.divIcon({
    className: '', iconSize: [28, 28], iconAnchor: [14, 14],
    html: `<div class="veh ${v.mode} ${v.realtime ? 'rt' : ''}" style="--c:#${v.color}"><span class="veh-arrow"></span>${vehiclePicto(v)}</div>`,
  });
}
function vehicleTooltip(v, now) {
  const next = v.rest.filter(([, , t]) => t > now);
  const status = v.gps ? 'position GPS' : v.realtime ? (v.delayMin > 0 ? `temps réel · +${v.delayMin} min` : 'temps réel · à l’heure') : 'position estimée d’après les horaires';
  const arrival = arrivalAtFocus(v, now);
  const station = arrival !== null && state.stationById.get(state.vehicleFocus.id);
  const mins = arrival !== null ? Math.max(0, Math.round((arrival - now) / 60)) : null;
  return `${badge(v)} → <strong>${esc(v.headsign)}</strong>`
    + (station ? `<br>À ${esc(station.name)} ${mins === 0 ? 'à l’instant' : `dans ${mins} min`}`
      : next.length ? `<br>Prochain arrêt : ${esc(next[0][1])} · ${timeFmt.format(new Date(next[0][2] * 1000))}` : '')
    + `<br><small>${status}</small>`;
}

// Position et cap à l'instant t le long du trajet
function positionAt(path, t) {
  if (t <= path[0][2] || path.length === 1) return { ll: [path[0][0], path[0][1]], from: path[0], to: path[1] ?? path[0] };
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    if (t <= b[2]) {
      const f = b[2] > a[2] ? (t - a[2]) / (b[2] - a[2]) : 1;
      return { ll: [a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1])], from: a, to: b };
    }
  }
  const z = path.at(-1);
  return { ll: [z[0], z[1]], from: path.at(-2), to: z, done: true };
}
const bearing = (a, b) => (Math.atan2((b[1] - a[1]) * Math.cos(a[0] * Math.PI / 180), b[0] - a[0]) * 180 / Math.PI + 360) % 360;

function moveVehicles() {
  const now = Date.now() / 1000 + clockOffset;
  let shown = 0, shownRt = 0;
  for (const [id, { data: v, marker }] of vehicles) {
    const p = positionAt(v.path, now);
    if (p.done) { layers.vehicles.removeLayer(marker); vehicles.delete(id); continue; }
    if (!state.vehicleFocus || !inFocus(v, now)) { layers.vehicles.removeLayer(marker); continue; }
    shown++; if (v.realtime) shownRt++;
    marker.setLatLng(p.ll);
    if (!layers.vehicles.hasLayer(marker)) layers.vehicles.addLayer(marker);
    const arrow = marker.getElement()?.querySelector('.veh-arrow');
    const cap = v.bearing ?? (p.from && p.to && (p.from[0] !== p.to[0] || p.from[1] !== p.to[1]) ? bearing(p.from, p.to) : null);
    if (arrow) { arrow.style.display = cap === null ? 'none' : ''; if (cap !== null) arrow.style.transform = `rotate(${cap}deg)`; }
  }
  drawVehiclesOnStopList(now);
  // encart en bas à gauche : seulement quand une ligne ou un arrêt est ouvert
  const panel = map.getContainer().querySelector('.vehicle-panel');
  if (!panel) return;
  panel.hidden = !state.vehicleFocus;
  const plural = n => (n > 1 ? 's' : '');
  const estimated = shown - shownRt;
  // Temps réel dès qu'au moins un véhicule affiché est suivi ; on précise alors combien restent estimés
  panel.dataset.status = !shown ? 'none' : shownRt ? 'rt' : 'estimated';
  panel.querySelector('.vehicle-count').textContent = shownRt
    ? 'Véhicules en temps réel' + (estimated ? ` · ${estimated} position${plural(estimated)} estimée${plural(estimated)}` : '')
    : shown ? 'Temps réel indisponible, positions estimées'
    : state.vehicleFocus?.type === 'station' ? 'Aucun véhicule attendu dans les 30 min' : 'Aucun véhicule en circulation';
}

// Véhicules sur la liste des arrêts de la ligne ouverte : posés sur le trait de couleur, entre le dernier
// arrêt desservi et le suivant. Flèche dessous = sens de la liste affichée, flèche dessus = sens inverse.
function drawVehiclesOnStopList(now) {
  const list = document.querySelector('#view-detail ol.stops');
  if (!list || state.vehicleFocus?.type !== 'line') return;
  let layer = list.querySelector('.stop-vehicles');
  if (!layer) { layer = document.createElement('div'); layer.className = 'stop-vehicles'; list.prepend(layer); }
  const rows = [...list.querySelectorAll(':scope > li[data-station-id]')]; // sans les séparateurs de commune
  const indexOf = new Map(rows.map((li, i) => [li.dataset.stationId, i]));
  const centre = i => rows[i].offsetTop + rows[i].offsetHeight / 2;
  const seen = new Set();
  for (const [id, { data: v }] of vehicles) {
    if (v.lineId !== state.vehicleFocus.id) continue;
    const next = v.rest.find(([, , t]) => t > now) ?? v.rest.at(-1);
    if (!next) continue;
    // arrêt quitté : le dernier arrêt passé de la liste restante, sinon celui d'avant le trajet
    const passed = v.rest.filter(([, , t]) => t <= now).at(-1);
    const [prevId, prevT] = passed ? [passed[0], passed[2]] : v.prev;
    const a = indexOf.get(prevId), b = indexOf.get(next[0]);
    if (a === undefined || b === undefined || a === b) continue;
    const f = Math.min(1, Math.max(0, (now - prevT) / ((next[2] - prevT) || 1)));
    const y = centre(a) + f * (centre(b) - centre(a));
    const status = v.realtime ? (v.delayMin > 0 ? `+${v.delayMin} min` : 'temps réel') : 'position estimée';
    // un élément par véhicule, réutilisé d'une image à l'autre (l'info-bulle reste stable)
    let el = layer.querySelector(`[data-vehicle="${CSS.escape(id)}"]`);
    if (!el) {
      el = document.createElement('div');
      el.dataset.vehicle = id;
      el.innerHTML = `${vehiclePicto(v, 22)}<span class="stop-vehicle-arrow"></span>`;
      layer.append(el);
    }
    el.className = `stop-vehicle ${b > a ? 'down' : 'up'}`;
    el.style.cssText = `top:${y.toFixed(1)}px;--c:#${v.color}`;
    el.title = `${v.label} → ${v.headsign} · ${status}`;
    seen.add(id);
  }
  for (const el of [...layer.children]) if (!seen.has(el.dataset.vehicle)) el.remove();
}

// Véhicules : seulement quand ils sont affichés (ligne ou arrêt ouvert) et que la page est visible,
// pour ne pas consommer de données (≈ 90 Ko par appel) pour rien.
let vehiclesLoadedAt = 0;
async function loadVehicles() {
  if (!state.vehicleFocus || document.hidden) return;
  vehiclesLoadedAt = Date.now();
  let r;
  try { r = await fetch('/api/vehicles').then(r => r.json()); } catch { vehiclesLoadedAt = 0; return; }
  clockOffset = r.now - Date.now() / 1000;
  const seen = new Set();
  for (const v of r.vehicles) {
    seen.add(v.id);
    const known = vehicles.get(v.id);
    if (known) {
      if (known.data.realtime !== v.realtime || known.data.label !== v.label) known.marker.setIcon(vehicleIcon(v));
      known.data = v;
    } else {
      const marker = L.marker([v.path[0][0], v.path[0][1]], { icon: vehicleIcon(v), keyboard: false, zIndexOffset: 500 })
        .bindTooltip('', { direction: 'top', offset: [0, -12] })
        .on('tooltipopen', () => marker.setTooltipContent(vehicleTooltip(vehicles.get(v.id)?.data ?? v, Date.now() / 1000 + clockOffset)))
        .on('click', () => { const d = vehicles.get(v.id)?.data ?? v; openLine(d.lineId, d.dir ?? 0); });
      vehicles.set(v.id, { data: v, marker });
    }
  }
  for (const [id, { marker }] of vehicles) if (!seen.has(id)) { layers.vehicles.removeLayer(marker); vehicles.delete(id); }
  moveVehicles();
}

// ---------- position de l'usager (« Autour de moi ») ----------
// Pas de bouton : la page demande la position dès l'ouverture, affiche un point bleu et centre la carte dessus.
// Un clic sur le point liste les arrêts les plus proches.
const REGION = L.latLngBounds([47.40, 7.10], [47.85, 7.95]);   // même cadre que la carte
// En développement (localhost), une position hors de la région ou refusée est remplacée par la gare de
// Saint-Louis, pour pouvoir tester depuis n'importe où. Jamais en production.
const IS_DEV = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
const DEV_POSITION = { lat: 47.590486, lon: 7.556284, label: 'Gare de Saint-Louis' };
const NEARBY_RADIUS = 800;   // mètres

const userHalo = L.circle([0, 0], { radius: 1, color: '#1a73e8', weight: 1, opacity: .35, fillColor: '#1a73e8', fillOpacity: .1, interactive: false });
const userDot = L.marker([0, 0], {
  icon: L.divIcon({ className: '', html: '<div class="user-dot"></div>', iconSize: [22, 22], iconAnchor: [11, 11] }),
  keyboard: false, zIndexOffset: 1000,
}).bindTooltip('').on('click', () => openNearby());
state.user = null;
let userCentered = false;

function placeUser(lat, lon, accuracy, simulated = null) {
  state.user = { lat, lon, simulated };
  syncLocate();
  if (state.route && !state.route.from) {
    state.route.from = myPlace();
    const input = $('#route-from');
    if (input && document.activeElement !== input) input.value = state.route.from.name;
    if (state.route.to) search();
  }
  locateControl.getContainer().querySelector('.locate-btn').classList.remove('pending');
  userDot.setLatLng([lat, lon]).setTooltipContent(simulated
    ? `Position simulée : ${esc(simulated)}<br><small>développement : position réelle hors de la zone ou refusée</small>`
    : 'Vous êtes ici<br><small>cliquez pour les arrêts proches</small>');
  userHalo.setLatLng([lat, lon]).setRadius(simulated ? 0 : Math.min(accuracy ?? 0, 2000));
  if (!map.hasLayer(userDot)) { userHalo.addTo(map); userDot.addTo(map); }
  if (!userCentered) { userCentered = true; map.setView([lat, lon], 16); }
}
function onPosition({ coords }) {
  if (REGION.contains([coords.latitude, coords.longitude])) return placeUser(coords.latitude, coords.longitude, coords.accuracy);
  if (IS_DEV) return placeUser(DEV_POSITION.lat, DEV_POSITION.lon, 0, DEV_POSITION.label);
  // hors de la région en production : pas de point (la carte ne peut de toute façon pas y aller)
}
function onPositionError(err) {
  console.info('Géolocalisation indisponible :', err.message);
  if (IS_DEV && !state.user) placeUser(DEV_POSITION.lat, DEV_POSITION.lon, 0, DEV_POSITION.label);
}
function startGeolocation() {
  if (!navigator.geolocation) return onPositionError({ message: 'non prise en charge' });
  navigator.geolocation.watchPosition(onPosition, onPositionError, { enableHighAccuracy: true, maximumAge: 30_000, timeout: 20_000 });
}

// Bouton « cible » sous le zoom : recentre la carte sur le point bleu
const LocateControl = L.Control.extend({
  options: { position: 'bottomright' },
  onAdd() {
    const bar = L.DomUtil.create('div', 'leaflet-bar locate-control');
    const a = L.DomUtil.create('a', 'locate-btn', bar);
    a.href = '#'; a.role = 'button'; a.title = 'Me localiser'; a.setAttribute('aria-label', 'Recentrer sur ma position');
    a.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5" class="dot"/><path d="M12 1v4M12 19v4M1 12h4M19 12h4"/></svg>';
    L.DomEvent.disableClickPropagation(bar);
    L.DomEvent.on(a, 'click', e => {
      L.DomEvent.preventDefault(e);
      if (state.user) map.setView([state.user.lat, state.user.lon], Math.max(map.getZoom(), 16));
      else { a.classList.add('pending'); startGeolocation(); userCentered = false; }   // le point recentrera la carte dès qu'il arrive
    });
    return bar;
  },
});
// Crédits du fond repliés derrière un bouton ⓘ (en bas à droite, sous la cible) : un clic les affiche.
// On garde le contrôle d'attribution de Leaflet (mis à jour selon les calques) et on le range dans ce bouton.
const CreditsControl = L.Control.extend({
  options: { position: 'bottomright' },
  onAdd(m) {
    const box = L.DomUtil.create('div', 'map-credits');
    // même gabarit que le zoom et la cible : un lien dans une barre Leaflet
    const bar = L.DomUtil.create('div', 'leaflet-bar', box);
    const btn = L.DomUtil.create('a', 'map-credits-btn', bar);
    btn.href = '#'; btn.role = 'button'; btn.innerHTML = gSvg('credits-g'); btn.title = 'À propos de Grenzr et crédits';
    btn.setAttribute('aria-label', 'À propos de Grenzr et crédits'); btn.setAttribute('aria-expanded', 'false');
    box.appendChild(m.attributionControl.getContainer());
    const toggle = open => { box.classList.toggle('open', open); btn.setAttribute('aria-expanded', String(open)); };
    L.DomEvent.disableClickPropagation(box);
    L.DomEvent.on(btn, 'click', e => { L.DomEvent.preventDefault(e); toggle(!box.classList.contains('open')); });
    m.on('click movestart', () => toggle(false));
    return box;
  },
});
new CreditsControl().addTo(map);
// en bas à droite, sous le bouton des calques : la cible (pas de boutons + / − : zoom au doigt, à la molette)
const locateControl = new LocateControl().addTo(map);
const syncLocate = () => locateControl.getContainer().classList.toggle('has-position', !!state.user);

function openNearby() {
  if (!state.user) return;
  const here = L.latLng(state.user.lat, state.user.lon);
  const all = state.network.stations.filter(s => s.lines.length)
    .map(s => ({ s, d: here.distanceTo([s.lat, s.lon]) })).sort((a, b) => a.d - b.d);
  const near = all.filter(x => x.d <= NEARBY_RADIUS).slice(0, 8);
  const list = near.length ? near : all.slice(0, 3);   // rien à 800 m : les 3 plus proches quand même
  const fmt = d => (d < 1000 ? `${Math.round(d / 10) * 10} m` : `${(d / 1000).toFixed(1)} km`);
  const d = openDetail(`
    <h3>Autour de moi</h3>
    <p class="meta">${state.user.simulated ? `Position simulée : ${esc(state.user.simulated)}` : 'D’après votre position'}
      ${near.length ? ` · arrêts à moins de ${NEARBY_RADIUS} m` : ' · aucun arrêt à moins de 800 m'}</p>
    <ul class="list">${list.map(({ s, d }) => `
      <li><button class="row" data-station="${esc(s.id)}">
        <span class="txt"><span class="title">${esc(s.name)} ${flag(s.country)}</span>
        <span class="sub">${fmt(d)} · ${sortLineIds(s.lines).map(miniBadge).join('')}</span></span>
      </button></li>`).join('')}</ul>`);
  d.querySelectorAll('[data-station]').forEach(b => b.addEventListener('click', () => openStation(b.dataset.station)));
  layers.highlight.clearLayers();
  focusLine(false);
  setVehicleFocus(null);
  map.setView(here, Math.max(map.getZoom(), 16));
}

// ---------- itinéraire (Transitous, via /api/route) ----------
// Départ / arrivée : un arrêt du réseau, une adresse (géocodage Transitous) ou « Ma position ».
// Les étapes arrivent déjà rapprochées de nos lignes (pastilles, couleurs, noms d'arrêts) par le serveur.
state.route = { from: null, to: null, when: 'now', time: null, data: null, error: null, loading: false };
const fold = t => (t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const durFmt = sec => { const m = Math.round(sec / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };
const distFmt = m => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`);
const COUNTRY_NAMES = { FR: 'France', CH: 'Suisse', DE: 'Allemagne' };
const WALK_ICON = '<svg class="walk-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="13" cy="4" r="2"/><path d="M10 22l2-7 3 3v6M8 11l2-4 4 1 2 4 3 1M12 8l-1 6"/></svg>';
const myPlace = () => state.user && { name: 'Ma position', lat: state.user.lat, lon: state.user.lon, kind: 'me' };
const stationPlace = s => ({ name: s.name, sub: s.commune, lat: s.lat, lon: s.lon, kind: 'stop', stationId: String(s.id) });
// une étape de marche de 0 m entre deux quais du même arrêt n'est qu'une correspondance
const realLegs = legs => legs.filter(l => l.mode !== 'walk' || (l.distance ?? 0) > 40 || l.duration > 180);

function renderRoute() {
  const r = state.route;
  if (!r.from && myPlace()) r.from = myPlace();
  const v = $('#view-route');
  v.innerHTML = `
    <form class="route-form" autocomplete="off">
      <div class="route-fields">
        <label class="route-field"><span>De</span><input id="route-from" type="search" placeholder="Arrêt, adresse ou lieu" value="${esc(r.from?.name ?? '')}"></label>
        <label class="route-field"><span>À</span><input id="route-to" type="search" placeholder="Arrêt, adresse ou lieu" value="${esc(r.to?.name ?? '')}"></label>
        <button type="button" class="route-swap" title="Inverser départ et arrivée" aria-label="Inverser départ et arrivée">⇅</button>
      </div>
      <ul class="route-suggest" hidden></ul>
      <div class="route-when">
        <select id="route-when" aria-label="Quand">
          <option value="now" ${r.when === 'now' ? 'selected' : ''}>Partir maintenant</option>
          <option value="depart" ${r.when === 'depart' ? 'selected' : ''}>Partir à</option>
          <option value="arrive" ${r.when === 'arrive' ? 'selected' : ''}>Arriver à</option>
        </select>
        <input id="route-time" type="datetime-local" ${r.when === 'now' ? 'hidden' : ''} value="${esc(r.time ?? localInputValue(new Date()))}">
      </div>
    </form>
    <div id="route-results"></div>`;
  const suggest = v.querySelector('.route-suggest');
  let active = null, timer = null, seq = 0;
  const choose = (field, place) => {
    r[field] = place; r.data = null;
    v.querySelector(`#route-${field}`).value = place.name;
    suggest.hidden = true;
    if (field === 'from' && !r.to) v.querySelector('#route-to').focus();
    else if (r.from && r.to) { document.activeElement?.blur(); expandSheet(); }   // départ et arrivée choisis : volet normal, la carte montre le trajet
    search();
  };
  const showSuggestions = async (field, q) => {
    active = field;
    const items = [];
    if (myPlace() && (!q || fold('ma position').includes(fold(q)))) items.push(myPlace());
    const words = fold(q).split(/\s+/).filter(Boolean);
    if (words.length) items.push(...state.network.stations
      .filter(s => s.lines.length && words.every(w => fold(`${s.name} ${s.commune}`).includes(w)))
      .slice(0, 5).map(stationPlace));
    const draw = list => {
      suggest.innerHTML = list.map((p, i) => `<li><button type="button" data-i="${i}">
        <span class="sg-ico ${p.kind}">${p.kind === 'me' ? '◉' : p.kind === 'stop' ? '●' : '⌂'}</span>
        <span>${esc(p.name)}${p.sub ? `<small>${esc(p.sub)}</small>` : ''}</span></button></li>`).join('');
      suggest.hidden = !list.length;
      suggest.querySelectorAll('[data-i]').forEach(b => b.addEventListener('mousedown', e => { e.preventDefault(); choose(field, list[+b.dataset.i]); }));
    };
    draw(items);
    if (q.trim().length < 3) return;
    const my = ++seq;
    try {
      const geo = await fetch(`/api/geocode?q=${encodeURIComponent(q)}`).then(x => x.json());
      if (my !== seq || active !== field || !Array.isArray(geo)) return;
      const seen = new Set(items.map(p => fold(p.name)));
      draw([...items, ...geo.filter(g => !seen.has(fold(g.name))).slice(0, 5)
        .map(g => ({ name: g.name, sub: [g.city, g.country !== 'FR' ? g.country : ''].filter(Boolean).join(' · '), lat: g.lat, lon: g.lon, kind: g.type === 'stop' ? 'stop' : 'address' }))]);
    } catch { /* suggestions locales seulement */ }
  };
  for (const field of ['from', 'to']) {
    const input = v.querySelector(`#route-${field}`);
    input.addEventListener('focus', () => { input.select(); showSuggestions(field, input.value === r[field]?.name ? '' : input.value); });
    input.addEventListener('input', () => {
      clearTimeout(timer);
      if (!input.value) { r[field] = null; r.data = null; drawRouteResults(); }   // champ vidé : les destinations reviennent
      timer = setTimeout(() => showSuggestions(field, input.value), 250);
    });
    input.addEventListener('blur', () => setTimeout(() => { if (active === field) suggest.hidden = true; input.value = r[field]?.name ?? ''; }, 150));
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); suggest.querySelector('[data-i]')?.dispatchEvent(new MouseEvent('mousedown')); } });
  }
  v.querySelector('.route-swap').addEventListener('click', () => { [r.from, r.to] = [r.to, r.from]; r.data = null; renderRoute(); search(); });
  v.querySelector('#route-when').addEventListener('change', e => {
    r.when = e.target.value; v.querySelector('#route-time').hidden = r.when === 'now'; r.data = null; search();
  });
  v.querySelector('#route-time').addEventListener('change', e => { r.time = e.target.value; r.data = null; search(); });
  v.querySelector('form').addEventListener('submit', e => e.preventDefault());
  drawRouteResults();
  if (r.from && r.to && !r.data && !r.loading) search();
}
const localInputValue = d => {
  const p = parisParts(d);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
};
// heure saisie (heure de Paris) → ISO avec décalage
function parisIso(local) {
  const guess = new Date(`${local}:00Z`);
  const p = parisParts(guess);
  const offsetMin = (Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute) - guess.getTime()) / 60000;
  return new Date(guess.getTime() - offsetMin * 60000).toISOString();
}

async function search(cursor = null) {
  const r = state.route;
  if (!r.from || !r.to) return drawRouteResults();
  r.loading = true; r.error = null;
  if (!cursor) r.data = null;
  drawRouteResults();
  const q = new URLSearchParams({ from: `${r.from.lat},${r.from.lon}`, to: `${r.to.lat},${r.to.lon}` });
  if (r.when !== 'now') { q.set('time', parisIso(r.time ?? localInputValue(new Date()))); if (r.when === 'arrive') q.set('arriveBy', '1'); }
  if (cursor) q.set('cursor', cursor);
  const passes = loadPasses();
  if (passes.length) q.set('passes', passes.join(','));
  const key = q.toString();
  r.key = key;
  try {
    const res = await fetch(`/api/route?${key}`);
    const d = await res.json();
    if (r.key !== key) return;
    if (!res.ok) throw new Error(d.error ?? `HTTP ${res.status}`);
    if (cursor && r.data) {
      const seen = new Set(r.data.itineraries.map(it => it.start + it.end + it.legs.map(l => l.label).join()));
      r.data = { ...d, itineraries: [...r.data.itineraries, ...d.itineraries.filter(it => !seen.has(it.start + it.end + it.legs.map(l => l.label).join()))] };
    } else r.data = d;
  } catch (e) {
    if (r.key === key) r.error = e.message;
  } finally {
    if (r.key === key) { r.loading = false; if (state.activeTab === 'route' && !$('#view-route').hidden) drawRouteResults(); }
  }
}

// boutique en ligne Distribus : une seule page pour tous les titres (pas de lien direct par titre)
const DISTRIBUS_SHOP = 'https://distribus-boutique.agiltrack.fr/mticket/home';
// prix indicatif (billet simple plein tarif) : « 1,70 € », « ~4,00 € », « 3,80 € + 4,50 CHF »
const moneyFmt = c => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: c, minimumFractionDigits: 2 });
const fareText = f => !f ? '' : f.covered === true ? 'Inclus' : (f.approx ? '~' : '') + f.parts.map(p => moneyFmt(p.currency).format(p.amount)).join(' + ');
const legBadge = l => l.mode === 'walk' ? WALK_ICON : badge({ label: l.label, color: l.color, textColor: l.textColor, mode: l.mode });
function drawRouteResults() {
  const box = $('#route-results'); if (!box) return;
  const r = state.route, d = r.data;
  layers.highlight.clearLayers();
  if (!r.to) { drawDestinations(box); return; }
  if (!r.from) { box.innerHTML = ''; return; }
  if (r.error) { box.innerHTML = `<p class="note">Calcul d’itinéraire indisponible (${esc(r.error)}). Réessayez dans un instant.</p>`; return; }
  if (!d) { box.innerHTML = '<p class="empty">Recherche…</p>'; return; }
  const its = d.itineraries;
  box.innerHTML = (its.length ? its.map((it, i) => {
    const legs = realLegs(it.legs), first = legs.find(l => l.mode !== 'walk');
    return `<button class="route-card" data-i="${i}">
      <span class="rc-head"><strong>${dayLabel(new Date(it.start))}${timeFmt.format(new Date(it.start))} → ${timeFmt.format(new Date(it.end))}</strong>
        <span class="rc-dur">${durFmt(it.duration)}</span></span>
      <span class="rc-legs">${legs.map(legBadge).join('<span class="rc-sep">›</span>')}</span>
      <span class="rc-foot"><span class="rc-sub">${first ? `${esc(first.from.name)} à ${timeFmt.format(new Date(first.start))}` : 'À pied'}</span>
        ${it.fare ? `<span class="rc-fare${it.fare.covered === true ? ' covered' : ''}">${fareText(it.fare)}</span>` : ''}</span>
    </button>`;
  }).join('') : '<p class="empty">Aucun itinéraire trouvé.</p>')
    + (d.walk ? `<p class="meta">${WALK_ICON} À pied : ${durFmt(d.walk.duration)}${d.walk.distance ? ` (${distFmt(d.walk.distance)})` : ''}</p>` : '')
    + (d.later ? `<button class="route-more" ${r.loading ? 'disabled' : ''}>${r.loading ? 'Recherche…' : 'Départs plus tard'}</button>` : '')
    + `<p class="meta">${esc(d.attribution)}</p>`;
  box.querySelectorAll('.route-card').forEach(b => {
    b.addEventListener('click', () => openItinerary(its[+b.dataset.i]));
    b.addEventListener('mouseenter', () => drawItinerary(its[+b.dataset.i], false));
  });
  box.querySelector('.route-more')?.addEventListener('click', () => search(d.later));
  focusLine(its.length > 0);   // seul l'itinéraire sur la carte ; les calques reviennent en quittant l'onglet
  if (its[0]) drawItinerary(its[0], true);
}

// Destinations proposées tant qu'aucune arrivée n'est choisie : « Pratique » puis « À découvrir » (photos)
const DEST_ICONS = {
  train: '<path d="M7 3h10a2 2 0 0 1 2 2v9a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V5a2 2 0 0 1 2-2zM5 10h14M8 21l2-4M16 21l-2-4"/><circle cx="8.5" cy="13.5" r=".8"/><circle cx="15.5" cy="13.5" r=".8"/>',
  plane: '<path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/>',   // pictogramme Lucide (ISC)
  city: '<path d="M3 21h18M5 21V9l5-3v15M10 21V4l9 4v13M13 10h3M13 14h3M7 12h1M7 16h1"/>',
  stop: '<path d="M12 21v-9"/><rect x="7" y="3" width="10" height="9" rx="2"/><path d="M9.5 7.5h5"/>',
  work: '<path d="M3 21V10l6 4v-4l6 4V6h6v15z"/><path d="M17 10h2M17 14h2"/>',
  school: '<path d="M22 10 12 5 2 10l10 5 10-5z"/><path d="M6 12v5c3 2 9 2 12 0v-5M22 10v6"/>',   // toque de diplômé
  shop: '<path d="M4 7h16l-1.5 9h-13zM9 7V5a3 3 0 0 1 6 0v2M8 20h.01M16 20h.01"/>',
};
const destPlace = d => {
  const s = d.stationId && state.stationById.get(d.stationId);
  return s ? { ...stationPlace(s), name: d.name } : { name: d.name, sub: d.sub, lat: d.lat, lon: d.lon, kind: 'address' };
};
function drawDestinations(box) {
  box.innerHTML = `
    <h2>Pratique</h2>
    <div class="dest-grid">${PRACTICAL.map((d, i) => `
      <button class="dest-card" data-practical="${i}">
        <svg class="dest-ico" viewBox="0 0 24 24" aria-hidden="true">${DEST_ICONS[d.icon] ?? DEST_ICONS.stop}</svg>
        <span><strong>${esc(d.name)}</strong><small>${esc(d.sub)}</small></span>
      </button>`).join('')}</div>
    <h2 class="discover-head">À découvrir
      <button type="button" class="photo-credits-btn" title="Crédits photo" aria-label="Crédits photo" aria-expanded="false" aria-controls="photo-credits">ⓘ</button></h2>
    <div class="discover-grid">${DISCOVER.map((d, i) => `
      <button class="discover-card" data-discover="${i}">
        <img src="${esc(d.photo.src)}" alt="${esc(d.name)}" loading="lazy">
        <span class="dc-txt"><strong>${esc(d.name)}</strong></span>
      </button>`).join('')}</div>
    <p class="photo-credits" id="photo-credits" hidden>Photos Wikimedia Commons : ${DISCOVER.map(d => `<a href="${esc(d.photo.page)}" target="_blank" rel="noopener">${esc(d.photo.author)}</a> (${esc(d.photo.license)})`).join(', ')}.</p>`;
  const go = d => {
    const r = state.route;
    r.to = destPlace(d); r.data = null;
    $('#route-to').value = r.to.name;
    if (!r.from) { $('#route-from').focus(); drawRouteResults(); } else { expandSheet(); search(); }
  };
  const creditsBtn = box.querySelector('.photo-credits-btn'), credits = box.querySelector('#photo-credits');
  creditsBtn.addEventListener('click', () => { credits.hidden = !credits.hidden; creditsBtn.setAttribute('aria-expanded', String(!credits.hidden)); });
  box.querySelectorAll('[data-practical]').forEach(b => b.addEventListener('click', () => go(PRACTICAL[+b.dataset.practical])));
  box.querySelectorAll('[data-discover]').forEach(b => b.addEventListener('click', () => go(DISCOVER[+b.dataset.discover])));
}

function drawItinerary(it, fit) {
  layers.highlight.clearLayers();
  const g = L.featureGroup().addTo(layers.highlight);
  for (const l of it.legs) {
    const path = l.path.length ? l.path : [[l.from.lat, l.from.lon], [l.to.lat, l.to.lon]];
    if (l.mode === 'walk') L.polyline(path, { color: '#B3A69A', weight: 4, dashArray: '2 7', lineCap: 'round' }).addTo(g);
    else {
      L.polyline(path, { color: mapGround(), weight: 10, opacity: .9 }).addTo(g);
      L.polyline(path, { color: `#${l.color}`, weight: 6 }).bindTooltip(`${esc(l.label)} → ${esc(l.headsign)}`, { sticky: true }).addTo(g);
      for (const p of [l.from, l.to]) L.circleMarker([p.lat, p.lon], { radius: 5, color: `#${l.color}`, weight: 3, fillColor: mapGround(), fillOpacity: 1 }).bindTooltip(esc(p.name)).addTo(g);
    }
  }
  const a = it.legs[0].from, b = it.legs.at(-1).to;
  L.marker([a.lat, a.lon], { icon: L.divIcon({ className: '', html: '<div class="route-pin start"></div>', iconSize: [16, 16], iconAnchor: [8, 8] }) }).addTo(g);
  L.marker([b.lat, b.lon], { icon: L.divIcon({ className: '', html: '<div class="route-pin end"></div>', iconSize: [16, 16], iconAnchor: [8, 8] }) }).addTo(g);
  if (fit) map.fitBounds(g.getBounds(), { padding: [30, 30], maxZoom: 16 });
}

function openItinerary(it) {
  const r = state.route;
  const legs = realLegs(it.legs);
  const when = l => {
    const t = timeFmt.format(new Date(l.start));
    const delay = l.realtime && l.scheduledStart ? Math.round((new Date(l.start) - new Date(l.scheduledStart)) / 60000) : 0;
    return delay > 0 ? `${t} <small class="late">+${delay} min</small>` : t;
  };
  // Passage de frontière : pendant une étape (pays de départ ≠ pays d'arrivée), ou entre deux étapes
  // (pendant une marche trop courte pour être affichée). Marqué par l'isotype, posé sur le tracé de la ligne.
  const crossing = to => `<div class="gz-border">${gSvg('gz-g')}Frontière · entrée en ${COUNTRY_NAMES[to] ?? esc(to)}</div>`;
  let here = legs[0]?.from.country;
  const steps = legs.map(l => {
    const before = here && l.from.country && l.from.country !== here ? `<li class="step border">${crossing(l.from.country)}</li>` : '';
    const inside = l.from.country && l.to.country && l.from.country !== l.to.country ? crossing(l.to.country) : '';
    here = l.to.country ?? here;
    return before + (l.mode === 'walk'
    ? `<li class="step walk">${WALK_ICON}<span>Marche ${durFmt(l.duration)}${l.distance ? ` · ${distFmt(l.distance)}` : ''}
        <small>jusqu’à ${esc(l.to.name === 'END' ? r.to.name : l.to.name)}</small>${inside}</span></li>`
    : `<li class="step ride" style="--c:#${l.color}">
        <div class="st-row"><span class="st-stop">${l.from.stationId ? `<button class="link" data-station="${esc(l.from.stationId)}">${esc(l.from.name)}</button>` : esc(l.from.name)}</span><span class="st-time">${when(l)}</span></div>
        <div class="st-line">${legBadge(l)} <span>→ ${esc(l.headsign)}</span>
          <small>${l.stops ? `${l.stops + 1} arrêts · ` : ''}${durFmt(l.duration)}${l.operator ? ` · ${esc(l.operator)}` : ''}</small>
          ${l.lineId ? `<button class="link" data-line="${esc(l.lineId)}">Voir la ligne</button>` : ''}</div>
        ${inside}
        <div class="st-row"><span class="st-stop">${l.to.stationId ? `<button class="link" data-station="${esc(l.to.stationId)}">${esc(l.to.name)}</button>` : esc(l.to.name)}</span><span class="st-time">${timeFmt.format(new Date(l.end))}</span></div>
      </li>`);
  }).join('');
  const d = openDetail(`
    <h3>${dayLabel(new Date(it.start))}${timeFmt.format(new Date(it.start))} → ${timeFmt.format(new Date(it.end))} <small class="rc-dur">${durFmt(it.duration)}</small></h3>
    <p class="meta">${esc(r.from.name)} → ${esc(r.to.name)} · ${it.transfers ? `${it.transfers} correspondance${it.transfers > 1 ? 's' : ''}` : 'direct'}</p>
    ${it.fare ? `<p class="route-fare"><strong${it.fare.covered === true ? ' class="covered"' : ''}>${fareText(it.fare)}</strong> <small>${it.fare.covered === true ? 'dans votre abonnement'
      : `${it.fare.covered ? 'reste à payer hors abonnement, ' : ''}billet simple, plein tarif${it.fare.approx ? ' · prix approximatif' : ''}`}</small></p>` : ''}
    ${it.fare?.buy?.length ? `<p class="route-buy"><a class="buy-btn" href="${DISTRIBUS_SHOP}" target="_blank" rel="noopener">Acheter ↗</a>
      <small>sur la boutique Distribus, titre « ${it.fare.buy.map(esc).join(' » + « ')} »</small></p>` : ''}
    <ol class="route-steps">${steps}</ol>
    <p class="meta">Horaires théoriques sauf mention d’un retard. Itinéraires : Transitous (MOTIS).</p>`);
  const toItinerary = { label: 'Itinéraire', go: () => openItinerary(it) };
  d.querySelectorAll('[data-station]').forEach(b => b.addEventListener('click', () => openStation(b.dataset.station, { back: toItinerary })));
  d.querySelectorAll('[data-line]').forEach(b => b.addEventListener('click', () => openLine(b.dataset.line, 0, { back: toItinerary })));
  focusLine(true);
  setVehicleFocus(null);
  drawItinerary(it, true);
}

// depuis la fiche d'un arrêt : « Partir d'ici » / « Y aller »
function routeFromStation(s, field) {
  state.route[field] = stationPlace(s);
  if (field === 'to' && !state.route.from) state.route.from = myPlace();
  state.route.data = null;
  showTab('route');
  const empty = !state.route.from ? 'from' : !state.route.to ? 'to' : null;   // le champ qui reste à remplir
  if (empty) $(`#route-${empty}`).focus();
}

// ---------- DistriFlex (transport à la demande) ----------
// Pas de données ouvertes : zone = communes de l'agglo sans ligne régulière (scripts/distriflex.mjs),
// horaires et contacts = infos publiques (server/config.mjs).
const FLEX_BADGE = { label: 'Flex', mode: 'bus flex', color: '00A0AF', textColor: 'FFFFFF' };
const flexLayer = L.layerGroup();
const parisParts = d => Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short' })
  .formatToParts(d).map(p => [p.type, p.value]));
const ISO_DAY = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
// plage DistriFlex en cours, ou null
function flexSlot(d = new Date()) {
  const p = parisParts(d), hm = `${p.hour}:${p.minute}`;
  if (state.flex.holidays.includes(`${p.year}-${p.month}-${p.day}`)) return null;
  return state.flex.hours.find(h => h.days.includes(ISO_DAY[p.weekday]) && hm >= h.from && hm < h.to) ?? null;
}
// prochaine ouverture (pas de 15 min, sur 8 jours) : « demain 6 h », « lun. 6 h »…
function flexNextStart(d = new Date()) {
  const q = 15 * 60_000, t0 = Math.ceil(d.getTime() / q) * q; // quarts d'heure ronds
  for (let t = t0; t < t0 + 8 * 86400_000; t += q) {
    const x = new Date(t);
    if (flexSlot(x)) return dayLabel(x) + timeFmt.format(x);
  }
  return null;
}
const inRing = (lon, lat, ring) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
const polys = g => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates);
const flexCommuneOf = s => state.flex?.communes.find(c => polys(c.contour).some(([outer]) => inRing(s.lon, s.lat, outer)));

function flexHint(s) {
  if (!state.flex || !flexCommuneOf(s)) return '';
  const now = flexSlot();
  const when = now ? `circule jusqu’à ${now.to.replace(':', ' h ')}` : (() => { const n = flexNextStart(); return n ? `reprend ${n}` : ''; })();
  return `<button class="flex-hint" data-flex>${badge(FLEX_BADGE)}<span><strong>DistriFlex</strong> ${esc(when)}, sur réservation
    <small>${esc(state.flex.phone)} · appli DistriFlex</small></span></button>`;
}

function drawFlexZone(group) {
  for (const c of state.flex.communes) {
    L.geoJSON(c.contour, {
      style: c.regular
        ? { color: `#${FLEX_BADGE.color}`, weight: 1, opacity: .6, fill: false, dashArray: '4 4' }
        : { color: `#${FLEX_BADGE.color}`, weight: 1.5, opacity: .9, fillColor: `#${FLEX_BADGE.color}`, fillOpacity: .18 },
    }).bindTooltip(`${esc(c.nom)}<br><small>${c.regular ? 'DistriFlex hors horaires des lignes' : 'DistriFlex uniquement'}</small>`, { sticky: true })
      .addTo(group);
  }
}

function openFlex() {
  const f = state.flex, slot = flexSlot(), next = slot ? null : flexNextStart();
  const only = f.communes.filter(c => !c.regular).map(c => c.nom).sort((a, b) => a.localeCompare(b, 'fr'));
  openDetail(`
    <h3>${badge(FLEX_BADGE)} ${esc(f.name)}</h3>
    <p class="meta">${esc(f.operator)} · ${esc(f.tagline)}</p>
    <p class="flex-status ${slot ? 'on' : ''}">${slot ? `En service jusqu’à ${slot.to.replace(':', ' h ')}` : `Hors service${next ? ` · reprend ${esc(next)}` : ''}`}</p>
    <p class="meta">${esc(f.hoursLabel)}</p>
    <h2>Réserver</h2>
    <a class="flex-call" href="tel:${f.phone.replace(/\s/g, '')}">📞 ${esc(f.phone)}</a>
    <p class="meta">${esc(f.phoneHours)}</p>
    <p class="flex-links">${f.links.map(l => `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)}</a>`).join('')}</p>
    <h2>Fonctionnement</h2>
    <ul class="flex-how">${f.how.map(t => `<li>${esc(t)}</li>`).join('')}</ul>
    <h2>Communes desservies uniquement par DistriFlex</h2>
    <p class="flex-communes">${only.map(esc).join(', ')}</p>
    <p class="meta">Zone déduite du réseau Distribus : DistriFlex ne publie pas de données ouvertes. Dans les autres communes de l’agglo (en pointillé), il circule en dehors des horaires des lignes.</p>`);
  layers.highlight.clearLayers();
  focusLine(true);
  setVehicleFocus(null);
  const zone = L.featureGroup();
  drawFlexZone(zone);
  zone.addTo(layers.highlight);
  map.fitBounds(zone.getBounds(), { padding: [20, 20] });
}

// ---------- démarrage ----------
const network = await fetch('/api/network').then(r => r.json());
state.network = network;
network.lines.forEach(l => state.lineById.set(l.id, l));
network.stations.forEach(s => state.stationById.set(String(s.id), s));
try {
  state.flex = await fetch('/api/distriflex').then(r => r.ok ? r.json() : null);
  if (state.flex) { drawFlexZone(flexLayer); layerControl.addOverlay(flexLayer, 'Zone DistriFlex'); }
} catch { state.flex = null; }
drawNetwork();
renderLines();
showTab('route');   // onglet ouvert par défaut
loadMobility();
setInterval(() => { if (!document.hidden) loadMobility(); }, 60_000);
setInterval(loadVehicles, 30_000);
// retour sur la page après une pause : on remet tout de suite à jour ce qui est affiché
document.addEventListener('visibilitychange', () => { if (!document.hidden) { loadMobility(); setVehicleFocus(state.vehicleFocus); } });
startGeolocation();
setInterval(moveVehicles, 500);
