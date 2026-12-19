#!/usr/bin/env bash
# Déploie Grenzr : serveur sur Cloud Run (Paris), fichiers statiques sur Firebase Hosting,
# puis crée ou met à jour le ping de maintien en éveil (Cloud Scheduler, toutes les 10 min).
# Usage : scripts/deploy.sh <id-du-projet>
set -euo pipefail
PROJECT=${1:?Usage : scripts/deploy.sh <id-du-projet>}
REGION=europe-west9          # Paris ; doit rester identique à firebase.json
SERVICE=grenzr               # idem
SCHED_REGION=europe-west1    # emplacement de la tâche Cloud Scheduler
cd "$(dirname "$0")/.."

for f in data/network.json data/timetable.json data/distriflex.json; do
  [[ -f $f ]] || { echo "Manque $f : lancez d'abord npm run build-data" >&2; exit 1; }
done

# 1. Serveur : image construite par Cloud Build à partir du Dockerfile
#    - facturation à la requête, instances éteintes au repos (min 0), 2 au maximum (plafond de coût)
#    - SHAREDMOBILITY_CONTACT : facultatif, sinon la valeur de server/config.mjs
ENV_ARGS=()
[[ -n ${SHAREDMOBILITY_CONTACT:-} ]] && ENV_ARGS=(--set-env-vars "SHAREDMOBILITY_CONTACT=$SHAREDMOBILITY_CONTACT")
gcloud run deploy "$SERVICE" --source . --project "$PROJECT" --region "$REGION" \
  --allow-unauthenticated --memory 512Mi --cpu 1 --concurrency 80 \
  --min-instances 0 --max-instances 2 --max 2 --timeout 60 ${ENV_ARGS[@]+"${ENV_ARGS[@]}"}

# 1 bis. Copie du code pour la mise à jour automatique des horaires (scripts/gcp-auto-data.sh), sans secrets ni cache
if gcloud storage buckets describe gs://grenzr-build --project "$PROJECT" >/dev/null 2>&1; then
  SRC=$(mktemp -t grenzr-src).tgz
  tar -czf "$SRC" --exclude node_modules --exclude data/cache --exclude '.env*' --exclude .git --exclude .claude \
    --exclude design --exclude concepts --exclude 'public/maquette-*' .
  gcloud storage cp "$SRC" gs://grenzr-build/source.tgz --project "$PROJECT"
fi

# 2. Fichiers statiques + renvoi de /api et /vendor vers Cloud Run
firebase deploy --only hosting --project "$PROJECT"

# 3. Ping toutes les 10 minutes sur /api/health pour éviter le démarrage à froid
URL=$(gcloud run services describe "$SERVICE" --project "$PROJECT" --region "$REGION" --format 'value(status.url)')
JOB=(grenzr-keepalive --project "$PROJECT" --location "$SCHED_REGION" --schedule '*/10 * * * *'
     --time-zone Europe/Paris --uri "$URL/api/health" --http-method GET --attempt-deadline 30s)
if gcloud scheduler jobs describe grenzr-keepalive --project "$PROJECT" --location "$SCHED_REGION" >/dev/null 2>&1; then
  gcloud scheduler jobs update http "${JOB[@]}"
else
  gcloud scheduler jobs create http "${JOB[@]}"
fi

echo "En ligne : https://grenzr.web.app  (serveur : $URL)"
