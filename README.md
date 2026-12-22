# Grenzr – transports des Trois Frontières

Webapp des transports publics de la région des 3 frontières, **vus depuis le côté français** :
- tout le réseau Distribus (lignes régulières, sans les lignes scolaires) ;
- les cars départementaux Fluo 68 **870** (Ferrette) et **871** (Biederthal), qui desservent la gare de Saint-Louis ;
- les lignes qui passent la frontière (T3, 603, 604, 608, 220 « FREUND », TER Mulhouse ⇄ Saint-Louis ⇄ Bâle SBB) ;
- trois trams suisses en correspondance :
  - **T8** : Bâle ⇄ Weil am Rhein, avec correspondance T3 à Aeschenplatz, Bankverein et Barfüsserplatz ;
  - **T10** : passe par Leymen, en France ;
  - **T11** : terminus St-Louis Grenze ;
- les trains de Bâle vers l'Allemagne : **RE7** et **RB27** (Bâle Bad Bf ⇄ Weil am Rhein ⇄ Freiburg), **S5** (Weil ⇄ Lörrach ⇄ Steinen) et **S6** (Bâle SBB ⇄ Riehen ⇄ Lörrach) ;
- les vélos et l'autopartage (Velospot, Vélo Fluo, Citiz).

Le contexte et les sources sont détaillés dans [RECHERCHE.md](RECHERCHE.md).

## Démarrer

```bash
npm install
```

```bash
npm run build-data
```

```bash
npm run dev
```

L'app est alors servie sur http://localhost:3000 (port modifiable avec la variable `PORT`).

`npm run build-data` télécharge les GTFS Distribus, RVL et Fluo 68, puis génère `data/network.json` et `data/timetable.json`. Il faut le relancer à chaque nouvelle version des horaires, puis redémarrer le serveur.

Les trams T8, T10, T11, le TER et les trains vers l'Allemagne viennent du **GTFS national suisse** (`scripts/ch-gtfs.mjs`) :
- Le premier build télécharge les années d'horaire listées dans `CH_FEEDS` (environ 350 Mo chacune) et les lit en flux avec `unzip`.
- Il ne garde que les lignes de `CH_LINES` (agence + code + type de route), met le résultat en cache compressé dans `data/cache/ch-*.json.gz`, puis supprime le zip.
- Les trains (`crop: true`) sont coupés à `RAIL_BBOX` : seuls les arrêts entre Mulhouse, Freiburg-Sud et Lörrach sont gardés.
- Seuls les horaires des **90 prochains jours** sont gardés (`CH_WINDOW_DAYS`) : **il faut relancer `npm run build-data` au moins une fois par mois.**
- Chaque année, ajoutez l'horaire suivant dans `CH_FEEDS` avant le changement d'horaire de mi-décembre.

Le build ajoute aussi :
- la **commune et le pays réel** de chaque arrêt (geo.api.gouv.fr, geo.admin.ch, Nominatim en secours) ;
- les **tracés réels** des lignes, tirés des relations OpenStreetMap. Elles sont lues dans trois extraits Geofabrik (`OSM_EXTRACTS` : Alsace, Suisse, Regierungsbezirk Freiburg, ~850 Mo au total) par un petit lecteur PBF sans dépendance (`scripts/osm-pbf.mjs`). Les extraits sont supprimés après lecture ; seul le résultat est gardé dans `data/cache/osm-routes.json`. Ils ne sont donc retéléchargés qu'avec `--refresh` ou si ce cache manque, ou quand la liste des lignes change. (overpass-api.de n'est plus utilisé : il bloque nos requêtes.)

Ces résultats sont mis en cache dans `data/cache/`. Pour les rafraîchir, après un changement de réseau par exemple :

```bash
npm run build-data -- --refresh
```

## Structure

