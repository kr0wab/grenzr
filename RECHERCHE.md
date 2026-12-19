# Transports des 3 frontières, vus depuis le côté français

Recherche du 11/12/2026, mise à jour le même jour.

Ce que la webapp couvre :
- **tout le réseau Distribus** (Saint-Louis Agglomération) ;
- les lignes bâloises et allemandes **seulement quand elles passent la frontière** depuis la France ou vers elle ;
- les **mobilités alternatives** (vélos, autopartage, à la demande, etc.).

Ce qu'elle ne couvre pas : les réseaux internes de Bâle et de Weil am Rhein.

## 1. Lignes transfrontalières

| Ligne | Mode | Exploitant | Parcours | Fréquence (indicative) | Source des données |
|---|---|---|---|---|---|
| **T3** | Tram | BVB (avec Distribus) | Saint-Louis Gare Ouest ⇄ Burgfelderhof ⇄ Barfüsserplatz ⇄ Birsfelden Hard | env. 15 min, tous les jours, de 4h40 à 0h30 environ | GTFS Distribus (route `T3`) + GTFS CH |
| **603** | Bus | Distribus | Village-Neuf Paix ⇄ Huningue ⇄ Huningue Frontière ⇄ Basel Schifflände | voir §2 | GTFS Distribus |
| **604** | Bus | Distribus | Saint-Louis Prof. Coste / Parc Soleil ⇄ Gare Est ⇄ Frontière ⇄ Basel Schifflände | voir §2 | GTFS Distribus |
| **608** | Bus | Distribus | Sierentz ZC ⇄ Blotzheim ⇄ Hésingue ⇄ Allschwil ⇄ Basel Bachgraben | voir §2 | GTFS Distribus |
| **220 « FREUND »** | Bus | SWEG + Metrocars | Lörrach ZOB ⇄ Binzen ⇄ Weil-Haltingen ⇄ Pont du Palmrain ⇄ Huningue ⇄ Saint-Louis ⇄ EuroAirport | 1/h, toutes les 30 min tôt le matin et le soir, de 3h40 à 0h00 ; ligne pilote de 3 ans depuis 12/2024 | GTFS NVBW / RVL (`de:rvl-online:4220:`) |
| **50** | Bus | BVB | Basel SBB ⇄ EuroAirport (côté suisse) | 7 à 10 min, env. 20 min de trajet | GTFS CH |
| **TER A01 / A15 (RER trinational)** | Train | SNCF TER Grand Est | Mulhouse ⇄ … ⇄ Saint-Louis La Chaussée ⇄ Saint-Louis ⇄ Basel St. Johann ⇄ Basel SBB | env. 2/h en semaine (un rapide, un omnibus) | GTFS SNCF TER + GTFS CH |

**Lignes qui ne passent pas la frontière, à afficher comme correspondances :**
- **Tram BVB 8** : Basel ⇄ Weil am Rhein Bahnhof/Zentrum. On le rejoint depuis Saint-Louis par le 603 ou le 604 via Bâle. Le prolongement « 8plus » vers Altweil a été abandonné en 11/2026.
- **Tram BVB 11** : son terminus *St-Louis Grenze* est du côté suisse de la frontière.

> **Aller à Weil am Rhein depuis la France.** Seul le **bus 220** y va directement. Autres solutions :
> - 604 ou 603, puis tram 8 via Bâle (environ 40 min) ;
> - à pied ou à vélo par la **Passerelle des Trois Pays**, entre Huningue et Weil (248 m).

## 2. Toutes les lignes Distribus

Les chiffres viennent du GTFS (valide du 16/09/2026 au 31/08/2027). Ils donnent le nombre de courses et la plage horaire des départs pour une semaine type de janvier 2027 (mardi, samedi, dimanche).

### Tram et lignes transfrontalières
| Ligne | Parcours | Mardi | Samedi | Dimanche |
|---|---|---|---|---|
| **T3** | Bâle Birsfelden Hard ⇄ Saint-Louis Gare | 272 · 04:39–00:28 | 264 · 04:54–01:28 | 194 · 04:54–00:21 |
| **604** | Saint-Louis Prof. Coste / Parc Soleil ⇄ Bâle Schifflände | 127 · 05:23–23:30 | 118 · 06:23–00:30 | 24 · 08:00–19:30 |
| **603** | Village-Neuf Paix ⇄ Bâle Schifflände | 46 · 05:50–20:30 | 26 · 06:45–19:18 | — |
| **608** | Sierentz ZC ⇄ Bâle Bachgraben | 38 · 05:34–19:34 | — | — |

