import { PASSES, loadPasses, savePasses, passById } from './settings.js';
import { loadFavs, saveFavs, favKey, isFav, addFav, tripPlace } from './favorites.js';
import { PRACTICAL, DISCOVER } from './destinations.js';
import { initOffline, getDepartures, onOfflineChange, offlineStatus, entitlement, offlineEnabled, setOfflineEnabled, cachedNetwork } from './offline.js';

const $ = (sel, el = document) => el.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const timeFmt = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
// loupe à droite des champs de recherche (masquée dès qu'on tape : la croix d'effacement prend la place)
// Flèche des pastilles de sens : dessinée (le « → » de Lexend est petit et décentré)
const DIR_ARROW = '<svg class="dir-arrow" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3 8h9.5M8.5 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const dirPill = label => `${DIR_ARROW}<span>${esc(String(label).replace(/^→\s*/, ''))}</span>`;
const SEARCH_ICO = '<svg class="search-ico" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>';
const FLAGS = { FR: '', CH: 'CH', DE: 'DE' };
const flag = c => (FLAGS[c] ? `<span class="flag" title="${c === 'CH' ? 'Suisse' : 'Allemagne'}">${FLAGS[c]}</span>` : '');
// « 603 » s'affiche « 60 » en petit + « 3 » en grand : les lignes 60x se lisent comme 3, 4, 8 du réseau
const labelHtml = t => { const m = /^60(\d)$/.exec(t ?? ''); return m ? `<span class="sr-only">${t}</span><small aria-hidden="true">60</small><span aria-hidden="true">${m[1]}</span>` : esc(t); };
// Texte lisible sur la couleur d'une ligne : celui de l'exploitant si le contraste atteint 4,5:1 (WCAG AA), sinon noir ou blanc
const luminance = hex => [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
  .map(c => (c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [.2126, .7152, .0722][i], 0);
const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };
const textOnCache = new Map();
function textOn(color, wanted) {
  const key = `${color}|${wanted}`;
  if (!textOnCache.has(key)) {
    const w = /^[0-9a-f]{6}$/i.test(wanted ?? '') ? wanted : 'FFFFFF';
    textOnCache.set(key, contrast(color, w) >= 4.5 ? w : contrast(color, '000000') > contrast(color, 'FFFFFF') ? '000000' : 'FFFFFF');
  }
  return textOnCache.get(key);
}
const lineColors = l => `background:#${l.color};color:#${textOn(l.color, l.textColor)}`;
// annonce aux lecteurs d'écran (résultats qui s'affichent sans que le focus bouge)
let announceTimer = null;
function announce(text) {
  const el = $('#sr-status');
  el.textContent = '';
  clearTimeout(announceTimer);
  announceTimer = setTimeout(() => { el.textContent = text; }, 150);   // vidé d'abord : un même texte est relu
}
const plural = (n, word) => `${n || 'Aucun'} ${word}${n > 1 ? 's' : ''}`;
const APP_TITLE = document.title;
const setTitle = t => { document.title = t ? `${t.replace(/\s+/g, ' ').trim()} – Grenzr` : APP_TITLE; };
const badge = l => `<span class="badge ${l.mode}" style="${lineColors(l)}">${labelHtml(l.label ?? l.code ?? l.line)}</span>`;
const miniBadge = l => `<span class="badge mini ${l.mode}" title="Correspondance ${esc(l.label)}" style="${lineColors(l)}">${labelHtml(l.label)}</span>`;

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
  maxZoom: 17, maxNativeZoom: 16, crossOrigin: true,   // CORS : tuiles gardées par le service worker sans surcoût de quota
  attribution: 'Fond &copy; Esri, HERE, Garmin, &copy; contributeurs OpenStreetMap',
}).addTo(map);
map.createPane('labels').style.cssText = 'z-index: 450; pointer-events: none'; // noms au-dessus des lignes, sans bloquer les clics
const labelTiles = L.tileLayer(esriUrl('Reference'), { maxZoom: 17, maxNativeZoom: 16, crossOrigin: true, pane: 'labels' }).addTo(map);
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
// - réduit : seule la poignée dépasse au-dessus des onglets, la carte prend presque tout l'écran ;
// - normal : moitié carte, moitié volet ;
// - plein écran : à la saisie dans un champ d'itinéraire ou dans la recherche d'arrêt (ou en glissant vers le haut).
// Changer d'onglet, ouvrir une fiche ou choisir un itinéraire ramène à la position normale.
// Pour la fluidité, le volet a une taille fixe (du haut de l'écran jusqu'aux onglets) et ne bouge que par
// translateY : aucune mise en page n'est recalculée pendant le glissement. La barre d'onglets est sortie du volet
// (support fixe en bas) et la carte est agrandie dès le début du glissement, pour ne jamais découvrir de vide.
const sheetApp = $('.app'), sheetPanel = $('#panel'), sheetHandle = $('#sheet-handle'), tabsNav = $('.tabs');
const isMobile = matchMedia('(max-width: 760px)');
const tabsDock = document.createElement('div');
tabsDock.className = 'tabs-dock';
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');   // pas d'animation, donc pas de transitionend
const SHEET_PEEK = 24;   // hauteur de la poignée, seule visible quand le volet est réduit
let sheet = 'half', sheetGeo = null, sheetMapPending = false;

function placeTabs() {
  if (isMobile.matches) { tabsDock.append(tabsNav); sheetApp.append(tabsDock); }
  else { tabsDock.remove(); $('.brand').after(tabsNav); }
}
// positions du volet (translateY en px) et hauteurs de carte, d'après la taille de l'écran
function measureSheet() {
  if (!isMobile.matches) { sheetGeo = null; sheetPanel.style.transform = ''; sheetApp.removeAttribute('style'); map.invalidateSize({ pan: false }); return; }
  const H = window.innerHeight, dockH = tabsDock.offsetHeight;
  sheetApp.style.setProperty('--dock-h', `${dockH}px`);
  const top = sheetPanel.offsetTop;   // haut du volet en plein écran (offsetTop ignore la translation)
  const height = H - top - dockH;
  sheetGeo = { full: 0, half: Math.max(0, Math.round(H * 0.46 - 26 - top)), collapsed: height - SHEET_PEEK,
    mapHalf: Math.round(H * 0.46), mapCollapsed: H - dockH - SHEET_PEEK + 26 };
  applySheet(sheet, { animate: false, mapNow: true });
}
const sheetMapHeight = mode => (mode === 'collapsed' ? sheetGeo.mapCollapsed : sheetGeo.mapHalf);
function setMapHeight(h) {
  if (sheetApp.style.getPropertyValue('--map-h') === `${h}px`) return;
  sheetApp.style.setProperty('--map-h', `${h}px`);
  map.invalidateSize({ pan: false });   // le haut de la carte ne bouge pas : elle s'agrandit ou se réduit par le bas
}
function applySheet(mode, { animate = true, mapNow = true } = {}) {
  sheet = mode;
  sheetApp.classList.toggle('sheet-collapsed', mode === 'collapsed');
  sheetApp.classList.toggle('sheet-full', mode === 'full');
  sheetHandle.setAttribute('aria-expanded', String(mode !== 'collapsed'));
  sheetHandle.setAttribute('aria-label', mode === 'collapsed' ? 'Afficher le volet' : 'Réduire le volet pour agrandir la carte');
  if (!sheetGeo) return;
  // bas du contenu atteignable au défilement : en position normale, le bas du volet est sous l'écran
  sheetApp.style.setProperty('--sheet-pad', `${mode === 'full' ? 0 : sheetGeo.half}px`);
  sheetPanel.classList.toggle('dragging', !animate);
  sheetApp.style.setProperty('--sheet-y', `${sheetGeo[mode]}px`);
  sheetPanel.style.transform = '';   // fin d'un glissement : on repart de la position du doigt vers la cible
  if (!animate) { sheetPanel.getBoundingClientRect(); sheetPanel.classList.remove('dragging'); }
  // carte : agrandie tout de suite ; réduite tout de suite si un recadrage suit (fiche ouverte),
  // sinon à la fin de l'animation, pour ne pas découvrir le fond pendant que le volet remonte
  const h = sheetMapHeight(mode);
  const current = parseFloat(sheetApp.style.getPropertyValue('--map-h')) || 0;
  if (h >= current || mapNow || !animate || reducedMotion.matches) { setMapHeight(h); sheetMapPending = false; }
  else sheetMapPending = true;
}
sheetPanel.addEventListener('transitionend', e => {
  if (e.target === sheetPanel && e.propertyName === 'transform' && sheetMapPending && sheetGeo) { sheetMapPending = false; setMapHeight(sheetMapHeight(sheet)); }
});
const sheetMode = () => sheet;
function setSheet(mode, { mapNow = true } = {}) {
  if (!isMobile.matches || mode === sheet) return;
  applySheet(mode, { mapNow });
}
const expandSheet = () => setSheet('half');
// champs de saisie : volet en plein écran au focus
const SHEET_FULL_FIELDS = '#route-from, #route-to, #stop-search';
sheetPanel.addEventListener('focusin', e => { if (e.target.matches(SHEET_FULL_FIELDS)) setSheet('full'); });

placeTabs();
measureSheet();
isMobile.addEventListener('change', () => { placeTabs(); measureSheet(); });
window.addEventListener('resize', () => requestAnimationFrame(measureSheet));   // rotation, clavier Android…
document.fonts?.ready.then(measureSheet);   // hauteur des onglets une fois la police chargée

