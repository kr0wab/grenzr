#!/usr/bin/env bash
# Autorise GitHub Actions (dépôt kr0wab/grenzr, branche main) à déployer sur Google Cloud, SANS clé :
# fédération d'identité (Workload Identity Federation). Le workflow .github/workflows/deploy.yml
# agit alors sous le compte de service grenzr-data (créé par scripts/gcp-auto-data.sh).
# À lancer UNE fois. Usage : scripts/gcp-github.sh <id-du-projet> [propriétaire/dépôt]
set -euo pipefail
PROJECT=${1:?Usage : scripts/gcp-github.sh <id-du-projet> [propriétaire/dépôt]}
REPO=${2:-kr0wab/grenzr}
NUMBER=$(gcloud projects describe "$PROJECT" --format 'value(projectNumber)')
SA=grenzr-data@$PROJECT.iam.gserviceaccount.com

gcloud services enable iamcredentials.googleapis.com sts.googleapis.com --project "$PROJECT"

# Pool et fournisseur OIDC GitHub : seuls les jetons du dépôt et de la branche main sont acceptés
gcloud iam workload-identity-pools describe github --project "$PROJECT" --location global >/dev/null 2>&1 ||
  gcloud iam workload-identity-pools create github --project "$PROJECT" --location global --display-name "GitHub Actions"
CONDITION="assertion.repository == '$REPO' && assertion.ref == 'refs/heads/main'"
if gcloud iam workload-identity-pools providers describe github --project "$PROJECT" --location global --workload-identity-pool github >/dev/null 2>&1; then
  gcloud iam workload-identity-pools providers update-oidc github --project "$PROJECT" --location global \
    --workload-identity-pool github --attribute-condition "$CONDITION"
else
  gcloud iam workload-identity-pools providers create-oidc github --project "$PROJECT" --location global \
    --workload-identity-pool github --display-name "GitHub" --issuer-uri https://token.actions.githubusercontent.com \
    --attribute-mapping "google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
    --attribute-condition "$CONDITION"
fi

# Le dépôt peut agir sous grenzr-data, qui reçoit en plus le droit de publier sur Firebase Hosting
gcloud iam service-accounts add-iam-policy-binding "$SA" --project "$PROJECT" --role roles/iam.workloadIdentityUser \
  --member "principalSet://iam.googleapis.com/projects/$NUMBER/locations/global/workloadIdentityPools/github/attribute.repository/$REPO" >/dev/null
gcloud projects add-iam-policy-binding "$PROJECT" --member "serviceAccount:$SA" --role roles/firebasehosting.admin --condition None >/dev/null

echo "Fournisseur pour le workflow : projects/$NUMBER/locations/global/workloadIdentityPools/github/providers/github"
