#!/usr/bin/env bash
# Mise en place, à lancer UNE fois : APIs Google Cloud, Firebase, site grenzr.web.app.
# Prérequis : un projet GCP lié à un compte de facturation, `gcloud auth login` et `firebase login` faits.
# Usage : scripts/gcp-setup.sh <id-du-projet>
set -euo pipefail
PROJECT=${1:?Usage : scripts/gcp-setup.sh <id-du-projet>}
SITE=grenzr   # doit rester identique à "site" dans firebase.json

gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  cloudscheduler.googleapis.com firebasehosting.googleapis.com --project "$PROJECT"

# Ajoute Firebase au projet (ignore l'erreur s'il l'est déjà)
firebase projects:addfirebase "$PROJECT" || true

# Site Hosting « grenzr » → https://grenzr.web.app (les noms sont globaux : s'il est pris, changez SITE et firebase.json)
firebase hosting:sites:create "$SITE" --project "$PROJECT" || true

echo "Mise en place terminée. Déployez avec : scripts/deploy.sh $PROJECT"
