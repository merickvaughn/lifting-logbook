# ADR-027: Database Migrations via In-VPC Cloud Run Job in the Deploy Pipeline

**Status:** Accepted
**Date:** 2026-06-08
**Closes:** [#460](https://github.com/merickvaughn/lifting-logbook/issues/460)
**Related:** [#458](https://github.com/merickvaughn/lifting-logbook/issues/458) / [#459](https://github.com/merickvaughn/lifting-logbook/pull/459) (the onboarding lift-catalog symptom this fixes at the root), [ADR-009](ADR-009-infrastructure-kubernetes-cloud-run.md) (Cloud Run / Cloud SQL / Terraform infrastructure), [ADR-010](ADR-010-multi-tenancy-data-isolation.md) (single shared schema, `user_id`-scoped), [ADR-024](ADR-024-prisma-otel-sdk-override.md) (Prisma runtime engine on Alpine — the same image this job reuses)

---

## Context

Production schema migrations were never applied by the deploy pipeline. `npx prisma migrate
deploy` appeared in exactly one place — `.github/workflows/ci.yml`, run against the ephemeral
CI test database (Postgres service container). Neither `deploy.yml` (the push-to-`main`
pipeline that deploys staging and production) nor `staging.yml` (the per-PR staging pipeline)
ran migrations against the deployed database.

The consequence surfaced as [#458](https://github.com/merickvaughn/lifting-logbook/issues/458): the
onboarding lift-catalog picker appeared broken in production. The root cause (confirmed in prod
logs while merging [#459](https://github.com/merickvaughn/lifting-logbook/pull/459)) was that
`GET /programs/:program/lifts` returned HTTP 500 on every request because the `custom_lift`
table did not exist in the production database. The migration that creates it
(`20260603000000_add_custom_lift`, plus the follow-up `20260603120000_add_movement_profile`)
shipped to the repo and the API code depended on it, but the table was never created in prod —
errors began the day after the migration was added and recurred for days. Staging masked the
gap because its database is re-provisioned by Terraform on each PR deploy, so it never
accumulated drift.

This is a systemic data-integrity / deploy risk, not a one-off: **every future migration was a
latent production outage** until the pipeline gap was closed.

### The hard constraint: a private-IP-only database

The Cloud SQL instance has **no public IP**. It is reachable only over the VPC, via private
service access, from the serverless VPC Access connector that the API Cloud Run service uses
(`infra/terraform/main.tf` `ip_configuration { ipv4_enabled = false; private_network = ... }`,
`infra/terraform/cloud-run.tf` `google_vpc_access_connector.main`). The `DATABASE_URL` secret
points at the instance's `private_ip_address`.

A GitHub-hosted runner is not on the VPC, so it **cannot** run `prisma migrate deploy` against
the database directly — not even through the Cloud SQL Auth Proxy, which for a private-IP-only
instance still requires the client host to have network reachability to the private IP. The
break-glass script `scripts/migrate-prod-db.sh` works around this for local/manual use by
*temporarily* enabling a public IP scoped to the operator's IP, but doing that on every deploy
is an unacceptable recurring exposure.

## Decision

**Run migrations from inside the VPC, as a dedicated Cloud Run Job, executed by the deploy
pipeline before the new API revision goes live.**

1. **Terraform** (`infra/terraform/cloud-run.tf`) defines `google_cloud_run_v2_job.migrate`
   (`${name_prefix}-migrate`, created per workspace so one resource covers staging and prod):
   - reuses the **API container image** — it already ships the Prisma CLI, `@prisma/engines`,
     and the migration SQL under `apps/api/prisma`;
   - overrides the entrypoint to `/bin/sh -c "npx prisma migrate deploy --schema=prisma/schema.prisma && npx prisma migrate status --schema=prisma/schema.prisma"`;
   - runs as the **API workload service account** (`api_workload`), which already holds
     `roles/cloudsql.client` and `roles/secretmanager.secretAccessor` — **no new IAM**;
   - attaches the **same VPC connector** (`PRIVATE_RANGES_ONLY` egress) and reads
     `DATABASE_URL` from the same Secret Manager secret as the API service;
   - sets `max_retries = 0` (a half-applied migration must not be silently retried).
2. **The deploy pipeline** (`deploy.yml` `deploy-production` + `deploy-staging`, and
   `staging.yml` `deploy-api`) runs, after `terraform apply` and before the API service deploy:
   ```
   gcloud run jobs update <job> --image=<api:sha>   # set the real image (Terraform applies a placeholder)
   gcloud run jobs execute <job> --wait             # run it; non-zero exit fails the deploy
   ```
3. **Drift guard:** the `&& prisma migrate status` clause asserts a clean end-state. With
   `--wait`, a failed `migrate deploy` *or* a non-empty pending set fails the job → fails the
   deploy → the last-good API revision keeps serving. Scope note: `migrate status` detects
   *migration-state* drift (unapplied or failed migrations), **not** arbitrary out-of-band
   schema changes (that would require `migrate diff`); "drift guard" here means the former.

Terraform's `lifecycle.ignore_changes` on the job targets **only** the container image (and the
gcloud-set `client`/`client_version`), so the command, env, SA, and VPC config stay
Terraform-managed and changeable via a normal apply — unlike the services, which ignore the
whole `template` because `gcloud run deploy` mutates many fields.

The manual `scripts/migrate-prod-db.sh` / `migrate-staging-db.sh` are retained as the
break-glass / first-time-bootstrap path, not the steady-state mechanism.

## Rationale

- **It satisfies the private-IP constraint without recurring exposure.** The job runs inside
  the VPC over the existing connector. No public IP is ever enabled during a deploy; the DB
  stays private. This is the GCP-recommended pattern for running schema migrations against a
  private Cloud SQL instance from CI/CD.
- **It reuses the artifact that already works.** The API image is built, tested, and known to
  resolve Prisma's Alpine (`linux-musl`) engines at runtime (the API itself runs on it). Using
  it for migrations means the migration runs against the *exact* Prisma version and schema that
  the deploying revision expects — no separate migration image to keep in sync.
- **Least privilege, no new surface.** Reusing `api_workload` (already DB- and secret-scoped)
  and the CICD owner SA (which already deploys services) means zero new IAM bindings and zero
  new secrets to manage.
- **Fail-safe ordering.** Migrations run *before* the API revision serves traffic. A failed
  migration halts the deploy with the previous (working) revision still live, rather than
  shipping code that expects a schema that isn't there — the exact failure mode of #458,
  inverted into a safe stop.

## Consequences

**Positive:**
- Adding a migration to the repo is now safe: the next deploy applies it. The class of "latent
  prod outage on every migration" is closed.
- Paired with a **post-deploy DB-backed readiness smoke** (`GET /readyz` → `SELECT 1`, probed
  with a Cloud Run identity token in `deploy-production`): `migrate status` guards schema
  *completeness* before deploy; `/readyz` guards that the live revision can actually *serve* DB
  requests after deploy. Together they close the #458 gap from both ends — previously no prod
  smoke hit a DB-backed endpoint at all. (`/readyz` does not auto-roll-back; that is a tracked
  follow-up.)
- Staging exercises the same migrate path as prod (rather than relying on Terraform
  re-provisioning to hide drift), so a broken migration is caught on the PR's staging pipeline
  before merge.
- The migration mechanism is in IaC + version-controlled workflow YAML, reviewable like any
  other change.

**Negative / accepted:**
- **Forward-only.** `prisma migrate deploy` never rolls back. A bad migration that *succeeds*
  but is wrong requires a new corrective ("down") migration; a migration that *fails* leaves a
  failed row in `_prisma_migrations` that must be resolved with `prisma migrate resolve` (via
  the break-glass script) before the next deploy can proceed. This is inherent to Prisma's
  production model, not specific to this design.
- **~30–60s added per deploy** for the job execution. Negligible.
- **First execution must be observed.** The job's first real run applies the backlog
  (`add_custom_lift`, `add_movement_profile`) to prod; its logs (Cloud Logging, Cloud Run Job
  execution) should be checked to confirm the Alpine schema-engine resolves and the apply
  succeeds. Subsequent runs are no-ops when the schema is current.

## Alternatives considered

- **Temporary public IP in the workflow** (mirror `migrate-prod-db.sh` in CI). Rejected: it
  exposes the production DB publicly on every deploy (even scoped to the runner's ephemeral IP),
  adds minutes of `gcloud sql instances patch` time each way, and needs `cloudsql.instances.update`
  on the CICD identity. Acceptable for a rare manual operation, not for the steady-state path.
- **Migrate on API container startup.** Rejected: multiple Cloud Run instances would race the
  migration on cold start, startup-time DDL failures are harder to reason about than a discrete
  job, and a failed migration would crash-loop the revision instead of cleanly halting the
  deploy.
- **Self-hosted runner on the VPC.** Rejected: a standing runner is far more operational
  surface than a per-deploy job for a single-maintainer project.

## Addendum — 2026-06-10: staging migrate `continue-on-error` removed (#498)

When this ADR shipped, the staging pipeline's `Run database migrations (staging)` step (and the
Cloud Run API deploy step) carried `continue-on-error: true`, justified as tolerating
"intermittent staging Cloud SQL connectivity flakiness", with the Staging Integration Tests as
the authoritative gate. [#498](https://github.com/merickvaughn/lifting-logbook/issues/498) was filed
to track that untracked root cause.

A read-only GCP diagnosis (gcloud telemetry, 2026-06-10) **did not corroborate the Cloud SQL
premise**: 0 migrate task-failures across the last 46 executions, all recent Cloud Run API
revisions healthy, and no connection-exhaustion / auth / connect-timeout errors in the staging
Cloud SQL logs over 7 days. The only DB-side error class observed was schema drift
(`relation "public.custom_lift" does not exist`) — precisely the failure mode the migrate
`continue-on-error` could **mask**. The genuine staging red-run driver was upstream: transient
Artifact Registry 504s on image push and Terraform apply transients (the #395 misleading-error
chain through the `Verify deploy prerequisites` guard).

**Change:** the migrate step's `continue-on-error` is **removed**. A bounded 3-attempt retry now
absorbs the rare transient blip (`prisma migrate deploy` is idempotent), and a genuine
migration/schema failure **hard-fails the deploy** rather than being swallowed — restoring the
fail-safe ordering this ADR's Decision intended. The "Surface swallowed migration failure" step
is removed (nothing is swallowed now). Bounded retries were also added to the real driver (AR
build/push, Terraform apply). The Cloud Run API deploy step keeps `continue-on-error` solely so
its log-fetch step can capture a crash reason; the integration-test gate still fails the run.
Full evidence and re-triage guidance: [`docs/runbooks/staging-ci-flakiness.md`](../runbooks/staging-ci-flakiness.md).

## Addendum — 2026-11-30: pull_request runs migrate a PR database (#1540)

Every staging run, an unmerged PR's `pull_request` run included, used to migrate the one shared
staging database. A PR's migrations stayed there after the PR was closed, renamed or rewritten
(on 2026-11-27 a renamed migration failed against the column its first name had added), and a
failed migration blocked every other run until [#1522](https://github.com/merickvaughn/lifting-logbook/issues/1522)
taught the staging job to roll back other branches' failed rows. Staging's schema was `main` plus
whatever PR branches had run.

**Change:** staging has a second database on the same Cloud SQL instance, `lifting_logbook_pr`,
with its own runtime and migrator secrets. A `pull_request` run executes a separate job,
`lifting-logbook-stg-migrate-pr`, that refuses any database but that one, resets it with
`prisma migrate reset` (drop and recreate the schema, then apply every migration), and runs the
same `migrate deploy && migrate status`. The run then deploys the API with `DATABASE_URL` read from
the PR database's secret. `merge_group` runs and `deploy.yml`'s post-merge staging deploy still
migrate `lifting_logbook` with `lifting-logbook-stg-migrate`, and set the API's `DATABASE_URL` back
to the shared secret on every deploy. The staging lock already serializes runs, so one database
serves every PR run in turn. Production has neither the database nor the job.

**Alternatives considered:**
- *A database per run, created from a copy of staging and dropped by `unlock-staging`.* It isolates
  runs from each other too, but the lock already does that; it adds a create and a drop to every
  run, and a run that dies before `unlock-staging` leaves a database behind.
- *Skip migrations on `pull_request` runs that add one, and test them only in the merge queue.*
  The PR's API would then run against a schema without its migration, so its integration tests
  fail or must be skipped, and migration failures surface only once the PR is queued.

**Consequences:** a PR's migrations run against an empty database, so a migration that depends on
existing rows is first exercised in the merge queue, against the shared database. After a
`pull_request` run, staging's API serves the PR database's data until the next merge-queue run or
post-merge deploy. `scripts/test_staging_migrate_pre_step.py` fails if a `pull_request` run's
migrate step, API deploy or GKE secret sync is routed to the shared database, and the integration
job checks at run time that the API reads this run's database secret. This routes runs; it is not
an access boundary. Both databases share one instance, its roles and the owner login, so a PR
migration's role-level statements (`ALTER ROLE lifting_app`) still reach the shared database. A
separate instance, or a PR-only owner role outside `cloudsqlsuperuser`, would be needed for that,
and nothing so far calls for one.

## Addendum — 2026-12-15: staging.yml retries an execution that couldn't reach the database (#2382)

On 2026-12-14 one `-migrate-pr` execution timed out connecting to a healthy database (Prisma P1001)
and failed a PR's required check. It was 1 of 544.

**Change:** `staging.yml`'s migrate step starts the job again, up to 3 executions in all, when
`scripts/staging-migrate-unreachable.py` proves from the finished execution's log that P1001 is what
failed it. Any other failure, or one whose log can't be read in full, still fails at once. This
keeps the Decision's rule that a half-applied migration is never silently retried: the job keeps
`max_retries = 0`, and on P1001 the failing command never connected, so it can't have left a
migration half-applied. `deploy.yml`'s staging and production steps are unchanged
([#2418](https://github.com/merickvaughn/lifting-logbook/issues/2418)).

**Alternatives considered:**
- *`max_retries = 1` on the job.* It retries every failure, a half-applied migration included.
- *A retry loop inside the container.* It stays on the network path that failed, and changes the
  args Terraform gives the job.
- *A longer `connect_timeout`.* It waits longer on the same path, and changes the secret every
  migrate run reads.

## Addendum — 2026-12-15: deploy.yml retries it too, production included (#2418)

`deploy.yml`'s staging and production migrate steps now run the job again on the same terms: up to 3
executions, only when `scripts/staging-migrate-unreachable.py` proves P1001, and none started after
the step has run 15 minutes. A P1001 there is costlier than in `staging.yml`: it stops a merge from
reaching production, or fails a production deploy that was already approved, and the re-run needs
approving again.

**Why production is safe to retry:** its job runs `migrate deploy`, then `migrate status`, and stops
at the first that fails. If `deploy` never connected, nothing was applied; if `status` didn't,
everything was. Were the proof ever wrong, `migrate deploy` still applies only pending migrations and
refuses to run past a failed one (P3009), so a second execution can't replay a half-applied
migration. The job keeps `max_retries = 0`.

**Difference from `staging.yml`:** the steps don't first wait out an execution that a cancelled run
left running. `staging.yml` must, because two `migrate reset`s can wipe each other's database.
`migrate deploy` takes an advisory lock, so two can't apply at once. The steps do list the job's
earlier executions, which the script needs. If that fails, the migration still runs, without a retry.

**Alternative considered:** *leave production failing on the first P1001.* It keeps the production
path as it was, but the person re-running the deploy would do by hand what the step now does, with
less evidence of the cause.

## Addendum — 2026-12-15: an execution Cloud Run never started is retried too (#2428)

On 2026-12-15 Cloud Run gave up on one staging execution after 10 minutes without starting its
container ("Resource readiness deadline exceeded"). Such an execution never gets a `completionTime`,
so the retry took it for a running one and gave up, and later merge-queue runs waited for it until
they failed. It dropped two PRs from the queue.

**Change:** the three migrate steps also run the job again when the execution's `Completed` and
`Started` conditions are both `False` and nothing in its status shows that a task started. The same
limits apply: 3 executions, none started after 15 minutes, which allows one retry of a failure that
takes 10. `staging.yml`'s wait for earlier executions counts such an execution as finished. Both use
`never_started` in `scripts/staging-migrate-unreachable.py`.

**Why it can't overlap a migration:** Cloud Run documents `Completed` `False` as "the execution has
failed" and `Started` `True` as "has started to execute", and it refused to cancel this one because it
wasn't running. An execution still starting has both as `Unknown`, so it is still waited for.

**Alternatives considered:**
- *Treat any execution whose `Completed` is `False` as finished.* Simpler, but every execution seen
  whose container started also got a `completionTime`. One without it would be unexplained, and a
  second `migrate reset` beside it could wipe the database it was migrating.
- *Cancel or delete the dead execution from the workflow.* Cancelling is refused, and deleting would
  remove the evidence.

## Addendum — 2026-12-28: the PR database keeps the mobile test account, and unaffected PRs leave it alone (#3215)

Mobile sessions test on Android emulators signed in to staging as the test account in
`apps/mobile/README.md`. Each `pull_request` run's reset (2026-11-30 addendum) emptied that
account, and with eight mobile streams pushing, staging switched to a freshly reset database many
times an hour: on 2026-12-28 one emulator test lost its macrocycle mid-test and another emulator sat
idle waiting for a quiet window.

**Change, in two parts:**
1. *A pull_request run whose files are all in `apps/mobile/`, `docs/`, `sessions/`, `.claude/` or
   are root `*.md` files leaves staging alone.* Neither staging image ships them, Terraform reads
   none of them, and the integration tests don't either. The exception is `apps/mobile/package.json`
   and `apps/mobile/patches/`: both images run `npm ci` over every workspace, which reads them and
   runs mobile's `patch-package` postinstall, so a change there deploys (`mobile-install-filter`).
   A PR of 3000 or more files deploys too, since the PR files API the filters read lists no more.
   Preflight's `staging-filter` classifies the diff and sets `deploy_staging=false`; `build-images` and `staging-integration-tests` are then
   skipped, which GitHub reports as passing the required check, and the lock, Terraform and deploy
   jobs are skipped with `build-images`. A failed or empty filter deploys, and every `merge_group`
   run deploys, so the merge itself is always deployed and tested. Most of the day's resets came
   from mobile-only PRs.
2. *The `-migrate-pr` job seeds the test account after each reset.* It runs
   `node dist/seed/seed-pr-database.job.js` with `SEED_USER_ID` set to the account's Clerk user id
   (`pr_seed_user_id` in `terraform.tfvars.staging`), which writes the staging seed plan
   (`apps/api/src/seed/seed-plan.ts`: two finished macrocycles, one under way, maxes, history and
   goals) for that user. The job refuses any database not named `*_pr`. A failed seed only warns,
   since the reset database still serves the PR's own tests; the seed plan's database test runs in
   CI, so a schema change that breaks it fails there first. The deploy job then reads the
   execution's log (`staging-migrate-unreachable.py --seeded`), and a seed that didn't confirm gets
   a workflow warning and a line in the PR comment, so it isn't visible only in Cloud Run's log.

So an API or web PR still resets the PR database, but the account comes back with a macrocycle
under way within the same run; data an emulator test added by hand is lost at that point.

**Alternatives considered:**
- *A separate staging target for emulator tests that PR runs don't reset.* That is a third set of
  Cloud Run services or a database the API could be pointed at, which [ADR-058](ADR-058-staging-slots.md)
  (extra staging slots) designs but which isn't built; it costs more and takes longer than the
  problem allows.
- *Let a session hold a lease on staging, like the staging lock, for the length of an emulator test.*
  Every PR run would wait behind a test that can last half an hour, so eight streams' CI would
  queue behind each other's emulators, and a session that forgets to release would stall staging.
- *Seed only, without the skip.* Mobile-only PRs would still reset staging many times an hour,
  each time dropping what a test had added, and would spend build, Terraform and test minutes on a
  deploy that changes nothing.

**Found on the way:** Preflight's older `image_affecting` filter uses the default
`predicate-quantifier: some` with only negated patterns, so it reports `true` for nearly every
diff (a run with only test files said `true`), and image reuse never happens. The new filter sets
`every`; the old one is left as it is here and tracked separately.

## References

- [Prisma — Deploying database changes with Prisma Migrate](https://www.prisma.io/docs/orm/prisma-migrate/workflows/development-and-production#production-and-testing-environments) — establishes `prisma migrate deploy` as the production/CI command (applies pending migrations, never resets, no prompts); the basis for the job's command.
- [Prisma — CLI reference: `migrate status`](https://www.prisma.io/docs/orm/reference/prisma-cli-reference#migrate-status) — exit-code semantics used as the deploy-time drift guard.
- [Prisma — CLI reference: `migrate reset`](https://www.prisma.io/docs/orm/reference/prisma-cli-reference#migrate-reset) — drops the schema and reapplies every migration; what the staging PR database's job runs before `migrate deploy` (2026-11-30 addendum).
- [Prisma — `migrate resolve` (production troubleshooting)](https://www.prisma.io/docs/orm/prisma-migrate/workflows/patching-and-hotfixing#fixing-failed-migrations-with-migrate-resolve) — the recovery path for a failed migration referenced under Consequences.
- [Prisma — Error reference: P1001](https://www.prisma.io/docs/orm/reference/error-reference#p1001) — the "can't reach database server" error that the 2026-12-15 addenda retry.
- [Prisma — Advisory locking](https://www.prisma.io/docs/orm/prisma-migrate/workflows/development-and-production#advisory-locking) — `migrate deploy` takes a lock, so two executions can't apply migrations at once.
- [GitHub Docs — Using conditions to control job execution](https://docs.github.com/en/actions/writing-workflows/choosing-when-your-workflow-runs/using-conditions-to-control-job-execution) — a job skipped by its `if` reports success, so a required check it backs doesn't block the merge; how a pull_request run that leaves staging alone still passes (2026-12-28 addendum, #3215).
- [dorny/paths-filter — `predicate-quantifier`](https://github.com/dorny/paths-filter#usage) — with `every`, a file matches a filter only if it matches all its patterns, which a list of negated patterns needs (2026-12-28 addendum, #3215).
- [Google Cloud — Create and execute Cloud Run jobs](https://cloud.google.com/run/docs/create-jobs) — the job resource and `gcloud run jobs execute --wait` semantics.
- [Google Cloud — Cloud Run Admin API: `ExecutionStatus`](https://cloud.google.com/run/docs/reference/rest/v1/namespaces.executions#ExecutionStatus) — what an execution's `Completed` and `Started` conditions mean; the basis for telling an execution that never started from a running one (2026-12-15 addendum, #2428).
- [Google Cloud — Connect from Cloud Run to Cloud SQL using private IP](https://cloud.google.com/sql/docs/postgres/connect-run#private-ip) — the in-VPC connectivity model this job depends on.
- [Google Cloud — Configure Serverless VPC Access](https://cloud.google.com/vpc/docs/configure-serverless-vpc-access) — the connector that gives the job a route to the database's private IP.
- [Google Cloud — Configure private IP for Cloud SQL](https://cloud.google.com/sql/docs/postgres/configure-private-ip) — why a GitHub-hosted runner cannot reach the instance directly (the constraint driving this decision).