// glissement : le volet suit le doigt ; au lâcher, il va à la position la plus proche de l'endroit
// où l'élan l'aurait emmené (un geste rapide passe à la position suivante)
let sheetDrag = null, sheetSkipClick = false;
sheetHandle.addEventListener('pointerdown', e => {
  if (!sheetGeo || e.button > 0) return;
  sheetDrag = { y0: e.clientY, base: sheetGeo[sheet], y: sheetGeo[sheet], lastY: e.clientY, lastT: e.timeStamp, v: 0, moved: false };
  sheetHandle.setPointerCapture(e.pointerId);
  sheetPanel.classList.add('dragging');
  setMapHeight(sheetGeo.mapCollapsed);   // carte agrandie d'avance : rien n'est coupé pendant le glissement
});
sheetHandle.addEventListener('pointermove', e => {
  if (!sheetDrag) return;
  const d = sheetDrag, max = sheetGeo.collapsed;
  let y = d.base + e.clientY - d.y0;
  if (Math.abs(e.clientY - d.y0) > 6) d.moved = true;
  if (y < 0) y = -Math.sqrt(-y) * 3;                    // résistance au-delà des butées
  else if (y > max) y = max + Math.sqrt(y - max) * 3;
  const dt = e.timeStamp - d.lastT;
  if (dt > 0) d.v = 0.7 * ((e.clientY - d.lastY) / dt) + 0.3 * d.v;   // px/ms, lissée
  d.lastY = e.clientY; d.lastT = e.timeStamp; d.y = y;
  sheetPanel.style.transform = `translateY(${y}px)`;
});
function endSheetDrag() {
  if (!sheetDrag) return;
  const d = sheetDrag;
  sheetDrag = null;
  if (!d.moved) { applySheet(sheet, { mapNow: false }); return; }   // simple appui : géré par « click »
  sheetSkipClick = true;
  const aim = d.y + d.v * 220;
  const target = ['full', 'half', 'collapsed'].reduce((a, b) => (Math.abs(sheetGeo[b] - aim) < Math.abs(sheetGeo[a] - aim) ? b : a));
  applySheet(target, { mapNow: false });
}
sheetHandle.addEventListener('pointerup', endSheetDrag);
sheetHandle.addEventListener('pointercancel', endSheetDrag);
// toucher la poignée : réduit ⇄ normal, plein écran → normal
sheetHandle.addEventListener('click', () => {
  if (sheetSkipClick) { sheetSkipClick = false; return; }
  setSheet(sheet === 'half' ? 'collapsed' : 'half', { mapNow: false });
});
// cercles des arrêts masqués en dessous du zoom de départ (12), quand on voit toute la région.
// Simple classe CSS, pour ne pas toucher au sélecteur de calques ni au mode « ligne sélectionnée ».
const STOPS_MIN_ZOOM = 12;   // sans les tracés, les arrêts restent visibles dès le zoom de départ
const syncStopDots = () => map.getContainer().classList.toggle('hide-stops', map.getZoom() < STOPS_MIN_ZOOM);
map.on('zoomend', syncStopDots);
syncStopDots();
// pastilles « vélos / autos disponibles » sur les pictos : seulement de près, pour ne pas charger la carte
const MOBILITY_COUNT_ZOOM = 15;
// vue éloignée (zoom 14 et moins) : stations de vélos et d’autopartage réduites à un point de la couleur du service (300+ à Bâle)
const MOBILITY_DOT_ZOOM = 14;
const syncMobilityCounts = () => {
  map.getContainer().classList.toggle('show-mobility-counts', map.getZoom() >= MOBILITY_COUNT_ZOOM);
  map.getContainer().classList.toggle('mobility-far', map.getZoom() <= MOBILITY_DOT_ZOOM);
};
map.on('zoomend', syncMobilityCounts);
syncMobilityCounts();
const layerControl = L.control.layers(null, { 'Lignes': layers.lines, 'Arrêts': layers.stations, 'Vélos & autos': layers.mobility }, { collapsed: true }).addTo(map);
{ const t = layerControl.getContainer().querySelector('.leaflet-control-layers-toggle'); t.title = 'Calques de la carte'; t.setAttribute('aria-label', 'Calques de la carte'); t.setAttribute('role', 'button'); }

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
  for (const b of document.querySelectorAll('.tabs button')) {
    if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
  setTitle(tab === 'route' ? '' : document.querySelector(`.tabs [data-tab="${tab}"]`).textContent);
  for (const v of ['lines', 'route', 'mobility', 'settings']) $(`#view-${v}`).hidden = v !== tab;
  if (tab === 'mobility') renderMobility();
  if (tab === 'settings') renderSettings();
  if (tab === 'route') renderRoute();
  if (tab === 'lines') drawTrafficInfo();
}
// Carte selon l'onglet :
// - Itinéraire (et Réglages) : les calques choisis par l'utilisateur, sélecteur visible ; Itinéraire recentre sur le point bleu
// - Lignes : tracés + arrêts, vue d'ensemble, sans vélos/autos ni sélecteur
// - Vélos & autos : seulement les stations vélos/autos, sans bus, arrêts ni sélecteur, vue d'ensemble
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
    if (moved) map.setView([47.595, 7.54], 12);   // Lignes, Vélos & autos : vue d'ensemble de la région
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
        <span class="line-alert" hidden title="Info trafic">${svgIco(ALERT_ICON)}</span>
      </button></li>`).join('')}
    </ul>`;
  $('#view-lines').innerHTML = `
    <div class="search-box"><input class="search" id="stop-search" type="search" placeholder="Rechercher un arrêt…" aria-label="Rechercher un arrêt" autocomplete="off">${SEARCH_ICO}</div>
    <ul class="list" id="stop-results"></ul>
    <div id="line-favs"></div>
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
  drawLineFavs();
  drawTrafficInfo();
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
    if (q.length >= 2) announce(`${plural(res.length, 'arrêt')} trouvé${res.length > 1 ? 's' : ''}`);
  });
}

// Lignes : pictogramme ⚠ sur les lignes touchées par une info trafic (le détail est sur la fiche de la ligne)
async function drawTrafficInfo() {
  const r = await loadAlerts();
  const list = r.alerts ?? [];
  const hit = new Set(list.flatMap(a => a.lines));
  $('#view-lines').querySelectorAll('[data-line]').forEach(b => { const m = b.querySelector('.line-alert'); if (m) m.hidden = !hit.has(b.dataset.line); });
}

// prix recalculés avec les nouveaux abonnements si des itinéraires sont déjà affichés
const refreshRoutePrices = () => { if (state.route?.data) search(); };

// ---------- réglages : liste courte, favoris et abonnements en sous-pages ----------
const SET_ICONS = {
  fav: 'M12 3.6l2.6 5.3 5.8.85-4.2 4.1 1 5.8L12 16.9l-5.2 2.75 1-5.8-4.2-4.1 5.8-.85z',
  pass: 'M3 8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4zM14 6v12',
  dark: 'M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z',
  offline: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  legal: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h6',
};
const setIco = k => `<span class="set-ico">${svgIco(SET_ICONS[k])}</span>`;
const SWISS_FLAG = '<svg class="ch-flag" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="6" fill="#DA291C"/><path d="M13 6h6v7h7v6h-7v7h-6v-7H6v-6h7z" fill="#fff"/></svg>';
function renderSettings() {
  const favs = favList().length, passes = loadPasses().filter(passById).length;
  const st = offlineStatus(), ent = entitlement();
  const locked = st.access === 'paid' && !ent.ok, on = offlineEnabled() && !locked;
  const size = `${Math.round((st.pack?.size ?? 230_000) / 1024)} Ko`;
  const row = (id, ico, title, sub) => `<li><button class="row" id="${id}">${ico}
      <span class="txt"><span class="title">${title}</span>${sub ? `<span class="sub">${sub}</span>` : ''}</span>
      <span class="chev" aria-hidden="true">›</span></button></li>`;
  $('#view-settings').innerHTML = `
    <ul class="list settings-list">
      ${row('open-favs', setIco('fav'), 'Mes favoris', favs ? `${favs} favori${favs > 1 ? 's' : ''}` : '')}
      ${row('open-passes', setIco('pass'), 'Mes abonnements', passes ? `${passes} abonnement${passes > 1 ? 's' : ''}` : '')}
      <li><label class="theme-switch">${setIco('dark')}<span class="txt"><span class="title">Mode sombre</span></span>
        <input type="checkbox" role="switch" class="switch" id="theme-toggle" ${isDark() ? 'checked' : ''}></label></li>
      <li><label class="theme-switch">${setIco('offline')}<span class="txt"><span class="title">Mode hors ligne</span><span class="sub" id="offline-sub">${offlineSub()}</span></span>
        <input type="checkbox" role="switch" class="switch" id="offline-toggle" ${on ? 'checked' : ''} ${locked ? 'disabled' : ''}></label></li>
      <li class="ch-tip">${SWISS_FLAG}<span>En Suisse sans forfait ? Téléchargez les horaires sur votre appareil (${size}).</span></li>
      ${row('open-credits', `<span class="set-ico">${gSvg('about-g')}</span>`, 'À propos et crédits', '')}
      ${row('open-legal', setIco('legal'), 'Mentions légales et confidentialité', '')}
    </ul>`;
  const v = $('#view-settings');
  v.querySelector('#open-favs').addEventListener('click', () => openFavSettings());
  v.querySelector('#open-passes').addEventListener('click', () => openPassSettings());
  v.querySelector('#open-credits').addEventListener('click', () => openCredits());
  v.querySelector('#open-legal').addEventListener('click', () => openLegal());
  v.querySelector('#theme-toggle').addEventListener('change', e => setTheme(e.target.checked ? 'dark' : 'light'));
  v.querySelector('#offline-toggle').addEventListener('change', e => setOfflineEnabled(e.target.checked));
}

// Réglages › Mes favoris (retour : Réglages)
function openFavSettings() {
  const d = openDetail('<h3>Mes favoris</h3><div id="fav-settings"></div>');
  drawFavSettings(d);
}
function drawFavSettings(d = $('#view-detail')) {
  const box = d.querySelector('#fav-settings');
  if (!box) return;
  box.innerHTML = favSettingsHtml();
  bindFavSettings(box);
}

// Réglages › Mes abonnements
function openPassSettings() {
  const d = openDetail('<h3>Mes abonnements</h3><p class="meta">Indiquez vos abonnements : les prix des trajets en tiennent compte.</p><div id="pass-settings"></div>');
  drawPassSettings(d);
}
function drawPassSettings(d = $('#view-detail')) {
  const box = d.querySelector('#pass-settings');
  if (!box) return;
  const mine = loadPasses().filter(passById);
  const options = PASSES.map(g => {
    const free = g.items.filter(p => !mine.includes(p.id));
    return free.length ? `<optgroup label="${esc(g.group)}">${free.map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</optgroup>` : '';
  }).join('');
  box.innerHTML = `
    ${mine.length ? `<ul class="list pass-list">${mine.map(id => { const p = passById(id); return `
      <li class="pass"><span class="txt"><span class="title">${esc(p.name)}</span><span class="sub">${esc(p.sub)}</span></span>
        <button class="pass-remove" data-remove="${esc(id)}" aria-label="Retirer ${esc(p.name)}" title="Retirer">×</button></li>`; }).join('')}</ul>`
      : '<p class="pass-empty">Aucun abonnement.</p>'}
    ${options ? `<form class="pass-add">
      <select class="search" aria-label="Abonnement à ajouter"><option value="">Choisir un abonnement…</option>${options}</select>
      <button type="submit" class="pass-add-btn" disabled>Ajouter</button></form>` : ''}`;
  const changed = ids => { savePasses(ids); drawPassSettings(d); refreshRoutePrices(); };
  box.querySelectorAll('[data-remove]').forEach(b => b.addEventListener('click', () => changed(loadPasses().filter(id => id !== b.dataset.remove))));
  const form = box.querySelector('.pass-add');
  if (form) {
    const sel = form.querySelector('select'), btn = form.querySelector('button');
    sel.addEventListener('change', () => { btn.disabled = !sel.value; });
    form.addEventListener('submit', e => { e.preventDefault(); if (sel.value) changed([...loadPasses(), sel.value]); });
  }
}

// ---------- réglages : horaires hors ligne ----------
// Avec l'autorisation (gratuite pour l'instant) : tous les horaires sur le téléphone.
// Sans elle (mode payant, pas d'abonnement) : seulement les derniers départs consultés.
const longDate = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'Europe/Paris' });
// état du mode hors ligne, sous l'interrupteur de Réglages
function offlineSub() {
  const st = offlineStatus(), ent = entitlement();
  if (st.access === 'paid' && !ent.ok) return 'Réservé aux abonnés';
  if (!offlineEnabled()) return 'Désactivé';
  if (st.syncing) return 'Téléchargement des horaires…';
  if (st.pack) return `Horaires du ${esc(longDate.format(new Date(st.pack.generatedAt)))}${ent.inGrace ? ' · reconnectez-vous pour renouveler' : ''}`;
  if (st.error) return 'Téléchargement impossible, réessayez avec du réseau';
  return 'Téléchargement à la prochaine connexion';
}
// bandeau « Hors ligne » sous les onglets, et réglages tenus à jour pendant un téléchargement
function renderOfflineState(st) {
  const b = $('#offline-banner');
  if (b) {
    b.hidden = st.online;
    b.textContent = st.pack && entitlement().ok ? 'Hors ligne · horaires théoriques, sans retards en direct' : 'Hors ligne · seuls les derniers départs consultés sont disponibles';
  }
  const sub = $('#offline-sub');
  if (sub) sub.innerHTML = offlineSub();
}
onOfflineChange(renderOfflineState);

// ---------- page « À propos et crédits » (Réglages › À propos, ou bouton G de la carte) ----------
const ext = (href, text) => `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(text)}</a>`;
// « 2026 », puis « 2026–2027 »… les années suivantes
const copyrightYears = () => { const y = new Date().getFullYear(); return y > 2026 ? `2026–${y}` : '2026'; };
function openCredits() {
  const updated = state.network.generatedAt ? new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'Europe/Paris' }).format(new Date(state.network.generatedAt)) : null;
  openDetail(`
    <h3 class="about-title" data-title="À propos"><span class="about-name" role="img" aria-label="Grenzr">${gSvg('brand-g')}<span aria-hidden="true">renzr</span></span>
      ${state.network.version ? `<span class="version-badge">v${esc(state.network.version)}</span>` : ''}</h3>
    <p class="meta">Transports des Trois Frontières, vus du côté français</p>
    <div class="about">
      <p>Grenzr réunit les bus Distribus, les lignes qui passent la frontière vers Bâle et Weil am Rhein, les trams,
        les trains, les vélos et l’autopartage autour de Saint-Louis. Application indépendante, non officielle :
        en cas de doute, les horaires des exploitants font foi.</p>
      ${updated ? `<p class="meta">Horaires mis à jour le ${esc(updated)} (mise à jour chaque semaine).</p>` : ''}

      <h2>Horaires et lignes</h2>
      <ul class="credits-list">${state.network.sources.map(s => `<li>${esc(s)}</li>`).join('')}</ul>

      <h2>Temps réel</h2>
      <ul class="credits-list">
        <li>Distribus et Fluo 68 : flux GTFS-RT via ${ext('https://transport.data.gouv.fr', 'transport.data.gouv.fr')}</li>
        <li>Tableaux des gares suisses : ${ext('https://transport.opendata.ch', 'transport.opendata.ch')}</li>
        <li>Vélos et autopartage : ${ext('https://sharedmobility.ch', 'sharedmobility.ch')}, Fifteen, Citiz (GBFS)</li>
      </ul>

      <h2>Infos trafic</h2>
      <ul class="credits-list">
        <li>SNCF et Fluo 68 : flux GTFS-RT via ${ext('https://transport.data.gouv.fr', 'transport.data.gouv.fr')} (Licence Ouverte)</li>
        <li>Transports publics suisses : ${ext('https://opentransportdata.swiss', 'opentransportdata.swiss')} (GTFS Service Alerts)</li>
        <li>Distribus : articles « Infos trafic » de ${ext('https://www.distribus.com/infos-trafic', 'distribus.com')}</li>
      </ul>

      <h2>Itinéraires et adresses</h2>
      <ul class="credits-list">
        <li>Calcul d’itinéraire et recherche d’adresses : ${ext('https://transitous.org', 'Transitous')} (MOTIS), service communautaire</li>
      </ul>

      <h2>Cartographie</h2>
      <ul class="credits-list">
        <li>Fond de carte : © Esri, HERE, Garmin (World Light / Dark Gray Canvas)</li>
        <li>© ${ext('https://www.openstreetmap.org/copyright', 'contributeurs OpenStreetMap')} (ODbL)</li>
      </ul>

      <h2>Photos</h2>
      <ul class="credits-list">${DISCOVER.map(d => `<li>${esc(d.name)} : ${ext(d.photo.page, d.photo.author)}, ${esc(d.photo.license)}, Wikimedia Commons</li>`).join('')}</ul>

      <h2>Logiciels et polices</h2>
      <ul class="credits-list">
        <li>${ext('https://leafletjs.com', 'Leaflet')} (BSD-2-Clause)</li>
        <li>Police ${ext('https://www.lexend.com', 'Lexend')} (SIL Open Font License)</li>
        <li>Pictogrammes inspirés de ${ext('https://tabler.io/icons', 'Tabler Icons')} (MIT) et ${ext('https://lucide.dev', 'Lucide')} (ISC)</li>
      </ul>

      <h2>Vie privée</h2>
      <p>Aucun compte, aucune publicité. Vos favoris, préférences d’affichage et horaires hors ligne restent sur votre appareil.
        Vos abonnements ne sont envoyés à notre serveur que pour calculer le prix d’un itinéraire.</p>
      <p><a href="/mentions-legales" id="about-legal">Mentions légales et confidentialité</a></p>

      <p class="about-copyright">© ${copyrightYears()} Marc Wabnitz · ${ext('https://github.com/kr0wab/grenzr', 'Code source')} sous licence ${ext('https://www.gnu.org/licenses/agpl-3.0.html', 'AGPL-3.0')}<br>
        <span>Les données, cartes et photos restent sous leurs licences respectives (voir ci-dessus). Le nom et le logo Grenzr ne sont pas couverts par la licence du code.</span></p>
    </div>`).querySelector('#about-legal').addEventListener('click', e => {
    e.preventDefault();
    openLegal({ label: 'À propos', go: openCredits });
  });
}

// Mentions légales : contenu de la page /mentions-legales, affiché dans le volet (une seule source)
async function openLegal(back = null) {
  const d = openDetail('<div id="legal"><p class="meta">Chargement…</p></div>', back);
  const box = d.querySelector('#legal');
  try {
    const res = await fetch('/mentions-legales.html');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    box.innerHTML = new DOMParser().parseFromString(await res.text(), 'text/html').querySelector('main').innerHTML;
    if (box.isConnected) focusTitle(box);
  } catch {
    box.innerHTML = '<p class="meta">Page indisponible pour le moment. <a href="/mentions-legales">Ouvrir la page</a></p>';
  }
}

// ---------- détails ----------
// back : { label, go } pour revenir à la fiche d'où l'on vient (arrêt, itinéraire) ; sinon retour à l'onglet
// flèche retour dessinée (le caractère « ← » sort trop fin avec certaines polices, sur Android notamment)
const BACK_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5M11 6l-6 6 6 6"/></svg>';
// Focus d'un écran à l'autre (clavier, lecteurs d'écran) : une fiche ouverte reçoit le focus sur son titre ;
// au retour, il revient sur l'élément qui l'avait ouverte. openers : ces éléments, un par fiche empilée.
// Repérés par leur sélecteur (l'écran est souvent redessiné) et au clic (Safari ne met pas le focus sur les boutons).
let openers = [], stacking = true, lastActivated = null;
document.addEventListener('click', e => { lastActivated = e.target.closest?.('button, a, [role="button"]') ?? null; }, true);
function selectorOf(el) {
  if (!el) return null;
  if (el.id) return `#${CSS.escape(el.id)}`;
  const data = [...el.attributes].filter(a => a.name.startsWith('data-'));
  return data.length ? el.tagName.toLowerCase() + data.map(a => `[${a.name}="${CSS.escape(a.value)}"]`).join('') : null;
}
// redessine sans empiler de nouvelle fiche (retour, changement de sens)
function withoutStacking(fn) { stacking = false; try { fn(); } finally { stacking = true; } }
function focusTitle(root) {
  const h = root.querySelector('h3');
  if (!h) return;
  h.tabIndex = -1;
  h.setAttribute('aria-level', '2');   // sous le titre de l'app (h1)
  const text = h.cloneNode(true);
  text.querySelectorAll('[aria-hidden="true"]').forEach(x => x.remove());   // chiffres des badges 60x, écrits deux fois
  setTitle(h.dataset.title ?? text.textContent);
  h.focus({ preventScroll: true });
}
function goBack(back) {
  const opener = openers.pop();
  withoutStacking(() => (back ? back.go() : showTab(state.activeTab)));
  const el = opener && [...document.querySelectorAll(opener)].find(x => x.getClientRects().length);
  if (el) el.focus({ preventScroll: false });
  else if ($('#view-detail').hidden) document.querySelector(`.tabs [data-tab="${state.activeTab}"]`).focus({ preventScroll: true });
}
function openDetail(html, back = null, fav = null) {
  expandSheet();   // avant les recadrages de la carte (fitBounds) qui suivent
  clearInterval(state.refreshTimer);
  for (const v of ['lines', 'route', 'mobility', 'settings']) $(`#view-${v}`).hidden = true;
  const d = $('#view-detail');
  if (d.hidden) openers = [];
  if (stacking) openers.push(selectorOf(lastActivated));
  d.hidden = false;
  d.innerHTML = `<div class="detail-bar"><button class="back" id="back" aria-label="Retour${back?.label ? ` : ${esc(back.label)}` : ''}" title="Retour${back?.label ? ` : ${esc(back.label)}` : ''}">${BACK_ICON}</button>${fav ? starHtml(fav) : ''}</div>${html}`;
  if (fav) bindStar(d, fav);
  d.scrollTop = 0;
  $('#back').addEventListener('click', () => goBack(back));
  focusTitle(d);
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
    <div id="line-alerts"></div>
    <div class="dir-switch">${l.directions.map((d, i) => `<button data-dir="${i}" aria-pressed="${i === dirIdx}" aria-label="Vers ${esc(l.dirLabels?.[i] ?? stations[d.at(-1)].name)}">${dirPill(l.dirLabels?.[i] ?? stations[d.at(-1)].name)}</button>`).join('')}</div>
    <ol class="stops" style="--c:#${l.color}">${dir.map((i, k) => {
      // commune affichée seulement quand elle change (séparateur avec le nom, et le pays)
      const s = stations[i], prev = k ? stations[dir[k - 1]] : null;
      const sep = s.commune && s.commune !== prev?.commune
        ? `<li class="commune-sep" aria-hidden="true"><span>${esc(s.commune)}</span> ${flag(s.country)}</li>` : '';
      return `${sep}
      <li data-station-id="${esc(s.id)}"><button data-station="${esc(s.id)}">${esc(s.name)}${s.commune ? `<span class="sr-only">, ${esc(s.commune)}</span>` : ''}
        ${s.lines.some(x => x !== id) ? `<span class="transfers"><span class="sr-only">. Correspondances : </span>${sortLineIds(s.lines.filter(x => x !== id)).map(miniBadge).join('<span class="sr-only">, </span>')}</span>` : ''}</button></li>`;
    }).join('')}
    </ol>`, back, { type: 'line', id });
  d.querySelectorAll('[data-dir]').forEach(b => b.addEventListener('click', () => {
    withoutStacking(() => openLine(id, +b.dataset.dir, { back }));
    $(`#view-detail [data-dir="${b.dataset.dir}"]`).focus({ preventScroll: true });
  }));
  loadAlerts().then(r => { const box = d.querySelector('#line-alerts'); if (box) box.innerHTML = alertCards(r.alerts.filter(a => a.lines.includes(id)), { fold: 2 }); });
  // un arrêt ouvert depuis la ligne revient à la ligne (dans le même sens, avec son propre retour)
  const toLine = { label: `Ligne ${l.label ?? l.code}`, go: () => openLine(id, dirIdx, { back }) };
  d.querySelectorAll('[data-station]').forEach(b => b.addEventListener('click', () => openStation(b.dataset.station, { back: toLine, line: id, dir: dirIdx })));
  layers.highlight.clearLayers();
  focusLine(true);
  setVehicleFocus({ type: 'line', id });   // les véhicules de cette ligne apparaissent sur la carte
  const shape = L.polyline(l.shapes[dirIdx] ?? l.shapes[0], { color: `#${l.color}`, weight: 8, opacity: 1 }).addTo(layers.highlight);
  // arrêts dessinés à la position du quai de cette ligne (la station fusionnée peut être à 100–200 m)
  dir.forEach((i, k) => L.circleMarker(l.stopPos?.[dirIdx]?.[k] ?? [stations[i].lat, stations[i].lon], { radius: 5, color: `#${l.color}`, weight: 3, fillColor: mapGround(), fillOpacity: 1 })
    .bindTooltip(esc(stations[i].name)).on('click', () => openStation(stations[i].id, { back: toLine, line: id, dir: dirIdx })).addTo(layers.highlight));
  if (!keepView) map.fitBounds(shape.getBounds(), { padding: [30, 30] });
}