### Lignes urbaines et périurbaines
| Ligne | Parcours | Mardi | Samedi | Dimanche |
|---|---|---|---|---|
| **11** | Saint-Louis Gare ⇄ EuroAirport | 104 · 05:20–23:35 | 68 · 06:20–23:35 | 72 · 05:50–23:35 |
| **1** | Blotzheim Clostermann ⇄ Huningue Alsace | 41 · 06:00–19:34 | 27 · 06:30–18:40 | — |
| **2** | Buschwiller Vosges ⇄ Rosenau Petit Canal | 42 · 05:57–19:30 | 28 · 06:40–18:57 | — |
| **6** | Kembs Nord ⇄ Saint-Louis Gare | 46 · 04:54–19:33 | — | — |
| **5** | Bartenheim République ⇄ Saint-Louis Saint-Exupéry | 13 · 07:10–17:50 | — | — |
| **14** | Liebenswiller Aubépines ⇄ Saint-Louis Gare | 10 · 06:59–18:03 | — | — |
| **9** | Saint-Louis Gare ⇄ Village-Neuf ZI | 9 · 07:35–18:04 | — | — |
| **10** | Saint-Louis Gare ⇄ Hésingue ZI | 6 · 07:05–18:10 | — | — |
| **12** | Folgensbourg Cesarhof ⇄ Saint-Louis Gare | 5 · 07:18–17:49 | — | — |
| **13** | Michelbach-le-Haut Centre ⇄ Saint-Louis Gare | 5 · 07:21–17:50 | — | — |
| **15** | Altkirch Gare / Knoeringue Centre ⇄ Saint-Louis Gare | 3 · 06:49–17:48 | — | — |

### Lignes scolaires : exclues
Les lignes 101 à 164 sont des circuits scolaires. **Décision : elles ne sont pas dans la webapp**, qui ne montre que le transport public régulier. Le script de build les filtre avec la règle `route_short_name` sur 3 chiffres commençant par 1, ou contenant « + ».

**Anomalies du GTFS à corriger à l'import :**
- `shapes.txt` est vide, donc il n'y a pas de tracés. On peut les prendre dans le jeu Opendatasoft « Tracé des lignes Distribus ».
- Les horaires au-delà de minuit sont notés `24:xx` et `25:xx`. C'est conforme à la norme GTFS, mais il faut les gérer à l'affichage.
- Il n'y a pas de lignes 3, 4, 7 ni 8 : les anciennes lignes 3, 4, 7 et 8 sont devenues 603, 604, 607 et 608, et la 607 a été supprimée.

### Hors GTFS : DistriFlex, le transport à la demande
- Il dessert **toutes les communes** de l'agglomération qui n'ont pas de ligne régulière.
- Horaires : du lundi au vendredi de 6h à 19h, le samedi de 8h30 à 18h30.
- Réservation 24h/24, au plus tard 2 h avant le trajet, au 0800 515 584 ou dans l'app DistriFlex. Il est au tarif Distribus.
- Il n'existe pas de données ouvertes à ce sujet. On l'affichera comme une fiche statique avec un lien.

## 3. Mobilités alternatives

### Vélos en libre-service
| Service | Station | Où | Type | Données |
|---|---|---|---|---|
| **Velospot / PubliBike** (réseau bâlois) | `963` Passerelle des Trois Pays | Huningue 🇫🇷 (47.5917, 7.5880) | VAE et vélos, prise et retour en station, vélos aussi en flotte libre | GBFS sharedmobility.ch `velospot` |
| | `1332` Triangle | Huningue 🇫🇷 (47.5934, 7.5789) | idem | idem |
| | `962` Dreiländerbrücke | Weil am Rhein 🇩🇪 (47.5913, 7.5925) | idem | idem |
| **Vélo Fluo Grand Est** (Fifteen, Région) | `st_d34n08mmbtds73f5vd7g` | Gare de Saint-Louis (47.5906, 7.5561) | VAE en boucle fermée : retour obligatoire à la même station | GBFS Fifteen |

- Velospot est intégré au réseau bâlois : on peut prendre un vélo à Huningue et le rendre à Bâle ou à Weil.
- Le 11/12 vers 15h, il y avait 4 vélos à `963`, 3 à `1332` et 11 à `962`, ainsi qu'une vingtaine de vélos en flotte libre du côté de Weil (vers Vitra notamment).
- PubliBike a fusionné avec Velospot à Bâle : le système `publibike` de sharedmobility.ch n'a plus de stations, il faut utiliser `velospot`.

### Location de vélos longue durée : Vélostation de la gare de Saint-Louis
- Location de VAE et de vélos-cargos électriques, d'un mois à un an, plus un stationnement vélo sécurisé.
- Ouverte du lundi au vendredi, de 6h à 10h et de 16h à 20h. Une permanence a aussi lieu une fois par mois à Sierentz.
- Opérée par Médiacycles. Il n'existe pas de données ouvertes, on fera une fiche statique.

### Autopartage
| Service | Stations | Données |
|---|---|---|
| **Citiz** (partenaire de Distribus, réductions pour les abonnés) | `138` Gare de Saint-Louis · `523` Temple · `1557` Eureka – Fraternité (Bourgfelden) | GBFS v3 Citiz, temps réel toutes les 5 min |

**Mobility (CH)** n'a aucune station côté français. Les plus proches sont à Basel St. Johann (Lysbüchel, UPK).

### Trottinettes électriques
Lime, Voi, Dott, Bird, Bolt et Hopp opèrent à Bâle, mais **leur zone s'arrête à la frontière**. Aucun véhicule n'était côté France lors de mon relevé. On peut en parler dans un encart (« garez-vous côté suisse »), mais **pas besoin de les intégrer**.

