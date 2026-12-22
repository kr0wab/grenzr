// Configuration partagée entre le script de build et le serveur.
import BORDERS from './borders.json' with { type: 'json' };
import PKG from '../package.json' with { type: 'json' };

// Identification auprès des services appelés ; Transitous demande un moyen de contact (adresse du dépôt)
export const USER_AGENT = `grenzr/${PKG.version} (+https://github.com/kr0wab/grenzr)`;

export const SOURCES = {
  distribusGtfs: 'https://transport.data.gouv.fr/resources/80437/download',
  distribusGtfsRt: 'https://proxy.transport.data.gouv.fr/resource/fluo-distribus-stlouis-gtfs-rt-trip-update',
  rvlGtfs: 'https://www.nvbw.de/fileadmin/user_upload/service/open_data/fahrplandaten_ohne_liniennetz/rvl.zip',
  fluo68Gtfs: 'https://transport.data.gouv.fr/resources/80419/download',
  fluo68GtfsRt: 'https://proxy.transport.data.gouv.fr/resource/fluo-haut-rhin-68-gtfs-rt-trip-update',
  // Positions GPS des cars Fluo 68 (Distribus n'en publie pas)
  fluo68GtfsRtVehicles: 'https://proxy.transport.data.gouv.fr/resource/fluo-haut-rhin-68-gtfs-rt-vehicle-position',
  rvl220RouteId: 'de:rvl-online:4220:',
  transitous: 'https://api.transitous.org', // calcul d'itinéraire (MOTIS), voir server/route.mjs
  chStationboard: 'https://transport.opendata.ch/v1/stationboard',
  // Infos trafic (voir server/alerts.mjs)
  alerts: {
    sncf: 'https://proxy.transport.data.gouv.fr/resource/sncf-gtfs-rt-service-alerts',
    fluo68: 'https://proxy.transport.data.gouv.fr/resource/fluo-haut-rhin-68-gtfs-rt-alerts',
    // GTFS-SA suisse : clé gratuite de l'API Manager opentransportdata.swiss (variable d'env OTD_SA_KEY)
    ch: 'https://api.opentransportdata.swiss/la/gtfs-sa',
    chKey: process.env.OTD_SA_KEY || null,
    // Distribus n'a pas de flux : articles « Infos trafic » de son site (Drupal, ?_format=json)
    distribus: 'https://www.distribus.com/infos-trafic',
  },
  // Adresse de contact exigée par sharedmobility.ch (en-tête Authorization) ; surchargeable par variable d'env.
  sharedmobilityContact: process.env.SHAREDMOBILITY_CONTACT || 'marcwabnitz@gmail.com',
  gbfs: {
    velospot: 'https://sharedmobility.ch/v2/gbfs/velospot/gbfs',
    veloFluo: 'https://gbfs.partners.fifteen.eu/gbfs/velo-fluo/gbfs.json',
    citiz: 'https://backend.citiz.fr/public/provider/1/gbfs/v3.0/gbfs.json',
  },
  attribution: [
    'Horaires Distribus : Saint-Louis Agglomération / Fluo Grand Est (Licence Ouverte 2.0)',
    'Ligne 220 : NVBW (DL-DE-BY 2.0)',
    'Cars 870 et 871 : Région Grand Est / Fluo 68 (Licence Ouverte 2.0)',
    'Timetable data: opentransportdata.swiss (trams 8, 10, 11, TER, trains DB et S-Bahn)',
    'Tracé TER : SNCF Réseau (Licence Ouverte), réseau ferré OFT / swisstopo',
    'Vélos et autopartage : sharedmobility.ch, Fifteen, Citiz (GBFS)',
    'Tracés : © contributeurs OpenStreetMap (ODbL)',
    'Fond de carte : © Esri (World Light / Dark Gray Canvas)',
    'Communes : geo.api.gouv.fr, swisstopo',
  ],
};