| Fichier | Rôle |
|---|---|
| `server/config.mjs` | Sources, lignes transfrontalières, filtre des lignes scolaires, frontière simplifiée, alias d'arrêts, contact sharedmobility.ch |
| `scripts/build-data.mjs` | GTFS → JSON compact (lignes, arrêts, courses) |
| `scripts/ch-gtfs.mjs` | Extraction en flux des trams et trains depuis le GTFS national suisse, découpe géographique, compactage sur 90 jours |
| `scripts/osm-pbf.mjs` | Lecture des extraits OpenStreetMap .osm.pbf : relations d'itinéraire et géométrie de leurs chemins |
| `scripts/enrich.mjs` | Communes et pays des arrêts, tracés OSM (avec cache `data/cache/`) |
| `public/lib/schedule.js` | Calcul des prochains départs à partir des horaires, partagé par le serveur et le téléphone (hors ligne) |
| `server/departures.mjs` | Prochains départs : `schedule.js` + GTFS-RT Distribus et Fluo 68 |
| `server/offline.mjs` | Mode hors ligne : autorisation (jeton signé) et paquet d'horaires |
| `public/mentions-legales.html` | Mentions légales et confidentialité : page `/mentions-legales`, aussi affichée dans l'app. À relire si un service tiers ou une donnée envoyée change, et avant tout passage au payant |
| `public/sitemap.xml`, `public/robots.txt` | Pour les moteurs de recherche : ajouter au sitemap toute nouvelle page publique |
| `public/404.html` | Page affichée pour une adresse inconnue |
| `public/offline.js`, `public/sw.js` | Mode hors ligne côté téléphone : horaires dans IndexedDB, service worker |
| `server/mobility.mjs` | Agrégation GBFS (Velospot, Vélo Fluo, Citiz), cache 60 s |
| `server/server.mjs` | Fichiers statiques et API |
| `public/` | Front : carte Leaflet, lignes, arrêts, vélos & autos, infos |

## API

- `GET /api/network` : lignes et arrêts.
- `GET /api/departures?station=<id>` : prochains départs sur 3 h, avec le temps réel quand il existe.
- `GET /api/mobility` : stations de vélos et d'autopartage côté France et Allemagne, avec la disponibilité.
- `GET /api/ch-board?id=<id>` : tableau transport.opendata.ch. Seuls deux tableaux sont autorisés : la gare de Saint-Louis (TER) et l'EuroAirport (bus 50).

- `GET /api/offline/status` : réglage (`free` ou `paid`), version et taille du paquet d'horaires.
- `GET /api/offline/token` : autorisation hors ligne (jeton signé). Délivrée à tous en mode `free` ; en mode `paid`, seulement renouvelée (402 sans abonnement).
- `GET /api/offline/pack` : réseau + horaires complets (~230 Ko en brotli), avec `ETag`. En mode `paid`, exige `Authorization: Bearer <jeton>`.

- `GET /api/health` : réponse immédiate, sans appel externe ; sert au ping de maintien en éveil.

## Mode hors ligne

En Suisse, beaucoup de frontaliers français n'ont pas de réseau mobile. L'app fonctionne donc sans connexion, à deux niveaux.

**Pour tous, toujours gratuit** (`public/sw.js`) :
- l'app s'ouvre sans réseau (service worker) ;
- les derniers départs consultés restent affichés, avec leur heure de consultation ;
- les tuiles de carte déjà vues sont gardées (1 500 au plus, environ 25 Mo).

**Avec l'autorisation hors ligne** (`public/offline.js`) :
- tous les horaires (~230 Ko) sont gardés dans IndexedDB et mis à jour quand la version change (vérification toutes les 6 h au plus) ;
- sans réseau, ou si le réseau ne répond pas en 4 s, les départs sont calculés sur le téléphone, avec le même code que le serveur (`public/lib/schedule.js`), sans les retards en direct ;
- un bandeau « Hors ligne » s'affiche, et une alerte apparaît quand les horaires connus d'une ligne sont dépassés (le GTFS Fluo 68 est publié par mois) ;
- l'usager peut couper le téléchargement dans Réglages › Hors ligne.

Les itinéraires (Transitous), les vélos et autos et les positions des véhicules demandent du réseau.

### Rendre le mode hors ligne payant

L'autorisation est un jeton signé (HMAC-SHA256) qui contient sa date de fin (30 jours). Le téléphone lit cette date sans réseau. Un délai de grâce de 30 jours évite toute coupure en Suisse quand l'abonnement arrive à échéance. Le serveur vérifie la signature quand il envoie le paquet.

- Aujourd'hui, avec `OFFLINE_ACCESS=free` (par défaut), tout le monde reçoit un jeton.
- Pour passer au payant :
  1. définir `OFFLINE_ACCESS=paid` et `OFFLINE_TOKEN_SECRET` (identique sur toutes les instances Cloud Run, à stocker dans Secret Manager) ;
  2. délivrer le jeton après paiement avec `issueToken({ source: 'stripe' })` (`server/offline.mjs`).

  Rien ne change dans l'app : sans jeton, elle garde le niveau gratuit, et Réglages indique que la fonction est réservée aux abonnés.