### Covoiturage
- Il y a deux aires de covoiturage à Sierentz : au Lidl (6 places) et à l'échangeur A35 / RD19bis (41 places). L'info date du guide 2020 et reste à revérifier.
- Le calculateur d'itinéraires Fluo Grand Est intègre le covoiturage. Il n'y a pas de flux ouvert simple.

### À pied et à vélo
- **Passerelle des Trois Pays** : piétons et vélos, entre Huningue et Weil.
- **Rheinuferweg** : chemin le long du Rhin entre Basel St. Johann et Huningue.
- **EuroVelo 15 / Véloroute du Rhin** : elle passe par Huningue.

### Cherché, sans résultat
- **Navette fluviale** sur le Rhin vers Huningue : aucun service régulier. Il n'y a eu que des projets IBA et une liaison ponctuelle en 2016.
- Vélos en libre-service à Saint-Louis même, hors Vélo Fluo : aucun.

## 4. Sources de données

### Transport public
| Réseau | Statique | Temps réel | Clé |
|---|---|---|---|
| Distribus | GTFS `https://transport.data.gouv.fr/resources/80437/download` (NeTEx : `/80438/download`) | GTFS-RT `https://proxy.transport.data.gouv.fr/resource/fluo-distribus-stlouis-gtfs-rt-trip-update` | non |
| Suisse (BVB, CFF) | GTFS national (env. 300 Mo) `https://data.opentransportdata.swiss/en/dataset/timetable-2026-gtfs2020/permalink`, BVB = `agency_id` 823 | GTFS-RT `https://api.opentransportdata.swiss/la/gtfs-rt` | oui (gratuite) |
| Suisse (alternative simple) | REST `https://transport.opendata.ch/v1/…` (testé sur Saint-Louis) | inclus | non (mention de la source obligatoire) |
| Ligne 220 (DE) | GTFS RVL `https://www.nvbw.de/fileadmin/user_upload/service/open_data/fahrplandaten_ohne_liniennetz/rvl.zip` (mis à jour chaque semaine) | — | non |
| Tracés Distribus | `https://saint-louis-agglo.opendatasoft.com/explore/dataset/trace-des-lignes-de-bus-reseau-distribus/` | — | non |

### Mobilités partagées (GBFS)
| Service | URL | Clé / en-tête |
|---|---|---|
| Velospot (Huningue, Weil, Bâle) | `https://sharedmobility.ch/v2/gbfs/velospot/gbfs` (station_information, station_status, free_bike_status) | en-tête `Authorization: <adresse e-mail de contact>` **obligatoire**. L’adresse du projet est dans `server/config.mjs` (surchargeable par la variable `SHAREDMOBILITY_CONTACT`). |
| Vélo Fluo Grand Est | `https://gbfs.partners.fifteen.eu/gbfs/velo-fluo/gbfs.json` | aucune |
| Citiz | `https://backend.citiz.fr/public/provider/1/gbfs/v3.0/gbfs.json` | aucune |

Licences :
- Licence Ouverte 2.0 pour la France ;
- DL-DE-BY 2.0 pour l'Allemagne ;
- opentransportdata.swiss pour la Suisse, avec la mention de la source obligatoire.

## 5. Tarifs (à afficher)
- Distribus : 1,70 € le ticket, 33 € par mois, 330 € par an. DistriFlex est au même tarif.
- Pour passer la frontière il faut un **billet TNW** ou un **ticket triregio**. Les billets des zones bâloises et la BaselCard ne suffisent pas.
- Ligne 220 : Deutschlandticket, abonnements RVL et Distribus et triregio acceptés.

## 6. Proposition d'architecture des données
1. **Statique**, avec un script de build :
   - le GTFS Distribus **sans les lignes scolaires**, en classant chaque ligne comme `transfrontalière` ou `agglo` ;
   - le GTFS RVL filtré sur la ligne 220 ;
   - éventuellement la ligne 50, extraite du GTFS suisse ;
   - les tracés Opendatasoft.
   Le tout produit un JSON compact.
2. **Temps réel des transports** : le GTFS-RT Distribus, complété par transport.opendata.ch pour le tram 3 à Bâle et les TER.
3. **Temps réel des mobilités** : un petit proxy serveur, nécessaire pour l'en-tête sharedmobility et pour CORS. Il interroge les 3 flux GBFS, ne garde que la zone de Saint-Louis Agglo, Huningue et Weil, et met le résultat en cache 1 à 5 min.
4. **Fiches statiques** pour DistriFlex, la Vélostation, le covoiturage, la Passerelle des Trois Pays et les tarifs.

## Points ouverts
- Le GTFS-RT Distribus couvre-t-il aussi le T3, qui est exploité par BVB ?
- Quels changements apporte le changement d'horaire du 13/12/2026 ?
- La ligne 220 est un pilote qui court jusqu'à environ 12/2027.
- Des travaux rue de Mulhouse et rue des Trois Lys à Saint-Louis retardent actuellement la 220.
- Faut-il chercher de l'autopartage côté Weil (stadtmobil Südbaden, par exemple) ? Je ne l'ai pas vérifié.