// Cars départementaux Fluo 68 (Région Grand Est) qui desservent la gare de Saint-Louis. Lignes régulières, en semaine.
export const FLUO_LINES = {
  870: { name: 'Saint-Louis Gare ⇄ Hésingue ⇄ Attenschwiller ⇄ Michelbach-le-Haut ⇄ Ferrette', operator: 'Fluo Grand Est',
    note: 'Car départemental, du lundi au vendredi : 1 départ le matin vers Saint-Louis, 2 le soir depuis Saint-Louis. À midi, l’aller-retour s’arrête à Waldighofen.' },
  871: { name: 'Saint-Louis Gare ⇄ Hésingue ⇄ Buschwiller ⇄ Folgensbourg ⇄ Biederthal', operator: 'Fluo Grand Est',
    note: 'Car départemental, du lundi au vendredi : 1 départ le matin vers Saint-Louis, 2 le soir depuis Saint-Louis. À midi, l’aller-retour s’arrête à Wolschwiller.' },
};

// Zone affichée : Saint-Louis Agglomération + Huningue/Weil (lat/lon min-max)
export const BBOX = { minLat: 47.53, maxLat: 47.72, minLon: 7.38, maxLon: 7.68 };
export const inBbox = (lat, lon) => lat > BBOX.minLat && lat < BBOX.maxLat && lon > BBOX.minLon && lon < BBOX.maxLon;

// Lignes qui passent la frontière (code → métadonnées)
export const CROSS_BORDER_LINES = {
  T3: { operator: 'BVB / Distribus', mode: 'tram', note: 'Temps réel non disponible pour le tram (horaires théoriques).' },
  603: { operator: 'Distribus' },
  604: { operator: 'Distribus' },
  608: { operator: 'Distribus' },
  220: { operator: 'SWEG / Metrocars', mode: 'bus', color: 'E2001A', note: 'Ligne pilote « FREUND » jusqu’à fin 2027 environ.' },
};

// Lignes tirées du GTFS national suisse (trams en correspondance, TER, trains vers l'Allemagne).
// Deux années d'horaire : la courante et la suivante (changement mi-décembre). À mettre à jour chaque année.
export const CH_FEEDS = [
  { name: '2026', url: 'https://data.opentransportdata.swiss/en/dataset/timetable-2026-gtfs2020/permalink' },
  { name: '2027', url: 'https://data.opentransportdata.swiss/en/dataset/timetable-2027-gtfs2020/permalink' },
];
export const CH_WINDOW_DAYS = 90; // horaires gardés : aujourd'hui → +90 j (relancer le build avant échéance)