- Les horaires sont des données ouvertes : ce verrou protège l'usage courant, pas contre quelqu'un qui irait chercher les données à la source. Ce qui est vendu, c'est le service.

## Mise en ligne (Google Cloud)

- Le serveur tourne sur **Cloud Run** à Paris (`europe-west9`, service `grenzr`), construit à partir du `Dockerfile`.
- `public/` est servi par **Firebase Hosting** sur https://grenzr.web.app, qui renvoie `/api/**` et `/vendor/**` vers Cloud Run.
- Les instances s'éteignent au repos. Une tâche **Cloud Scheduler** appelle `/api/health` toutes les 10 minutes pour éviter, la plupart du temps, le démarrage à froid.

Prérequis : un projet Google Cloud lié à un compte de facturation, puis `gcloud auth login` et `firebase login`.

Une seule fois, pour activer les API et créer le site `grenzr` :

```bash
scripts/gcp-setup.sh <id-du-projet>
```

### Déploiement automatique (GitHub)

Le code est sur GitHub (dépôt privé `kr0wab/grenzr`). **Chaque push sur `main` met le site en ligne** grâce au workflow `.github/workflows/deploy.yml`. Il enchaîne trois étapes :

1. dépôt d'une copie du code dans `gs://grenzr-build/source.tgz`, pour la mise à jour hebdomadaire ;
2. Cloud Build avec `scripts/cloudbuild-data.json` : horaires (`npm run build-data`), image, Cloud Run ;
3. Firebase Hosting, une fois le serveur à jour.

Il dure environ 5 minutes. On peut aussi le relancer à la main depuis l'onglet **Actions** du dépôt (« Run workflow »).

- GitHub accède à Google Cloud **sans clé stockée**, par fédération d'identité : seuls les jobs du dépôt `kr0wab/grenzr` sur la branche `main` sont acceptés, et ils agissent sous le compte de service `grenzr-data`. C'est installé une fois pour toutes avec `scripts/gcp-github.sh <id-du-projet>`.
- Si une étape échoue, la version en ligne reste en place. Le lien vers la build Cloud Build est dans le journal du workflow.

Déploiement manuel depuis un poste, en secours :

```bash
scripts/deploy.sh <id-du-projet>
```

Il embarque `data/*.json` tels qu'ils sont sur le disque, contrairement au workflow qui régénère les horaires.

### Coûts (objectif : rester dans la gratuité)

