// Prix indicatif d'un itinéraire, billet simple plein tarif, calculé avec les grilles publiques.
// Aucune source de données ne donne les prix : règles simplifiées, à revérifier à chaque changement de tarif.
//
// Sources (consultées le 18/12/2026) :
//  - Distribus : distribus.com/titres-de-transport — ticket 1,70 € (1 h, correspondances, France, hors ligne 11),
//    ligne 11 Gare–Aéroport 3 €, Inflex 3,80 € (vers Bâle sur les lignes Distribus), Zone 10 5,70 € (Distribus + TNW zone 10)
//  - TNW (Bâle) : 1 zone CHF 4.50 depuis le 13/12/2026 (nau.ch / swissinfo, 12/11/2026)
//  - RVL (Lörrach, Weil) : 1 zone 3,10 € en 2026, 3,30 € au 1/1/2027 ; ligne 220 : tarif RVL par zones,
//    Lörrach ↔ arrêts français 3 zones, ↔ EuroAirport 4 zones (Eurodistrict Basel) ; trajet 220 en France : tarif Distribus (titre aéroport 3 € vers l'EuroAirport)
//  - Cars Fluo 68 : 4 € forfaitaire, 4 h (TER Grand Est) ; un billet TER du jour est valable sur les cars Fluo
//  - TER : pas de grille publiée → estimation à la distance, calée sur Saint-Louis–Bâle ≈ 3,20 €, Saint-Louis–Mulhouse ≈ 7 €
// Fluo et TER sont affichés avec un tilde (approximatifs). Hors de ces cas : pas de prix.

const BASEL = [47.5545, 7.5887];          // Barfüsserplatz
const ZONE10_RADIUS = 4500;               // zone 10 TNW ≈ Bâle-ville et communes limitrophes (approximation)
const dist = (a, b) => {
  const k = Math.cos((a[0] * Math.PI) / 180);
  return Math.hypot((a[0] - b[0]) * 111_320, (a[1] - b[1]) * 111_320 * k);
};
const pathLength = p => p.reduce((s, q, i) => (i ? s + dist(p[i - 1], q) : 0), 0);
const EUROAIRPORT = [47.5990, 7.5290];    // l'aéroport fait partie de la zone 10 (bus 50)
const inZone10 = p => dist([p.lat, p.lon], BASEL) < ZONE10_RADIUS || dist([p.lat, p.lon], EUROAIRPORT) < 1500;

// réseau tarifaire d'une étape
function network(leg) {
  const id = leg.lineId ?? '', agency = leg.agency ?? '';
  if (id === 'R:de:rvl-online:4220:' || leg.label === '220') return 'l220';
  if (id.startsWith('D:')) return 'distribus';
  if (id.startsWith('F:') || /R[ÉE]GION GRAND EST|fluo/i.test(agency) && leg.mode === 'bus') return 'fluo';
  if (/SNCF/i.test(agency) || leg.label === 'TER') return 'ter';
  if (/Basler Verkehrs|Baselland Transport|BVB|BLT/i.test(agency) || /^C:(BVB|BLT)-/.test(id)) return 'tnw';
  if (/^C:(DB|S\d)/.test(id) || /DB |SWEG|Lörrach|Südbaden|RVL/i.test(agency)) return 'rvl';
  return 'unknown';
}

const rvlZonePrice = (zones, date) => (date >= '2027-01-01' ? [0, 3.3, 4.8, 6.1, 7.0] : [0, 3.1, 4.6, 5.8, 6.6])[Math.min(zones, 4)];

// Abonnements déclarés par l'usager (page Réglages) → réseaux couverts, d'après :
//   fiche FREUND (Landkreis Lörrach) : sur la 220, Distribus, RVL, RegioCard, Deutschlandticket et U-Abo valables partout ;
//   plan TNW/BVB : U-Abo reconnu dans tout le TNW, RVL zones 1-3 et le Distribus ; AG reconnu dans le Distribus ;
//   distribus.com : abonnements Distribus et TNW acceptés sur la navette 11.
// distribus-fr = lignes Distribus restant en France ; un trajet Distribus vers Bâle demande en plus la partie suisse.
export const PASS_COVER = {
  'distribus-mois': ['distribus-fr', 'l220'],
  'distribus-an': ['distribus-fr', 'l220'],
  'distripass-tnw': ['distribus-fr', 'distribus-ch', 'tnw', 'l220'],
  'distribus-multi': ['distribus-fr'],                  // un voyage décompté de la carte
  'distribus-multi-inflex': ['distribus-fr', 'distribus-ch'],
  'alsaplus': ['distribus-fr'],                         // Alsa+ 24h zone Distribus
  'tnw-uabo': ['distribus-fr', 'distribus-ch', 'tnw', 'l220', 'rvl'],
  'cff-ga': ['distribus-fr', 'distribus-ch', 'tnw'],
  'regiocard': ['distribus-fr', 'distribus-ch', 'tnw', 'l220', 'rvl'],
  'deutschlandticket': ['l220', 'rvl'],
  'rvl-mois': ['l220', 'rvl'],
  'fluo-abo': ['fluo', 'ter'],
};
const coverKey = (leg, net) => (net === 'distribus' ? (leg.from.country === 'CH' || leg.to.country === 'CH' ? 'distribus-ch' : 'distribus-fr') : net);