// Extraits OpenStreetMap (Geofabrik) pour les tracés des lignes : lus localement au build (remplace Overpass).
// Téléchargés seulement quand le cache data/cache/osm-routes.json manque ou avec --refresh, puis supprimés.
export const OSM_EXTRACTS = [
  'https://download.geofabrik.de/europe/france/alsace-latest.osm.pbf', // ~130 Mo
  'https://download.geofabrik.de/europe/switzerland-latest.osm.pbf', // ~550 Mo
  'https://download.geofabrik.de/europe/germany/baden-wuerttemberg/freiburg-regbez-latest.osm.pbf', // ~160 Mo
];
// Zone gardée pour les trains : on coupe les arrêts hors région (Strasbourg, Freiburg…), Mulhouse inclus
export const RAIL_BBOX = { minLat: 47.50, maxLat: 47.76, minLon: 7.30, maxLon: 7.75 };
// agencyIds / codes / routeTypes : critères de sélection des routes GTFS suisses (agency_id, route_short_name, route_type)
export const CH_LINES = [
  // --- trams en correspondance ---
  { id: 'BVB-8', label: 'T8', mode: 'tram', category: 'correspondance', agencyIds: ['823'], codes: ['8'], routeTypes: ['900'],
    operator: 'BVB', color: 'E2007A', name: 'Bâle Neuweilerstrasse ⇄ Barfüsserplatz ⇄ Weil am Rhein Bahnhof/Zentrum',
    note: 'Pour Weil am Rhein : correspondance avec le T3 à Aeschenplatz, Bankverein ou Barfüsserplatz.' },
  { id: 'BLT-10', label: 'T10', mode: 'tram', category: 'correspondance', agencyIds: ['37'], codes: ['10'], routeTypes: ['900'],
    operator: 'BLT', color: 'F2B800', name: 'Dornach ⇄ Bâle ⇄ Leymen (F) ⇄ Rodersdorf',
    note: 'Traverse la France : arrêt « Leymen, Station (F) ».' },
  { id: 'BLT-11', label: 'T11', mode: 'tram', category: 'correspondance', agencyIds: ['37'], codes: ['11'], routeTypes: ['900'],
    operator: 'BLT', color: 'D7262E', name: 'Aesch ⇄ Bâle ⇄ St-Louis Grenze',
    note: 'Terminus à la frontière, côté suisse : le bus 604 s’arrête à « Frontière » à 250 m.' },
  { id: 'BVB-50', label: '50', mode: 'bus', category: 'correspondance', agencyIds: ['823'], codes: ['50'], routeTypes: ['700'],
    operator: 'BVB', color: '808080', name: 'Bâle SBB ⇄ Kannenfeldplatz ⇄ EuroAirport',
    note: 'Bus express de l’aéroport, côté suisse. Billet TNW zone 10 (EuroAirport inclus).' },
  // --- TER (RER trinational côté français) ---
  { id: 'TER', label: 'TER', mode: 'train', category: 'transfrontaliere', crop: true,
    agencyIds: ['11', '87_LEX'], codes: ['TER', 'K200', 'C12'], routeTypes: ['106'],
    operator: 'SNCF TER Grand Est', color: '0C3E8C', name: 'Mulhouse ⇄ Saint-Louis ⇄ Bâle SBB',
    note: 'Omnibus et rapides (TER 200). Horaires théoriques ; le tableau en temps réel est sur la page de la gare de Saint-Louis. Billet : tarif SNCF / TNW (triregio).' },
  // --- trains de Bâle vers l'Allemagne ---
  { id: 'DB-RE7', label: 'RE7', mode: 'train', category: 'trains-de', crop: true, agencyIds: ['8006C5'], codes: ['RE7'], routeTypes: ['106'],
    operator: 'DB Regio', color: 'EC0016', name: 'Bâle Bad Bf ⇄ Weil am Rhein ⇄ Haltingen ⇄ Freiburg',
    note: 'Regional-Express de la Rheintalbahn. Depuis Saint-Louis : tram 8 direct jusqu’à Weil am Rhein, ou TER jusqu’à Bâle SBB puis S6 jusqu’à Bâle Bad Bf.' },
  { id: 'DB-RB27', label: 'RB27', mode: 'train', category: 'trains-de', crop: true, agencyIds: ['8006C4'], codes: ['27'], routeTypes: ['106'],
    operator: 'DB Regio', color: 'A0001E', name: 'Bâle Bad Bf ⇄ Weil am Rhein ⇄ Haltingen ⇄ Freiburg (omnibus)',
    note: 'Regionalbahn, dessert toutes les gares de la Rheintalbahn.' },
  { id: 'S5', label: 'S5', mode: 'train', category: 'trains-de', crop: true, agencyIds: ['L7____', '351'], codes: ['S5'], routeTypes: ['109'],
    operator: 'SBB GmbH (Regio-S-Bahn)', color: '00A651', name: 'Weil am Rhein ⇄ Lörrach ⇄ Steinen',
    note: 'Correspondance à Weil am Rhein avec le RE7/RB27 et, à 300 m, avec le tram 8.' },
  { id: 'S6', label: 'S6', mode: 'train', category: 'trains-de', crop: true, agencyIds: ['L7____', '351'], codes: ['S6'], routeTypes: ['109'],
    operator: 'SBB GmbH (Regio-S-Bahn)', color: '0072BC', name: 'Bâle SBB ⇄ Bâle Bad Bf ⇄ Riehen ⇄ Lörrach ⇄ Steinen',
    note: 'Wiesentalbahn.' },
];

// Lignes scolaires exclues : 1xx et variantes « 124+25 »
export const isSchoolLine = code => /^1\d\d/.test(code) || code.includes('+');

