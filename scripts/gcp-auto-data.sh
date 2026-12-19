#!/usr/bin/env bash
# Mise à jour automatique des horaires, à installer UNE fois (après scripts/gcp-setup.sh et un premier deploy.sh).
# Chaque lundi à 4 h, Cloud Scheduler lance la build décrite dans scripts/cloudbuild-data.json :
#   cache gs://grenzr-build/cache → npm run build-data → cache → image Docker → Cloud Run.
# Si la build échoue (source indisponible…), la version en ligne reste en place.
# Usage : scripts/gcp-auto-data.sh <id-du-projet>
set -euo pipefail
PROJECT=${1:?Usage : scripts/gcp-auto-data.sh <id-du-projet>}
BUCKET=gs://grenzr-build              # doit rester identique à cloudbuild-data.json
SA=grenzr-data@$PROJECT.iam.gserviceaccount.com
RUNTIME_SA=$(gcloud run services describe grenzr --project "$PROJECT" --region europe-west9 --format 'value(spec.template.spec.serviceAccountName)')
cd "$(dirname "$0")/.."

# 1. Bucket : source du projet (déposée par deploy.sh) + cache du build (tracés OSM, GTFS suisse, communes)
gcloud storage buckets describe "$BUCKET" --project "$PROJECT" >/dev/null 2>&1 ||
  gcloud storage buckets create "$BUCKET" --project "$PROJECT" --location europe-west9 --uniform-bucket-level-access
gcloud storage rsync -r -x '^tmp/' data/cache "$BUCKET/cache"

# 2. Compte de service dédié, avec seulement les droits nécessaires
gcloud iam service-accounts describe "$SA" --project "$PROJECT" >/dev/null 2>&1 ||
  gcloud iam service-accounts create grenzr-data --project "$PROJECT" --display-name "Grenzr : mise à jour des horaires"
for role in roles/run.developer roles/artifactregistry.writer roles/logging.logWriter roles/cloudbuild.builds.editor; do
  gcloud projects add-iam-policy-binding "$PROJECT" --member "serviceAccount:$SA" --role "$role" --condition None >/dev/null
done
gcloud storage buckets add-iam-policy-binding "$BUCKET" --member "serviceAccount:$SA" --role roles/storage.objectAdmin >/dev/null
# déployer Cloud Run avec le compte d'exécution du service, et lancer des builds sous son propre nom
gcloud iam service-accounts add-iam-policy-binding "$RUNTIME_SA" --project "$PROJECT" --member "serviceAccount:$SA" --role roles/iam.serviceAccountUser >/dev/null
gcloud iam service-accounts add-iam-policy-binding "$SA" --project "$PROJECT" --member "serviceAccount:$SA" --role roles/iam.serviceAccountUser >/dev/null

# 3. Tâche hebdomadaire : appel direct de l'API Cloud Build, avec la build de scripts/cloudbuild-data.json
#    (la même que le workflow GitHub) et pour source la copie du code déposée à chaque déploiement
BODY=$(mktemp)
node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1]));
  j.source={storageSource:{bucket:"grenzr-build",object:"source.tgz"}}; console.log(JSON.stringify(j))' scripts/cloudbuild-data.json > "$BODY"
JOB=(grenzr-data-weekly --project "$PROJECT" --location europe-west1 --schedule '0 4 * * 1' --time-zone Europe/Paris
     --uri "https://cloudbuild.googleapis.com/v1/projects/$PROJECT/builds" --http-method POST
     --message-body-from-file "$BODY" --oauth-service-account-email "$SA" --attempt-deadline 60s)
if gcloud scheduler jobs describe grenzr-data-weekly --project "$PROJECT" --location europe-west1 >/dev/null 2>&1; then
  gcloud scheduler jobs update http "${JOB[@]}" --update-headers Content-Type=application/json
else
  gcloud scheduler jobs create http "${JOB[@]}" --headers Content-Type=application/json
fi
echo "Installé. Lancer une mise à jour tout de suite : gcloud scheduler jobs run grenzr-data-weekly --project $PROJECT --location europe-west1"
