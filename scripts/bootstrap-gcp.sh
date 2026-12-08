#!/usr/bin/env bash
#
# bootstrap-gcp.sh — one-time GCP bootstrap for a lifting-logbook deploy (prod or staging).
#
# Creates the GCP project, links a billing account, enables the bootstrap APIs that
# Terraform itself needs in order to enable the rest of the APIs, and provisions the
# Terraform remote-state bucket. Each step is idempotent — safe to re-run if a previous
# attempt failed partway.
#
# Prereqs:
#   * gcloud CLI installed and on PATH (https://cloud.google.com/sdk/docs/install)
#   * Authenticated: `gcloud auth login` AND `gcloud auth application-default login`
#
# Usage:
#   ./scripts/bootstrap-gcp.sh <billing-account-id> \
#     [--project-id <id>] [--project-name <name>] [--region <region>]
#
# Defaults: --project-id lifting-logbook-prod, --region us-central1.
# --project-name defaults to "Lifting Logbook <Suffix>" where <Suffix> is the title-cased
# segment after the last hyphen of --project-id (e.g., lifting-logbook-staging → "Lifting Logbook Staging").
#
# Examples:
#   # Production (default)
#   ./scripts/bootstrap-gcp.sh 0X0X0X-0X0X0X-0X0X0X
#
#   # Staging
#   ./scripts/bootstrap-gcp.sh 0X0X0X-0X0X0X-0X0X0X --project-id lifting-logbook-staging
#
# Find your billing account ID with: gcloud billing accounts list

set -euo pipefail

PROJECT_ID="lifting-logbook-prod"
PROJECT_NAME=""
REGION="us-central1"
BILLING=""

usage() {
  # Print the leading comment block (everything from line 2 up to the first
  # non-comment line). Resilient to header growth, unlike a fixed sed range.
  awk '
    NR == 1 { next }                    # skip shebang
    /^[^#]/ { exit }                    # stop at first non-comment line
    /^#$/   { print ""; next }          # blank-comment line → blank
    /^# ?/  { sub(/^# ?/, ""); print }  # strip "# " prefix
  ' "$0"
}

while (( $# > 0 )); do
  case "$1" in
    --project-id)
      PROJECT_ID="$2"
      shift 2
      ;;
    --project-name)
      PROJECT_NAME="$2"
      shift 2
      ;;
    --region)
      REGION="$2"
      shift 2
      ;;
    --help|-h)
      usage
      exit 0
      ;;
    -*)
      echo "Unknown flag: $1" >&2
      exit 2
      ;;
    *)
      if [[ -z "$BILLING" ]]; then
        BILLING="$1"
        shift
      else
        echo "Unexpected positional arg: $1" >&2
        exit 2
      fi
      ;;
  esac
done

if [[ -z "$PROJECT_NAME" ]]; then
  # Derive a human-readable name from the trailing segment of the project ID,
  # title-cased (e.g., lifting-logbook-prod → "Lifting Logbook Prod",
  # lifting-logbook-staging → "Lifting Logbook Staging").
  SUFFIX="${PROJECT_ID##*-}"
  PROJECT_NAME="Lifting Logbook ${SUFFIX^}"
fi

STATE_BUCKET="${PROJECT_ID}-tfstate"

if [[ -z "$BILLING" ]]; then
  echo "Usage: $0 <billing-account-id> [--project-id <id>] [--project-name <name>] [--region <region>]" >&2
  echo "Find your billing account ID with: gcloud billing accounts list" >&2
  exit 2
fi

# Shape check only — `gcloud billing accounts describe` below is the real validator.
# Accept any case; gcloud normalizes to uppercase.
if ! [[ "$BILLING" =~ ^[A-Za-z0-9]{6}-[A-Za-z0-9]{6}-[A-Za-z0-9]{6}$ ]]; then
  echo "Billing account ID '$BILLING' does not look right." >&2
  echo "Expected format: XXXXXX-XXXXXX-XXXXXX (alphanumeric, three 6-char groups)." >&2
  echo "Find your billing account ID with: gcloud billing accounts list" >&2
  exit 2