// Quais d'autres réseaux à rattacher à une station Distribus existante (quai → station parente Distribus)
export const STOP_ALIASES = {
  'fr:24068:12083:0:1': '8770', // 220 « St-Louis Gare (R. de Mulhouse) » → Gare de Saint-Louis
  'Parent8718213': '8770', // gare SNCF « Saint-Louis (Haut-Rhin) » (GTFS suisse) → Gare de Saint-Louis
  'Parent8014428': 'Parentch:1:sloid:1104921', // gare DB « Weil am Rhein » → arrêt du tram 8 « Bahnhof/Zentrum »
};

// Tableaux de départs trains/bus suisses (transport.opendata.ch) rattachés à une station
export const STATION_EXTRAS = {
  8770: { chBoard: { id: '8718213', label: 'Trains (TER / RER trinational)' } },        // Saint-Louis Gare
  28580: { chBoard: { id: '1401704', label: 'Bus BVB 50 vers Bâle SBB' } },               // EuroAirport
};

// Pays approximatif d'un point. Polygone simplifié de la partie suisse à l'ouest du Rhin
// (Bâle, Allschwil, Schönenbuch), calé sur les arrêts de part et d'autre de la frontière.
const CH_WEST_OF_RHINE = [ // [lon, lat]
  [7.5888, 47.5896], [7.5820, 47.5790], [7.5770, 47.5760], [7.5710, 47.5760],
  [7.5560, 47.5745], [7.5470, 47.5680], [7.5360, 47.5600], [7.5330, 47.5570],
  [7.5200, 47.5500], [7.5100, 47.5420], [7.5000, 47.5380], [7.5020, 47.5320],
  [7.5120, 47.5300], [7.5250, 47.5330], [7.5400, 47.5200], [7.5500, 47.4800],
  [7.6500, 47.4800], [7.6500, 47.5600],
];
function inPolygon(lon, lat, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
// Pays d'un point : contours réels (server/borders.json, npm run borders) dans la zone et ses abords ;
// au-delà (gares lointaines), l'ancienne règle approchée. Le cadre couvre la zone, le Leimental (tram 10) et les gares proches.
export const BORDERS_BOX = { minLat: 47.44, maxLat: 47.78, minLon: 7.28, maxLon: 7.78 };
export function countryOf(lat, lon) {
  if (lat > BORDERS_BOX.minLat && lat < BORDERS_BOX.maxLat && lon > BORDERS_BOX.minLon && lon < BORDERS_BOX.maxLon) {
    if (BORDERS.CH.some(r => inPolygon(lon, lat, r))) return 'CH';
    if (BORDERS.FR.some(r => inPolygon(lon, lat, r))) return 'FR';
    return 'DE';
  }
  if (lon > 7.5888) return lat > 47.587 ? 'DE' : 'CH'; // rive droite : Weil/Lörrach au nord, Bâle/Riehen au sud
  return inPolygon(lon, lat, CH_WEST_OF_RHINE) ? 'CH' : 'FR';
}

// Noms affichés des lignes, par sens, dans l'ordre des sens du réseau (directions[0], directions[1]).
// Le nom de la ligne reprend le 1er sens (segments joints par ⇄) ; les boutons de sens montrent le terminus.
export const LINE_NAMES = {
  1: [['Blotzheim', 'Huningue'], ['Huningue', 'Blotzheim']],
  2: [['Buschwiller Vosges', 'Rosenau Petit Canal'], ['Rosenau Petit Canal', 'Buschwiller Vosges']],
  603: [['Village-Neuf', 'Bâle'], ['Bâle', 'Village-Neuf']],
  604: [['Saint-Louis', 'Bâle'], ['Bâle', 'Saint-Louis']],
  5: [['Bartenheim', 'Saint-Louis ville', 'Saint-Louis lycée'], ['Saint-Louis lycée', 'Saint-Louis ville', 'Bartenheim']],
  6: [['Kembs', 'Rosenau', 'Saint-Louis'], ['Saint-Louis', 'Rosenau', 'Kembs']],
  608: [['Sierentz', 'Bâle'], ['Bâle', 'Sierentz']],
  9: [['Saint-Louis Gare', 'Huningue ZI', 'Village-Neuf ZI'], ['Village-Neuf ZI', 'Huningue ZI', 'Saint-Louis Gare']],
  10: [['Saint-Louis Gare', 'Hésingue ZI'], ['Hésingue ZI', 'Saint-Louis Gare']],
  11: [['Saint-Louis Gare', 'Saint-Louis EuroAirport'], ['Saint-Louis EuroAirport', 'Saint-Louis Gare']],
  12: [['Folgensbourg', 'Saint-Louis'], ['Saint-Louis', 'Folgensbourg']],
  13: [['Michelbach-le-Haut', 'Saint-Louis'], ['Saint-Louis', 'Michelbach-le-Haut']],
  14: [['Liebenswiller', 'Saint-Louis'], ['Saint-Louis', 'Liebenswiller']],
  15: [['Altkirch', 'Knoeringue', 'Saint-Louis'], ['Saint-Louis', 'Knoeringue', 'Altkirch']],
  220: [['Lörrach Busbahnhof Bstg 7 (A)', 'Aéroport Bâle/Mulhouse (F)'], ['Aéroport Bâle/Mulhouse (F)', 'Lörrach Busbahnhof Bstg 7 (A)']],
  // le T3 est dans l'autre ordre chez nous (directions[0] = Birsfelden → Saint-Louis) ; nom de ligne selon la liste fournie
  T3: [['Birsfelden', 'Saint-Louis'], ['Saint-Louis', 'Birsfelden'], 'Saint-Louis ⇄ Birsfelden'],
};

// DistriFlex, transport à la demande Distribus (opéré avec Via). Aucune donnée ouverte : infos publiques
// de Saint-Louis Agglomération / Distribus (brochure 2022, FAQ 2023, fiches horaires 2025-26). À revérifier chaque rentrée.
export const DISTRIFLEX = {
  name: 'DistriFlex',
  tagline: 'Transport à la demande, sur réservation',
  operator: 'Distribus',
  color: '00A0AF',
  // plages de service (heure de Paris), hors jours fériés ; 1 = lundi … 7 = dimanche
  hours: [
    { days: [1, 2, 3, 4, 5], from: '06:00', to: '19:00' },
    { days: [6], from: '08:30', to: '18:30' },
  ],
  hoursLabel: 'Lundi–vendredi 6 h–19 h · samedi 8 h 30–18 h 30 · hors jours fériés',
  how: [
    'Prise en charge à un arrêt Distribus, dépose vers un pôle Distribus, une gare TER, un service public, un commerce ou un lieu de santé.',
    'Dessert toutes les communes de l’agglo sans ligne régulière, et ailleurs en dehors des horaires des lignes.',
    'Réservation obligatoire, au plus tard 2 h avant (24 h/24 en ligne), jusqu’à 6 personnes. Tarifs Distribus.',
  ],
  phone: '0800 515 584',
  phoneHours: 'Lundi–vendredi 8 h 15–13 h et 14 h–18 h (appel gratuit)',
  links: [
    { label: 'Réserver en ligne', url: 'https://www.distribus.com/' },
    { label: 'App iPhone', url: 'https://apps.apple.com/fr/app/distriflex/id1621287411' },
    { label: 'App Android', url: 'https://play.google.com/store/search?q=DistriFlex&c=apps' },
  ],
};

// Mode hors ligne : horaires complets gardés sur le téléphone (voir server/offline.mjs et public/offline.js).
// - access 'free' : tout le monde reçoit une autorisation (jeton signé), sans paiement.
// - access 'paid' : le jeton n'est plus délivré librement ; il faudra le brancher sur un paiement
//   (Stripe, Google Play…). Le paquet d'horaires exige alors un jeton valide.
// Le jeton est signé avec OFFLINE_TOKEN_SECRET : obligatoire en mode payant (sinon chaque instance
// Cloud Run aurait sa propre clé et refuserait les jetons des autres).
export const OFFLINE = {
  access: process.env.OFFLINE_ACCESS === 'paid' ? 'paid' : 'free',
  tokenDays: 30,   // durée d'un jeton ; renouvelé en ligne une semaine avant la fin
  graceDays: 30,   // après expiration, le téléphone garde l'accès hors ligne ce temps-là (pas de coupure en Suisse)
};
