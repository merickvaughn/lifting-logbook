# Runbook: Staging CI Flakiness (staging.yml red runs)

**Triggers:** `staging.yml` runs go red/yellow on transient causes; re-running failed jobs goes
green; `Verify deploy prerequisites` fails with "deploy-api did not succeed"; a `Deploy` run's migrate
step, staging or production, fails with "migration couldn't run" (the message says why: go to
[P1001](#p1001-the-migrate-job-cant-reach-the-database) or [Cloud Run never started the
container](#resource-readiness-deadline-exceeded-cloud-run-never-started-the-container))
**Default severity:** SEV3 — CI signal only; production keeps serving its last good revision
**Dashboard:** GitHub Actions → Staging workflow runs

---

## Symptom

- A `staging.yml` run fails, but re-running the failed jobs (no code change) goes green.
- The `Staging Integration Tests → Verify deploy prerequisites` step errors with
  `deploy-api did not succeed (result: skipped|cancelled)`.
- The `Build & Push Images` job failed on `Build and push API/web image`.
- `Terraform apply (staging)` failed transiently.

## Likely causes

Ordered by observed probability (the [#498](https://github.com/merickvaughn/lifting-logbook/issues/498)
diagnosis, 2026-06-10):

1. **Artifact Registry 504 on layer-blob push** during `Build & Push Images`. This is the
   dominant driver. When the build job fails, `deploy-api` is skipped (`needs: build-images`), and
   the `Verify deploy prerequisites` guard then fails — the message talks about *deploy
   prerequisites*, but the true cause is one job upstream (the #395 misleading-error chain).
2. **Terraform apply transient** — a GCP API 5xx or eventual-consistency hiccup during
   `terraform apply (staging)`.
3. **Docker Hub timeout** during `Build & Push Images` (`failed to resolve source metadata for
   docker.io/…`). Less likely since [#2441](https://github.com/merickvaughn/lifting-logbook/issues/2441):
   [`.github/actions/setup-buildx`](../../.github/actions/setup-buildx/action.yml) reads images from
   Google's cache, `mirror.gcr.io`, and turns to Docker Hub only when the cache can't serve one. So
   this failure now means both were unreachable, or the cache lacks the image. Re-run the failed job.
4. **Genuine failure** — a real build break, a real migration/schema error, or a real Terraform
   config error. These should *not* be re-run blindly; read the logs.

**NOT a likely cause: staging Cloud SQL connectivity.** The #498 diagnosis found the staging
Cloud SQL instance (`lifting-logbook-stg-db-913df97c`, `db-f1-micro`, ALWAYS-on, ZONAL,
private-IP) healthy: 0 migrate task-failures across 46 runs, all recent Cloud Run API revisions
healthy, and no connection-exhaustion / auth / connect-timeout errors in 7 days of Cloud SQL
logs. The historical `continue-on-error` on the migrate/deploy steps was added against this
*assumed* cause; the migrate step no longer tolerates failure (see Remediation below). The one
exception seen since, in December 2026, is a rare connection timeout in the migrate job's own
container: see [P1001](#p1001-the-migrate-job-cant-reach-the-database).

## Diagnosis

1. Identify which job actually failed (not just the guard that reported it):
   ```bash
   gh run view <run-id> --json jobs \
     --jq '.jobs[] | select(.conclusion=="failure") | {name, steps: [.steps[] | select(.conclusion=="failure") | .name]}'
   ```
   If the failing job is `Build & Push Images` or `Terraform (staging)`, the prereq-guard failure
   is a downstream symptom, not the cause.
2. Confirm Cloud SQL is healthy before suspecting connectivity:
   ```bash
   # ERROR-severity Cloud SQL logs (should be empty / only schema-drift, not connect errors)
   gcloud logging read 'resource.type="cloudsql_database" AND resource.labels.database_id="lifting-logbook-staging:lifting-logbook-stg-db-913df97c" AND severity>=ERROR' \
     --project=lifting-logbook-staging --freshness=3d --limit=20 \
     --format="value(timestamp,severity,textPayload)"
   # Migrate job execution health (failedCount should be empty/0)
   gcloud run jobs executions list --job=lifting-logbook-stg-migrate \
     --region=us-central1 --project=lifting-logbook-staging \
     --format="table(metadata.name,status.succeededCount,status.failedCount)" --limit=15
   ```
3. For a build failure, open the `Build and push API/web image` step log and look for
   `5xx`/`504` on a layer-blob `PUT` to `*-docker.pkg.dev`.

## Remediation

The pipeline now self-heals the transient classes; manual action is the exception:

1. **AR build/push + Terraform apply** are wrapped in bounded retries
   (3 attempts on the build steps; a 2-attempt shell loop on `terraform apply`). A single
   transient 504 no longer reds the run. In `staging.yml` the 3 attempts are plain
   `docker/build-push-action` steps, the first two `continue-on-error`, since a run that reuses
   its image skips them and `Wandalen/wretry.action`'s hooks re-ran a skipped build
   ([#3246](https://github.com/merickvaughn/lifting-logbook/issues/3246)); `deploy.yml` never
   skips its builds and keeps `Wandalen/wretry.action`. The same hardening was
   applied to `deploy.yml` (the push-to-`main` prod + staging-promote pipeline) for parity
   ([#504](https://github.com/merickvaughn/lifting-logbook/issues/504)) — including bounded retries on
   the two `terraform apply` steps and every `docker/build-push-action` build. The latter now
   includes the two direct prod-AR build-pushes that replaced the former `imagetools`
   staging-AR→prod-AR copies ([#397](https://github.com/merickvaughn/lifting-logbook/issues/397) /
   [ADR-029](../adr/ADR-029-per-env-artifact-registry-push.md)); they are exposed to the same
   transient AR 504s and carry the same 3-attempt retry.
2. **Migrate** in `staging.yml` retries the job-image update (3 attempts), waits out any
   execution of the job a cancelled run left running, and runs the job. It runs the job again, up
   to 3 times in all, only when the execution's log proves it couldn't reach the database
   ([P1001](#p1001-the-migrate-job-cant-reach-the-database)) or [Cloud Run never started its
   container](#resource-readiness-deadline-exceeded-cloud-run-never-started-the-container). Any other failure **hard-fails** at
   once, with the error "Staging migration failed". That one is a *genuine* migration/schema
   failure unless its log shows P1001: read the execution log, fix the migration (or
   `prisma migrate resolve` via `scripts/migrate-staging-db.sh`), do not blindly re-run.
   `deploy.yml`'s staging and production migrate steps run the job again on the same terms; their
   job-image update isn't retried, and they don't wait out a leftover execution.
3. If a transient still slips past the retries, re-run only the failed jobs:
   ```bash
   gh run rerun <run-id> --failed
   ```
4. If AR 504s become frequent/sustained (not transient), check Artifact Registry status and the
   repo's region health; consider raising the retry attempt limit as a stopgap.

## P1001: the migrate job can't reach the database

[P1001](https://www.prisma.io/docs/orm/reference/error-reference#p1001) is Prisma's "can't reach
database server". It says nothing about the PR's migrations. `staging.yml`'s migrate step and
`deploy.yml`'s two all retry it.

- **Symptom:** the `Run database migrations (staging)` step shows the warning "Retrying the staging
  migration", or fails with "Staging migration couldn't run" after 3 attempts (fewer if the step has
  already run 15 minutes). Both name the execution and say "it couldn't reach the database (P1001)". In `Run database migrations (production)` both say "production" instead.
- **Confirm it** from the execution's log. The step's log names the execution. For production, use
  `--project=lifting-logbook-prod` here and below:
  ```bash
  gcloud logging read \
    'resource.type="cloud_run_job" AND labels."run.googleapis.com/execution_name"="<execution-name>"' \
    --project=lifting-logbook-staging --freshness=7d --order=asc --format="value(timestamp,textPayload)"
  ```
  Look for ``Can't reach database server at `10.…:5432` `` as the last error before
  `Container called exit(1).` Two things mislead here. The shared job (`lifting-logbook-stg-migrate`,
  merge queue and `deploy.yml`) prints that message without the code `P1001`, because its first step
  is a Node script. And the PR job (`lifting-logbook-stg-migrate-pr`) carries on after its first step fails,
  so a P1001 *above* `Could not end other sessions on` isn't what failed the execution.
- **Fix:** none after a warning: the retry handled it. After "Staging migration couldn't run", re-run
  the failed jobs with `gh run rerun <run-id> --failed`. Three cases differ:
  - *Merge-queue run:* the failure took the PR out of the queue, and a re-run doesn't put it back.
    Queue it again with `gh pr merge <N> --squash`.
  - *The re-run fails with "this job doesn't wait":* another run has taken staging. Re-run all jobs
    with `gh run rerun <run-id>` ([the staging environment
    lock](ci-and-merge-queue.md#staging-overwritten-mid-test--the-staging-environment-lock)).
  - *`Deploy` run:* don't re-run it if a later `Deploy` run has started; that one carries this merge
    too, and re-running this one would put the older build back. After "Production migration
    couldn't run", production still serves the previous API revision, and the re-run waits for
    [production approval](../deploy.md#approving-a-production-deploy) again.

  If it fails with P1001 again, the outage isn't brief: check Cloud SQL (Diagnosis, step 2) and the VPC connector, whose state should be
  `READY`:
  ```bash
  gcloud compute networks vpc-access connectors list --region=us-central1 --project=lifting-logbook-staging
  ```
- **"Not retrying: …" in the step's log** means the script couldn't prove the cause (the log or the
  execution couldn't be read), so the step failed as it would for a real migration failure. Confirm
  by hand as above. In a `Deploy` run, "N executions … are new, not 1" means either that the
  job's earlier executions couldn't be listed, which the step's log then says too, or that someone
  started the job by hand meanwhile.

**Motivating incident:** 2026-12-14, PR #2376, execution `lifting-logbook-stg-migrate-pr-jwxpr`
([#2382](https://github.com/merickvaughn/lifting-logbook/issues/2382)). Cloud SQL logged its normal
activity throughout, so the container's network path failed, not the database. It was 1 of 544
executions of that job.

## Resource readiness deadline exceeded: Cloud Run never started the container

Cloud Run accepted the migrate job's execution, then gave up after 10 minutes without starting its
container. No migration ran, so this says nothing about the PR. The same three migrate steps retry it
([#2428](https://github.com/merickvaughn/lifting-logbook/issues/2428)).

- **Symptom:** the migrate step sits for 10 minutes, then shows the warning "Retrying the staging
  migration" or the error "Staging migration couldn't run" ("production" in the production step). Both
  say "Cloud Run never started its container (Resource readiness deadline exceeded.)". Two of these in
  a row use up the step's 15 minutes, so it fails after the second, not the third.
- **Confirm it** from the execution's status. For production, use `--project=lifting-logbook-prod`:
  ```bash
  gcloud run jobs executions describe <execution> --region=us-central1 \
    --project=lifting-logbook-staging --format="yaml(status)"
  ```
  `Completed` and `Started` are both `False` with that message, and there is no `startTime`,
  `completionTime` or task count. Both read `Unknown` while Cloud Run is still trying, so that isn't
  this failure. The execution's log has no line from the container.
- **Fix:** none after a warning. After the error, re-run as for
  [P1001](#p1001-the-migrate-job-cant-reach-the-database), which covers merge-queue and `Deploy` runs
  too. If it keeps happening, check [Google Cloud's status page](https://status.cloud.google.com/).
- **The dead execution needs no cleanup.** `staging.yml` waits out running executions before it
  migrates, and counts this one as finished. A run whose workflow predates #2428 doesn't: it prints
  "Waiting for running execution(s)" for 10 minutes or more, then fails with "Staging migrate job still
  running". Merge `origin/main` into that branch. If that can't be done, delete the execution, once
  `describe` has shown both conditions `False`; cancelling it is refused, because it isn't running:
  ```bash
  gcloud run jobs executions delete <execution> --region=us-central1 --project=lifting-logbook-staging
  ```

**Motivating incident:** 2026-12-15, execution `lifting-logbook-stg-migrate-8bzdv`. It dropped PR
#2424 from the merge queue, because the step then retried only P1001, and PR #2417 after it, because
the step waited for `8bzdv` to finish. None of the 1,618 other finished executions of the two staging
jobs on record that day had failed this way.

## No-timeout job hang (6-hour default)

A distinct failure class from the transient build/Terraform causes above: a job **wedges with
no progress** and, lacking a `timeout-minutes`, runs until GitHub's **6-hour default** cancels
it (or someone force-cancels it manually).

- **Symptom:** a single job (e.g. `Staging Integration Tests`) shows as running for *hours* with
  the live log stalled on one step — commonly a network-bound step like
  `npx playwright install --with-deps chromium` (~6.5 min when healthy) or an image pull. The
  rest of the run is otherwise normal; re-running goes green.
- **Cause:** a runner-level wedge (a hung apt/network fetch, a stuck process), **not** a code or
  config failure. The 6h fallback applies to any job with no explicit `timeout-minutes`.
- **Mitigation (in place):** every job in `staging.yml`, `ci.yml`, and `deploy.yml` now sets an
  explicit `timeout-minutes` sized to ~2–4× its normal runtime (see [#566](https://github.com/merickvaughn/lifting-logbook/issues/566)).
  A wedge now auto-cancels in minutes instead of consuming a 6h slot. If you add a **new** job to
  any of these workflows, give it a `timeout-minutes` too.
- **Step limits in `ci.yml` (#1597):** the `Lint & Test` job's lockfile check, `npm ci` and
  `Lint, Typecheck & Test` steps have their own `timeout-minutes` (3, 5 and 10), so a stall there
  fails at that step, and the annotation names it. A job cut off at its limit can have a cut-off
  log, so find the stuck step from the step statuses, not the log: see [*`Lint & Test` hit its 20-minute
  limit*](ci-and-merge-queue.md#lint--test-hit-its-20-minute-limit-find-the-stuck-step-before-reading-the-log).
- **If it recurs anyway:** cancel the run, then `gh run rerun <run-id> --failed`. If the same
  step wedges repeatedly (not a one-off), investigate that step's network dependency rather than
  raising the timeout.

**Motivating incident:** 2026-06-18, PR #562 run `27772616067` — the `staging-integration-tests`
job (then with no `timeout-minutes`) wedged on the Playwright `--with-deps` install and ran 3+
hours before being force-cancelled.

## Hollow green — deploy-api reports success but nothing deployed

A failure class specific to the `deploy-api` Cloud Run sidecar deploy. That step carries
`continue-on-error: true` on purpose ([#498](https://github.com/merickvaughn/lifting-logbook/issues/498)):
a *revision* that fails to start must still let the `Fetch Cloud Run API logs on failure` step run,
and the integration-test gate — not the deploy step — fails the run. Since
[#822](https://github.com/merickvaughn/lifting-logbook/pull/822) moved the deploy to
`uses: ./.github/actions/deploy-cloud-run-otel-sidecar`, a new outcome became maskable: the
composite action can fail to **load** (a manifest/template-validation error), which
`continue-on-error` also swallows — so `deploy-api` shows a green ✓ while **no revision was
submitted** and the stale revision keeps serving. Integration tests then run against old code and
the green propagates undetected ([#823](https://github.com/merickvaughn/lifting-logbook/issues/823); it
happened on #822's first CI run, an `env.REGION`-in-an-input-description bug in `action.yml`).

- **Symptom:** the `Verify API revision actually deployed (staging)` step in `Deploy API (staging)`
  errors with `::error title=Staging API deploy is a hollow green::…` (or `…unverifiable…`). That
  step is the mitigation: it runs only when the deploy claimed success (`outcome == 'success'`),
  re-derives the live service's image from Cloud Run, and hard-fails when it is **not** the
  just-built `…/api:<image_tag>`. So a hollow green now reds `deploy-api` directly instead of
  slipping through to a stale-image test pass.
- **Cause:** a structural error in `.github/actions/deploy-cloud-run-otel-sidecar/action.yml` (the
  manifest fails template validation, so none of the action's steps run) — **not** GCP flakiness.
  The classic trigger is a `${{ … }}` expression in an input *description* (GitHub evaluates those
  at action-load time, where `env`/`secrets`/`needs` are not available named-values).
- **Diagnosis:** open the failing step's log — it prints the expected vs. the live image. Then
  validate the action manifest locally:
  ```bash
  python3 -c "import yaml,sys; yaml.safe_load(open('.github/actions/deploy-cloud-run-otel-sidecar/action.yml')); print('action.yml parses')"
  # and confirm no ${{ }} appears inside any input description:
  grep -nE '^\s+description:.*\$\{\{' .github/actions/deploy-cloud-run-otel-sidecar/action.yml
  ```
- **Fix:** correct the `action.yml` manifest (remove the offending expression / structural error),
  push, and re-run. This is a **genuine failure** — do not blindly re-run without fixing the
  manifest; the same load error recurs every run until the file is fixed.

## Escalation

- Sustained (non-transient) Artifact Registry failures → GCP support / status page; this is
  outside the repo's control.
- A genuine migration failure that blocks staging → follow [ADR-027](../adr/ADR-027-deploy-pipeline-migrations.md)
  recovery (forward-only; `prisma migrate resolve` for a failed row).
- If Cloud SQL connectivity *does* start failing (contradicting the #498 diagnosis), reopen #498
  with the new `gcloud logging` evidence and re-evaluate connector / tier provisioning.