fi
BILLING=$(echo "$BILLING" | tr '[:lower:]' '[:upper:]')

command -v gcloud >/dev/null \
  || { echo "gcloud not found on PATH. See https://cloud.google.com/sdk/docs/install" >&2; exit 1; }
command -v gsutil >/dev/null \
  || { echo "gsutil not found on PATH (usually installed alongside gcloud)." >&2; exit 1; }

ACTIVE_ACCOUNT=$(gcloud auth list --filter=status:ACTIVE --format='value(account)' 2>/dev/null || true)
if [[ -z "$ACTIVE_ACCOUNT" ]]; then
  echo "No active gcloud account. Run:" >&2
  echo "  gcloud auth login" >&2
  echo "  gcloud auth application-default login" >&2
  exit 1
fi
echo "Authenticated as: $ACTIVE_ACCOUNT"

echo "==> Validating billing account $BILLING is accessible"
gcloud billing accounts describe "$BILLING" >/dev/null \
  || { echo "Billing account $BILLING is not accessible to $ACTIVE_ACCOUNT." >&2; exit 1; }

echo "==> Creating project $PROJECT_ID (skip if it already exists)"
if gcloud projects describe "$PROJECT_ID" >/dev/null 2>&1; then
  echo "    project $PROJECT_ID already exists"
else
  gcloud projects create "$PROJECT_ID" --name="$PROJECT_NAME"
fi

echo "==> Linking billing account to $PROJECT_ID"
gcloud billing projects link "$PROJECT_ID" --billing-account="$BILLING"

echo "==> Setting $PROJECT_ID as active gcloud project"
gcloud config set project "$PROJECT_ID"

echo "==> Enabling bootstrap APIs (cloudresourcemanager, iam)"
gcloud services enable \
  cloudresourcemanager.googleapis.com \
  iam.googleapis.com \
  --project="$PROJECT_ID"

echo "==> Creating Terraform state bucket gs://$STATE_BUCKET (skip if it already exists)"
if gsutil ls -b "gs://$STATE_BUCKET" >/dev/null 2>&1; then
  echo "    bucket gs://$STATE_BUCKET already exists"
else
  gsutil mb -p "$PROJECT_ID" -l "$REGION" "gs://$STATE_BUCKET"
fi

echo "==> Enabling versioning on the state bucket"
gsutil versioning set on "gs://$STATE_BUCKET"

echo "==> Expiring noncurrent .tflock versions on the state bucket"
gcloud storage buckets update "gs://$STATE_BUCKET" \
  --lifecycle-file="$(dirname "$0")/tfstate-bucket-lifecycle.json"

cat <<EOF

Bootstrap complete for project '$PROJECT_ID'.

Next steps (from docs/deploy.md and the production deploy plan):
  1. Create the Clerk production app at https://clerk.com and copy pk_live_… / sk_live_…
  2. Update infra/terraform/terraform.tfvars.production with project_id="$PROJECT_ID"
     and (for single-user) enable_gke=false
  3. Run the first Terraform apply locally:
       cd infra/terraform
       terraform init -backend-config="bucket=$STATE_BUCKET"
       terraform workspace new production
       terraform apply -var-file=terraform.tfvars.production \\
         -var="billing_account=$BILLING"
  4. Capture Workload Identity outputs and paste into GitHub Actions secrets:
       terraform output workload_identity_provider
       terraform output cicd_service_account_email
  5. Populate Clerk secrets in Secret Manager:
       echo -n "sk_live_..." | gcloud secrets versions add \\
         ${PROJECT_ID}-clerk-secret-key --data-file=-
       echo -n "pk_live_..." | gcloud secrets versions add \\
         ${PROJECT_ID}-clerk-publishable-key --data-file=-
  6. Apply database migrations via Cloud SQL Auth Proxy (see docs/deploy.md).
  7. Merge to main — GitHub Actions will deploy.

EOF