const depsUrl = (stationId, only, at = null) => `/api/departures?station=${encodeURIComponent(stationId)}`
  + (only ? `&line=${encodeURIComponent(only.line)}${only.dir != null ? `&dir=${only.dir}` : ''}` : '')
  + (at ? `&at=${encodeURIComponent(at.toISOString())}` : '');
// Fiche arrêt. Les badges de ligne filtrent les départs (un toucher : cette ligne ; encore : toutes).
// line, dir : filtre de départ, quand on vient de Lignes › ligne (cette ligne, dans ce sens).
// at : horaires à partir de cette date (cadran à droite des sens) ; null : maintenant, en temps réel.
// L'étoile enregistre l'arrêt avec le filtre en cours (arrêt seul, arrêt + ligne, arrêt + ligne + sens).
async function openStation(id, { back = null, line = null, dir = null, at = null } = {}) {
  const s = state.stationById.get(String(id));
  let only = line ? { line, dir: dir ?? null } : null;   // dir null : les deux sens
  const stIdx = state.network.stations.indexOf(s);
  const stopFav = () => ({ type: 'stop', id: String(s.id), ...(only ? { line: only.line, ...(only.dir != null ? { dir: only.dir } : {}) } : {}) });
  const d = openDetail(`
    <h3>${esc(s.name)} ${flag(s.country)}</h3>
    ${s.commune ? `<p class="meta">${esc(s.commune)}</p>` : ''}
    <p class="meta line-filters" role="group" aria-label="Filtrer les départs par ligne">${sortLineIds(s.lines).map(l => `<button type="button" class="line-filter" data-filter="${esc(l.id)}" aria-pressed="false" title="Départs de la ligne ${esc(l.label ?? '')}">${badge(l)}</button>`).join('')}</p>
    <p class="route-shortcuts"><button data-route="from">Partir d’ici</button><button data-route="to">Y aller</button></p>
    <div id="stop-alerts"></div>
    <div class="dep-head"><h2>Prochains départs</h2><button type="button" class="dep-clock">${svgIco(CLOCK_ICON)}<span></span></button></div>
    <p class="dep-filter dir-switch" hidden></p>
    <div id="deps"><p class="empty">Chargement…</p></div>
    ${s.chBoard ? `<h2>${esc(s.chBoard.label)}</h2><div id="chdeps"><p class="empty">Chargement…</p></div>` : ''}`, back, stopFav());
  // une ligne ouverte depuis cet arrêt revient ici, avec le même filtre
  const toStation = { label: s.name, go: () => openStation(s.id, { back, line: only?.line ?? null, dir: only?.dir ?? null, at }) };
  d.querySelectorAll('[data-route]').forEach(b => b.addEventListener('click', () => routeFromStation(s, b.dataset.route)));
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

  // filtre : badges enfoncés, rappel du sens, étoile
  const syncFilter = () => {
    d.querySelectorAll('.line-filter').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.filter === only?.line)));
    d.querySelector('.line-filters').classList.toggle('filtered', !!only);
    // sens de la ligne choisie : pastilles « → Bâle » / « → Village-Neuf » (un toucher : ce sens ; encore : les deux).
    // Seulement les sens qui partent de cet arrêt (pas ceux dont il est le terminus).
    // Arrêt desservi par une seule ligne : ses sens s'affichent d'office, sans toucher le badge
    const bar = d.querySelector('.dep-filter');
    const dirLine = only?.line ?? (s.lines.length === 1 ? s.lines[0] : null);
    const l = dirLine && state.lineById.get(dirLine);
    const dirs = l ? l.directions.map((stops, i) => ({ i, k: stops.indexOf(stIdx) })).filter(x => x.k >= 0 && x.k < l.directions[x.i].length - 1).map(x => x.i) : [];
    bar.hidden = dirs.length < 2;
    bar.innerHTML = dirs.length < 2 ? '' : dirs.map(i => `<button type="button" data-dirf="${i}" aria-pressed="${only?.dir === i}">${dirPill(favDirLabel({ line: dirLine, dir: i }))}</button>`).join('');
    bar.querySelectorAll('[data-dirf]').forEach(b => b.addEventListener('click', () => {
      const dir = only?.dir === +b.dataset.dirf ? null : +b.dataset.dirf;
      // sens désélectionné sur un arrêt à une seule ligne : retour à l'arrêt sans filtre
      setFilter(dir == null && s.lines.length === 1 ? null : { line: dirLine, dir });
    }));
    const star = d.querySelector('.detail-bar .fav-star');
    if (star) { star.outerHTML = starHtml(stopFav()); bindStar(d.querySelector('.detail-bar'), stopFav()); }
  };
  const setFilter = f => {
    only = f;
    syncFilter();
    $('#deps').innerHTML = '<p class="empty">Chargement…</p>';
    load(true);
  };
  d.querySelectorAll('.line-filter').forEach(b => b.addEventListener('click', () => setFilter(only?.line === b.dataset.filter ? null : { line: b.dataset.filter, dir: null })));
  // cadran : date et heure des horaires affichés (libellé seulement quand ce n'est pas « maintenant »)
  const clock = d.querySelector('.dep-clock');
  const syncClock = () => {
    clock.classList.toggle('set', !!at);
    clock.querySelector('span').textContent = at ? `${pickDayWord(at, true)}, ${timeFmt.format(at)}` : '';
    clock.setAttribute('aria-label', at ? `Horaires à partir de ${clock.textContent}, changer` : 'Choisir la date et l’heure des départs');
  };
  clock.addEventListener('click', async () => {
    const r = await pickDateTime(at);
    if (r === undefined) return;   // fermé sans choisir
    at = r;
    syncClock();
    $('#deps').innerHTML = '<p class="empty">Chargement…</p>';
    load(true);
  });
  syncClock();
  let loadSeq = 0;
  const load = async (say = false) => {   // say : annoncer le résultat (ouverture, filtre, date), pas à chaque actualisation
    const my = ++loadSeq;
    try {
      const r = await getDepartures(depsUrl(s.id, only, at), s.id, only, at);
      if (my !== loadSeq) return;   // filtre changé entre-temps
      const board = [...(r.alerts ?? []), ...(r.tripAlerts ?? [])];
      const byId = new Map(board.map(a => [a.id, a]));
      const open = new Set([...d.querySelectorAll('#stop-alerts details[open]')].map(x => x.dataset.id));
      const focusedAlert = document.activeElement?.closest('#stop-alerts details.alert')?.dataset.id;
      if ($('#stop-alerts')) {
        const more = d.querySelector('#stop-alerts .alert-more')?.open;
        $('#stop-alerts').innerHTML = alertCards(board, { withLines: true, fold: 2 });
        $('#stop-alerts').querySelectorAll('details.alert').forEach((x, i) => { x.dataset.id = board[i].id; x.open = open.has(board[i].id); });
        const m = d.querySelector('#stop-alerts .alert-more'); if (m) m.open = !!more;
      }
      if (focusedAlert) d.querySelector(`#stop-alerts details[data-id="${CSS.escape(focusedAlert)}"] > summary`)?.focus({ preventScroll: true });
      const deps = liveDeps(r);
      // la liste est redessinée : le focus reste sur le même départ (ou passe au premier s'il est parti)
      const focused = $('#deps')?.contains(document.activeElement) ? selectorOf(document.activeElement) : null;
      if ($('#deps')) $('#deps').innerHTML = offlineNote(r) + (!deps.length ? '<p class="empty">Aucun départ prévu cette semaine.</p>'
        : deps.map(x => depRow(x, byId, !!at)).join(''))
        + ((r.later || !deps.length) ? flexHint(s) : '')
        + (r.realtimeOk || r.offline ? '' : '<p class="note">Temps réel Distribus indisponible : horaires théoriques.</p>');
      if (focused) ($('#deps').querySelector(focused) ?? $('#deps').querySelector('.dep[data-key]'))?.focus({ preventScroll: true });
      if (say && clock.isConnected) announce(deps.length ? `${plural(deps.length, 'départ')}. Prochain : ligne ${deps[0].label ?? deps[0].line ?? ''} vers ${deps[0].headsign} à ${timeFmt.format(new Date(deps[0].expected ?? deps[0].scheduled))}` : 'Aucun départ prévu cette semaine');
    } catch { $('#deps') && ($('#deps').innerHTML = `<p class="empty">${offlineStatus().online ? 'Impossible de charger les départs.' : 'Hors ligne : départs indisponibles pour cet arrêt.'}</p>${offlineHelp()}`); }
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
  syncFilter();
  await load(true);
  state.refreshTimer = setInterval(() => load(), 30_000);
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

// ---------- sélecteur date et heure (fiche arrêt) ----------
const CLOCK_ICON = 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM12 7v5l3 2';
const PICK_DAYS = [-1, 30];   // de la veille à J+30
const PICK_ROW = 44;          // hauteur d'une ligne de roue (px), comme dans le CSS
const pickDateFmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const pad2 = n => String(n).padStart(2, '0');
// jour de Paris décalé de off jours, au format AAAA-MM-JJ
function pickYmd(off) {
  const [y, m, d] = ymdFmt.format(new Date()).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + off)).toISOString().slice(0, 10);
}
function pickDayText(off, cap = false) {
  if (off === 0) return cap ? 'Aujourd’hui' : '';
  if (off === 1) return cap ? 'Demain' : 'demain';
  if (off === -1) return cap ? 'Hier' : 'hier';
  return pickDateFmt.format(new Date(`${pickYmd(off)}T12:00:00Z`));
}
const pickOffset = date => Math.round((Date.parse(`${ymdFmt.format(date)}T12:00:00Z`) - Date.parse(`${pickYmd(0)}T12:00:00Z`)) / 86400_000);
const pickDayWord = (date, cap = false) => pickDayText(pickOffset(date), cap);