// Renvoie { parts: [{ amount, currency }], approx, buy, covered } ou null si le prix n'est pas connu.
// passes : abonnements de l'usager ; les étapes couvertes ne sont pas comptées (covered = true si tout est couvert).
export function fare(legs, startIso, passes = []) {
  const date = (startIso ?? new Date().toISOString()).slice(0, 10);
  const rides = legs.filter(l => l.mode !== 'walk');
  if (!rides.length) return null;
  const cover = new Set(passes.flatMap(p => PASS_COVER[p] ?? []));
  const by = {};
  let coveredLegs = 0, swissPart = 0;
  for (const l of rides) {
    const net = network(l), key = coverKey(l, net);
    if (cover.has(key)) { coveredLegs++; continue; }
    // ligne Distribus vers Bâle avec un abonnement Distribus seul : reste la partie suisse (billet TNW 1 zone)
    if (key === 'distribus-ch' && cover.has('distribus-fr')) { coveredLegs++; swissPart++; continue; }
    (by[net] ??= []).push(l);
  }
  const halfFare = passes.includes('cff-demi');
  if (coveredLegs === rides.length && !swissPart) return { parts: [], approx: false, buy: [], covered: true };
  if (by.unknown) return null;
  const eur = [], chf = [];
  const buy = []; // titres vendus sur la boutique en ligne Distribus (nom affiché sur la boutique)
  let approx = false;

  // 220 : en France, tarif Distribus ; vers l'Allemagne, tarif RVL par zones
  for (const l of by.l220 ?? []) {
    const fr = p => p.country === 'FR';
    if (fr(l.from) && fr(l.to)) {
      // distribus.com : le titre aéroport (3 €) est valable sur la 220 de Palmrain à l'EuroAirport (sens aéroport)
      if (/EuroAirport|A[ée]roport/i.test(l.to.name ?? '')) { eur.push(3); buy.push('Aéroport'); continue; }
      (by.distribus ??= []).push(l); continue;
    }
    const ends = [l.from, l.to];
    const de = ends.find(p => p.country === 'DE'), frEnd = ends.find(fr);
    // fiche FREUND (Landkreis Lörrach) : Lörrach = zones 1+3, Haltingen/Weil/Binzen = zone 3 seule ; +1 zone pour l'EuroAirport
    //   Lörrach → St-Louis 5,80 €, → EuroAirport 6,60 € ; Haltingen → St-Louis 4,60 €, → EuroAirport 5,80 €
    const base = de?.commune === 'Lörrach' ? 3 : /^(Weil am Rhein|Binzen)$/.test(de?.commune ?? '') ? 2 : 0;
    if (!base || !frEnd) return null;
    eur.push(rvlZonePrice(base + (/EuroAirport/i.test(frEnd.name) ? 1 : 0), date));
    delete by.rvl; // le billet RVL transfrontalier couvre aussi les bus/trains RVL de la zone de départ
  }

  // Distribus (+ TNW zone 10)
  const tnw = by.tnw ?? [];
  if (tnw.length && !tnw.every(l => inZone10(l.from) && inZone10(l.to))) return null;
  if (by.distribus) {
    const l11 = by.distribus.filter(l => l.label === '11');
    const others = by.distribus.filter(l => l.label !== '11');
    if (l11.length) { eur.push(3); buy.push('Aéroport'); }
    if (others.length) {
      const crossesCH = others.some(l => l.from.country === 'CH' || l.to.country === 'CH');
      if (tnw.length) eur.push(5.7);                 // ticket Zone 10 : Distribus + TNW zone 10
      else {                                         // Inflex vers Bâle, sinon ticket unité
        eur.push(crossesCH ? 3.8 : 1.7);
        buy.push(crossesCH ? 'Tarif INFLEX Normal' : 'Ticket unitaire');
      }
    }
  } else if (tnw.length) { chf.push(halfFare ? 2.25 : 4.5); if (halfFare) approx = true; } // Bâle seulement : 1 zone (demi-tarif ≈ moitié)

  if (swissPart && !(by.tnw?.length)) { chf.push(halfFare ? 2.25 : 4.5); approx = true; } // partie suisse (≈ 1 zone TNW)

  // Allemagne (RVL) hors 220 : seulement un trajet dans une même commune (1 zone)
  if (by.rvl) {
    const communes = new Set(by.rvl.flatMap(l => [l.from.commune, l.to.commune]));
    if (communes.has(undefined) || communes.size !== 1) return null;
    eur.push(rvlZonePrice(1, date));
  }

  // TER (approximatif, à la distance) ; un billet TER du jour vaut aussi sur les cars Fluo
  if (by.ter) {
    const km = by.ter.reduce((s, l) => s + (l.path?.length > 1 ? pathLength(l.path) : dist([l.from.lat, l.from.lon], [l.to.lat, l.to.lon])), 0) / 1000;
    eur.push(Math.max(2, Math.round((1.8 + 0.2 * km) * 10) / 10));
    approx = true;
  } else if (by.fluo) { eur.push(4); approx = true; }

  const parts = [];
  if (eur.length) parts.push({ amount: Math.round(eur.reduce((a, b) => a + b, 0) * 100) / 100, currency: 'EUR' });
  if (chf.length) parts.push({ amount: chf.reduce((a, b) => a + b, 0), currency: 'CHF' });
  return parts.length ? { parts, approx, buy: [...new Set(buy)], covered: coveredLegs > 0 ? 'partial' : false } : null;
}
