# Deployment Guide

This project deploys to Google Cloud Platform using Terraform (infrastructure) and
GitHub Actions (CI/CD). The deployment topology follows [ADR-009](adr/ADR-009-infrastructure.md):
GKE Autopilot receives 90% of traffic; Cloud Run receives 10% as an A/B comparison target.

> **Just deploying for yourself?** See [`deploy-single-user.md`](deploy-single-user.md)
> for a slimmer walkthrough that sets `enable_gke = false` and skips the entire
> Helm/kubectl pipeline. The remainder of this document is the canonical
> two-deploy-target setup that satisfies ADR-009.
>
> **Activating staging on top of an existing production deploy?** See
> [`staging-runbook.md`](staging-runbook.md) for a linear top-to-bottom checklist that
> cross-references the staging-only steps of this document.

---

## Architecture overview

```
GitHub Actions (push to main)
  │
  ├─ terraform apply (staging workspace)
  ├─ docker build + push → Artifact Registry
  ├─ helm upgrade → GKE Autopilot (staging namespace)
  ├─ gcloud run deploy → Cloud Run (staging services)
  ├─ smoke test (HTTP health checks)
  │
  └─ [manual approval — GitHub environment protection]
       │
       ├─ terraform apply (production workspace)
       ├─ helm upgrade → GKE Autopilot (production namespace)
       └─ gcloud run deploy → Cloud Run (production services)
```

Two GCP projects are used for environment isolation:
- `lifting-logbook-staging` — staging environment
- `lifting-logbook-prod` — production environment

---

## Deploy modes

The Terraform module supports two modes via the `enable_gke` variable
([`infra/terraform/variables.tf`](../infra/terraform/variables.tf)):

| Mode | `enable_gke` | What runs | When to use |
|---|---|---|---|
| Default / ADR-009 A/B | `true` (default) | GKE Autopilot **and** Cloud Run | Multi-user or portfolio deploy; preserves the A/B comparison this project is built around. |
| Single-user / Cloud-Run-only | `false` | Cloud Run only | One-person deploys where ~\$30/mo of GKE Autopilot cost has no benefit. Full walkthrough: [`deploy-single-user.md`](deploy-single-user.md). |

The `cloud_run_min_instances` variable controls Cloud Run scale-to-zero
(`null` = environment default; `0` = always scale to zero for personal
deployments; `1` = production-grade warm start).

In default mode, this guide applies as written. In single-user mode, follow
[`deploy-single-user.md`](deploy-single-user.md) instead — the bootstrap is
scripted (`scripts/bootstrap-gcp.sh`), only one GCP project is needed,
and the GKE-only Helm/kubectl steps in the CI workflow are skipped via an
`if: <ctx>.gke_enabled == 'true'` guard.

### Flipping between modes on an existing environment

You can move an environment from one mode to the other by toggling
`enable_gke` and re-applying. **Uninstall Helm releases before disabling GKE**
so any cluster-managed cloud resources (load balancer IPs, attached PVCs)
are torn down before Terraform destroys the cluster:

```bash
# GKE-enabled → Cloud-Run-only
helm uninstall api -n production
helm uninstall web -n production
# then set enable_gke = false and run terraform apply
```

Going the other direction (Cloud-Run-only → GKE-enabled) needs no cleanup —
flip the variable, `terraform apply`, then push to `main` to let CI deploy
the Helm releases onto the freshly created cluster.

---

## One-time bootstrap (do this once before the first deploy)

### Prerequisites