// Feuille du bas : raccourcis, trois roues (jour, heure, minute), « Maintenant » et « Partir à … ».
// Résout la date choisie, null pour « Maintenant », undefined si fermée sans choisir.
function pickDateTime(initial = null) {
  return new Promise(resolve => {
    const days = Array.from({ length: PICK_DAYS[1] - PICK_DAYS[0] + 1 }, (_, i) => PICK_DAYS[0] + i);
    const wheel = (k, label, items) => `<div class="dt-wheel" data-w="${k}" tabindex="0" role="listbox" aria-label="${label}">${items.map((t, i) => `<div class="dt-item" role="option" id="dt-${k}-${i}" data-i="${i}" aria-selected="false">${t}</div>`).join('')}</div>`;
    const back = document.createElement('div');
    back.className = 'dt-backdrop';
    back.innerHTML = `<div class="dt-sheet" role="dialog" aria-modal="true" aria-label="Date et heure des départs">
      <div class="dt-handle"></div>
      <div class="dt-chips">${[['Dans 30 min', 30], ['Dans 1 h', 60], ['Dans 2 h', 120], ['Demain 7 h', 'morning'], ['Ce soir 20 h', 'evening']]
        .map(([t, v]) => `<button type="button" data-chip="${v}">${t}</button>`).join('')}</div>
      <div class="dt-wheels"><div class="dt-band"></div>
        ${wheel('day', 'Jour', days.map(o => pickDayText(o, true)))}${wheel('h', 'Heure', Array.from({ length: 24 }, (_, i) => pad2(i)))}${wheel('m', 'Minutes', Array.from({ length: 12 }, (_, i) => pad2(i * 5)))}
      </div>
      <div class="dt-actions"><button type="button" class="dt-now">Maintenant</button><button type="button" class="dt-go"></button></div>
    </div>`;
    // le reste de l'app est inerte tant que la feuille est ouverte ; le focus revient ensuite au bouton qui l'a ouverte
    const opener = lastActivated;
    document.body.append(back);
    sheetApp.inert = true;
    const W = Object.fromEntries([...back.querySelectorAll('.dt-wheel')].map(w => [w.dataset.w, w]));
    const idx = w => Math.max(0, Math.min(w.children.length - 1, Math.round(w.scrollTop / PICK_ROW)));
    const chosen = () => {
      const off = days[idx(W.day)], h = idx(W.h), m = idx(W.m) * 5;
      return { off, h, m, date: new Date(parisIso(`${pickYmd(off)}T${pad2(h)}:${pad2(m)}`)) };
    };
    const paint = () => {
      for (const w of Object.values(W)) {
        const i = idx(w), on = w.children[i];
        if (w.getAttribute('aria-activedescendant') === on.id) continue;
        const old = w.querySelector('.on');
        if (old) { old.classList.remove('on'); old.setAttribute('aria-selected', 'false'); }
        on.classList.add('on'); on.setAttribute('aria-selected', 'true');
        w.setAttribute('aria-activedescendant', on.id);
      }
      const c = chosen(), word = pickDayText(c.off);
      back.querySelector('.dt-go').textContent = `Partir ${word ? word + ' ' : ''}à ${pad2(c.h)}:${pad2(c.m)}`;
    };
    // place les roues sur une date (minutes arrondies aux 5 min les plus proches)
    const setTo = (date, smooth) => {
      const t = new Date(Math.round(date.getTime() / 300_000) * 300_000);
      const p = parisParts(t);
      const off = Math.max(PICK_DAYS[0], Math.min(PICK_DAYS[1], pickOffset(t)));
      const go = (w, i) => w.scrollTo({ top: i * PICK_ROW, behavior: smooth ? 'smooth' : 'instant' });
      go(W.day, off - PICK_DAYS[0]); go(W.h, +p.hour); go(W.m, +p.minute / 5);
      paint();
    };
    let raf = 0;
    for (const w of Object.values(W)) {
      w.addEventListener('scroll', () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(paint); }, { passive: true });
      w.addEventListener('click', e => { const it = e.target.closest('.dt-item'); if (it) w.scrollTo({ top: it.dataset.i * PICK_ROW, behavior: 'smooth' }); });
      w.addEventListener('keydown', e => {
        const to = { ArrowUp: idx(w) - 1, ArrowDown: idx(w) + 1, Home: 0, End: w.children.length - 1 }[e.key];
        if (to !== undefined) { e.preventDefault(); w.scrollTo({ top: to * PICK_ROW, behavior: 'instant' }); }
      });
    }
    back.querySelectorAll('[data-chip]').forEach(b => b.addEventListener('click', () => {
      const v = b.dataset.chip;
      if (v === 'morning' || v === 'evening') {
        const off = v === 'morning' ? 1 : 0;
        return setTo(new Date(parisIso(`${pickYmd(off)}T${v === 'morning' ? '07' : '20'}:00`)), true);
      }
      setTo(new Date(Date.now() + v * 60_000), true);
    }));
    const close = value => {
      document.removeEventListener('keydown', onKey);
      back.classList.remove('open');
      sheetApp.inert = false;
      if (opener?.isConnected) opener.focus({ preventScroll: true });
      setTimeout(() => back.remove(), 250);
      resolve(value);
    };
    const onKey = e => { if (e.key === 'Escape') close(undefined); };
    document.addEventListener('keydown', onKey);
    back.addEventListener('click', e => { if (e.target === back) close(undefined); });
    back.querySelector('.dt-now').addEventListener('click', () => close(null));
    back.querySelector('.dt-go').addEventListener('click', () => {
      const c = chosen();
      // l'heure actuelle (à 5 min près) revient à « maintenant », en temps réel
      close(Math.abs(c.date - Date.now()) < 5 * 60_000 ? null : c.date);
    });
    // par défaut : la date déjà choisie, sinon maintenant arrondi aux 5 min suivantes
    requestAnimationFrame(() => {
      setTo(initial ?? new Date(Math.ceil(Date.now() / 300_000) * 300_000), false);
      back.classList.add('open');
      W.day.focus({ preventScroll: true });
    });
  });
}

