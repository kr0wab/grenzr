// Destinations proposées sous le formulaire d'itinéraire.
// « Pratique » : arrêts du réseau (stationId) ; « À découvrir » : lieux, avec photo libre (Wikimedia Commons).
// Photos : licences libres avec attribution obligatoire (auteur + licence affichés sous les cartes).

export const PRACTICAL = [
  { name: 'Gare SNCF', sub: 'Saint-Louis', icon: 'train', stationId: '8770' },
  { name: 'EuroAirport', sub: 'Aéroport', icon: 'plane', stationId: '28580' },
  { name: 'Bâle Centre', sub: 'Suisse', icon: 'city', lat: 47.558107, lon: 7.587602 },
  { name: 'Lycée Mermoz', sub: 'Place Mermoz', icon: 'school', stationId: '15381' },
  { name: 'Rue de Séville', sub: 'Zone Artisanale', icon: 'shop', stationId: '15421' },
  { name: 'St-Louis Centre', sub: 'Carrefour central', icon: 'city', stationId: '15369' },
];

const commons = file => `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(file)}?width=480`;
const page = file => `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(file.replace(/ /g, '_'))}`;
const photo = (file, author, license) => ({ src: commons(file), page: page(file), author, license });

export const DISCOVER = [
  { name: 'Petite Camargue Alsacienne', sub: 'Réserve naturelle · Saint-Louis', lat: 47.613618, lon: 7.536223,
    photo: photo('Réserve naturelle nationale de la petite Camargue alsacienne 0848.jpg', 'Amada44', 'CC BY-SA 4.0') },
  { name: 'Fondation Fernet-Branca', sub: 'Art contemporain · Saint-Louis', lat: 47.585011, lon: 7.559682,
    photo: photo('Distillerie Fernet-Branca (Saint-Louis).jpg', 'Gzen92', 'CC BY-SA 4.0') },
  { name: 'Parc des Eaux Vives', sub: 'Sports d’eau vive · Huningue', lat: 47.588723, lon: 7.585583,
    photo: photo('Huningue, Parc des Eaux Vives.jpg', 'Rauenstein', 'CC BY-SA 3.0') },
  { name: 'Passerelle des Trois Pays', sub: 'Huningue ↔ Weil am Rhein', lat: 47.591529, lon: 7.589931,
    photo: photo('Weil am Rhein - Dreiländerbrücke10.jpg', 'Taxiarchos228', 'CC BY 3.0') },
  { name: 'Vitra Campus', sub: 'Design · Weil am Rhein', lat: 47.601957, lon: 7.618372,
    photo: photo('Vitra-Design-Museum-Frank-Gehry-Weil-am-Rhein-05-2015.jpg', 'Gunnar Klack', 'CC BY-SA 4.0') },
  { name: 'Kunstmuseum Basel', sub: 'Musée d’art · Bâle', lat: 47.55446, lon: 7.594079,
    photo: photo('Basel - 2017 - Kunstmuseum Basel - Altbau.jpg', 'Wladyslaw Sojka', 'Licence Art Libre') },
];
