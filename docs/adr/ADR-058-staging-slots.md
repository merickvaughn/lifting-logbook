# ADR-058: Extra Staging Slots for Pull-Request Runs

**Status:** Proposed (design only; nothing is built, and no Terraform changed)
**Date:** 2026-12-10
**Issue:** [#2090](https://github.com/merickvaughn/lifting-logbook/issues/2090)
**Related:** [ADR-027](ADR-027-deploy-pipeline-migrations.md) (2026-11-30 addendum, two databases), [ADR-028](ADR-028-web-runtime-public-config.md), [ADR-030](ADR-030-github-merge-queue-adoption.md) (merge queue, staging lock), [PR #2077](https://github.com/merickvaughn/lifting-logbook/pull/2077) (first-come queue for the lock, closes [#2052](https://github.com/merickvaughn/lifting-logbook/issues/2052)), [#1784](https://github.com/merickvaughn/lifting-logbook/issues/1784)

---

## Context

Every `Staging` run takes one lock, `ci-locks/staging-environment.json` ([`scripts/staging-env-lock.py`](../../scripts/staging-env-lock.py)), from its staging Terraform apply through its integration tests. The measured hold is about 6 minutes (median, 2026-12-10), so the ceiling is about 10 runs an hour. On a busy day pull-request runs wait up to the 45-minute limit (`STAGING_LOCK_TIMEOUT_MIN` in [`staging.yml`](../../.github/workflows/staging.yml)) and fail: 7 of the 9 pull-request failures among the last 300 `Staging` runs were this timeout (figure from [#2052](https://github.com/merickvaughn/lifting-logbook/issues/2052)). PR #2077 makes the wait fair but doesn't raise the ceiling.

This record asks whether extra, permanent, scale-to-zero staging **slots** would raise it, and what they cost. A slot is its own web service, API service, migrate job and database on the existing Cloud SQL instance and VPC connector.

Nothing here was run against live infrastructure. Where a number comes from a Google page rather than a measurement, it says so.

## Decision

**Build, but in two steps, and put the decision to the owner (see Recommendation).** Target **two pull-request slots** (`pr1` first, then `pr2`). The current slot stays what the merge queue and `deploy.yml` use. Raise Cloud SQL to `db-g1-small` before the second slot, not after.

## Answers to the six questions

### 1. Database connections: how many slots fit?

Source: [`infra/terraform/main.tf`](../../infra/terraform/main.tf) lines 62–65 and the Cloud SQL resource near line 173; [`terraform.tfvars.staging`](../../infra/terraform/terraform.tfvars.staging).

For staging today: `api_max_instances = 3`, `db_max_connections = 25` (the `db-f1-micro` default), `db_consumer_factor = 2`, so `db_connection_limit = floor(25 × 0.8 / (3 × 2)) = 3` per API instance. The factor of 2 is left over from the GKE comparison (`enable_gke = false` in the staging tfvars), so it is already conservative by half.

| # | Item | Connections | Basis |
|---|---|---|---|
| 1 | Cloud SQL `max_connections`, `db-f1-micro` | 25 | The code comment in `main.tf`; Google community article ([Gleb Otochkin](https://dev.to/gleb_otochkin/demystifying-max-connections-limit-in-cloud-sql-for-postgresql-55o6)) gives 25 for `db-f1-micro` and 50 for `db-g1-small`. **Not verified by a live `SHOW max_connections` in this design**; the build issue's first task is to run it. |
| 2 | Reserved for superuser and Cloud SQL's own sessions | 3 (assumed, the PostgreSQL default `superuser_reserved_connections`) | [PostgreSQL docs](https://www.postgresql.org/docs/15/runtime-config-connection.html#GUC-SUPERUSER-RESERVED-CONNECTIONS) |
| 3 | Usable | 22 | 25 − 3 |
| 4 | Current slot, worst case | 11 | 3 API instances × 3 + migrate job ~2 |
| 5 | One new slot | 5 | 1 API instance (`maxScale` 1) × 3 + migrate job ~2 |
| 6 | Current + 2 new slots | 21 | 11 + 5 + 5 |
| 7 | Same, on `db-g1-small` (50) | 21 of 47 usable | 50 − 3 |

Two new slots fit `db-f1-micro` with **one connection to spare**, which is no margin: a scale-to-zero Cloud Run instance lingers idle for minutes and keeps its Prisma pool, and the migrate job's `prisma migrate reset` ends other sessions on its own database only. So:

- **One new slot fits `db-f1-micro`** (16 of 22).
- **Two new slots need `db-g1-small`**, which also leaves room for a third. A tier change is an in-place Cloud SQL edit with a short restart; do it in a quiet window. `db_max_connections` in `main.tf` becomes a per-tier value, and `db_consumer_factor` for staging drops to 1 in the same change.
- The `connection_limit` formula must count the slots: `floor(db_max_connections × 0.8 / total_max_api_instances)`, where the total sums every slot's `maxScale`. With `g1-small`, 3 + 1 + 1 = 5 instances, so `floor(50 × 0.8 / 5) = 8`; keep 3 until a measurement says more is useful.

### 2. Sign-in and allowed origins

Sources: [`apps/api/src/cors.config.ts`](../../apps/api/src/cors.config.ts), [`apps/api/src/adapters/clerk/clerk-auth.adapter.ts`](../../apps/api/src/adapters/clerk/clerk-auth.adapter.ts), [`cloud-run.tf`](../../infra/terraform/cloud-run.tf), [ADR-028](ADR-028-web-runtime-public-config.md).

- **API CORS.** The allowlist is a hard-coded list, `DEFAULT_CORS_ORIGINS`, with two address formats per web service. A slot's web URL isn't on it, so every client-side write from a slot fails its preflight. The fix without a code change per slot: the deploy step sets `CORS_ALLOWED_ORIGINS` on the slot's API, derived from the slot's own web service the way `CLIENT_ERROR_ALLOWED_ORIGINS` already is (`client_error_guard` in `.github/actions/deploy-cloud-run-otel-sidecar`). The variable **fully replaces** the list, so a slot lists only its own two URLs. The project-number URL (`https://<service>-<projectNumber>.us-central1.run.app`) is known before the service exists.
- **Clerk token check.** `CLERK_AUTHORIZED_PARTY` is read by the adapter, but no workflow or Terraform file in the repo sets it, so no `azp` restriction applies today and a token from a slot's origin verifies. Confirm it isn't set live (`gcloud run services describe lifting-logbook-stg-api`) when building.
- **Clerk's own origin rules.** One Clerk instance serves staging. Whether it accepts sign-in from an arbitrary `*.run.app` origin depends on the instance type (development instances are looser than production ones, per [Clerk's docs](https://clerk.com/docs)); **this could not be verified from the repo** and is an acceptance step of the build: sign in on a slot's web URL before the slot takes real runs. If Clerk refuses, the integration tests' sign-in (`STAGING_CLERK_TEST_EMAIL`) needs a Clerk allowed-origin entry per slot (a one-time manual or API step), which also settles the slot count at two rather than "as many as wanted".
- **Google Sheets OAuth.** The redirect URI is built from the web URL ([`staging.yml`](../../.github/workflows/staging.yml) line 669). Google requires each redirect URI to be registered on the OAuth client, so a slot's callback works only after someone registers it. No integration test is known to need it; check when building.
- **`PUBLIC_API_URL`** already comes from the run's own Terraform output, so it follows the slot.

### 3. The lock: how a run picks a free slot

Sources: [`scripts/staging-env-lock.py`](../../scripts/staging-env-lock.py), [PR #2077](https://github.com/merickvaughn/lifting-logbook/pull/2077).

- **One lock object per slot:** `ci-locks/staging-environment.json` (main, unchanged), `staging-environment.pr1.json`, `staging-environment.pr2.json`. The same bucket, the same `ifGenerationMatch=0` create, the same stale and holder-done takeover rules. A slot is safe on its own, as today.
- **A `pull_request` waiter tries each PR slot's object in order**, takes the first free one, and writes the slot name to a step output (`lock-staging` → `needs.lock-staging.outputs.slot`). Every later job passes `--object` for that slot when it re-takes with `--timeout-min 0`, and `unlock-staging` releases that object. A re-run of failed jobs gets the same slot back if the run still holds it, since the lock stores the run id.
- **Composition with PR #2077's queue.** The queue object stays single and shared by all PR slots: it orders *waiters*, the slot objects hold *resources*. The earliest-waiting entry takes a free slot; a later one takes the next free slot only if it is next in line. The rule "take a free lock only if no live entry started waiting earlier" becomes "…and a slot is free." That is a small change inside `acquire`, and the queue's tests carry over with a second simulated slot.
- **`merge_group`, `push` and `deploy.yml` keep the main slot only.** They never wait behind a pull-request run again, because pull-request runs no longer use that lock. The priority marker is then only needed between the merge queue and `deploy.yml`, both of which stay on main. This is the larger win: a queued merge no longer waits up to 6 minutes for a PR run, and the 60-minute queue check timeout stops being at risk from PR traffic.
- **Throughput.** With two PR slots the PR ceiling is about 20 runs an hour (2 × 10), and main's ~10 an hour are used by merges only. At the measured hold times that removes the timeout failures at current volume. It doesn't help when one slot's run is itself slow; the 45-minute limit stays.

### 4. Isolation: #1784, and what stays shared

[#1784](https://github.com/merickvaughn/lifting-logbook/issues/1784): a run applies `main`'s Terraform, which destroys a secret another unmerged PR's run created; the live service keeps the env var that names it; and `services replace` fails with "Secret … was not found".

- **Slots reduce it, they don't fix it.** Each slot has its own secrets and its own live service, so a PR's leftover state harms only the next run that gets the *same slot*, not every run. With 2 PR slots that halves the exposure; it doesn't end it, because the leftover state outlives the run.
- **The fix #1784 asks for still has to be built:** render the deploy manifest without the live service's extra env vars. Slots make it cheaper to leave unbuilt, not unnecessary. A slot-specific option is to rebuild the slot's service from a clean base on each acquire; it costs about a minute and removes the carry-over entirely. Recommended in the build, as a separate issue from #1784 so the two can land independently.
- **Each slot's Terraform runs in its own state.** The staging apply today reconciles the whole staging project under the lock. With slots, a PR run's apply must not touch another slot's resources: put a slot in its own root module (`infra/terraform/staging-slot/`, one state key per slot) and keep the shared instance, VPC, connector, lock bucket and Artifact Registry in the existing state. The alternative, one state with `for_each` over slots, makes every run plan every slot and brings back the cross-run interference this design is meant to remove.
- **Still shared:** the Cloud SQL instance and its roles (`lifting_app`, `app_rls`; `ALTER ROLE` in a migration changes it for every database), the VPC connector and its subnet, Clerk (one instance, one set of keys and test users), the Google OAuth client, the Artifact Registry, the lock bucket, the project's Cloud Run quotas and API rate limits. A migration that locks a table can't harm another slot, since each slot has its own database.

### 5. Cost per slot

Sources: [Cloud Run pricing](https://cloud.google.com/run/pricing), [Secret Manager pricing](https://cloud.google.com/secret-manager/pricing), [Cloud SQL pricing](https://cloud.google.com/sql/docs/postgres/pricing). Search snippets in this session disagreed on some Cloud Run rows, and Cloud SQL figures came from a third-party comparison ([Bytebase](https://www.bytebase.com/dbcost/cloudsql/compare/1-vcpu.md)); **the build issue should re-read the live pages and replace these estimates.** All are list prices, not a charge on a plan.

| # | Item | Idle, per month | Per run | Basis |
|---|---|---|---|---|
| 1 | Cloud Run web + API, min instances 0 | $0 | about $0.02 (assumes ~10 minutes of 1 vCPU at about $0.000024 per vCPU-second, plus requests) | Cloud Run pricing; scale-to-zero bills only active time |
| 2 | Migrate job | $0 | included in the minutes above | same |
| 3 | Secret Manager, ~6 slot secrets | ~$0 to $0.36 (the first six active versions are free; $0.06 each after) | negligible | Secret Manager pricing |
| 4 | Extra database on the shared instance | $0 | $0 | no per-database charge |
| 5 | VPC connector, Cloud SQL instance, Artifact Registry | $0 extra | $0 | already running for the current slot |
| 6 | **Tier change `db-f1-micro` → `db-g1-small`** | **about +$18** (~$8 → ~$26) | $0 | Bytebase comparison; confirm on the Cloud SQL pricing page |

Total idle: **about $0.4 a month for one more slot on the current tier, about $18 to $19 a month for two (the tier bump dominates)**. Per run, a few cents. Neither includes CI minutes, which don't change: a run takes the same time, it just starts sooner.

### 6. Alternatives compared

| # | Alternative | What it does | Why not (or why not alone) |
|---|---|---|---|
| 1 | **Extra slots (this ADR)** | More parallel PR runs; main slot freed for merges | Recommended; costs the tier bump and a build. |
| 2 | **Stage only migration, infrastructure and workflow changes on a PR** | Most PRs touch only application code and need no staging; the queue shrinks | Cheapest by far. It removes load rather than adding capacity, and needs a reliable path filter (a missed filter ships an unstaged change). **Required checks can't be conditional,** so a skipped job must still report success, and merge-queue runs still stage everything. Worth doing regardless; it isn't alone sufficient since the failing runs are exactly the infra and workflow ones. |
| 3 | **Build more than one merge-queue entry at once** (`maximumEntriesToBuild` > 1) | Parallel merge checks | ADR-030 set it to 1 on purpose: every entry migrates the **shared** database and deploys the shared services. Two entries at once is two writers on one staging, which the lock forbids. It would need the slots first, and then per-entry slots plus a merge-time rebase guarantee. Not now. |
| 4 | **Per-PR ephemeral environments** | Perfect isolation, no waiting | Each needs a database, services, secrets and a Clerk origin created and destroyed by CI. Cloud SQL create and delete take minutes, which is the whole wait this removes; a new database on the shared instance is quick but its Cloud Run services and IAM bindings add a Terraform apply on the hot path. More failure modes (leaks, quota, orphan cleanup) for capacity two permanent slots already give. Revisit if runs exceed ~40 an hour. |
| 5 | **Do nothing beyond PR #2077** | Fair order; same ceiling | Right if timeouts stop after #2077 lands. Measure for two weeks first; the build can then be decided on data. |

## Recommendation: build, in two steps

1. **First, measure for two weeks after PR #2077 merges** how many pull-request runs still time out. (Alternative 2 can start in parallel, it is independent.)
2. **If more than a couple a week still time out, build slot `pr1` on the current tier** (16 of 22 connections, about $0.4 a month). Verify `SHOW max_connections` and Clerk sign-in on a slot first.
3. **Add `pr2` with the move to `db-g1-small`** only if one slot is not enough.

Why not build both at once: the second slot is where the cost and the tight connection budget are, and Clerk's origin rule is unverified. Why not defer outright: the merge queue's own checks currently queue behind PR runs, and that is the failure that blocks merges. The implementation issue is [#2091](https://github.com/merickvaughn/lifting-logbook/issues/2091).

## Consequences

**Improves:** PR run waiting time; merge-queue runs never wait behind a PR run; a PR's leftover staging state harms about half as many runs (with two PR slots).
**Degrades:** more staging surface to keep in step (two more services and databases, a second Terraform root module); the connection budget needs a number in code, not only a comment; a Cloud SQL tier change.
**Reversible:** a slot is removed by deleting its root module's state and the lock objects; the tier goes back down in place. Neither touches data anyone keeps.
**Compatibility:** `staging-env-lock.py` gains `--slot`/slot objects; the default (no slot) stays the main object, so `deploy.yml` and old branches keep working. A branch cut before the change keeps taking the main lock and works as it does today.

## References

- [Cloud Run pricing](https://cloud.google.com/run/pricing): idle and active rates; scale-to-zero billing.
- [Secret Manager pricing](https://cloud.google.com/secret-manager/pricing): per active version.
- [Cloud SQL for PostgreSQL pricing](https://cloud.google.com/sql/docs/postgres/pricing): shared-core tiers.
- [Demystifying max_connections in Cloud SQL for PostgreSQL](https://dev.to/gleb_otochkin/demystifying-max-connections-limit-in-cloud-sql-for-postgresql-55o6): 25 for `db-f1-micro`, 50 for `db-g1-small` (secondary source; verify live).
- [PostgreSQL 15: Connection settings](https://www.postgresql.org/docs/15/runtime-config-connection.html): `max_connections`, `superuser_reserved_connections`.
- [Cloud Run: Configure CPU allocation](https://cloud.google.com/run/docs/configuring/cpu-allocation): idle instances and billing.
- [Google Cloud Storage: request preconditions](https://cloud.google.com/storage/docs/request-preconditions): `ifGenerationMatch=0`, the lock's basis.