// ---------- infos trafic ----------
const ALERT_SOURCES = { sncf: 'SNCF', fluo68: 'Fluo Grand Est', ch: 'Transports publics suisses', distribus: 'Distribus' };
const ALERT_ICON = 'M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z';
// Cartes repliables (titre, chevron) ; withLines : petits badges des lignes concernées
// fold : au-delà, les cartes suivantes sont repliées derrière « N autres infos trafic »
function alertCards(list, { withLines = false, fold = Infinity } = {}) {
  if (!list?.length) return '';
  const cards = list.map(a => {
    const meta = a.trains?.length ? `Train ${a.trains.join(', ')}` : '';
    const lines = withLines && a.lines.length ? `<span class="alert-lines">${sortLineIds(a.lines).map(miniBadge).join('')}</span>` : '';
    const sub = lines || meta ? `<span class="sub">${lines}${esc(meta)}</span>` : '';
    const body = (a.text || '').split(/\n+/).map(p => `<p>${esc(p)}</p>`).join('');
    return `<details class="alert ${a.from ? 'upcoming' : ''}"><summary>${svgIco(ALERT_ICON, 'alert-ico')}
      <span class="txt"><span class="title">${esc(a.title)}</span>${sub}</span>${svgIco('m9 6 6 6-6 6', 'alert-chev')}</summary>
      <div class="alert-body">${body}${a.url ? `<p><a href="${esc(a.url)}" target="_blank" rel="noopener">Plus d’infos sur le site ${esc(ALERT_SOURCES[a.source] ?? '')}</a></p>` : ''}</div></details>`;
  });
  const n = cards.length - fold;
  return `<div class="alerts">${n > 1 ? `${cards.slice(0, fold).join('')}<details class="alert-more"><summary>${n} autres infos trafic</summary><div class="alerts">${cards.slice(fold).join('')}</div></details>` : cards.join('')}</div>`;
}
// Vue d'ensemble (alertes de ligne et de réseau), gardée 2 min
let alertsCache = null;
async function loadAlerts() {
  if (alertsCache && Date.now() - alertsCache.at < 120_000) return alertsCache.data;
  try { alertsCache = { at: Date.now(), data: await fetch('/api/alerts').then(r => r.json()) }; }
  catch { return alertsCache?.data ?? { alerts: [] }; }
  return alertsCache.data;
}

// ---------- hors ligne : rappel au-dessus des départs ----------
const shortDate = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'Europe/Paris' });
// copie de départs consultés plus tôt : on retire ceux déjà passés
const liveDeps = r => (r.offline?.source === 'snapshot'
  ? r.departures.filter(x => new Date(x.expected ?? x.scheduled) > Date.now() - 60_000) : r.departures ?? []);
function offlineNote(r, compact = false) {
  const o = r.offline;
  if (!o) return '';
  if (o.source === 'snapshot') {
    const at = o.at ? `${dayLabel(new Date(o.at))}${timeFmt.format(new Date(o.at))}` : null;
    return `<p class="offline-note">Hors ligne · départs consultés${at ? ` à ${esc(at)}` : ''}${compact ? '' : ', sans les retards'}</p>`;
  }
  const stale = o.stale.map(x => state.lineById.get(x.id)).filter(Boolean);
  return `<p class="offline-note">Hors ligne · horaires théoriques${o.generatedAt ? ` du ${esc(shortDate.format(new Date(o.generatedAt)))}` : ''}</p>`
    + (stale.length ? `<p class="note">Horaires pas encore connus pour ${stale.map(l => esc(l.label ?? l.code)).join(', ')} : reconnectez-vous pour les mettre à jour.</p>` : '');
}
// sans horaires complets sur le téléphone : expliquer comment les avoir
function offlineHelp() {
  if (offlineStatus().pack && entitlement().ok) return '';
  return '<p class="meta">Activez « Horaires hors ligne » dans Réglages, avec du réseau, pour consulter tous les départs sans connexion.</p>';
}