- **Cloud Run** : facturation à la requête, 0 instance au repos, **2 au maximum** (plafond de coût en cas de pic ou d'abus). Le ping toutes les 10 min consomme moins de 0,3 % du quota gratuit.
- **Transfert Firebase Hosting** (360 Mo/jour gratuits) : l'API répond compressée (brotli ou gzip, voir `send()` dans `server/server.mjs`) et l'app ne charge les véhicules que pour une ligne ou un arrêt ouvert, page visible.
- **Images Docker** (0,5 Go gratuit) : nettoyage automatique, on garde les 5 plus récentes (`infra/artifact-cleanup.json`).
- **Stockage** : les copies de code envoyées à Cloud Build sont supprimées après 7 jours (`infra/bucket-lifecycle-*.json`).
- **Alerte budgétaire « Grenzr : alerte 1 € »** sur le compte de facturation : e-mail à 50 %, 90 % et 100 % (dépense réelle) et à 100 % prévus. Elle prévient, elle ne coupe rien.

### Mise à jour automatique des horaires

Chaque **lundi à 4 h** (heure de Paris), la tâche Cloud Scheduler `grenzr-data-weekly` lance la build décrite dans `scripts/cloudbuild-data.json`. Elle enchaîne :

1. récupération du cache du build dans `gs://grenzr-build/cache` (tracés OSM, GTFS suisse, communes) ;
2. `npm run build-data`, qui retélécharge les GTFS Distribus, RVL et Fluo 68 et recalcule la fenêtre de 90 jours des horaires suisses ;
3. sauvegarde du cache ;
4. nouvelle image, puis déploiement sur Cloud Run.

Si une étape échoue (une source indisponible, par exemple), la version en ligne reste en place.

- La build tourne sous le compte de service `grenzr-data`, qui n'a que les droits nécessaires.
- Elle part du code déposé dans `gs://grenzr-build/source.tgz` par le dernier déploiement (workflow GitHub ou `scripts/deploy.sh`), sans `.env`, `node_modules` ni cache : c'est donc toujours la dernière version poussée sur `main`.
- Installation, une seule fois :

```bash
scripts/gcp-auto-data.sh <id-du-projet>
```

- Pour lancer une mise à jour tout de suite :

```bash
gcloud scheduler jobs run grenzr-data-weekly --project grenzr --location europe-west1
```

- Pour suivre les builds : `gcloud builds list --project grenzr`, ou la page Cloud Build de la console.

Restent manuels :
- ajouter l'année d'horaire suisse suivante dans `CH_FEEDS` (`server/config.mjs`) avant le changement d'horaire de mi-décembre, puis `scripts/deploy.sh` ;
- les mises à jour en cours d'année du GTFS suisse ne sont pas reprises tant que le cache `ch-*.json.gz` existe : pour les forcer, supprimer ce fichier dans `gs://grenzr-build/cache`.

Les fichiers envoyés à Cloud Build sont réglés par `.gcloudignore`, qui remplace `.gitignore` : `data/timetable.json` y est donc bien inclus. Les fichiers `public/maquette-*` ne sont pas publiés.

## Limites connues

- Les trams (T3, T8, T10, T11) et les trains n'ont pas de temps réel : le GTFS-RT Distribus ne les couvre pas, et le temps réel suisse demande une clé API. Pour le TER, la page de la gare de Saint-Louis affiche en plus le tableau en direct de transport.opendata.ch.
- ICE, IC et TGV sont volontairement exclus : seuls les trains régionaux sont gardés.
- Dans le GTFS suisse, les courses TER sont découpées en segments à Saint-Louis ; le build les recolle pour afficher le parcours complet.
- Le TER n'a pas de relation OSM reconnue. Son tracé vient des données officielles (`OFFICIAL_RAIL` dans `scripts/enrich.mjs`) : ligne SNCF Réseau 115000 jusqu'à Bâle St. Johann, puis segments du réseau ferré OFT (geo.admin.ch) jusqu'à Bâle SBB. Cache : `data/cache/rail-shapes.json`.
- Les tracés viennent d'OpenStreetMap et ne sont donc justes que si OSM est à jour.
  - Pour les lignes 9, 10, 12 et 15, les deux sens utilisent la même relation OSM.
  - Quand aucune relation ne colle aux arrêts (écart moyen > 120 m), le build retombe sur des traits droits d'arrêt à arrêt et l'indique dans sa sortie.
- Le GTFS Fluo 68 est publié par tranches courtes (celui de décembre 2026 s'arrête le 31) : relancer `npm run build-data` quand une nouvelle version sort, sinon les cars 870 et 871 n'ont plus de départs. Leurs tracés viennent du `shapes.txt` du GTFS, pas d'OSM ; leur temps réel vient du GTFS-RT Fluo 68.
- `countryOf` (pays d'un point, pour les arrêts sans commune et les vélos et autos) s'appuie sur les vraies frontières : `server/borders.json`, contours OSM du Haut-Rhin et des cantons de Bâle-Ville, Bâle-Campagne, Soleure et Jura, découpés au cadre `BORDERS_BOX`. Tout le reste du cadre est l'Allemagne. À regénérer avec `npm run borders` seulement si le cadre change ; hors cadre, l'ancienne règle approchée s'applique.

## Licence

Copyright © 2026 Marc Wabnitz. Le code est publié sous [GNU AGPL, version 3](LICENSE) (`AGPL-3.0-only`) : vous pouvez l'utiliser, le modifier et le redistribuer. Une version modifiée, même proposée seulement comme site web, doit donner accès à son code source sous la même licence.

Ne sont pas couverts par cette licence :
- **le nom et le logo Grenzr** (`public/brand/`, `design/`, `public/maquette-*`) : une version dérivée doit porter un autre nom et un autre logo ;
- **les données et contenus de tiers** (horaires, tracés, frontières, fonds de carte, photos), qui gardent leurs propres licences. `server/borders.json` et une partie des tracés de `data/network.json` viennent d'OpenStreetMap (© contributeurs OpenStreetMap, ODbL). Le détail des sources est dans l'app (Réglages › À propos et crédits) et dans [RECHERCHE.md](RECHERCHE.md).

Les services appelés par l'app ont aussi leurs règles. Transitous, par exemple, n'accepte que les applications open source et non commerciales ([conditions](https://transitous.org/usage-faq)).