- [Google Cloud SDK (`gcloud`)](https://cloud.google.com/sdk/docs/install) installed and authenticated (`gcloud auth login`)
- [Terraform >= 1.7](https://developer.hashicorp.com/terraform/install)
- A Google account with billing enabled
- A [GitHub](https://github.com) account with access to this repository

---

### Step 1 — Create GCP projects

```bash
# Replace BILLING_ACCOUNT with your actual billing account ID
# Find it with: gcloud billing accounts list
BILLING_ACCOUNT="XXXXXX-XXXXXX-XXXXXX"

gcloud projects create lifting-logbook-staging --name="Lifting Logbook Staging"
gcloud projects create lifting-logbook-prod     --name="Lifting Logbook Production"

gcloud billing projects link lifting-logbook-staging --billing-account="$BILLING_ACCOUNT"
gcloud billing projects link lifting-logbook-prod     --billing-account="$BILLING_ACCOUNT"
```

---

### Step 2 — Create the Terraform state bucket and grant CI/CD access

Terraform stores remote state in GCS. Create the bucket once in the production project
(it will hold state for both workspaces — staging and production).

```bash
gsutil mb -p lifting-logbook-prod \
           -l us-central1 \
           gs://lifting-logbook-prod-tfstate

gsutil versioning set on gs://lifting-logbook-prod-tfstate

# Expire noncurrent .tflock versions (#1265). Every plan/apply that takes the state lock
# leaves one; they have no recovery value. Run from the repo root.
gcloud storage buckets update gs://lifting-logbook-prod-tfstate \
  --lifecycle-file=scripts/tfstate-bucket-lifecycle.json
```

The rule in [`scripts/tfstate-bucket-lifecycle.json`](../scripts/tfstate-bucket-lifecycle.json)
deletes only noncurrent `*.tflock` versions. **`.tfstate` versions are kept without limit:** the
owner hasn't chosen a retention for them, so no rule touches them. If one is chosen, add a rule
for `.tfstate` with `isLive: false` and `numNewerVersions` (keep the latest N), and record it here.
Applying the file replaces the bucket's whole lifecycle configuration. Check it with
`gcloud storage buckets describe gs://lifting-logbook-prod-tfstate --format="yaml(lifecycle_config)"`.
The bucket isn't managed by Terraform, so an existing bucket needs the `update` command run once
by the owner. On 2026-12-08 `lifting-logbook-prod-tfstate` had no lifecycle rules, so that first
run replaces nothing.

After the first `terraform apply` (Step 3) creates the CI/CD service accounts, grant both SAs
`roles/storage.objectAdmin` on the bucket. The bucket lives in the prod project, so neither
SA can manage this IAM binding via Terraform from within their own CI context — grant it once
out-of-band with your personal account (which has access to both projects):

```bash
# Grant staging CI/CD SA access (run after the staging terraform apply in Step 3)
gcloud storage buckets add-iam-policy-binding gs://lifting-logbook-prod-tfstate \
  --member="serviceAccount:lifting-logbook-stg-cicd@lifting-logbook-staging.iam.gserviceaccount.com" \
  --role="roles/storage.objectAdmin"

# Grant production CI/CD SA access (run after the production terraform apply in Step 3)
gcloud storage buckets add-iam-policy-binding gs://lifting-logbook-prod-tfstate \
  --member="serviceAccount:lifting-logbook-prod-cicd@lifting-logbook-prod.iam.gserviceaccount.com" \
  --role="roles/storage.objectAdmin"

# Grant the production read-only PLAN SA access (#545) — run after the production
# terraform apply that creates lifting-logbook-prod-plan. objectViewer (not
# objectAdmin): plan-production reads state to compute the diff but runs
# `terraform plan -lock=false`, so it never writes the state lock.
gcloud storage buckets add-iam-policy-binding gs://lifting-logbook-prod-tfstate \
  --member="serviceAccount:lifting-logbook-prod-plan@lifting-logbook-prod.iam.gserviceaccount.com" \
  --role="roles/storage.objectViewer"
```

These grants are idempotent — safe to re-run. They persist independently of Terraform state.

---

### Step 3 — Bootstrap Terraform (first apply)

The first `terraform apply` creates all GCP resources including the Workload Identity
Federation pool used by subsequent CI/CD runs.

```bash
cd infra/terraform

# Enable the IAM and resource manager APIs manually (required before Terraform can run)
gcloud services enable cloudresourcemanager.googleapis.com iam.googleapis.com \
  --project=lifting-logbook-staging
gcloud services enable cloudresourcemanager.googleapis.com iam.googleapis.com \
  --project=lifting-logbook-prod

# Fill in your billing account in the tfvars files
# infra/terraform/terraform.tfvars.staging
# infra/terraform/terraform.tfvars.production

# Apply staging
terraform init -backend-config="bucket=lifting-logbook-prod-tfstate" \
               -backend-config="prefix=terraform/state"
terraform workspace new staging
terraform apply -var-file=terraform.tfvars.staging

# Capture outputs needed for GitHub secrets (see Step 5)
terraform output workload_identity_provider
terraform output cicd_service_account_email

# Apply production
terraform workspace new production
terraform apply -var-file=terraform.tfvars.production

terraform output workload_identity_provider
terraform output cicd_service_account_email
```

> **CI/CD IAM recovery.** Each `terraform apply` above grants the CI/CD service account
> `roles/owner` on its project so subsequent CI-driven applies can manage IAM bindings on
> Secret Manager and KMS (Editor + projectIamAdmin fall short on `setIamPolicy` for several
> resource types). If you bootstrap with an older toolchain that predates this binding —
> symptom: CI fails with `Error 403 ... setIamPolicy denied` — run the recovery script once
> from your laptop as a project owner, then push to main:
>
> ```bash
> ./scripts/fix-cicd-sa-iam.sh --project-id lifting-logbook-staging
> ./scripts/fix-cicd-sa-iam.sh --project-id lifting-logbook-prod
> ```
>
> Bindings are idempotent and get re-asserted by Terraform on the next apply.
>
> **TF state bucket access** (`does not have storage.objects.list access`) is a separate issue —
> see Step 2 for the required out-of-band gcloud commands that grant both SAs `roles/storage.objectAdmin`
> on the shared bucket.

---

### Step 3.5 — Seed staging data

After Terraform has provisioned the staging Cloud SQL instance and the database URL secret is set,
run the Prisma seed script to populate the staging database with synthetic lift data. This gives
the environment realistic data for testing cycle generation, reporting, and API endpoints without
any real user PII.

**When to run:** after `prisma migrate deploy` completes on the staging database (the deploy
pipeline runs the `lifting-logbook-stg-migrate` Cloud Run Job automatically — see
[ADR-027](adr/ADR-027-deploy-pipeline-migrations.md); for manual runs use
`./scripts/migrate-staging-db.sh`).

**What it creates:** a seed user running the built-in `5-3-1` program, with two completed
12-week macrocycles and a current one started four weeks ago. Program, lift and workout names all
come from the preset spec (`PRESET_BASE_SPECS['5-3-1']`: Squat, Bench Press, Deadlift, Overhead
Press), so the dashboard plans the seed user's lifts and finds their training maxes
([#1022](https://github.com/merickvaughn/lifting-logbook/issues/1022)). The rows are built in
`apps/api/src/seed/seed-plan.ts`.

| Table | Rows |
|---|---|
| `user_settings` | 1 (active program `5-3-1`, no workout schedule, so workouts are dated from the spec) |
| `macrocycle` | 3 (two `completed`, one `in-progress`) |
| `macrocycle_dashboard` | 1 (macrocycle 3) |
| `training_max` | 4 (one per preset lift) |
| `training_max_history` | 12 (each lift's max at the start of each macrocycle) |
| `strength_goal` | 4 (relative bodyweight ratio targets) |
| `lift_record` | 336 (2 × 24 workouts, plus the current macrocycle's 8 past workouts; 2 lifts × 3 sets each) |

It writes no `lift_metadata`, so each lift's built-in muscle groups apply.

**Seed user ID:** `seed_user_clerkid_staging_001` — this is a synthetic Clerk user ID. It will
not appear in your Clerk dashboard and cannot be accessed via a real auth token. It is useful for
schema validation, API smoke tests, and query testing. Against a locally run API with the dev
auth adapter, a bearer token of `seed_user_clerkid_staging_001` acts as this user.

**Command:**

```bash
# Via Cloud SQL Auth Proxy (connect to staging DB locally)
# Use port 5434 (avoids conflict with prod proxy on 5433)
# sslmode=disable required: proxy handles TLS; Prisma must not negotiate SSL independently
cloud-sql-proxy "lifting-logbook-staging:us-central1:lifting-logbook-stg-db-<suffix>?port=5434" &
DATABASE_URL="postgresql://lifting-logbook-app:<password>@127.0.0.1:5434/lifting_logbook?sslmode=disable" \
  npm run db:seed -w @lifting-logbook/api
```

`db:seed` builds `packages/core` before running `prisma db seed`. The seed reads the preset spec
from core's compiled `dist`, so seeding from a stale build would write an old spec's lift names
(the stale-`dist` hazard behind #944).

**Re-running it** resets the seed user's training data, not its supplements: in one transaction,
it deletes every row the seed user has in every table with a `userId` column except the five
supplement tables and `google_sheet_link`, then writes the data above again, dated from the day it runs, keeping the
caffeine cutoff from the old `user_settings` row. It does this whichever role runs it. The seed
writes no supplement rows, and the app role can't delete from the append-only `supplement_change`
log ([ADR-046](adr/ADR-046-supplement-storage.md)), so the reset keeps the seed user's supplement
stack, its history and its cutoff together, for every role. Supplement rows the seed user gets
from elsewhere, such as a local API using its bearer token, therefore build up across re-seeds;
clearing them takes a `DELETE` as the owner. A linked Google Sheet stays linked, because deleting
the row without revoking its token would leave a live grant at Google; Unlink in Settings removes
it (#1432). No other user's rows are touched. This also clears the rows earlier versions of the seed
wrote under program `531` and lift names like `squat`, so re-running the seed is the cleanup for
an existing staging database.

---

### Local `terraform init`

`infra/terraform/main.tf` declares a partial `backend "gcs"` block: it sets the prefix
(`terraform/state`) but no bucket, so a bare `terraform init` stops with
`"bucket": required field is not set` (or, at an interactive terminal, asks for the bucket) rather
than initializing against an empty state. Pass the bucket every time, as CI does
(`.github/actions/tf-init`, bucket from the `TF_STATE_BUCKET` secret). Staging, production and
`default` workspace state all live in `lifting-logbook-prod-tfstate`:

```bash
cd infra/terraform
terraform init -backend-config="bucket=lifting-logbook-prod-tfstate" \
               -backend-config="prefix=terraform/state"
terraform workspace select staging   # or production
```

The `prefix` flag repeats the committed value, as CI passes it; it's harmless. Add `-reconfigure`
when switching from a previously initialized backend. The older `lifting-logbook-tfstate` and
`lifting-logbook-staging-tfstate` buckets are not the source of truth: `lifting-logbook-tfstate`
holds a staging state last written in May 2026, and initializing against either gives stale or
empty state.

---

### Step 4 — Sign up for Clerk and create two apps

[Clerk](https://clerk.com) is the authentication provider. It has a free tier.

1. Go to [clerk.com](https://clerk.com) and create an account.
2. Create an app named **lifting-logbook-staging**.
3. Create a second app named **lifting-logbook-production**.
4. For each app, go to **Configure → API keys** and note:
   - **Publishable key** (`pk_test_...` for staging, `pk_live_...` for production)
   - **Secret key** (`sk_test_...` for staging, `sk_live_...` for production)
5. For each app, go to **Sessions** (https://dashboard.clerk.com/~/sessions), and under
   **Customize session token** add these claims to the **Claims** editor, keeping any already
   there, then select **Save**:
   ```json
   { "email": "{{user.primary_email_address}}", "name": "{{user.full_name}}" }
   ```
   The API reads the user's email and display name from these claims rather than calling Clerk's
   Backend API on every request ([#1694](https://github.com/merickvaughn/lifting-logbook/issues/1694)).
   Without them the API still authenticates users, with an empty email and no display name.
   Clerk refreshes session tokens every 60 seconds, so signed-in users get the claims within a
   minute ([Clerk: Customize your session token](https://clerk.com/docs/guides/sessions/customize-session-tokens)).

Store each key pair in GCP Secret Manager:

```bash
# Staging
echo -n "sk_test_YOUR_KEY" | gcloud secrets versions add \
  lifting-logbook-stg-clerk-secret-key --data-file=- \
  --project=lifting-logbook-staging

echo -n "pk_test_YOUR_KEY" | gcloud secrets versions add \
  lifting-logbook-stg-clerk-publishable-key --data-file=- \
  --project=lifting-logbook-staging

# Production
echo -n "sk_live_YOUR_KEY" | gcloud secrets versions add \
  lifting-logbook-prod-clerk-secret-key --data-file=- \
  --project=lifting-logbook-prod

echo -n "pk_live_YOUR_KEY" | gcloud secrets versions add \
  lifting-logbook-prod-clerk-publishable-key --data-file=- \
  --project=lifting-logbook-prod
```

Then store each environment's **JWT public key**, so the API verifies session tokens without
calling Clerk ([#1753](https://github.com/merickvaughn/lifting-logbook/issues/1753),
[Clerk: `verifyToken`](https://clerk.com/docs/references/backend/verify-token)). The API deploy
creates the secrets, `lifting-logbook-stg-clerk-jwt-key` and `lifting-logbook-prod-clerk-jwt-key`,
with a `REPLACE_ME` placeholder; they are not in Terraform, because staging applies each pull
request's own Terraform and a branch without the resource would delete it.

**Staging and production are different Clerk instances, and each has its own key.** Staging is a
development instance (its publishable key starts `pk_test_`); production is a production instance
(`pk_live_`). The dashboard shows one instance at a time, so you copy two different keys, one per
instance. Never put the same key in both secrets: the environment holding the other instance's key
rejects every sign-in ([#1806](https://github.com/merickvaughn/lifting-logbook/issues/1806)).

For each environment, in this order:

1. In the [Clerk dashboard](https://dashboard.clerk.com), pick the app and the instance with the
   switchers at the top of the page (**Development** for staging, **Production** for production).
2. Open [**API keys**](https://dashboard.clerk.com/last-active?path=api-keys) and confirm the
   **Publishable key** shown is the one that environment uses: `pk_test_...` for staging,
   `pk_live_...` for production. If it isn't, you're on the wrong instance; switch before going on.
3. Select **Show JWT public key** and copy the **PEM Public Key**, from
   `-----BEGIN PUBLIC KEY-----` to `-----END PUBLIC KEY-----`, into a file named for the
   environment (`staging-jwt-key.pem` or `production-jwt-key.pem`).
4. Add the file as a version of that environment's secret:

   ```bash
   gcloud secrets versions add lifting-logbook-stg-clerk-jwt-key \
     --data-file=staging-jwt-key.pem --project=lifting-logbook-staging

   gcloud secrets versions add lifting-logbook-prod-clerk-jwt-key \
     --data-file=production-jwt-key.pem --project=lifting-logbook-prod
   ```

Then check each stored key against the key its instance publishes. The script takes the instance's
host from the environment's publishable key and fetches the public keys Clerk serves at
`/.well-known/jwks.json` there; it reads no secret key. Each line should end `match: true`:

```bash
check_jwt_key() { # $1 = stg | prod, $2 = GCP project
  node -e '
    const crypto = require("crypto");
    const [pem, pk] = process.argv.slice(1);
    if (!pem.startsWith("-----BEGIN PUBLIC KEY-----")) return console.log("no key set (placeholder)");
    const n = crypto.createPublicKey(pem).export({ format: "jwk" }).n;
    const host = Buffer.from(pk.trim().split("_")[2], "base64").toString().replace(/\$$/, "");
    fetch(`https://${host}/.well-known/jwks.json`).then((r) => r.json()).then((j) =>
      console.log(host, "match:", j.keys.some((k) => k.n === n)));
  ' -- "$(gcloud secrets versions access latest --secret=lifting-logbook-$1-clerk-jwt-key --project=$2)" \
    "$(gcloud secrets versions access latest --secret=lifting-logbook-$1-clerk-publishable-key --project=$2)"
}
check_jwt_key stg lifting-logbook-staging
check_jwt_key prod lifting-logbook-prod
```

`no key set (placeholder)` means that secret still holds `REPLACE_ME`. If a line says
`match: false`, add the right instance's key as a new version, then disable the
wrong one (`gcloud secrets versions disable <version> --secret=... --project=...`).

The API reads the key only when an instance starts, so a new key applies at the next deploy. To
apply it now, start a new revision:

```bash
gcloud run services update lifting-logbook-stg-api --region=us-central1 \
  --project=lifting-logbook-staging --update-labels=jwt-key-restart=$(date +%Y%m%d%H%M)
gcloud run services update lifting-logbook-prod-api --region=us-central1 \
  --project=lifting-logbook-prod --update-labels=jwt-key-restart=$(date +%Y%m%d%H%M)
```

Until a key is set, the API logs `CLERK_JWT_KEY is not a PEM public key` at startup and fetches
Clerk's signing keys as before, so a token with an unknown key id still costs a call to Clerk. Once
the new revision has started, that line should be gone from its logs.

**The API refuses to start without Clerk** ([#1620](https://github.com/merickvaughn/lifting-logbook/issues/1620)).
With `CLERK_SECRET_KEY` unset, the API would use `DevAuthProvider`, which treats any bearer token
as a user id. It now does so only with the explicit opt-in `AUTH_PROVIDER=dev`, and never under
`NODE_ENV=production`; otherwise startup fails with an error naming the missing variable. A
`CLERK_SECRET_KEY` that is set but empty also fails. Deployed environments never set
`AUTH_PROVIDER`, so a deploy that loses its secret fails to start instead of running
unauthenticated.

**`CLERK_AUTHORIZED_PARTY`** (API, optional) is a comma-separated list of the origins whose Clerk
session tokens the API accepts, checked against the token's `azp` claim. List every browser origin
that signs in, for example two web hosts:

```
CLERK_AUTHORIZED_PARTY=https://lifting-logbook-web-xxxx.a.run.app,https://app.example.com
```

Clerk only rejects a token whose `azp` is present and not listed; a token with no `azp` claim
passes whatever the list says. A native client such as the mobile app has no browser origin, so
its tokens may carry no `azp`, and the list does not constrain them. Spaces around entries and
empty entries are ignored. Unset or empty turns the check off, which is
how staging and production run today: none of `deploy.yml`, `staging.yml` or `infra/` sets it.

### Google OAuth client for linking a supplement sheet (#1432)

Linking a Google Sheet ([ADR-047](adr/ADR-047-supplement-sheet-mirror.md)) needs a Google OAuth
client of type **Web application** in each project, with only the `drive.file` scope on its
consent screen. Until the client ID is set, the API answers 503 `google-sheet-unconfigured` and
nothing else changes. In each project:

1. Enable the Google Sheets API (ADR-047, operational step 1). It isn't in Terraform:

   ```bash
   gcloud services enable sheets.googleapis.com --project=lifting-logbook-staging
   gcloud services enable sheets.googleapis.com --project=lifting-logbook-prod
   ```

2. Create the OAuth client with exactly one redirect URI, which the deploy pipeline also passes to
   the API as `GOOGLE_OAUTH_REDIRECT_URI`. The two must match exactly.
   - **Production:** `https://liftinglogbook.com/settings/data/google-sheet/callback`, the domain
     lifters sign in on. Don't register a `www` form: the web app redirects every `www` request to
     the bare domain ([Mapping a custom domain to Cloud Run](#mapping-a-custom-domain-to-cloud-run),
     #1436), so a lifter is never signed in on `www` and Google never returns there.
   - **Staging:** the web service's `run.app` URL, from `terraform output cloud_run_web_url` in the
     staging workspace, followed by `/settings/data/google-sheet/callback`. The deploy derives it
     from the same output, so if that URL ever changes, update the staging client's registered
     redirect URI to match (ADR-047, settled question 3).

   Don't add `localhost` to either client: local development runs without one.

3. Store the client secret. Terraform creates `lifting-logbook-<env>-google-oauth-client-secret`
   with a `REPLACE_ME` version; add the real one:

   ```bash
   # Staging
   echo -n "GOCSPX-YOUR_SECRET" | gcloud secrets versions add \
     lifting-logbook-stg-google-oauth-client-secret --data-file=- \
     --project=lifting-logbook-staging

   # Production
   echo -n "GOCSPX-YOUR_SECRET" | gcloud secrets versions add \
     lifting-logbook-prod-google-oauth-client-secret --data-file=- \
     --project=lifting-logbook-prod
   ```

4. Only then set `GOOGLE_OAUTH_CLIENT_ID`, as an **environment** variable on the `staging` and
   `production` GitHub environments (Settings → Environments → `<env>` → Environment variables),
   each holding that environment's client ID. Don't set a repository-level value: the deploy jobs
   read `vars.GOOGLE_OAUTH_CLIENT_ID` under their environment, so a repository value would put
   one environment's client ID on the other's API when its own is unset. Setting the client ID
   is what turns linking on, so with the secret stored first, the API never offers Link with a
   `REPLACE_ME` secret behind it.

> **Staging test account.** The staging Clerk app also needs a dedicated test user for the
> Playwright integration suite (`STAGING_CLERK_TEST_EMAIL`) — see
> [`apps/web/e2e/README.md`](../apps/web/e2e/README.md#test-account-setup) for setup steps. As of
> #647, that account has a cycle created and deleted on every staging CI run by a self-cleaning
> onboarding write-path test; no extra setup is required beyond the initial account creation.

---

### Step 5 — Add GitHub repository secrets and variables

In the GitHub repository → **Settings → Secrets and variables → Actions**:

**Repository secrets** (Secrets tab):

| Secret | Value |
|---|---|
| `GCP_STAGING_WORKLOAD_IDENTITY_PROVIDER` | staging `terraform output workload_identity_provider` |
| `GCP_STAGING_SERVICE_ACCOUNT` | staging `terraform output cicd_service_account_email` |
| `GCP_PROD_WORKLOAD_IDENTITY_PROVIDER` | production `terraform output workload_identity_provider` |
| `GCP_PROD_SERVICE_ACCOUNT` | production `terraform output cicd_service_account_email` |
| `GCP_PROD_PLAN_SERVICE_ACCOUNT` | production `terraform output cicd_plan_service_account_email` (#545 — read-only SA for the `plan-production` job; set after the apply that creates it, then wire it in via #545 Phase 2) |
| `GCP_BILLING_ACCOUNT` | your billing account ID (used by terraform apply in CI) |
| `TF_STATE_BUCKET` | `lifting-logbook-prod-tfstate` |

**Repository variables** (Variables tab):

| Variable | Value |
|---|---|
| `GCP_STAGING_PROJECT_ID` | `lifting-logbook-staging` |
| `GCP_PROD_PROJECT_ID` | `lifting-logbook-prod` |

> **Why variables, not secrets?** GCP project IDs are not sensitive — they appear in
> Cloud Console URLs, API responses, and `gcloud` output. Storing them as secrets causes
> GitHub Actions to mask any workflow output that contains the value, which silently breaks
> job-to-job data passing (e.g., the `ar_repo` output used to resolve the Artifact Registry
> URL — a masked project ID produces `us-central1-docker.pkg.dev//lifting-logbook/api:tag`
> with an empty path segment that fails buildx).
>
> **Migrating an existing deploy?** If you previously stored `GCP_STAGING_PROJECT_ID` or
> `GCP_PROD_PROJECT_ID` as repository secrets, delete the secret entries after creating the
> variables. A leftover masked secret with the same name is a foot-gun if any workflow is
> ever changed to reference `secrets.GCP_*_PROJECT_ID` — the failure mode reappears silently.

---

### Step 6 — Configure GitHub environment protection rules

1. Go to **Settings → Environments** in the GitHub repository.
2. Create an environment named **`production`**.
3. Under **Deployment protection rules**, add yourself as a **Required reviewer**.

This is the manual approval gate that prevents automatic production deploys.
The `deploy-production` job in `.github/workflows/deploy.yml` will pause and
wait for your approval before proceeding. To approve a paused run (UI or `gh` CLI),
see [Approving a production deploy](#approving-a-production-deploy) under Ongoing operations.

---

### Step 7 — Push to main

The first push to `main` after completing the bootstrap steps will trigger the full pipeline.
Monitor it in **Actions** on GitHub. The staging URL will appear in the `deploy-staging` job output;
the production URL will appear in the `deploy-production` job summary after approval.

---

## Ongoing operations

### Deploying a change

Push or merge to `main`. The pipeline runs automatically.

### Approving a production deploy

After `build-images` and `deploy-staging` (which ends with the staging smoke test) succeed, the run pauses at the
`production` environment gate (the Required-reviewer rule from [Step 6](#step-6--configure-github-environment-protection-rules))
and waits for approval before the `deploy-production` job starts. This gate is what applies
pending Prisma migrations to prod — it sits in front of the in-VPC migrate job and the
DB-backed `/readyz` smoke ([ADR-027](adr/ADR-027-deploy-pipeline-migrations.md)) — so approve
it deliberately, after sanity-checking staging.

**Getting told when it's waiting (Windows).** dev-env's
[`deploy-approval-notifier.py`](https://github.com/brownm09/dev-env/blob/main/claude/scripts/deploy-approval-notifier.py)
shows a Windows notification within about 2 minutes of a run starting to wait here
([dev-env ADR-163](https://github.com/brownm09/dev-env/blob/main/docs/adr/163-production-deploy-approval-notifications.md)).
Turn it on once per machine from PowerShell or Git Bash, not from a Claude desktop session:
`powershell -ExecutionPolicy Bypass -File "$HOME/.claude/scripts/register-deploy-approval-notifier.ps1"`.
The notification's **Review** button opens the run. Its **Approve** button approves at once,
without showing the `plan-production` summary below, so use Review whenever the release
includes `infra/terraform` or `apps/api/prisma/migrations` changes.

**Read the production plan before approving.** Open the **`plan-production`** job in the run
and read its job summary — a read-only `terraform plan` against the production workspace,
finished before the gate prompts. The summary shows either **`No changes`** or a non-empty
`Plan: N to add, N to change, N to destroy.` with the affected resource addresses. That is the
exact blast radius `terraform apply (production)` will apply the moment you approve. **A
prod-affecting Terraform diff can ride in on an unrelated merge** — the RLS database-role
cutover ([#517](https://github.com/merickvaughn/lifting-logbook/issues/517)) applied on
2026-06-15 behind a context-free one-click approval triggered by an unrelated CI-fix merge
([#540](https://github.com/merickvaughn/lifting-logbook/issues/540)), because the cutover config
([#533](https://github.com/merickvaughn/lifting-logbook/issues/533)) had sat dormant in `main`
while `deploy-production` was skipped. If `plan-production` shows resources you did not expect,
**do not approve** — investigate first. See
[#542](https://github.com/merickvaughn/lifting-logbook/issues/542). (`plan-production` is advisory:
if it fails transiently the deploy is not blocked, but no summary is available — review the
apply output during the gated deploy instead.)

**See the prod plan one step earlier — on the PR (Layer B).** The
[`prod-plan-pr.yml`](../.github/workflows/prod-plan-pr.yml) workflow runs the same read-only
`terraform plan (production)` on every PR that touches `infra/terraform/**` and posts the
`add/change/destroy` summary + resource addresses as a sticky PR comment, so the prod blast radius
is visible at **review/merge time**, not just at the approval gate. It authenticates as the
least-privilege read-only plan service account (`GCP_PROD_PLAN_SERVICE_ACCOUNT`, see
[Step 5](#step-5--add-github-repository-secrets-and-variables) / [#545](https://github.com/merickvaughn/lifting-logbook/issues/545))
— `terraform plan -lock=false`, never an apply — and only loads prod creds on same-repo PRs that
change `infra/terraform/**` (`pull_request`, not `pull_request_target`; fork PRs are skipped). It is
**advisory** — a non-empty plan does not block merge and is not a required check — but a reviewer who
sees an unexpected prod resource address in the comment should **not merge** until they understand
why. This is Layer B of [#542](https://github.com/merickvaughn/lifting-logbook/issues/542); `plan-production`
above is the Layer A backstop at the gate.

Once approved, `deploy-production` self-guards at two boundaries (issue
[#490](https://github.com/merickvaughn/lifting-logbook/issues/490)):

- **Pre-promote auth-secret check** — before any prod mutation, the job fails fast if
  `lifting-logbook-prod-clerk-secret-key` or `…-clerk-publishable-key` is absent, empty, or still
  the `REPLACE_ME` placeholder ([Step 4](#step-4--sign-up-for-clerk-and-create-two-apps)). This
  prevents the [#382](https://github.com/merickvaughn/lifting-logbook/issues/382) auth-outage class
  (a missing secret reaching a live prod web revision). A "secret inaccessible" error (as opposed
  to "missing"/"placeholder") usually means a transient Secret Manager blip or an IAM gap — re-run
  the deploy if transient.
- **Post-deploy web smoke** — after the prod web Cloud Run deploy, the job probes `/livez`
  (Next.js runtime) and `/sign-in` (Clerk auth flow) through the Cloud Run ingress. A non-200
  fails the run; the revision is already live, so **roll back the web revision** (see
  [Rolling back](#rolling-back)) if it fails.

**From the GitHub UI:** open the Deploy workflow run, click **Review deployments**, select
`production`, and approve.

**From the CLI (no browser):**

```bash
# Find the latest Deploy run on main
RUNID=$(gh run list --workflow Deploy --branch main --limit 1 --json databaseId -q '.[0].databaseId')

# Inspect what is pending approval (optional)
gh api repos/merickvaughn/lifting-logbook/actions/runs/$RUNID/pending_deployments

# Approve the production environment (id 15694632193)
gh api repos/merickvaughn/lifting-logbook/actions/runs/$RUNID/pending_deployments \
  -X POST -f state=approved -F 'environment_ids[]=15694632193' -f comment="approved via gh"
```

The `production` environment id is `15694632193`. To **reject** instead, use `-f state=rejected`.

**Assisted approval.** A Claude Code session may run the approve command for you without asking
only under the conditions in [`CLAUDE.md` → Waiting on a deploy](../CLAUDE.md#waiting-on-a-deploy):
the plan reads `No changes` and the session can account for the whole release. Any other case
needs the run link, a short risk summary — the `plan-production` blast radius above — and your
explicit go-ahead. Never approve silently: this is an outward-facing production action, and
approving is what applies the pending Terraform and Prisma diffs.

### Web image: single build, runtime public config (ADR-028)

The `apps/web` image is built **once per commit** (`web:<sha>`, also `:latest`) and the same
artifact is deployed to staging and production — restoring build-once / promote-everywhere.
Public config is injected at **runtime**, not baked into the bundle at build time:

- **Cloud Run:** `API_URL`, `PUBLIC_API_URL`, and the `CLERK_*` secret envs are declared on the
  Terraform web service (`infra/terraform/cloud-run.tf`) and preserved across deploys by the
  otel-collector sidecar wiring's `describe → inject → gcloud run services replace` (#804) — the
  `deploy.yml` web step no longer passes `--set-env-vars` / `--update-secrets` (that changed when the
  web service gained the sidecar; the api service works the same way since #768). The per-PR
  `staging.yml` still deploys web single-container via `gcloud run deploy --set-env-vars`. On Cloud
  Run the browser reaches the same external API URL as the server, so `PUBLIC_API_URL == API_URL`.
- **GKE:** `API_URL` (cluster-internal, SSR) and `PUBLIC_API_URL` (external, browser) come from
  the web ConfigMap; `CLERK_PUBLISHABLE_KEY` from the web Secret.

The root layout reads these at request time and injects them via `window.__PUBLIC_CONFIG__` (for
`lib/client-api.ts`) and the `<ClerkProvider publishableKey>` prop. See
[ADR-028](adr/ADR-028-web-runtime-public-config.md) for the design (supersedes ADR-025).

#### Adding a new public config value

Runtime injection makes this a single wiring point per environment — no Dockerfile `ARG`, no
build-time secret resolution. Checklist:

1. Add the field to `PublicConfig` and `readServerPublicConfig()` in
   `apps/web/lib/public-config.ts` (browser values), or read it directly in the server module
   that needs it (server-only values). **Do not** use a `NEXT_PUBLIC_` prefix — that re-inlines
   it at build time.
2. For Cloud Run: add the env to the Terraform web service container in
   `infra/terraform/cloud-run.tf` (plain `env {}` or a `value_source.secret_key_ref`) — the
   `deploy.yml` web deploy derives its manifest from the live service via `services replace` (#804),
   so Cloud Run public config is Terraform-managed there, not `--set-env-vars`. Because the service
   is `lifecycle.ignore_changes = [template]`, a new value reaches an already-running `deploy.yml`
   service only on a recreate or a one-time manual `gcloud run services update` (same as the api
   post-#768). The per-PR `staging.yml` web deploy still uses `--set-env-vars` / `--update-secrets`,
   so add it there too.
3. For GKE, add it to the web chart (`configmap.yaml` + `values/*.yaml` for plain values, or the
   `-secrets` Secret + `deployment.yaml` env for secret values) and the Helm `--set` flags.
4. Update the declarative reference (`infra/cloud-run/web-service.yaml`,
   `infra/terraform/cloud-run.tf`) to keep it accurate.

#### Verifying runtime public config

After a deploy completes, confirm two things: (1) **neither** environment's values are baked
into the JS bundle (they are injected at runtime), and (2) each served page emits the correct
`window.__PUBLIC_CONFIG__`.

```bash
PROD_WEB="$(gcloud run services describe lifting-logbook-prod-web \
  --region=us-central1 --project=lifting-logbook-prod --format='value(status.url)')"
# Resolve the ACTUAL API host injected at deploy time rather than assuming a *.run.app suffix:
# a custom-domain or GKE-ingress API URL would not match a hardcoded `run.app` literal, so the
# grep below would pass while a value was in fact embedded. Capture both env hosts.
PROD_API_HOST="$(gcloud run services describe lifting-logbook-prod-api \
  --region=us-central1 --project=lifting-logbook-prod --format='value(status.url)' | sed -E 's#^https?://##')"
STG_API_HOST="$(gcloud run services describe lifting-logbook-stg-api \
  --region=us-central1 --project=lifting-logbook-staging --format='value(status.url)' | sed -E 's#^https?://##')"

# (1) The bundle must NOT contain any embedded API host (either env) or Clerk key.
#     (Runtime injection means no NEXT_PUBLIC_* value is in the static chunks at all.)
INDEX_HTML="$(mktemp ./prod-index.XXXXXX.html)"   # workdir temp — /tmp is unusable on the Windows dev env
curl -sL "$PROD_WEB" -o "$INDEX_HTML"
EMBED_RE="pk_test_|pk_live_|$(printf '%s' "$PROD_API_HOST" | sed 's/[.]/\\./g')|$(printf '%s' "$STG_API_HOST" | sed 's/[.]/\\./g')"
for chunk in $(grep -oE '/_next/static/chunks/[a-zA-Z0-9_./-]+\.js' "$INDEX_HTML" | sort -u); do
  curl -sL "${PROD_WEB}${chunk}" | grep -E "$EMBED_RE" \
    && { echo "FAIL: a public value is embedded in $chunk (expected runtime injection)"; rm -f "$INDEX_HTML"; exit 1; }
done
rm -f "$INDEX_HTML"
echo "OK: bundle carries no embedded public config"

# (2) The served HTML must carry the env-correct runtime config.
curl -sL "$PROD_WEB" | grep -o 'window.__PUBLIC_CONFIG__=[^<]*'
# → expect the production apiUrl and (in HTML head, not the bundle) the production Clerk key.
```

Run the symmetric `window.__PUBLIC_CONFIG__` check against staging and confirm it carries the
**staging** apiUrl. The same `web:<sha>` image backs both, so any difference is purely the
runtime env.

> **First-time prod bootstrap (resolved by ADR-028):** ADR-025's `build-images` step
> `Resolve production API URL` — which called `gcloud run services describe lifting-logbook-prod-api`
> before `terraform-production` created that service, aborting the first prod deploy — has been
> removed. The browser-facing URL is now resolved at deploy time from `terraform-production`
> outputs within `deploy-production`, after the service is created in the same job, so the
> bootstrap ordering hazard no longer exists.

### Recovering from CI/CD IAM errors

If a CI run fails with `Error 403 ... setIamPolicy denied`, the CI/CD service account is
missing the `roles/owner` binding that subsequent applies depend on. Re-run the recovery
script from your laptop as a project owner — see the [CI/CD IAM recovery callout under Step 3](#step-3--bootstrap-terraform-first-apply)
for the full explanation and commands.

If a CI run fails with `does not have storage.objects.list access` on the Terraform init step,
the CI/CD SA is missing `roles/storage.objectAdmin` on `lifting-logbook-prod-tfstate` — see
Step 2 for the out-of-band gcloud commands.

### Rolling back

```bash
# Roll back GKE deployment to the previous Helm revision
helm rollback api -n production
helm rollback web -n production

# Roll back Cloud Run to the previous revision
gcloud run services update-traffic lifting-logbook-prod-api \
  --to-revisions=PREVIOUS_REVISION=100 \
  --region=us-central1 --project=lifting-logbook-prod
```

`--to-revisions` **pins** traffic to that revision. The next pipeline deploy re-routes to the
new revision (#1042), so don't approve a production deploy until `main` has the fix. To unpin
without deploying, run `update-traffic --to-latest`. See
[Deploy regression rollback → Fast path on Cloud Run](runbooks/deploy-regression-rollback.md#fast-path-on-cloud-run-route-traffic-to-the-previous-revision).

### Reversing the macrocycle renumbering

The [#1200](https://github.com/merickvaughn/lifting-logbook/issues/1200) migrations (ADR-042)
renumber every user's stored macrocycles by start date when the deploy runs, and the API revision
they ship with renumbers again after every change. They record each macrocycle's number before
the backfill in `macrocycle."backfillNumber"`, and `macrocycle_renumber_reverse()` puts those
numbers back in every table that holds one and in lift-record import batches' keys. Eight run in
order:

- `20261112000000_renumber_macrocycles_by_date` does nothing: staging applied an early draft under
  that name.
- `20261112000001_renumber_macrocycles_by_date` adds the columns and functions and runs them, but
  reads nothing: the migrator can't bypass row-level security (below). On a database migrated as a
  superuser, such as the local `docker-compose.yml` one, it does read the rows, and runs the
  backfill without the fix in `20261112000002_keep_rows_below_highest_set`. That matters only for
  a number first stored after `20261110000000` (whose backfill gave every number then stored a
  row), with no sets, below a number with sets. Then `20261112000001` fails with *would merge*, or
  leaves that number without a macrocycle row, and `20261112000003` skips, since the rows are
  already renumbered. To recover a local database, run `npx prisma migrate reset` from `apps/api`,
  which empties it.
- `20261112000002_backfill_window_rows_without_lock` only replaces one function, so it holds no
  lock worth waiting on and is safe to retry.
- `20261112000002_keep_rows_below_highest_set` also only replaces that function, so the backfill
  keeps a row for a number with no sets below a number with sets. Without the row, renumbering
  could move a macrocycle onto that number and fail. Its name sorts before `20261112000003` so that
  production runs it first; staging, which had already run the others, ran it last.
- `20261112000003_renumber_without_forced_rls` does the work: it turns FORCE ROW LEVEL SECURITY
  off on the nine tables involved, repeats the #1197 backfill, closes and renumbers, and turns
  FORCE back on.
- `20261112000004_renumbering_runbook_functions` adds the one-statement functions the steps below
  call, and a `wait_for_locks` argument to `macrocycle_renumber_reverse()`. It reads no rows.
- `20261112000005_renumbering_force_guard` makes a direct call to a renumbering step fail while
  FORCE is on, and narrows what the report holds to the two tables it reads. It reads no rows.
- `20261112000006_renumbering_forced_table_list` keeps the nine tables in one list, which the
  FORCE switch and that check both read. It reads no rows.
- `20261208200000_renumbering_guard_wording` rewords that check's error and its function's
  comment. It reads no rows.

**The migrator sees no rows with FORCE on.** It owns the tables but isn't a superuser or
`BYPASSRLS` (`rolsuper` and `rolbypassrls` are false), and FORCE ROW LEVEL SECURITY binds the
owner, so with `app.current_user_id` unset every policy matches nothing. So each step below that
reads or changes users' rows calls a `macrocycle_runbook_*` function, which turns FORCE off, does
the step, and turns FORCE back on, all in the one statement: the tables are held exclusively only
while it runs, and an error rolls everything back, FORCE included. Calling
`macrocycle_renumber_reverse()` or `macrocycle_renumber_by_date()` directly fails with *Row-level
security hides <table> from <role>, so it would see no rows*. The app role, `lifting_app`, isn't the owner,
so RLS filters it either way.

Run each step as the `psql` command shown, in place of the `psql` line in
[Connecting as the migrator](#connecting-as-the-migrator), not at an interactive prompt: psql
commits each line typed there on its own, and a transaction left open holds the tables. Each
statement is its own `-c` option: psql runs them in order in one session and prints each result,
and with `ON_ERROR_STOP` an error ends the session, which rolls back an open transaction
([psql](https://www.postgresql.org/docs/current/app-psql.html)). Several statements in one `-c`
string would show only the last result before psql 15. `-X` skips the operator's `.psqlrc`,
which could otherwise set `AUTOCOMMIT off` and roll a real run back when psql exits.

Each command that turns FORCE off sets a `lock_timeout`. It bounds the wait for each table, not
the whole step: the step takes the tables one at a time, holding the ones it has, and page queries
queue behind it while it waits. So a step that switches all nine tables can hold pages up for as
much as nine times its timeout, plus the time the step itself takes, since it holds every table
until it ends
([`lock_timeout`](https://www.postgresql.org/docs/16/runtime-config-client.html#GUC-LOCK-TIMEOUT)
applies to each lock wait separately). Run these steps when no import is running, since the switch
waits for every transaction using the tables and an import's can run for 30 seconds. The reversal
and the renumber use 10 seconds; if one gives up, it has changed nothing, so run it again.

An import, and an import's undo, hold the user's macrocycle lock exclusively, and most page writes
hold it shared, so this reads above 0 while an import or an undo is running in this database:

```bash
psql -X "$MIGRATOR_URL" -v ON_ERROR_STOP=1 \
  -c "SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND mode = 'ExclusiveLock' AND granted
        AND database = (SELECT oid FROM pg_database WHERE datname = current_database())"
```

Other holders count too, and each should end before a step starts: a page write that starts or
deletes a macrocycle holds the lock exclusively while it renumbers, until its transaction ends; a
running `prisma migrate deploy` holds an exclusive advisory lock; and so does a runbook step in
another session. A 0 doesn't rule everything out: Download My Data reads the numbered tables in a
transaction of up to 30 seconds without the lock, so the count can't see it, and a step started
then waits for it, up to its timeout per table, and gives up if the export outlasts that. The
count is also only a snapshot: an import that starts after it is what the step's `lock_timeout`
covers. Either way, a step that gives up has changed nothing.

**Before merging the PR** (the merge starts the Deploy run, whose `plan-production` would show the
public IP this needs), check that the shared lock table can hold one advisory lock per user, since
the migration holds them all until it commits. The `macrocycle_runbook_*` functions don't exist
before the deploy, so this turns FORCE off by hand, in a transaction that ends in `ROLLBACK`, which
puts it back. Its one-second `lock_timeout` bounds the wait for each of the eight tables, as above,
so it can hold pages up for about eight seconds plus the count; if it gives up, run it again:

```bash
psql -X "$MIGRATOR_URL" -v ON_ERROR_STOP=1 \
  -c "BEGIN" \
  -c "SET LOCAL lock_timeout = '1s'" \
  -c "ALTER TABLE macrocycle NO FORCE ROW LEVEL SECURITY" \
  -c "ALTER TABLE lift_record NO FORCE ROW LEVEL SECURITY" \
  -c "ALTER TABLE macrocycle_dashboard NO FORCE ROW LEVEL SECURITY" \
  -c "ALTER TABLE focus_day_state NO FORCE ROW LEVEL SECURITY" \
  -c "ALTER TABLE workout_date_override NO FORCE ROW LEVEL SECURITY" \
  -c "ALTER TABLE workout_skip_override NO FORCE ROW LEVEL SECURITY" \
  -c "ALTER TABLE workout_lift_override NO FORCE ROW LEVEL SECURITY" \
  -c "ALTER TABLE macrocycle_scheduled_workout NO FORCE ROW LEVEL SECURITY" \
  -c "SELECT (SELECT count(DISTINCT u) FROM (
          SELECT \"userId\" AS u FROM macrocycle UNION SELECT \"userId\" FROM lift_record
          UNION SELECT \"userId\" FROM macrocycle_dashboard UNION SELECT \"userId\" FROM focus_day_state
          UNION SELECT \"userId\" FROM workout_date_override UNION SELECT \"userId\" FROM workout_skip_override
          UNION SELECT \"userId\" FROM workout_lift_override UNION SELECT \"userId\" FROM macrocycle_scheduled_workout
        ) AS owners) AS users,
       current_setting('max_locks_per_transaction')::int
         * (current_setting('max_connections')::int + current_setting('max_prepared_transactions')::int) AS lock_slots" \
  -c "ROLLBACK"
```

`users` should be well under `lock_slots`, which every other session shares. If it isn't, raise
`max_locks_per_transaction` first, through Terraform: add a second `database_flags` block for it
next to `cloudsql.iam_authentication` in `infra/terraform/main.tf` and ship that change through
the pipeline in a PR merged ahead of this one. The flag restarts the instance. Don't set it with
`gcloud sql instances patch --database-flags`: that replaces the whole flag list, dropping
`cloudsql.iam_authentication`, and the next `plan-production` would show the drift.

**During the deploy.** `20261112000003` holds the nine tables, and every user's macrocycle lock,
until it commits: 1.7 to 1.8 seconds on local Postgres, run as an owner that isn't superuser or
`BYPASSRLS`, for 20,000 sets in 100 macrocycles for ten users with no import batches, making all
100 rows and moving every number. It takes longer with more rows or import batches, and longer if
it waits on an import. Pages loaded in that time get no macrocycle id. Until the new API serves,
the old revision still accepts a write without an id by its number, as it has since #1198, and
the number such a page holds may now name a different macrocycle, so the set can land on the wrong
one with no error. Once the new API serves, a write without an id gets a 400
`macrocycle-id-required` instead, which the old web shows as a generic error ("Failed to log set.
Try again.") until the new web is live, and which reloads the page after that. Expect a short
burst of `Refused a macrocycle write without an id (#1200)` warnings; it isn't a regression unless
it continues after the new web is serving.

**Approve the production deploy while nobody is using the app.** `20261112000003` switches
`macrocycle` first and the other tables after it, while the old revision's workout page reads the
dashboard, sets and overrides first and `macrocycle` last. A page load caught between the two
deadlocks with the migration, and since the migration started waiting first, PostgreSQL is likely
to abort it, which fails the deploy (below).

**After the deploy**, look for writes that may have landed on a renumbered macrocycle: the API's
`Macrocycle write without an id (#1198)` log lines between the migration and the new API serving,
in Logs Explorer (`resource.type="cloud_run_revision"
resource.labels.service_name="lifting-logbook-prod-api" jsonPayload.msg="Macrocycle write without an
id (#1198)"`). Each names its route and program; check that user's sets on that page.

Then, as the migrator, this says what the migrations changed:

```bash
psql -X "$MIGRATOR_URL" -v ON_ERROR_STOP=1 -x \
  -c "SET lock_timeout = '5s'" \
  -c "SELECT * FROM macrocycle_runbook_report()"
```

It holds `macrocycle` and `macrocycle_dashboard` exclusively while it reads them; if the
`lock_timeout` runs out, run it again.

- `renumbered`: macrocycles the renumbering gave a new number.
- `open_live_off_dashboard`: open live macrocycles no dashboard points at, which the old revision
  left open. It should be 0.
- `recorded`: macrocycles with a recorded old number. 0 means the migrations read no rows.
- `closed`: the rows the migration closed, each `in-progress` with no end date before, with the
  status and end date it gave them. The reversal leaves them closed: reopening one would put back a
  live row on a number the dashboard doesn't show.

The migrate job's log may not carry the functions' notices, which is why this is here.

#### Rolling back over it

**Rolling the API back doesn't need the reversal.** The revision before it (#1199) checks each
page write's macrocycle id, and starts a new macrocycle on the number past every stored one, so
it runs on date-ordered numbers as they are. Roll back as usual ([Rolling back](#rolling-back));
leave the web revision as it is, since the old API accepts the id it sends.

**Reverse the numbering only to undo the renumbering itself**, for instance if it ordered
someone's history wrongly. Do it after the API is rolled back, or the next change renumbers again:

1. **Test it without committing**, as the migrator:

   ```bash
   psql -X "$MIGRATOR_URL" -v ON_ERROR_STOP=1 \
     -c "BEGIN" \
     -c "SET LOCAL lock_timeout = '10s'" \
     -c "SELECT macrocycle_runbook_reverse()" \
     -c "ROLLBACK"
   ```

   It refuses, moving nothing, when a macrocycle has no `backfillNumber` (*Macrocycle N of
   program P for user U has no backfillNumber*): the new revision created it after the backfill,
   so it has no old number to go back to. Then stop here. The API you rolled back to keeps running
   on the new numbers, so nothing is stranded; fix forward instead.
2. **Run it**, the same command without `BEGIN` and `ROLLBACK`:

   ```bash
   psql -X "$MIGRATOR_URL" -v ON_ERROR_STOP=1 \
     -c "SET lock_timeout = '10s'" \
     -c "SELECT macrocycle_runbook_reverse()"
   ```

   It returns how many numbers it moved, or 0 with a notice when nothing needs moving. Import
   batches made after the backfill reverse too: their keys move with the numbers. It takes each
   user's macrocycle lock without waiting, as the migration does: turning FORCE off has already
   waited for every transaction using the tables, so a request still holding a lock hasn't used
   them, and waiting on it would deadlock. A request that used one table and waits on another the
   function already holds can still deadlock with it; PostgreSQL then aborts one of the two, and
   if that's the reversal, nothing changed: run it again.
3. **Leave the schema alone.** The old code ignores `"backfillNumber"`, `"backfilledAt"` and
   `"backfillClosedAt"`, and `prisma migrate status` still passes, since the migrations stay
   applied.

To go forward again after a reversal, this keeps the recorded numbers and records one for any
macrocycle created since:

```bash
psql -X "$MIGRATOR_URL" -v ON_ERROR_STOP=1 \
  -c "SET lock_timeout = '10s'" \
  -c "SELECT macrocycle_runbook_renumber()"
```

Then route traffic back to the new revision:

```bash
gcloud run services update-traffic lifting-logbook-prod-api --to-latest \
  --region=us-central1 --project=lifting-logbook-prod
```

To reverse or renumber one user only, pass their id to either function, in the same commands:
`-c "SELECT macrocycle_runbook_reverse('<userId>')"` or
`-c "SELECT macrocycle_runbook_renumber('<userId>')"`. The one-user dry run is the step 1 command
with the id.

Each call turns FORCE back on before it returns. To confirm it's on for every table, this should
list nothing:

```bash
psql -X "$MIGRATOR_URL" -v ON_ERROR_STOP=1 \
  -c "SELECT relname FROM pg_class WHERE relnamespace = current_schema()::regnamespace AND relrowsecurity AND NOT relforcerowsecurity"
```

#### If the renumbering migration fails

It runs in one transaction, so a failure changes nothing: the deploy halts and the previous API
revision keeps serving. The job's log names the error. Two causes are likely:

- *deadlock detected*: a request that used one of the nine tables waited on another the migration
  already held (see "During the deploy" above).
- *canceling statement due to lock timeout*: its `lock_timeout` (40 seconds, for each table) ran
  out while it waited for a transaction using one of the tables. App transactions, imports
  included, end within 30 seconds, so this means one from outside the app, such as a psql session
  left open. The migrator sees no users with FORCE on, so `20261112000001` takes no user's lock,
  and `20261112000003` turns FORCE off first and then takes users' locks without waiting.

For either, retry while nobody is using the app. "out of shared memory" with a hint to raise
`max_locks_per_transaction` means the users outgrew the lock table: run the check in
[Reversing the macrocycle renumbering](#reversing-the-macrocycle-renumbering) and raise the flag
through Terraform, as it describes, before retrying.

Prisma records the migration as failed, and every later `prisma migrate deploy` refuses (P3009)
until it's marked rolled back. Run this as the migrator, from `apps/api`, in place of the `psql`
line in [Connecting as the migrator](#connecting-as-the-migrator). Name the migration the P3009
error names: usually `20261112000003_renumber_without_forced_rls`, which does the work, though it
can be any of the eight.

```bash
DATABASE_URL="$MIGRATOR_URL" npx prisma migrate resolve --rolled-back <migration named in the P3009 error>
```

Then re-run the failed deploy jobs (`gh run rerun <run-id> --failed`) when no import is running.

#### If the logged body weight migration fails

`20261205120000_lift_record_logged_body_weight` (#1613) adds `lift_record.loggedBodyWeight` and
fills it on existing bodyweight sets. It locks `macrocycle`, `import_batch`, `focus_block`,
`custom_lift`, `body_weight` and `lift_record` first, waiting up to 40 seconds for each, and holds
them until it commits. It runs in one transaction, so a failure changes nothing and the previous API
revision keeps serving. Approve its production deploy while nobody is using the app. A *deadlock
detected* or *canceling statement due to lock timeout* means a request or import held one of the
tables; retry while the app is idle. Mark it rolled back as above, naming this migration, then
re-run the failed deploy jobs:

```bash
DATABASE_URL="$MIGRATOR_URL" npx prisma migrate resolve --rolled-back 20261205120000_lift_record_logged_body_weight
```

#### If the body measurement migration fails

`20261208213000_body_measurement` (#1864) creates `body_measurement` and copies every `body_weight`
row into it. It locks `body_weight`, waiting up to 40 seconds, and holds it until it commits. It runs
in one transaction, so a failure changes nothing and the previous API revision keeps serving.
*Canceling statement due to lock timeout* means a weigh-in request held `body_weight`; retry while
nobody is logging. Mark it rolled back as above, naming this migration, then re-run the failed
deploy jobs:

```bash
DATABASE_URL="$MIGRATOR_URL" npx prisma migrate resolve --rolled-back 20261208213000_body_measurement
```

Approve this deploy while nobody is logging: until the new revision serves, a weigh-in the old one
adds, changes or deletes stays in `body_weight` only. #1867 copies the added ones before it drops
that table; a change or deletion made in that window has to be made again.

#### If the body_weight drop fails or needs reversing

`20261209190000_drop_body_weight` (#1867) copies the `body_weight` rows created after
`20261208213000_body_measurement` finished into `body_measurement`, then drops `body_weight`. It
locks `body_weight`, waiting up to 40 seconds, and runs in one transaction, so a failure changes
nothing: mark it rolled back as above, naming this migration, and re-run the failed deploy jobs.
No API revision since #1864 reads or writes `body_weight`, so the drop is safe while either
revision serves. Production had 0 `body_weight` rows on 2026-12-09.

Production's Cloud SQL instance keeps 7 automated daily backups and point-in-time recovery, so the
table as it was before the drop can be recovered for about a week. To put the table back
after the migration succeeded, run its `down.sql` as the migrator (see
[Connecting as the migrator](#connecting-as-the-migrator)), which recreates `body_weight` and fills it
from `body_measurement`'s weigh-ins, then mark the migration rolled back so a later deploy applies it
again:

```bash
psql -X "$MIGRATOR_URL" -v ON_ERROR_STOP=1 --single-transaction \
  -f ../../apps/api/prisma/migrations/20261209190000_drop_body_weight/down.sql
DATABASE_URL="$MIGRATOR_URL" npx prisma migrate resolve --rolled-back 20261209190000_drop_body_weight
```

#### The body-fat method migration (#2071)

`20261211120000_body_fat_method` adds a `method` column to `body_measurement`, marks every existing
body-fat value `not_recorded`, and replaces the unique key on (lifter, date, kind, side) with one
that includes the method, so two methods can share a date. It also adds `bodyFatFormula` to
`user_settings`. Once it runs, the old API revision's measurement and weigh-in writes fail, since
they name the dropped key, until the new revision serves; reads keep working. Approve this deploy
while nobody is logging. It locks `body_measurement`, waiting up to 40 seconds, and runs in one
transaction, so a failure changes nothing: mark it rolled back as above, naming this migration, and
re-run the failed deploy jobs.

To reverse it after it succeeded, run its `down.sql` as the migrator (see
[Connecting as the migrator](#connecting-as-the-migrator)), then mark the migration rolled back, and
deploy an API revision from before #2071 first, since the current one writes the `method` column.
The old key allows one body-fat value per lifter and date, so `down.sql` keeps each date's most
recently created row and deletes the rest. Editing a reading doesn't change when its row was
created, so the row kept may not be the reading edited last, and nothing records which method it
came from: `down.sql` drops every method and the formula setting. Back up first if those matter:

```bash
psql -X "$MIGRATOR_URL" -v ON_ERROR_STOP=1 --single-transaction \
  -f ../../apps/api/prisma/migrations/20261211120000_body_fat_method/down.sql
DATABASE_URL="$MIGRATOR_URL" npx prisma migrate resolve --rolled-back 20261211120000_body_fat_method
```

#### The physique measurement kinds migration (#2272)

`20261213200000_physique_measurement_kinds` adds `mm` to the units `body_measurement` allows, for
skinfolds, and adds the nullable `midThighDistanceCm` setting to `user_settings`. The old API
revision never writes either, so it keeps working while the new one starts. It locks
`body_measurement` briefly, waiting up to 40 seconds, and runs in one transaction, so a failure
changes nothing: mark it rolled back as above, naming this migration, and re-run the failed deploy
jobs.

To reverse it after it succeeded, deploy API and web revisions from before #2272 first (the newer
web app shows the default distance against the old API, but saving the distance there fails), then
run its `down.sql` as the migrator (see [Connecting as the migrator](#connecting-as-the-migrator)) and mark
the migration rolled back. `down.sql` refuses while any skinfold reading (unit `mm`) exists, rather
than deleting a lifter's readings: it stops with a `body_measurement_unit_check` violation. Count
them as the migrator, with FORCE ROW LEVEL SECURITY lifted inside a transaction that rolls back,
since it binds the table's owner too and would otherwise hide every row; delete them deliberately
first if going back is worth that. It drops the mid-thigh distance setting; mid-thigh readings stay.

```bash
psql -X "$MIGRATOR_URL" -v ON_ERROR_STOP=1 \
  -c "BEGIN" \
  -c "ALTER TABLE body_measurement NO FORCE ROW LEVEL SECURITY" \
  -c "SELECT count(*) FROM body_measurement WHERE unit = 'mm'" \
  -c "ROLLBACK"
psql -X "$MIGRATOR_URL" -v ON_ERROR_STOP=1 --single-transaction \
  -f ../../apps/api/prisma/migrations/20261213200000_physique_measurement_kinds/down.sql
DATABASE_URL="$MIGRATOR_URL" npx prisma migrate resolve --rolled-back 20261213200000_physique_measurement_kinds
```

#### The thigh and forearm focus areas migration (#2273)

`20261213210000_focus_areas_thigh_forearm` adds Quads, Hamstrings and Forearms to the areas
`focus_block` allows, as a block's area and as its next area. The old API revision never writes
them, so it keeps working while the new one starts. It locks `focus_block` briefly, waiting up to
40 seconds, and runs in one transaction, so a failure changes nothing: mark it rolled back as
above, naming this migration, and re-run the failed deploy jobs.

To reverse it after it succeeded, deploy API and web revisions from before #2273 first (the old
API refuses the new areas, so no new block can use one), then run its `down.sql` as the migrator
(see [Connecting as the migrator](#connecting-as-the-migrator)) and mark the migration rolled back.
`down.sql` refuses while any focus block uses a new area, rather than changing a lifter's blocks:
it stops with a `focus_block_area_check` or `focus_block_next_area_check` violation. Count them
as the migrator, with FORCE ROW LEVEL SECURITY lifted inside a transaction that rolls back, since
it binds the table's owner too and would otherwise hide every row; delete or edit them deliberately
first if going back is worth that.

```bash
psql -X "$MIGRATOR_URL" -v ON_ERROR_STOP=1 \
  -c "BEGIN" \
  -c "ALTER TABLE focus_block NO FORCE ROW LEVEL SECURITY" \
  -c "SELECT count(*) FROM focus_block WHERE area IN ('Quads', 'Hamstrings', 'Forearms') OR \"nextArea\" IN ('Quads', 'Hamstrings', 'Forearms')" \
  -c "ROLLBACK"
psql -X "$MIGRATOR_URL" -v ON_ERROR_STOP=1 --single-transaction \
  -f ../../apps/api/prisma/migrations/20261213210000_focus_areas_thigh_forearm/down.sql
DATABASE_URL="$MIGRATOR_URL" npx prisma migrate resolve --rolled-back 20261213210000_focus_areas_thigh_forearm
```

#### The strength quality focus blocks migration (#2477)

`20261216060000_focus_strength_qualities` adds the eight strength qualities to the values
`focus_block` allows as a block's area and as its next area. It changes no column or row. The old API
revision never writes them, so it keeps working while the new one starts. It locks `focus_block`
briefly, waiting up to 40 seconds, and runs in one transaction, so a failure changes nothing: mark it
rolled back as above, naming this migration, and re-run the failed deploy jobs.

**Reverse it in this order, not the one above.** API and web revisions from before #2477 fail on a
block that already uses a quality: the workout's focus plan returns a 500 and the block's card doesn't
open. So once a lifter has one, prefer a fix in a new release to going back. To go back anyway:

1. Count the blocks that use a quality, and delete or edit them deliberately.
2. Run `down.sql` as the migrator (see [Connecting as the migrator](#connecting-as-the-migrator)) and
   delete the migration's row from `_prisma_migrations`, in one transaction as below, so a later deploy
   applies it again. (`prisma migrate resolve --rolled-back` refuses a migration that succeeded, with
   P3012.) It refuses while a block still uses a quality. From here the running revision can't save a
   new one, so none appears before step 3.
3. Deploy API and web revisions from before #2477.

```bash
psql -X "$MIGRATOR_URL" -v ON_ERROR_STOP=1 \
  -c "BEGIN" \
  -c "ALTER TABLE focus_block NO FORCE ROW LEVEL SECURITY" \
  -c "SELECT count(*) FROM focus_block WHERE area IN ('Maximal strength', 'Power', 'Isometric strength', 'Eccentric strength', 'Strength endurance', 'Grip', 'Unilateral and stability', 'Rotational') OR \"nextArea\" IN ('Maximal strength', 'Power', 'Isometric strength', 'Eccentric strength', 'Strength endurance', 'Grip', 'Unilateral and stability', 'Rotational')" \
  -c "ROLLBACK"
psql -X "$MIGRATOR_URL" -v ON_ERROR_STOP=1 --single-transaction \
  -f ../../apps/api/prisma/migrations/20261216060000_focus_strength_qualities/down.sql \
  -c "DELETE FROM \"_prisma_migrations\" WHERE migration_name = '20261216060000_focus_strength_qualities'"
```

#### The phase focus suggestion migration (#2478)

`20261216070000_phase_focus_suggestion_dismissed` adds `phase_stretch.focusSuggestionDismissed`, a
boolean that is false for every stored phase and rewrites no row. The old API revision never reads or
writes it, so it keeps working while the new one starts. It locks `phase_stretch` briefly, waiting up
to 40 seconds, and runs in one transaction, so a failure changes nothing: mark it rolled back as
above, naming this migration, and re-run the failed deploy jobs.

To reverse it after it succeeded, deploy an API revision from before #2478 first, since the current
one reads the column, then run its `down.sql` as the migrator (see
[Connecting as the migrator](#connecting-as-the-migrator)) and delete the migration's row from
`_prisma_migrations`, in one transaction, so a later deploy adds the column again. `prisma migrate
resolve --rolled-back` is only for a migration that failed: after one that succeeded it stops with
P3012, and the next deploy would skip the migration. Only the dismissals are lost, so a suggestion
turned down before can show again.

```bash
psql -X "$MIGRATOR_URL" -v ON_ERROR_STOP=1 --single-transaction \
  -f ../../apps/api/prisma/migrations/20261216070000_phase_focus_suggestion_dismissed/down.sql \
  -c "DELETE FROM \"_prisma_migrations\" WHERE migration_name = '20261216070000_phase_focus_suggestion_dismissed'"
```

#### The physique settings and age migration (#2275)

`20261214120000_physique_settings_age` adds three nullable columns to `user_settings`: `age`,
`ageSetOn` and `physiqueSettings`, each with a CHECK. The old API revision never reads or writes
them, so it keeps working while the new one starts. It locks `user_settings` briefly, waiting up to
40 seconds, and runs in one transaction, so a failure changes nothing: mark it rolled back as
above, naming this migration, and re-run the failed deploy jobs.

To reverse it after it succeeded, deploy an API revision from before #2275 first, since the
current one reads the new columns, then run its `down.sql` as the migrator (see
[Connecting as the migrator](#connecting-as-the-migrator)) and mark the migration rolled back.
`down.sql` drops every lifter's age and Physique settings; back them up first if they matter.

```bash
psql -X "$MIGRATOR_URL" -v ON_ERROR_STOP=1 --single-transaction \
  -f ../../apps/api/prisma/migrations/20261214120000_physique_settings_age/down.sql
DATABASE_URL="$MIGRATOR_URL" npx prisma migrate resolve --rolled-back 20261214120000_physique_settings_age
```

#### The focus block deload migration (#2234)

`20261214130000_focus_block_deload` adds `focus_block.deload` (`none`, `reduce` or `skip`), with
`none` for every existing block, which plans as before. The old API revision never reads the column
and its inserts take the default, so it keeps working while the new one starts. It locks
`focus_block` briefly, waiting up to 40 seconds, and runs in one transaction, so a failure changes
nothing: mark it rolled back as above, naming this migration, and re-run the failed deploy jobs.

To reverse it after it succeeded, deploy API and web revisions from before #2234 first, then run
its `down.sql` as the migrator (see [Connecting as the migrator](#connecting-as-the-migrator)) and
mark the migration rolled back. Every block's deload choice is lost, so each plans a deload week as
`none` again.

```bash
psql -X "$MIGRATOR_URL" -v ON_ERROR_STOP=1 --single-transaction \
  -f ../../apps/api/prisma/migrations/20261214130000_focus_block_deload/down.sql
DATABASE_URL="$MIGRATOR_URL" npx prisma migrate resolve --rolled-back 20261214130000_focus_block_deload
```

#### The equipment migration (#2287)

`20261216050000_user_settings_equipment` adds one nullable column to `user_settings`, `equipment`,
with a CHECK that it holds a JSON array. Null means no saved list, which counts as having
everything. The old API revision never reads or writes it, so it keeps working while the new one
starts. It locks `user_settings` briefly, waiting up to 40 seconds, and runs in one transaction, so
a failure changes nothing: mark it rolled back as above, naming this migration, and re-run the
failed deploy jobs.

To reverse it after it succeeded, deploy API and web revisions from before #2287 first, since the
current ones read the new column, then run its `down.sql` as the migrator (see
[Connecting as the migrator](#connecting-as-the-migrator)) and mark the migration rolled back.
`down.sql` drops every lifter's saved list; back them up first if they matter.

```bash
psql -X "$MIGRATOR_URL" -v ON_ERROR_STOP=1 --single-transaction \
  -f ../../apps/api/prisma/migrations/20261216050000_user_settings_equipment/down.sql
DATABASE_URL="$MIGRATOR_URL" npx prisma migrate resolve --rolled-back 20261216050000_user_settings_equipment
```

#### The custom lift archive migration (#1137, #1293)

`20261220050000_custom_lift_archived_at` adds `custom_lift.archivedAt`, null for every stored lift,
and rewrites no row. From the new API revision on, deleting a custom lift sets it instead of removing
the row, so the lift's sets keep its name. The old API revision never reads or writes the column, so
it runs without errors while the new one starts, and a lift deleted through it is still removed. It
doesn't filter on the column, though: while it serves, a lift the new revision archived shows as live
through it, in every list and picker, and can be added to a program or edited. A normal deploy limits
that to the minutes the two revisions overlap. The migration locks `custom_lift` briefly, waiting up
to 40 seconds, and runs in one transaction, so a failure changes nothing: mark it rolled back as
above, naming this migration, and re-run the failed deploy jobs.

To reverse it after it succeeded, run these steps as the migrator (see
[Connecting as the migrator](#connecting-as-the-migrator)), in this order:

1. While the current API revision still serves, delete the archived lifts, as a delete did before
   #1137, so the old revision never offers them. Their sets show the lift's id in place of a name
   again.
2. Deploy an API revision from before #1137, since the current one reads the column.
3. Run `down.sql` and delete the migration's row from `_prisma_migrations`, in one transaction, so a
   later deploy adds the column again. `down.sql` also deletes any lift archived between steps 1
   and 2, which the old revision showed as live until then.

Step 1:

```bash
psql -X "$MIGRATOR_URL" -v ON_ERROR_STOP=1 --single-transaction \
  -c "SET LOCAL lock_timeout = '40s'" \
  -c 'ALTER TABLE "custom_lift" NO FORCE ROW LEVEL SECURITY' \
  -c 'DELETE FROM "custom_lift" WHERE "archivedAt" IS NOT NULL' \
  -c 'ALTER TABLE "custom_lift" FORCE ROW LEVEL SECURITY'
```

Step 3:

```bash
psql -X "$MIGRATOR_URL" -v ON_ERROR_STOP=1 --single-transaction \
  -f ../../apps/api/prisma/migrations/20261220050000_custom_lift_archived_at/down.sql \
  -c "DELETE FROM \"_prisma_migrations\" WHERE migration_name = '20261220050000_custom_lift_archived_at'"
```

#### The focus block macrocycle length migration (#2672)

`20261221120000_focus_block_macrocycle_length` adds `focus_block.macrocycleStart` and
`focus_block.end`, null for every stored block, adds `'macrocycle'` to the periods `focus_block`
allows, and adds a CHECK that a block has both dates exactly when its period is `'macrocycle'`. It
rewrites no row. The old API revision never reads or writes the new columns, so it keeps working
while the new one starts; it can't create a macrocycle block, and reads one made by the new revision
as a custom month. It locks `focus_block` briefly, waiting up to 40 seconds, and runs in one
transaction, so a failure changes nothing: mark it rolled back as above, naming this migration, and
re-run the failed deploy jobs.

To reverse it after it succeeded, in this order:

1. Count the macrocycle blocks, and delete or edit them deliberately (switching one to Monthly or
   Quarterly on Programs → Focus keeps it as an ordinary block).
2. Deploy API and web revisions from before #2672, since the current API reads the new columns. The
   old revision can't make a macrocycle block, so none appears after this step.
3. Run `down.sql` as the migrator (see [Connecting as the migrator](#connecting-as-the-migrator)) and
   delete the migration's row from `_prisma_migrations`, in one transaction, so a later deploy applies
   it again. It refuses while any macrocycle block exists, with a `focus_block_period_check`
   violation.

```bash
psql -X "$MIGRATOR_URL" -v ON_ERROR_STOP=1 \
  -c "BEGIN" \
  -c "ALTER TABLE focus_block NO FORCE ROW LEVEL SECURITY" \
  -c "SELECT count(*) FROM focus_block WHERE period = 'macrocycle'" \
  -c "ROLLBACK"
psql -X "$MIGRATOR_URL" -v ON_ERROR_STOP=1 --single-transaction \
  -f ../../apps/api/prisma/migrations/20261221120000_focus_block_macrocycle_length/down.sql \
  -c "DELETE FROM \"_prisma_migrations\" WHERE migration_name = '20261221120000_focus_block_macrocycle_length'"
```

#### The macrocycle length migration (#2675)

`20261222120000_macrocycle_length_weeks` adds `macrocycle.lengthWeeks`, null for every stored
macrocycle, and a CHECK that a set length is 1 to 52 weeks. It rewrites no row. Null runs the
program's own length, so every existing macrocycle keeps its length. The old API revision never
reads or writes the column, so it keeps working while the new one starts; it reads a macrocycle the
new revision started with a chosen length at its program's length. It locks `macrocycle` briefly,
waiting up to 40 seconds behind an import, and pages that read macrocycles wait behind it for that
long; deploy outside training hours if an import is likely. It runs in one transaction, so a failure changes nothing: mark it rolled
back as above, naming this migration, and re-run the failed deploy jobs.

To reverse it after it succeeded, in this order:

1. Count the macrocycles with a chosen length. Dropping the column puts each back at its program's
   length: nothing logged is renumbered, but its last workout day can move.
2. Deploy API and web revisions from before #2675, since the current API reads the column.
3. Run `down.sql` as the migrator (see [Connecting as the migrator](#connecting-as-the-migrator)) and
   delete the migration's row from `_prisma_migrations`, in one transaction, so a later deploy applies
   it again.

```bash
psql -X "$MIGRATOR_URL" -v ON_ERROR_STOP=1 \
  -c "BEGIN" \
  -c "ALTER TABLE macrocycle NO FORCE ROW LEVEL SECURITY" \
  -c "SELECT count(*) FROM macrocycle WHERE \"lengthWeeks\" IS NOT NULL" \
  -c "ROLLBACK"
psql -X "$MIGRATOR_URL" -v ON_ERROR_STOP=1 --single-transaction \
  -f ../../apps/api/prisma/migrations/20261222120000_macrocycle_length_weeks/down.sql \
  -c "DELETE FROM \"_prisma_migrations\" WHERE migration_name = '20261222120000_macrocycle_length_weeks'"
```

#### The set save time migration (#2652)

`20261223120000_lift_record_created_at` adds `lift_record.createdAt`, null for every stored set, and
then gives it a default, so each set saved after it records when. It rewrites no row. The old API
revision never reads the column, and rows it inserts get the default. It locks `lift_record` briefly,
waiting up to 40 seconds behind an import, and pages that read sets wait behind it for that long. It
runs in one transaction, so a failure changes nothing: mark it rolled back as above, naming this
migration, and re-run the failed deploy jobs.

To reverse it after it succeeded: deploy API revisions from before #2652, since the current API
writes the column, then run `down.sql` as the migrator and delete the migration's row from
`_prisma_migrations` in one transaction. Dropping the column loses every save time recorded since,
so the [workout log completion rate](runbooks/prd-metrics.md) can't be measured for that time again.
From the `infra/terraform` directory the migrator block runs in:

```bash
psql -X "$MIGRATOR_URL" -v ON_ERROR_STOP=1 --single-transaction \
  -f ../../apps/api/prisma/migrations/20261223120000_lift_record_created_at/down.sql \
  -c "DELETE FROM \"_prisma_migrations\" WHERE migration_name = '20261223120000_lift_record_created_at'"
```

#### The workout due day migration (#2840)

`20261224120000_scheduled_workout_first_due_date` adds `macrocycle_scheduled_workout.firstDueDate`,
null for every stored row, and rewrites no row. The API writes it on each schedule save, keeping a
workout's due day once it has passed, and the [workout log completion
rate](runbooks/prd-metrics.md) counts a workout on that day. The old API revision never reads the
column, and rows it writes leave it null, which the rate reads as their scheduled date. It locks
`macrocycle_scheduled_workout` briefly, waiting up to 40 seconds behind an import. It runs in one
transaction, so a failure changes nothing: mark it rolled back as above, naming this migration, and
re-run the failed deploy jobs.

To reverse it after it succeeded: deploy API revisions from before #2840, since the current API
writes the column, then run `down.sql` as the migrator and delete the migration's row from
`_prisma_migrations` in one transaction. Dropping the column loses the due day of every workout
re-dated since, so the rate counts those workouts on their current day again. From the
`infra/terraform` directory the migrator block runs in:

```bash
psql -X "$MIGRATOR_URL" -v ON_ERROR_STOP=1 --single-transaction \
  -f ../../apps/api/prisma/migrations/20261224120000_scheduled_workout_first_due_date/down.sql \
  -c "DELETE FROM \"_prisma_migrations\" WHERE migration_name = '20261224120000_scheduled_workout_first_due_date'"
```

#### The maintenance range migration (#2874)

`20261224160000_maintenance_range` adds three nullable columns to `user_settings`:
`maintenanceRangeBottom`, `maintenanceRangeTop` and `maintenanceRangeUnit`, with CHECKs holding
all three set or all null, the unit `lbs` or `kg`, and the bottom below the top. The old API
revision never reads or writes them, so it keeps working while the new one starts. It locks
`user_settings` briefly, waiting up to 40 seconds, and runs in one transaction, so a failure
changes nothing: mark it rolled back as above, naming this migration, and re-run the failed deploy
jobs.

To reverse it after it succeeded, deploy an API revision from before #2874 first, since the
current one reads the new columns, then run `down.sql` as the migrator and delete the migration's
row from `_prisma_migrations` in one transaction. `down.sql` drops every lifter's maintenance
range; back them up first if they matter. From the `infra/terraform` directory the migrator block
runs in:

```bash
psql -X "$MIGRATOR_URL" -v ON_ERROR_STOP=1 --single-transaction \
  -f ../../apps/api/prisma/migrations/20261224160000_maintenance_range/down.sql \
  -c "DELETE FROM \"_prisma_migrations\" WHERE migration_name = '20261224160000_maintenance_range'"
```

#### The compliance migration (#3436)

`20261231120000_compliance_skip_reason_and_goal` adds two nullable columns:
`workout_skip_override.reasonCode`, with a CHECK holding it to the six skip reasons, and
`user_settings.complianceGoal`, with a CHECK holding it from 1 to 100. Every existing skip keeps a
null code and its note. The old API revision never reads or writes either column, so it keeps
working while the new one starts. It locks both tables briefly, waiting up to 40 seconds, and runs
in one transaction, so a failure changes nothing: mark it rolled back as above, naming this
migration, and re-run the failed deploy jobs.

To reverse it after it succeeded, deploy an API revision from before #3436 first, since the
current one reads the new columns, then run `down.sql` as the migrator and delete the migration's
row from `_prisma_migrations` in one transaction. `down.sql` drops every skip's reason code and
every lifter's goal; the notes stay. From the `infra/terraform` directory the migrator block runs
in:

```bash
psql -X "$MIGRATOR_URL" -v ON_ERROR_STOP=1 --single-transaction \
  -f ../../apps/api/prisma/migrations/20261231120000_compliance_skip_reason_and_goal/down.sql \
  -c "DELETE FROM \"_prisma_migrations\" WHERE migration_name = '20261231120000_compliance_skip_reason_and_goal'"
```

#### Connecting as the migrator

The functions belong to the migrator role, which owns the schema; the runtime role
(`lifting_app`) can't execute them. The Cloud SQL instance has only a private IP, so connect the
way the break-glass script does ([Running database migrations](#running-database-migrations)):
the instance name from Terraform, a public IP scoped to your address, and a trap that stops the
proxy and removes the IP however the shell exits. From the repo root, for production:

```bash
(
  set -euo pipefail
  PROJECT=lifting-logbook-prod PREFIX=lifting-logbook-prod PORT=5433 IP_WAIT=30
  cd infra/terraform
  terraform init -backend-config="bucket=${PROJECT}-tfstate" -reconfigure -input=false >/dev/null
  terraform workspace select production >/dev/null
  INSTANCE=$(terraform output -raw database_instance_name)
  # Authorized networks take IPv4 only; stop before patching if there is none.
  MY_IP=$(curl -4 -fsSL api4.ipify.org || curl -4 -fsSL ifconfig.me || true)
  [[ "$MY_IP" =~ ^[0-9]+[.][0-9]+[.][0-9]+[.][0-9]+$ ]] || { echo "No IPv4 address (got '$MY_IP'); stopping." >&2; exit 1; }
  # A patch while another operation is still running fails with HTTP 409: wait for it, then retry.
  remove_ip() {
    for attempt in 1 2 3 4 5 6; do
      for i in $(seq 40); do
        gcloud sql operations list --instance="$INSTANCE" --project="$PROJECT" --filter="status!=DONE" --format="value(name)" | grep -q . || break
        sleep 10
      done
      gcloud sql instances patch "$INSTANCE" --no-assign-ip --project="$PROJECT" --quiet && return 0
      sleep 20
    done
    return 1
  }
  PROXY_PID=""
  # set +e: a proxy that already exited must not stop the trap before it removes the public IP.
  trap 'set +e; [ -n "$PROXY_PID" ] && kill "$PROXY_PID" 2>/dev/null
        remove_ip \
          || echo "WARNING: the public IP is still on; remove it: gcloud sql instances patch $INSTANCE --no-assign-ip --project=$PROJECT" >&2' EXIT
  gcloud sql instances patch "$INSTANCE" --assign-ip --authorized-networks="$MY_IP/32" --project="$PROJECT" --quiet
  until gcloud sql instances describe "$INSTANCE" --project="$PROJECT" --format="value(state)" | grep -q RUNNABLE; do sleep 5; done
  sleep "$IP_WAIT"  # the new public IP takes a moment to become routable; 15s was sometimes too short
  cloud-sql-proxy "$PROJECT:us-central1:$INSTANCE?port=$PORT" & PROXY_PID=$!
  for i in $(seq 30); do
    node -e "require('net').createConnection($PORT,'127.0.0.1').on('connect',()=>process.exit(0)).on('error',()=>process.exit(1))" && break
    [ "$i" -lt 30 ] || { echo "Proxy not ready after 30s, giving up." >&2; exit 1; }
    sleep 1
  done
  MIGRATOR_URL=$(gcloud secrets versions access latest --secret="$PREFIX-migrator-database-url" --project="$PROJECT" \
    | sed -E "s|@[^/]+/|@127.0.0.1:$PORT/|")
  psql -X "$MIGRATOR_URL"
)
```

For staging, set `PROJECT=lifting-logbook-staging PREFIX=lifting-logbook-stg PORT=5434 IP_WAIT=30`
(the wait `scripts/migrate-staging-db.sh` uses), initialize with
`-backend-config="bucket=lifting-logbook-prod-tfstate" -backend-config="prefix=terraform/state"` and
select the `staging` workspace, as `scripts/migrate-staging-db.sh` does. To run a command such as
`prisma migrate resolve` instead of `psql`, put it in place of the `psql` line, after
`cd ../../apps/api`.

The proxy encrypts the connection, so if `psql` reports an SSL error, set `sslmode=disable` in the
URL, as the staging validation gate below does.

The proxy authorizes with [Application Default Credentials](https://cloud.google.com/docs/authentication/provide-credentials-adc),
which `gcloud auth login` alone doesn't set up. Without them the proxy prints "Authorizing with
Application Default Credentials" and never listens, and the block gives up after 30 seconds. Run
`gcloud auth application-default login` once on the machine, or start the proxy with
[`--gcloud-auth`](https://github.com/GoogleCloudPlatform/cloud-sql-proxy#credentials) to use the
gcloud account instead (#3583).

### Running database migrations

**The deploy pipeline applies Prisma migrations automatically (ADR-027).** On every
deploy, `deploy.yml` (prod + staging) and `staging.yml` (PR staging) run the
`lifting-logbook-<env>-migrate` Cloud Run Job — `prisma migrate deploy && prisma migrate
status` — *before* the new API revision goes live. The job runs inside the VPC (the Cloud
SQL instance has a private IP only), so a GitHub-hosted runner never connects to the DB
directly. `gcloud run jobs execute --wait` returns non-zero if a migration or the
`migrate status` drift check fails, which halts the deploy and leaves the last-good API
revision serving. No manual step is required for normal deploys.

As a runtime complement, the production deploy then runs a **DB-backed smoke test**: it mints
a Cloud Run identity token and probes the API's `GET /readyz` (a `@Public`, no-Clerk endpoint
that runs `SELECT 1`). A non-200 fails the deploy — catching the case where the API is up but
cannot actually serve database requests (the failure that left prod silently 500ing in #458,
which no smoke previously detected). The two guards divide the work: `migrate status` (pre-deploy)
ensures the schema is migrated; `/readyz` (post-deploy) ensures the live service can serve it.
`/readyz` does not auto-roll-back on failure — roll back the API revision manually (see
[Rolling back](#rolling-back) / `gcloud run services update-traffic`).

> Until ADR-027 (#460) this was not the case: `prisma migrate deploy` ran only in
> `ci.yml` against the CI test database, so prod schema drifted silently — a missing
> `custom_lift` table 500'd the lift-catalog endpoint (#458). Adding a migration without
> deploying is now safe: the next deploy applies it.

**Break-glass / bootstrap (manual):** to apply migrations out of band — first-time
bootstrap before any deploy, or recovery when the pipeline is unavailable — use the
sanctioned script, which temporarily enables a public IP scoped to your IP, proxies in via
the Cloud SQL Auth Proxy (IAM-authenticated), runs `prisma migrate deploy`, then removes
the public IP. It is idempotent:

```bash
./scripts/migrate-prod-db.sh       # production
./scripts/migrate-staging-db.sh    # staging (proxy on port 5434)
```

The non-Prisma `user_data_source` table (managed outside Prisma) lives in
`infra/migrations/`; both scripts apply `infra/migrations/001_create_user_data_source.sql`
after the Prisma migrations.

### Snapshot expiry job

Clear data saves the lifter's training data to `data_snapshot` first, and a snapshot can be
restored or downloaded for 30 days ([#1309](https://github.com/merickvaughn/lifting-logbook/issues/1309),
[ADR-044](adr/ADR-044-data-snapshots-and-expiry-job.md)). The Cloud Run job
`lifting-logbook-<env>-expire-snapshots` deletes the rows past their expiry. It runs
`node dist/snapshots/expire-snapshots.job.js` from the API image, inside the VPC, with the migrator
connection the migrate job uses. Row-level security lets only the table's owner, the migrator, see
expired rows, so the script refuses to run as any other role.

- **Schedule:** [`.github/workflows/expire-snapshots.yml`](../.github/workflows/expire-snapshots.yml)
  executes it daily at 07:17 UTC in staging (when configured) and production. Run it by hand from
  the workflow's **Run workflow** button, or with
  `gcloud run jobs execute lifting-logbook-prod-expire-snapshots --region=us-central1 --project=<project> --wait`.
- **Image:** `deploy.yml` points the job at each deploy's API image, after the migrate job runs.
- **Logs:** one JSON line per run, with `deleted` and `remaining`. In Cloud Logging, filter
  `resource.type="cloud_run_job" resource.labels.job_name="lifting-logbook-prod-expire-snapshots"`.
- **A failed run** means expired rows are still stored (`remaining` above 0), the job ran as a role
  that isn't the table's owner, or it couldn't connect. Reads already treat an expired snapshot as
  gone, so nobody can restore one, but the cleared data stays on the server until a run succeeds.
  If the table's owner changed, the expiry policies follow it, since they read the owner from the
  catalog, but the migrator secret must then connect as the new owner.

### Row-Level Security cutover — two-role split (#517)

The app database enforces per-tenant isolation with Postgres Row-Level Security (migration
`20260611000000_enable_rls`, ADR-010). The runtime and the migrator connect as **different
roles**:

- **Runtime** (`google_sql_user.app_rls`, `lifting_app`) — `NOSUPERUSER NOBYPASSRLS`. The Cloud
  Run services and the GKE API pods read `lifting-logbook-<env>-database-url`, which connects as
  this role (so the policies enforce) and carries `?connection_limit=N` to cap the Prisma pool.
- **Migrator** (`google_sql_user.app`, `lifting-logbook-app`) — the tables' owner, a
  `cloudsqlsuperuser` member. The migrate Cloud Run Job reads the separate
  `lifting-logbook-<env>-migrator-database-url` so it can run DDL. **It does not bypass RLS**:
  it's neither a superuser nor `BYPASSRLS`, and its `cloudsqlsuperuser` membership doesn't pass
  either on (checked on staging, 2026-11-12: as the migrator, `lift_record` counted 0 rows).
  Every table has `FORCE ROW LEVEL SECURITY`, which binds the owner, so a data migration's reads
  and writes match no rows unless it turns FORCE off for the tables it uses and back on after,
  in the same migration, as `20261111120000_focus_progression_types` and
  `20261112000003_renumber_without_forced_rls` do. Postgres:
  [row security policies](https://www.postgresql.org/docs/current/ddl-rowsecurity.html),
  [role attributes](https://www.postgresql.org/docs/current/role-attributes.html).

`connection_limit` is derived in `infra/terraform/main.tf` (`local.db_connection_limit`) from the
tier's `max_connections` and the Cloud Run maxScale; staging divides by an extra factor because the
ADR-009 GKE A/B deployment shares the same pool. `max_connections` is the tier default (not a flag)
— verify it before prod with `SELECT setting FROM pg_settings WHERE name='max_connections';`.

**First-apply: import is required, not optional.** The `lifting_app` role was already created by the
`enable_rls` migration (with no password) in both staging and production — confirmed live before this
change. So `terraform plan` will show a `create` for `google_sql_user.app_rls`, and an unguarded
`terraform apply` will **fail** with `409 ALREADY_EXISTS` (the Cloud SQL API does not upsert users).
The deploy pipeline's CI `terraform apply` has no path to recover from this on its own, so the import
must be run **before** the first apply that introduces `app_rls`, once per workspace, against the same
GCS-backed remote state the pipeline uses (not a throwaway local state):

```bash
cd infra/terraform
terraform init -backend-config="bucket=lifting-logbook-prod-tfstate" -backend-config="prefix=terraform/state"
terraform workspace select staging   # then repeat for production before the prod cutover
terraform import google_sql_user.app_rls "<project>/<instance>/lifting_app"
```

After the import, `terraform plan` shows only a password set on the adopted role (no create), and the
pipeline apply proceeds cleanly. (If a future fresh environment has *not* run `enable_rls` yet, the
role won't exist and the import is skipped — but that is not the case for the current staging/prod
cutover.)

**Staging validation gate (run after the staging deploy, before any prod cutover):**

`$STG_RUNTIME_URL` must point at the **proxy**, as the `lifting_app` role — the value stored in the
`database-url` secret has the Cloud SQL **private IP** as its host, which is unreachable from a local
machine, so do not use the raw secret value. Start the proxy with `scripts/migrate-staging-db.sh`
(listens on `127.0.0.1:5434`), then construct the URL with the proxy host and the runtime password:

```bash
# Password is the random_password.app_rls_password value; read it once from the secret and rewrite host:
#   STG_RUNTIME_URL="postgresql://lifting_app:<password>@127.0.0.1:5434/<db_name>?sslmode=disable"
# 1. App connects as the NOBYPASSRLS role (must print: lifting_app | f)
psql "$STG_RUNTIME_URL" -c "SELECT current_user, pg_has_role('lifting_app','cloudsqlsuperuser','member');"
# 2. With the GUC unset, a userId table returns ZERO rows (fail-closed proof)
psql "$STG_RUNTIME_URL" -c "SELECT count(*) FROM training_max;"   # expect 0
# 3. Connection count stays within the pool budget under load
psql "$STG_RUNTIME_URL" -c "SELECT count(*) FROM pg_stat_activity;"
```

Then soak staging ≥24h before approving the production deploy.

**Rolling back the cutover.** Re-point the runtime back to the owner role by adding a new version of
the `database-url` secret with the old `postgresql://lifting-logbook-app:…` value, then redeploy the
API (Cloud Run resolves `:latest` at deploy time):

```bash
gcloud secrets versions add lifting-logbook-prod-database-url --data-file=- --project=lifting-logbook-prod   # paste owner URL
# then redeploy the API revision (see Rolling back, above)
```

The migrate Job is unaffected by a rollback (it uses the separate migrator secret).

### OTel Collector / Grafana Cloud telemetry

**The deploy pipeline deploys the OTel Collector DaemonSet automatically (#474).** On every
GKE deploy, `deploy.yml` (staging + production) syncs the Grafana Cloud auth headers from
Secret Manager into the `otel-collector-secrets` Kubernetes Secret and runs
`helm upgrade --install otel-collector` with the per-env values file. Traces flow to Tempo,
logs to Loki, and **metrics to Mimir over the OTLP gateway** (`otlphttp/metrics` exporter —
the path `APIRouteHighErrorRate` depends on; `:8889` is not scraped in GKE). **The Cloud Run api
and web services also ship telemetry now (#768 api, #804 web)** via a co-located otel-collector
**sidecar** — the deploy steps publish `infra/cloud-run/otel-collector-config.yaml` to a
`lifting-logbook-{stg,prod}-otel-collector-config` secret, then `describe → inject → services replace`
(see [`scripts/inject-otel-sidecar.py`](../scripts/inject-otel-sidecar.py) and the observability
runbook). Both reuse the **same** auth-header secrets and endpoints as GKE, so the one-time token
bootstrap below covers all of them. (The shared Grafana endpoints initially pointed at the wrong stack
([#781](https://github.com/merickvaughn/lifting-logbook/issues/781)); [#784](https://github.com/merickvaughn/lifting-logbook/pull/784)
corrected them — OTLP → `us-east-3`, Loki → `logs-prod-042` — so telemetry now lands.)

**One-time token bootstrap (do this once per environment, before the deploy that needs it).**
The auth headers are never committed and are **not** Terraform-managed — the script below
creates the Secret Manager containers and populates them. The deploy's sync step fails loudly
if a secret is missing or empty.

> **Easiest path — guided script.** Run
> [`./scripts/bootstrap-otel-secrets.sh`](../scripts/bootstrap-otel-secrets.sh). It prompts
> for the instance IDs + token (the token prompt is hidden), builds the headers, creates the
> secret containers if they don't exist yet, and writes both envs' secret versions for you.
> Re-running is safe (it just adds a newer version). The manual steps below are the equivalent
> done by hand.

1. **Get the values from the Grafana Cloud portal:**
   - **OTLP endpoint + instance ID** — Stack → Details → OpenTelemetry → *OTLP endpoint* and
     the numeric *Instance ID / User* (this endpoint also routes metrics → Mimir).
   - **Loki endpoint + user** — Stack → Details → Loki → *URL* (append `/otlp` — the collector
     sends logs via the generic `otlphttp` exporter at Loki's native OTLP ingestion path, not
     the deprecated dedicated `loki` exporter's `/loki/api/v1/push`; see #662) and its *User*.
     The OTLP and Loki instance IDs may differ but can share one token.
   - **API token** — Stack → Details → generate a token with **send metrics + send logs +
     send traces** scopes (or a service account with those permissions).

   The endpoint URLs are non-secret and live in
   `infra/kubernetes/values/{staging,production}-otel-collector.yaml` — confirm they match
   your stack's region and update them there if needed.

2. **Build the Basic-auth headers** (the collector sends these verbatim):
   ```bash
   OTLP_HEADER="Basic $(printf '%s:%s' "$OTLP_INSTANCE_ID" "$GRAFANA_TOKEN" | base64 -w0)"
   LOKI_HEADER="Basic $(printf '%s:%s' "$LOKI_INSTANCE_ID" "$GRAFANA_TOKEN" | base64 -w0)"
   ```

3. **Populate Secret Manager** for each environment (`stg` against the staging project,
   `prod` against the production project):
   ```bash
   printf '%s' "$OTLP_HEADER" | gcloud secrets versions add lifting-logbook-stg-otel-otlp-auth-header --data-file=- --project=<STAGING_PROJECT_ID>
   printf '%s' "$LOKI_HEADER" | gcloud secrets versions add lifting-logbook-stg-otel-loki-auth-header --data-file=- --project=<STAGING_PROJECT_ID>
   printf '%s' "$OTLP_HEADER" | gcloud secrets versions add lifting-logbook-prod-otel-otlp-auth-header --data-file=- --project=<PROD_PROJECT_ID>
   printf '%s' "$LOKI_HEADER" | gcloud secrets versions add lifting-logbook-prod-otel-loki-auth-header --data-file=- --project=<PROD_PROJECT_ID>
   ```
   If a container does not exist yet, create it first with
   `gcloud secrets create <name> --replication-policy=automatic --project=<project>`, then
   `versions add`. (The guided script does this for you.)

   > **Single shared stack (free tier).** Staging and production reuse the *same* Grafana Cloud
   > stack, endpoints, and token here. Because the API does not yet emit a `deployment.environment`
   > attribute, the two environments' telemetry intermix and staging 5xx can trip prod alerts —
   > tracked in [#487](https://github.com/merickvaughn/lifting-logbook/issues/487). If you later move to
   > separate stacks, give each env its own endpoints (the per-env values files) and token (the
   > per-env secrets) instead.

After the secrets are populated, the next push-to-main deploy wires telemetry end to end —
verify in Grafana Cloud: Tempo `{ service.name = "lifting-logbook-api" }`, Loki
`{ service_name = "lifting-logbook-api" }`, and the `http.server.*` metric in Mimir. The
operational runbook is [`docs/runbooks/observability.md`](runbooks/observability.md).

### Mapping a custom domain to Cloud Run

To serve the app from a custom domain (e.g. `liftinglogbook.com`), first verify domain ownership
in [Google Search Console](https://search.google.com/search-console), then create the Cloud Run
domain mapping:

```bash
gcloud beta run domain-mappings create --service=lifting-logbook-prod-web \
  --domain=liftinglogbook.com --region=us-central1 --project=lifting-logbook-prod
```

> **The verification TXT record's host field must be `@`.** When adding the Google Search Console
> TXT record for domain-ownership verification (required before `gcloud beta run
> domain-mappings create`), the **Name/host field must be `@`** (the apex). Other values — blank,
> or the full domain name — fail silently: verification never completes, and the registrar UI
> default is frequently wrong. Specify `@` explicitly rather than leaving it to the registrar's
> default or "leave blank" guidance. Validated during the `liftinglogbook.com` production setup
> (2026-05-20).

For the full walkthrough — `www` subdomain mapping, the A/AAAA/CNAME DNS records to add, and
SSL provisioning status — see [`deploy-single-user.md` Step 6](deploy-single-user.md#step-6--map-a-custom-domain-optional),
which documents the same verification gotcha and carries the rest of the procedure this summary
omits.

**`www` redirects to the bare domain.** The `www` mapping points at the same web service, and the
web app answers every request for `www.liftinglogbook.com` with a 308 to the same path and query on
`https://liftinglogbook.com` (`redirects()` in [`apps/web/next.config.ts`](../apps/web/next.config.ts)).
Clerk's session cookie is host-only, so this keeps lifters signed in on the one host the Google
Sheet OAuth callback returns to ([ADR-047](adr/ADR-047-supplement-sheet-mirror.md), decision 5;
#1436). It needs no DNS or Terraform change and still applies behind the edge load balancer below,
which passes the `Host` header through. Check it with:

```bash
curl -sI https://www.liftinglogbook.com/settings/data | grep -iE "^HTTP|^location"
# HTTP/1.1 308 Permanent Redirect
# location: https://liftinglogbook.com/settings/data
```

### Edge rate limit (Cloud Armor) — `/api/client-errors`

The unauthenticated `POST /api/client-errors` beacon sink records one retained ERROR span per
accepted request, so it needs an infra-level rate limit against scripted abuse (#808 / ADR-034). The
Terraform — an external HTTPS load balancer with a serverless NEG in front of the web Cloud Run
service, plus a Cloud Armor per-IP throttle scoped to the `/api/client-errors` path — is committed in
[`infra/terraform/edge-load-balancer.tf`](../infra/terraform/edge-load-balancer.tf) but **off by
default** (`enable_edge_load_balancer = false`), so it is a no-op plan and the app keeps serving
directly off `*.run.app`. **[#804](https://github.com/merickvaughn/lifting-logbook/issues/804) has since
landed** ([PR #814](https://github.com/merickvaughn/lifting-logbook/pull/814)), so the web runtime already
exports to the prod collector and the surface is live — enablement (tracked in
[#826](https://github.com/merickvaughn/lifting-logbook/issues/826)) now waits only on a domain / DNS cutover:

> **Prod is already served at the `liftinglogbook.com` apex + `www` via Cloud Run domain mappings**,
> not a greenfield domain — so the cutover covers **both** domains, uses a **Certificate Manager
> DNS-authorization** cert (the cert reaches `ACTIVE` while the apex/www keep serving, for a
> zero-downtime flip), and must **delete** the domain mappings before phase 2 (they are incompatible
> with the phase-2 ingress lock). This procedure is the [ADR-034 2026-07-12 amendment](adr/ADR-034-edge-rate-limiting-client-errors.md#amendment-2026-07-12-apex-and-www-already-live-zero-downtime-cert-manager-cutover);
> the code prerequisite is [#830](https://github.com/merickvaughn/lifting-logbook/issues/830).

Enabling is **two phases** (decoupled so the live domain never goes dark):

**Phase 1 — stand up the LB; the apex/www keep serving via their domain mappings throughout:**

1. Set `enable_edge_load_balancer = true`, `web_domain = "liftinglogbook.com"`,
   `web_domain_aliases = ["www.liftinglogbook.com"]` (leave `lock_web_ingress_to_lb = false`), then
   `terraform apply`. Creates the LB, Cloud Armor policy, the per-domain DNS authorizations, and the
   managed cert (`PROVISIONING`). `run.app` **and** the domain mappings are untouched.
2. `terraform output edge_lb_dns_authorizations` → at the registrar, add each domain's
   `_acme-challenge` **CNAME** (`record_name` → `record_data`). Serving is unaffected.
3. Wait for the Certificate Manager cert to reach `ACTIVE` (validates via the CNAMEs; the apex/www keep
   serving via their domain mappings — **zero impact**).
4. `terraform output edge_lb_ip` → flip the apex + `www` **A** records to that IP and remove their
   `AAAA` records (the LB is IPv4-only). Cert is already `ACTIVE` ⇒ near-zero window.
5. Verify `https://liftinglogbook.com` + `https://www.liftinglogbook.com` serve via the LB, and a burst
   above the threshold from one IP returns `429` on `/api/client-errors` (the backend service has
   request logging on, so the Cloud Armor throttle verdict is in Cloud Logging).
6. **Delete** the two Cloud Run domain mappings (now bypassed by DNS; incompatible with phase 2):
   ```bash
   gcloud beta run domain-mappings delete --domain liftinglogbook.com \
     --region us-central1 --project lifting-logbook-prod
   gcloud beta run domain-mappings delete --domain www.liftinglogbook.com \
     --region us-central1 --project lifting-logbook-prod
   ```

**Phase 2 — close the `run.app` bypass (only after phase 1 is verified):**

7. Set `lock_web_ingress_to_lb = true` and `terraform apply` — flips the web service ingress to
   `INTERNAL_AND_CLOUD_LOAD_BALANCING`. Confirm `run.app` now rejects direct public traffic while
   `https://liftinglogbook.com` still serves.

Do **not** flip `lock_web_ingress_to_lb` before the cert is `ACTIVE` and DNS is cut over — that would
lock `run.app` while the LB can't yet serve the domain and the site goes dark (a precondition also
rejects it unless the LB is enabled). Roll back in reverse: unset `lock_web_ingress_to_lb` and apply;
recreate the apex/www domain mappings and repoint their DNS
([`deploy-single-user.md` Step 6](deploy-single-user.md#step-6--map-a-custom-domain-optional) covers the
records); then unset `enable_edge_load_balancer` and apply; finally
remove the DNS-auth CNAMEs. Rationale, threshold tuning (`client_error_rate_limit_count`), and
alternatives: [ADR-034](adr/ADR-034-edge-rate-limiting-client-errors.md).

### Accessing logs

```bash
# GKE
kubectl logs -n production -l app=api --tail=100

# Cloud Run
gcloud logging read "resource.type=cloud_run_revision AND \
  resource.labels.service_name=lifting-logbook-prod-api" \
  --limit=50 --project=lifting-logbook-prod
```

---

## Cost estimates

| Resource | Staging | Production | Production (single-user, `enable_gke=false`) |
|---|---|---|---|
| GKE Autopilot (1 replica × 250m CPU × 256Mi) | ~$15/mo | ~$30/mo (2 replicas) | — (skipped) |
| Cloud SQL (db-f1-micro / db-g1-small) | ~$8/mo | ~$25/mo | ~$10–25/mo (tier-dependent) |
| Cloud Run (low traffic) | ~$0–2/mo | ~$0–5/mo | ~$0–5/mo |
| Artifact Registry | <$1/mo | <$1/mo | <$1/mo |
| **Total** | **~$24/mo** | **~$61/mo** | **~$15–30/mo** |

> GKE Autopilot charges for requested pod resources, not node capacity.
> Idle pods with minimal resource requests keep costs low.
> See [GKE Autopilot pricing](https://cloud.google.com/kubernetes-engine/pricing#autopilot_mode).