// abs : toujours l'heure (horaires d'une date choisie), jamais « N min »
function depRow(x, alertsById = null, abs = false) {
  const sched = new Date(x.scheduled);
  const exp = x.expected ? new Date(x.expected) : sched;
  const mins = Math.round((exp - Date.now()) / 60000);
  const rel = abs ? dayLabel(exp) + timeFmt.format(exp) : mins <= 0 ? 'à l’instant' : mins < 60 ? `${mins} min` : dayLabel(exp) + timeFmt.format(exp);
  let sub = x.realtime ? (x.delayMin > 0 ? `Retard ${x.delayMin} min` : 'à l’heure') : '';
  if (x.cancelled) sub = 'supprimé';
  const cls = x.cancelled ? '' : x.delayMin > 0 ? 'late' : x.realtime ? 'rt' : '';
  return `<div class="dep ${x.cancelled ? 'cancelled' : ''}" data-key="${esc(x.lineId)}|${x.dir ?? 0}" data-at="${esc(x.scheduled)}" role="button" tabindex="0" title="Voir la ligne dans ce sens">${badge(x)}
    <span class="to">${esc(x.headsign)}${x.alerts?.length && alertsById ? `<small class="dep-alert">${svgIco(ALERT_ICON)}${esc(alertsById.get(x.alerts[0])?.title ?? '')}</small>` : ''}</span>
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
    // hors du parcours au clavier (plus de 300 repères) : la liste et la recherche de l'onglet donnent les mêmes stations
    L.marker([s.lat, s.lon], { icon, title: s.name, keyboard: false })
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
const PROVIDER_COLORS = { velospot: '#A3238E', 'velo-fluo': '#0069B4', citiz: '#00857B' };
const PICTOS = {
  bike: `<circle cx="8.6" cy="16.4" r="3.4"/><circle cx="19.4" cy="16.4" r="3.4"/>
    <path d="M8.6 16.4l3.4-5.8h5.7l1.7 5.8M12 10.6l2.7 5.8H8.6M17.7 10.6l-.7-2h2M11 8.6h2.4"/>`,
  car: `<path d="M7 17.5v-3.2l1.8-4.1c.3-.7.9-1.1 1.6-1.1h7.2c.7 0 1.3.4 1.6 1.1l1.8 4.1v3.2z"/>
    <path d="M7.8 14.3h12.4"/><circle cx="10.2" cy="19" r="1.4"/><circle cx="17.8" cy="19" r="1.4"/>`,
};
function mobilityPin(s) {
  const color = PROVIDER_COLORS[s.provider] ?? (s.kind === 'car' ? '#7c3aed' : '#0f766e');
  return `<div class="mobility-pin ${s.kind}"><span class="mobility-dot" style="background:${color}"></span><svg viewBox="0 0 28 28" width="28" height="28" aria-hidden="true">
    <circle cx="14" cy="14" r="13" fill="${color}" stroke="#fff" stroke-width="2"/>
    <g fill="none" stroke="#fff" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round">${PICTOS[s.kind] ?? PICTOS.bike}</g>
  </svg><span class="mobility-count" style="color:${color};border-color:${color}">${s.available ?? '?'}</span></div>`;
}
const cleanName = n => n.replace(/\s+-\s+Basel$/, '');


// Liste Vélos & autos : Citiz, Vélo Fluo, puis Velospot (seulement Huningue, les autres par recherche)
const PROVIDER_ORDER = ['citiz', 'velo-fluo', 'velospot'];
function mobilityRow(s) {
  return `<li><button class="row" data-lat="${s.lat}" data-lon="${s.lon}">
        <span class="mob-pin ${s.kind} ${s.provider}">${s.available ?? '?'}</span>
        <span class="txt"><span class="title">${esc(cleanName(s.name))} ${flag(s.country)}</span>
        <span class="sub">${s.available ?? '?'} ${s.kind === 'car' ? 'voiture(s)' : 'vélo(s)'} disponible(s)</span></span>
      </button></li>`;
}
const searchBox = (id, label, placeholder = 'Chercher une station') => `<div class="search-box velospot-search"><input class="search" id="${id}" type="search" autocomplete="off"
        placeholder="${placeholder}" aria-label="${label}">${SEARCH_ICO}</div>
      <ul class="list" id="${id}-results"></ul>`;
// Recherche (2 lettres min., sans accents, 20 résultats) branchée sur un champ de la liste
function bindSearch(el, id, items, text, row, query, empty = 'Aucune station trouvée.') {
  const input = el.querySelector('#' + id);
  if (!input) return;
  const out = el.querySelector(`#${id}-results`);
  const search = () => {
    const q = fold(input.value.trim());
    if (q.length < 2) { out.innerHTML = ''; return; }
    const hits = items.filter(x => fold(text(x)).includes(q));
    out.innerHTML = hits.length ? hits.slice(0, 20).map(row).join('') + (hits.length > 20 ? `<li class="meta">+ ${hits.length - 20} autres : précisez la recherche</li>` : '')
      : `<li class="empty">${empty}</li>`;
  };
  input.addEventListener('input', () => { search(); if (fold(input.value.trim()).length >= 2) announce(plural(out.querySelectorAll('button').length, 'station').replace('Aucun ', 'Aucune ')); });
  // rafraîchissement des disponibilités (toutes les minutes) : la recherche en cours est gardée
  if (query) { input.value = query; search(); }
}
function renderMobility() {
  const el = $('#view-mobility');
  if (!mobilityData) { el.innerHTML = '<p class="empty">Chargement…</p>'; return; }
  const byName = (a, b) => cleanName(a.name).localeCompare(cleanName(b.name), 'fr');
  const groups = Map.groupBy(mobilityData.stations, s => s.provider);
  // saisie en cours dans la recherche : pas de réaffichage (le clavier se fermerait)
  if (document.activeElement?.id === 'velospot-search') return;
  const query = el.querySelector('#velospot-search')?.value ?? '';
  el.innerHTML = PROVIDER_ORDER.filter(p => groups.has(p)).map(p => {
    const list = groups.get(p).sort(byName);
    const head = `<h2>${esc(list[0].providerLabel)}</h2><p class="meta">${esc(list[0].note ?? '')}</p>`;
    if (p !== 'velospot') return `${head}<ul class="list">${list.map(mobilityRow).join('')}</ul>`;
    // Velospot : plus de 300 stations à Bâle ; on montre celles côté France, le reste se cherche par nom
    const near = list.filter(s => s.country === 'FR');
    return `${head}<ul class="list">${near.map(mobilityRow).join('')}</ul>
      ${searchBox('velospot-search', 'Chercher une station Velospot')}`;
  }).join('')
    + (mobilityData.freeVehicles.length ? `<p class="meta">+ ${mobilityData.freeVehicles.length} vélo(s) Velospot en flotte libre côté France/Allemagne (sur la carte).</p>` : '')
    + (mobilityData.errors.length ? `<div class="note">Indisponible : ${mobilityData.errors.map(e => esc(e.provider)).join(', ')}</div>` : '')
    + `<p class="meta">Mis à jour à ${timeFmt.format(new Date(mobilityData.updatedAt))}</p>`;
  el.onclick = e => {
    const b = e.target.closest('[data-lat]'); if (b) map.setView([+b.dataset.lat, +b.dataset.lon], 17);
  };
  bindSearch(el, 'velospot-search', (groups.get('velospot') ?? []).sort(byName), s => s.name, mobilityRow, query);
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
    <g fill="none" stroke="#${textOn(v.color, v.textColor)}" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round">${VEHICLE_PICTOS[v.mode] ?? VEHICLE_PICTOS.bus}</g>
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
  if (!layer) { layer = document.createElement('li'); layer.className = 'stop-vehicles'; layer.setAttribute('aria-hidden', 'true'); list.prepend(layer); }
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
// Hors de la zone couverte : pas de point ni de position de repli ; on arrête de suivre l'usager et un message
// s'affiche en haut de la carte. Le bouton « cible » permet de réessayer.
const REGION = L.latLngBounds([47.40, 7.10], [47.85, 7.95]);   // même cadre que la carte
// Tests en local uniquement : ?geo=lat,lon simule une position (ex. Madrid : ?geo=40.4168,-3.7038)
const IS_DEV = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
const DEV_GEO = IS_DEV ? new URLSearchParams(location.search).get('geo') : null;
const NEARBY_RADIUS = 800;   // mètres

const userHalo = L.circle([0, 0], { radius: 1, color: '#1a73e8', weight: 1, opacity: .35, fillColor: '#1a73e8', fillOpacity: .1, interactive: false });
const userDot = L.marker([0, 0], {
  icon: L.divIcon({ className: '', html: '<div class="user-dot"></div>', iconSize: [22, 22], iconAnchor: [11, 11] }),
  keyboard: false, zIndexOffset: 1000,
}).bindTooltip('').on('click', () => openNearby());
state.user = null;
let userCentered = false;

function placeUser(lat, lon, accuracy) {
  state.user = { lat, lon };
  syncLocate();
  if (state.route && !state.route.from) {
    state.route.from = myPlace();
    const input = $('#route-from');
    if (input && document.activeElement !== input) input.value = state.route.from.name;
    if (state.route.to) search();
  }
  locateControl.getContainer().querySelector('.locate-btn').classList.remove('pending');
  userDot.setLatLng([lat, lon]).setTooltipContent('Vous êtes ici<br><small>cliquez pour les arrêts proches</small>');
  userHalo.setLatLng([lat, lon]).setRadius(Math.min(accuracy ?? 0, 2000));
  if (!map.hasLayer(userDot)) { userHalo.addTo(map); userDot.addTo(map); }
  if (!userCentered) { userCentered = true; map.setView([lat, lon], 16); }
}
function removeUser() {
  state.user = null;
  userCentered = false;
  map.removeLayer(userDot); map.removeLayer(userHalo);
  syncLocate();
  locateControl.getContainer().querySelector('.locate-btn').classList.remove('pending');
}
let geoWatch = null;
function stopGeolocation() {
  if (geoWatch !== null) navigator.geolocation.clearWatch(geoWatch);
  geoWatch = null;
}
function onPosition({ coords }) {
  if (REGION.contains([coords.latitude, coords.longitude])) { hideMapToast(); return placeUser(coords.latitude, coords.longitude, coords.accuracy); }
  stopGeolocation();
  removeUser();
  showMapToast('Vous êtes en dehors de la zone couverte par Grenzr.');
}
function onPositionError(err) {
  console.info('Géolocalisation indisponible :', err.message);
  locateControl.getContainer().querySelector('.locate-btn').classList.remove('pending');
}
function startGeolocation() {
  if (DEV_GEO) {   // test en local
    const [lat, lon] = DEV_GEO.split(',').map(Number);
    return setTimeout(() => onPosition({ coords: { latitude: lat, longitude: lon, accuracy: 20 } }), 300);
  }
  if (!navigator.geolocation) return onPositionError({ message: 'non prise en charge' });
  stopGeolocation();
  geoWatch = navigator.geolocation.watchPosition(onPosition, onPositionError, { enableHighAccuracy: true, maximumAge: 30_000, timeout: 20_000 });
}

// Message en haut de la carte (position hors zone…), refermable, disparaît seul après 4 s
let mapToastTimer = null;
function showMapToast(text) {
  let el = map.getContainer().querySelector('.map-toast');
  if (!el) {
    el = L.DomUtil.create('div', 'map-toast', map.getContainer());
    el.setAttribute('role', 'status');
    el.innerHTML = `${gSvg('map-toast-g')}<span class="map-toast-text"></span>
      <button type="button" class="map-toast-close" aria-label="Fermer le message">×</button>`;
    L.DomEvent.disableClickPropagation(el);
    el.querySelector('.map-toast-close').addEventListener('click', hideMapToast);
  }
  el.querySelector('.map-toast-text').textContent = text;
  el.classList.remove('leaving');
  el.hidden = false;
  clearTimeout(mapToastTimer);
  mapToastTimer = setTimeout(hideMapToast, 4_000);
}
// fermeture en fondu (0,4 s, voir .map-toast.leaving), puis masqué ; immédiate si les animations sont réduites
function hideMapToast() {
  clearTimeout(mapToastTimer);
  const el = map.getContainer().querySelector('.map-toast');
  if (!el || el.hidden) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { el.hidden = true; return; }
  el.classList.add('leaving');
  mapToastTimer = setTimeout(() => { el.hidden = true; el.classList.remove('leaving'); }, 400);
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
// Bouton G (en bas à droite, sous la cible) : ouvre la page « À propos et crédits ».
const CreditsControl = L.Control.extend({
  options: { position: 'bottomright' },
  onAdd(m) {
    const box = L.DomUtil.create('div', 'map-credits');
    // même gabarit que le zoom et la cible : un lien dans une barre Leaflet
    const bar = L.DomUtil.create('div', 'leaflet-bar', box);
    const btn = L.DomUtil.create('a', 'map-credits-btn', bar);
    btn.href = '#'; btn.role = 'button'; btn.innerHTML = gSvg('credits-g'); btn.title = 'À propos de Grenzr et crédits';
    btn.setAttribute('aria-label', 'À propos de Grenzr et crédits');
    box.appendChild(m.attributionControl.getContainer());   // gardé (masqué) : le fond est crédité sur la page À propos
    L.DomEvent.disableClickPropagation(box);
    L.DomEvent.on(btn, 'click', e => { L.DomEvent.preventDefault(e); openCredits(); });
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
    <p class="meta">D’après votre position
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
  const combo = 'role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="route-suggest"';
  v.innerHTML = `
    <form class="route-form" autocomplete="off">
      <div class="route-fields">
        <label class="route-field"><span>De</span><input id="route-from" type="search" ${combo} placeholder="Arrêt, adresse ou lieu" value="${esc(r.from?.name ?? '')}"></label>
        <label class="route-field"><span>À</span><input id="route-to" type="search" ${combo} placeholder="Arrêt, adresse ou lieu" value="${esc(r.to?.name ?? '')}"></label>
        <button type="button" class="route-swap" title="Inverser départ et arrivée" aria-label="Inverser départ et arrivée">⇅</button>
      </div>
      <ul class="route-suggest" id="route-suggest" role="listbox" aria-label="Suggestions" hidden></ul>
      <div class="route-when">
        <select id="route-when" aria-label="Quand">
          <option value="now" ${r.when === 'now' ? 'selected' : ''}>Partir maintenant</option>
          <option value="depart" ${r.when === 'depart' ? 'selected' : ''}>Partir à</option>
          <option value="arrive" ${r.when === 'arrive' ? 'selected' : ''}>Arriver à</option>
        </select>
        <input id="route-time" type="datetime-local" ${r.when === 'now' ? 'hidden' : ''} value="${esc(r.time ?? localInputValue(new Date()))}">
      </div>
    </form>
    <div id="route-results" role="region" aria-label="Itinéraires" tabindex="-1"></div>`;
  const suggest = v.querySelector('.route-suggest');
  let active = null, timer = null, seq = 0;
  // liste de suggestions (motif « combobox ») : le focus reste dans le champ, picked est l'option désignée aux flèches
  let picked = -1;
  const setOpen = open => {
    suggest.hidden = !open;
    if (!open) pick(-1);
    for (const f of ['from', 'to']) v.querySelector(`#route-${f}`).setAttribute('aria-expanded', String(open && f === active));
  };
  const pick = i => {
    picked = i;
    suggest.querySelectorAll('[data-i]').forEach((o, k) => { o.setAttribute('aria-selected', String(k === i)); if (k === i) o.scrollIntoView({ block: 'nearest' }); });
    for (const f of ['from', 'to']) {
      const input = v.querySelector(`#route-${f}`);
      if (i >= 0 && f === active) input.setAttribute('aria-activedescendant', `route-opt-${i}`); else input.removeAttribute('aria-activedescendant');
    }
  };
  const choose = (field, place) => {
    r[field] = place; r.data = null;
    v.querySelector(`#route-${field}`).value = place.name;
    setOpen(false);
    if (field === 'from' && !r.to) v.querySelector('#route-to').focus();
    else if (r.from && r.to) { $('#route-results').focus({ preventScroll: true }); expandSheet(); }   // départ et arrivée choisis : volet normal, la carte montre le trajet
    search();
  };
  const showSuggestions = async (field, q) => {
    if (active !== field) setOpen(false);
    active = field;
    const items = [];
    if (myPlace() && (!q || fold('ma position').includes(fold(q)))) items.push(myPlace());
    const words = fold(q).split(/\s+/).filter(Boolean);
    const match = s => words.every(w => fold(`${s.name} ${s.commune}`).includes(w));
    // arrêts favoris en tête (tous quand le champ est vide), marqués d'une étoile
    const favStops = favStations();
    items.push(...favStops.filter(match).slice(0, 5).map(s => ({ ...stationPlace(s), fav: true })));
    // lieux pratiques (gare, aéroport…) : tous quand le champ est vide, sinon ceux qui correspondent
    const taken = new Set(favStops.map(s => String(s.id)));
    const practical = PRACTICAL.filter(d => !d.stationId || !taken.has(String(d.stationId)))
      .filter(d => words.every(w => fold(`${d.name} ${d.sub}`).includes(w)))
      .slice(0, words.length ? 3 : PRACTICAL.length)
      .map(d => ({ ...destPlace(d), sub: d.sub, icon: d.icon ?? 'stop' }));
    items.push(...practical);
    practical.forEach(p => p.stationId && taken.add(p.stationId));
    if (words.length) items.push(...state.network.stations
      .filter(s => s.lines.length && match(s) && !taken.has(String(s.id)))
      .slice(0, 5).map(stationPlace));
    const draw = (list, keep = -1) => {   // keep : option désignée, gardée quand les adresses s'ajoutent à la liste
      suggest.innerHTML = list.map((p, i) => `<li role="option" id="route-opt-${i}" data-i="${i}" aria-selected="false">
        <span aria-hidden="true" class="sg-ico ${p.fav ? 'fav' : p.icon ? 'practical' : p.kind}">${p.fav ? '★' : p.icon ? `<svg viewBox="0 0 24 24" aria-hidden="true">${DEST_ICONS[p.icon] ?? DEST_ICONS.stop}</svg>` : p.kind === 'me' ? '◉' : p.kind === 'stop' ? '●' : '⌂'}</span>
        <span>${esc(p.name)}${p.sub ? `<small>${esc(p.sub)}</small>` : ''}</span></li>`).join('');
      setOpen(!!list.length);
      pick(keep < list.length ? keep : -1);
      if (q.trim()) announce(plural(list.length, 'suggestion').replace('Aucun ', 'Aucune '));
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
        .map(g => ({ name: g.name, sub: [g.city, g.country !== 'FR' ? g.country : ''].filter(Boolean).join(' · '), lat: g.lat, lon: g.lon, kind: g.type === 'stop' ? 'stop' : 'address' }))], picked);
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
    input.addEventListener('blur', () => setTimeout(() => { if (active === field && document.activeElement !== input) setOpen(false); input.value = r[field]?.name ?? ''; }, 150));
    input.addEventListener('keydown', e => {
      const options = suggest.querySelectorAll('[data-i]'), open = !suggest.hidden;
      if (e.key === 'Enter') { e.preventDefault(); if (open) options[Math.max(0, picked)]?.dispatchEvent(new MouseEvent('mousedown')); }
      else if (e.key === 'Escape' && open) { e.preventDefault(); setOpen(false); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!open) return void showSuggestions(field, input.value === r[field]?.name ? '' : input.value);
        const n = options.length, down = e.key === 'ArrowDown';
        pick(down ? (picked + 1) % n : picked <= 0 ? n - 1 : picked - 1);
      }
    });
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
    if (r.key === key) { r.loading = false; if (state.activeTab === 'route' && !$('#view-route').hidden) {
      drawRouteResults();
      const its = r.data?.itineraries ?? [];
      announce(r.error ? 'Calcul d’itinéraire indisponible' : its.length ? `${plural(its.length, 'itinéraire')}. Le premier part à ${timeFmt.format(new Date(its[0].start))} et arrive à ${timeFmt.format(new Date(its[0].end))}` : 'Aucun itinéraire trouvé');
    } }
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
  if (r.error) {
    box.innerHTML = !offlineStatus().online || !navigator.onLine
      ? '<p class="note">Les itinéraires demandent du réseau. Hors ligne, les prochains départs restent disponibles depuis chaque arrêt (onglet Lignes) et vos arrêts favoris.</p>'
      : `<p class="note">Calcul d’itinéraire indisponible (${esc(r.error)}). Réessayez dans un instant.</p>`;
    return;
  }
  if (!d) { box.innerHTML = '<p class="empty">Recherche…</p>'; return; }
  const its = d.itineraries;
  const trip = tripFav();
  box.innerHTML = (trip ? `<div class="trip-bar"><span>${esc(r.from.name)} → ${esc(r.to.name)}</span>${starHtml(trip)}</div>` : '')
    + (its.length ? its.map((it, i) => {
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
  if (trip) bindStar(box, trip);
  focusLine(its.length > 0);   // seul l'itinéraire sur la carte ; les calques reviennent en quittant l'onglet
  if (its[0]) drawItinerary(its[0], true);
}

// Destinations proposées tant qu'aucune arrivée n'est choisie : favoris puis « À découvrir » (photos) ;
// les lieux pratiques (gare, aéroport…) sont proposés dans les suggestions des champs De / À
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
    ${routeFavsHtml()}
    <h2 class="discover-head">À découvrir
      <button type="button" class="photo-credits-btn" title="Crédits photo" aria-label="Crédits photo" aria-expanded="false" aria-controls="photo-credits">ⓘ</button></h2>
    <div class="discover-grid">${DISCOVER.map((d, i) => `
      <button class="discover-card" data-discover="${i}">
        <img src="${esc(d.photo.src)}" alt="" loading="lazy">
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
  bindRouteFavs(box);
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
  L.marker([a.lat, a.lon], { keyboard: false, icon: L.divIcon({ className: '', html: '<div class="route-pin start"></div>', iconSize: [16, 16], iconAnchor: [8, 8] }) }).addTo(g);
  L.marker([b.lat, b.lon], { keyboard: false, icon: L.divIcon({ className: '', html: '<div class="route-pin end"></div>', iconSize: [16, 16], iconAnchor: [8, 8] }) }).addTo(g);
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
    <p class="meta">Horaires théoriques sauf mention d’un retard. Itinéraires : Transitous (MOTIS).</p>`, null, tripFav());
  const toItinerary = { label: 'Itinéraire', go: () => openItinerary(it) };
  d.querySelectorAll('[data-station]').forEach(b => b.addEventListener('click', () => openStation(b.dataset.station, { back: toItinerary })));
  d.querySelectorAll('[data-line]').forEach(b => b.addEventListener('click', () => openLine(b.dataset.line, 0, { back: toItinerary })));
  focusLine(true);
  setVehicleFocus(null);
  drawItinerary(it, true);
}

// ---------- favoris (arrêts, lignes, trajets) ----------
// On ajoute avec l'étoile des fiches et des résultats d'itinéraire ; on renomme, réordonne et supprime
// seulement dans Réglages : une étoile déjà pleine ne retire rien, elle renvoie vers Réglages.
const svgIco = (d, cls = '') => `<svg class="${cls}" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
const STAR_PATH = 'M12 3.6l2.6 5.3 5.8.85-4.2 4.1 1 5.8L12 16.9l-5.2 2.75 1-5.8-4.2-4.1 5.8-.85z';
const FAV_ICONS = {
  up: 'M6 15l6-6 6 6', down: 'M6 9l6 6 6-6', edit: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4', remove: 'M6 6l12 12M18 6L6 18',
  trip: 'M3 19a2 2 0 1 0 4 0a2 2 0 0 0 -4 0M19 7a2 2 0 1 0 0 -4a2 2 0 0 0 0 4zM11 19h5.5a3.5 3.5 0 0 0 0 -7h-8a3.5 3.5 0 0 1 0 -7h4.5',
  stop: 'M12 21v-9M9.5 7.5h5M9 3h6a2 2 0 0 1 2 2v5a2 2 0 0 1 -2 2h-6a2 2 0 0 1 -2 -2v-5a2 2 0 0 1 2 -2z',
  swap: 'M7 4l-3 3 3 3M4 7h16M17 20l3-3-3-3M20 17H4',
};
const starHtml = f => {
  const on = isFav(f);
  return `<button type="button" class="fav-star" aria-pressed="${on}" aria-label="${on ? 'Dans vos favoris' : 'Ajouter aux favoris'}" title="${on ? 'Dans vos favoris' : 'Ajouter aux favoris'}">
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="${on ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="${STAR_PATH}"/></svg></button>`;
};
function bindStar(root, f) {
  const btn = root.querySelector('.fav-star'); if (!btn) return;
  btn.addEventListener('click', () => {
    if (!addFav(f)) return showMapToast('Déjà dans vos favoris. Modifiez-les dans Réglages.');
    btn.outerHTML = starHtml(f);
    bindStar(root, f);
    refreshFavViews();
    showMapToast('Ajouté aux favoris');
  });
}
// trajet en cours, s'il peut être enregistré (départ et arrivée nommés, pas « Ma position »)
function tripFav() {
  const r = state.route, from = tripPlace(r?.from), to = tripPlace(r?.to);
  return from && to ? { type: 'trip', from, to } : null;
}
// favoris encore valides : un arrêt ou une ligne disparus du réseau sont masqués (pas supprimés)
// arrêt favori, éventuellement lié à une ligne (line) : valide tant que la ligne dessert encore l'arrêt
const favStation = f => { const s = state.stationById.get(String(f.id)); return s?.lines.length && (!f.line || (s.lines.includes(f.line) && (f.dir == null || state.lineById.get(f.line)?.directions[f.dir]))) ? s : null; };
const tripOk = f => [f.from, f.to].every(p => !p.stationId || state.stationById.has(String(p.stationId)));
const validFav = f => (f.type === 'stop' ? !!favStation(f) : f.type === 'line' ? state.lineById.has(f.id) : f.type === 'trip' ? tripOk(f) : false);
const favList = type => loadFavs().filter(f => (!type || f.type === type) && validFav(f));
const favStations = () => [...new Set(favList('stop').map(favStation))];   // un arrêt peut être favori seul et avec une ligne
const favDefaultName = f => (f.type === 'stop' ? favStation(f).name : f.type === 'line' ? state.lineById.get(f.id).name : `${f.from.name} → ${f.to.name}`);
// seuls les trajets se renomment : un arrêt garde son nom officiel
const favName = f => (f.type === 'trip' && f.name) || favDefaultName(f);
// présentation commune (onglet Itinéraire et Réglages) : picto à gauche, nom, puis sous-titre (HTML).
// Arrêt + ligne : petit badge de la ligne devant le sens (« 604 → Saint-Louis ») ou la commune.
const favSubHtml = f => {
  if (f.type === 'trip') return f.name ? esc(`${f.from.name} → ${f.to.name}`) : '';
  if (f.type === 'line') return '';
  const s = favStation(f), l = f.line && state.lineById.get(f.line);
  const text = esc(f.line && f.dir != null ? favDirLabel(f) : s.commune ?? '');
  return l ? `<span class="badge mini ${l.mode}" style="${lineColors(l)}">${labelHtml(l.label)}</span> ${text}` : text;
};
const favLead = f => (f.type === 'line' ? badge(state.lineById.get(f.id)) : svgIco(f.type === 'trip' ? FAV_ICONS.trip : FAV_ICONS.stop, 'fav-ico'));
const favDirLabel = f => {
  const l = f.line && state.lineById.get(f.line), d = l?.directions[f.dir];
  return d ? `→ ${l.dirLabels?.[f.dir] ?? state.network.stations[d.at(-1)].name}` : '';
};

function refreshFavViews() {
  drawLineFavs();
  if (state.activeTab === 'route' && !state.route.to) drawRouteResults();
  if (state.activeTab === 'settings' && !$('#view-settings').hidden) renderSettings();
  drawFavSettings();   // sous-page Réglages › Mes favoris, si elle est ouverte
}

// onglet Lignes : groupe « Favoris » en premier (la ligne reste aussi dans son groupe)
function drawLineFavs() {
  const box = $('#line-favs'); if (!box) return;
  const lines = favList('line').map(f => state.lineById.get(f.id));
  box.innerHTML = lines.length ? `<h2>Favoris</h2><ul class="list">${lines.map(l => `
    <li><button class="row" data-line="${esc(l.id)}">${badge(l)}
      <span class="txt"><span class="title">${esc(l.name)}</span></span></button></li>`).join('')}</ul>` : '';
}

// onglet Itinéraire : « Mes trajets » (cartes, avec retour ⇄) et « Mes arrêts » (avec leurs prochains départs)
function routeFavsHtml() {
  const trips = favList('trip'), stops = favList('stop');
  if (!trips.length && !stops.length && !favList('line').length)
    return '<p class="fav-hint">Touchez ☆ sur un arrêt, une ligne ou un itinéraire pour le retrouver ici.</p>';
  if (!trips.length && !stops.length) return '';
  return `${trips.length ? `<h2>Mes trajets</h2>
    <div class="fav-trips">${trips.map(f => `
      <div class="fav-trip">
        <button class="dest-card" data-ftrip="${esc(favKey(f))}">${svgIco(FAV_ICONS.trip, 'dest-ico')}
          <span><strong>${esc(favName(f))}</strong>${f.name ? `<small>${esc(f.from.name)} → ${esc(f.to.name)}</small>` : ''}</span></button>
        <button class="fav-rev" data-frev="${esc(favKey(f))}" aria-label="Trajet retour" title="Trajet retour">${svgIco(FAV_ICONS.swap)}</button>
      </div>`).join('')}</div>` : ''}
    ${stops.length ? `<h2>Mes arrêts</h2>
    <div class="fav-stops">${stops.map(f => { const s = favStation(f); return `
      <div class="fav-stop">
        <button class="fav-stop-head" data-fstop="${esc(s.id)}"${f.line ? ` data-fline="${esc(f.line)}" data-fdir="${f.dir ?? ''}"` : ''}>${svgIco(FAV_ICONS.stop)}
          <span class="txt"><span class="title">${esc(favName(f))}</span><span class="sub">${favSubHtml(f)}</span></span></button>
        <div class="fav-deps" data-deps="${esc(s.id)}"${f.line ? ` data-line-only="${esc(f.line)}"` : ''}${f.line && f.dir != null ? ` data-dir-only="${f.dir}"` : ''}><p class="empty">Chargement…</p></div>
      </div>`; }).join('')}</div>` : ''}`;
}
function bindRouteFavs(box) {
  const byKey = new Map(favList('trip').map(f => [favKey(f), f]));
  const launch = (from, to) => { Object.assign(state.route, { from, to, data: null }); renderRoute(); expandSheet(); };
  box.querySelectorAll('[data-ftrip]').forEach(b => b.addEventListener('click', () => { const f = byKey.get(b.dataset.ftrip); launch(f.from, f.to); }));
  box.querySelectorAll('[data-frev]').forEach(b => b.addEventListener('click', () => { const f = byKey.get(b.dataset.frev); launch(f.to, f.from); }));
  box.querySelectorAll('[data-fstop]').forEach(b => b.addEventListener('click', () => openStation(b.dataset.fstop, b.dataset.fline ? { line: b.dataset.fline, dir: b.dataset.fdir === '' ? null : +b.dataset.fdir } : {})));
  box.querySelectorAll('[data-deps]').forEach(async el => {
    el.addEventListener('click', e => {
      const row = e.target.closest('.dep[data-key]'); if (!row) return;
      const [lineId, dir] = row.dataset.key.split('|');
      openLine(lineId, +dir);
    });
    try {
      // arrêt enregistré avec une ligne : seulement les départs de cette ligne, dans le sens choisi
      const { lineOnly, dirOnly } = el.dataset;
      const only = lineOnly ? { line: lineOnly, dir: dirOnly } : null;
      const r = await getDepartures(depsUrl(el.dataset.deps, only), el.dataset.deps, only);
      const deps = liveDeps(r);
      el.innerHTML = (r.offline?.source === 'snapshot' ? offlineNote(r, true) : '')
        + (deps.length ? deps.slice(0, 3).map(x => depRow(x)).join('') : '<p class="empty">Aucun départ prévu.</p>');
    } catch { el.innerHTML = '<p class="empty">Départs indisponibles.</p>'; }
  });
}

// Réglages : seul endroit où l'on renomme, déplace et supprime les favoris
function favSettingsHtml() {
  const btn = (act, key, label, ico, off = false) => `<button type="button" class="fav-act" data-act="${act}" data-key="${esc(key)}" aria-label="${label}" title="${label}"${off ? ' disabled' : ''}>${svgIco(ico)}</button>`;
  // trois groupes comme dans l'app ; monter / descendre à l'intérieur d'un groupe
  const group = (type, title) => {
    const favs = favList(type);
    return favs.length ? `<h3 class="fav-group">${title}</h3>
      <ul class="list fav-manage">${favs.map((f, i) => { const k = favKey(f), sub = favSubHtml(f); return `
        <li class="pass" data-key="${esc(k)}">${favLead(f)}
          <span class="txt"><span class="title">${esc(favName(f))}</span>${sub ? `<span class="sub">${sub}</span>` : ''}</span>
          <span class="fav-acts">
            ${btn('up', k, 'Monter', FAV_ICONS.up, i === 0)}
            ${btn('down', k, 'Descendre', FAV_ICONS.down, i === favs.length - 1)}
            ${type === 'trip' ? btn('edit', k, 'Renommer', FAV_ICONS.edit) : ''}
            ${btn('remove', k, 'Supprimer', FAV_ICONS.remove)}
          </span></li>`; }).join('')}</ul>` : '';
  };
  const any = favList().length;
  return `${any ? `${group('trip', 'Mes trajets')}${group('stop', 'Mes arrêts')}${group('line', 'Mes lignes')}`
      : '<p class="pass-empty">Aucun favori. Touchez ☆ sur un arrêt, une ligne ou un itinéraire pour l’ajouter.</p>'}`;
}
function bindFavSettings(v) {
  const update = fn => { saveFavs(fn(loadFavs())); refreshFavViews(); };
  v.querySelectorAll('.fav-act').forEach(b => b.addEventListener('click', () => {
    const key = b.dataset.key;
    if (b.dataset.act === 'remove') return update(list => list.filter(f => favKey(f) !== key));
    if (b.dataset.act === 'edit') return renameFav(b.closest('li'), key);
    // monter / descendre : échange avec le voisin visible du même groupe (les favoris masqués gardent leur place)
    update(list => {
      const type = list.find(f => favKey(f) === key)?.type;
      const vis = list.map((f, i) => (f.type === type && validFav(f) ? i : -1)).filter(i => i >= 0);
      const at = vis.findIndex(i => favKey(list[i]) === key), to = at + (b.dataset.act === 'up' ? -1 : 1);
      if (at < 0 || to < 0 || to >= vis.length) return list;
      const out = [...list];
      [out[vis[at]], out[vis[to]]] = [out[vis[to]], out[vis[at]]];
      return out;
    });
  }));
  function renameFav(li, key) {
    const f = loadFavs().find(x => favKey(x) === key);
    const title = li.querySelector('.title');
    const input = document.createElement('input');
    input.className = 'fav-rename'; input.type = 'text'; input.maxLength = 40;
    input.value = favName(f); input.placeholder = favDefaultName(f);
    input.setAttribute('aria-label', 'Nouveau nom');
    title.replaceWith(input);
    input.focus(); input.select();
    let done = false;
    const save = keep => {
      if (done) return; done = true;
      const name = input.value.trim();
      update(list => list.map(x => (favKey(x) !== key || !keep ? x : { ...x, name: name && name !== favDefaultName(x) ? name : undefined })));
    };
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); save(true); } if (e.key === 'Escape') save(false); });
    input.addEventListener('blur', () => save(true));
  }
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
initOffline();
// sans réseau : copie du service worker, sinon réseau gardé avec les horaires hors ligne
const network = await fetch('/api/network').then(r => r.json()).catch(async () => {
  const n = await cachedNetwork();
  if (!n) { $('#view-route').innerHTML = '<p class="note">Pas de réseau, et l’app n’a pas encore été ouverte avec une connexion sur cet appareil.</p>'; throw new Error('hors ligne'); }
  return n;
});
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
