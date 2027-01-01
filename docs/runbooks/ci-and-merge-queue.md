# Runbook: CI, staging and the merge queue

**Triggers:** `Lint & Test` cancelled at its time limit; Playwright E2E pages under one route all 404 for a run; "no checks reported" on a PR; a behind branch the merge rejects; a staging deploy cancelled, waiting on the staging lock or running another run's build; a PR that doesn't land after `gh pr merge`; `autoMergeRequest: null`
**Default severity:** SEV3: CI and merge signal only; production is unaffected
**Dashboard:** GitHub Actions → CI and Staging workflow runs

The rules these sections back are in [`CLAUDE.md` → CI, staging and the merge queue](../../CLAUDE.md#ci-staging-and-the-merge-queue). Each section below is the full story, diagnosis and fix, moved from `CLAUDE.md` by [#850](https://github.com/merickvaughn/lifting-logbook/issues/850).

## `Lint & Test` hit its 20-minute limit: find the stuck step before reading the log

**Pattern:** a job cancelled with "The job has exceeded the maximum execution time" may have a cut-off log. If the runner stops streaming, the log ends wherever the feed stopped and every line reads `UNKNOWN STEP`. Turbo prints a task's output only when the task finishes, so a log that ends inside `@lifting-logbook/api:test` output can belong to a task that had already passed. On 2026-12-04 a log like that looked like an api test hang, but the test step had passed. Every later step passed too, and the runner then never started `Post Run actions/checkout@v5` ([#1597](https://github.com/merickvaughn/lifting-logbook/issues/1597)).

**Diagnosis:** read the step statuses, not the log:
```bash
gh api repos/merickvaughn/lifting-logbook/actions/runs/<run-id>/attempts/<n>/jobs \
  --jq '.jobs[]|select(.name=="Lint & Test")|.steps[]|[.number,.name,.status,.conclusion,.started_at,.completed_at]|@tsv'
```
The step still `in_progress` or `pending` is the stuck one. The lockfile check, `npm ci` and `Lint, Typecheck & Test` have their own `timeout-minutes` (3, 5 and 10, set from 370 runs whose maximums were 17 s, 1.6 min and 3.9 min). A stall there fails at that limit, and the annotation names the step. A stall in a post-job step, or in a runner that stops reporting, is bounded only by the job limit. That's a runner fault, so re-run the failed job.

## Playwright E2E: every page under one route 404s for the whole run

**Pattern:** in the Playwright E2E job, every test that opens pages under one part of the app gets Next's "This page could not be found." page, retries included, while the rest of the suite passes. On 2026-12-04 and 2026-12-06 it was `manage-lifts-edit.spec.ts`, and in some runs `focus.spec.ts` and `macrocycle-moved.spec.ts` too, all under `/macrocycle/[n]/workout/[n]/detail` ([#1723](https://github.com/merickvaughn/lifting-logbook/issues/1723)). It reproduced in Linux Docker (`mcr.microsoft.com/playwright`), roughly one run in three, and never on Windows.

**Cause:** a race in `next dev`, not the app or the mock. `next dev` builds its route list from Watchpack's `aggregated` events, and Watchpack doesn't await the async listener. On a slow first scan of `app/`, the scan arrives in batches, the listeners overlap, and an older batch that hadn't reached the deeper routes can publish its list last. Nothing changes on disk during a CI run, so the incomplete list stays for the whole run and the page component never renders. Fixed upstream by [vercel/next.js#102735](https://github.com/vercel/next.js/pull/102735). Until a stable Next includes it, `apps/web/patches/next+16.2.4.patch` backports it through `patch-package` (`apps/web`'s `postinstall`), and `apps/web/next-dev-route-scan.test.ts` fails if the patch isn't applied. Removing the patch is [#1772](https://github.com/merickvaughn/lifting-logbook/issues/1772).

**If it comes back:** check the patch applied (`npm ci` prints `next@16.2.4 ✔` under "Applying patches"), then whether a Next upgrade dropped the fix.

## CI not firing — merge conflict silences GitHub Actions

**Pattern:** A PR in `CONFLICTING` (merge conflict) state causes GitHub Actions `pull_request` events to never fire. GitHub cannot create the virtual merge commit at `refs/pull/N/merge`, so the event is silently dropped — no checks are queued, no runs appear.

**Symptom:** `gh pr checks` returns "no checks reported" and `gh run list --branch <branch-name>` shows only stale runs from before the conflict.

**Diagnosis:**
```bash
gh pr view <N> --json mergeable,mergeStateStatus
# mergeable: "CONFLICTING" — direct conflict indicator; mergeStateStatus will also be "DIRTY"
```

**Fix:** `git fetch origin` first (the rebase target is only as current as this repo's local `origin/main` tracking ref — a stale ref means the rebase resolves against outdated content and doesn't actually clear the conflict against the real current `main`). Then rebase (or squash-rebase) the branch onto `origin/main` and force-push. Once the conflict is resolved, GitHub recreates the merge ref and CI fires normally on the next push.

Motivating incident: [PR #604](https://github.com/merickvaughn/lifting-logbook/pull/604).

## Stale-branch squash-merge rejection — update-branch API silently uses a stale main

**Pattern:** lifting-logbook has `allow_update_branch: false` in its repo settings (confirmed via `gh api repos/merickvaughn/lifting-logbook --jq .allow_update_branch`). When a PR's branch falls behind `main` and `gh pr merge --squash` is rejected with "the head branch is not up to date with the base branch", calling `gh api -X PUT repos/merickvaughn/lifting-logbook/pulls/<N>/update-branch` returns an apparent-success message (`{"message":"Updating pull request branch."}`) but the update can silently apply against a **stale snapshot** of `main` — not the current tip — with no error surfaced. In one observed case, the resulting merge commit's merged-in `main` SHA matched the PR's *original* base ref from when it was first opened, not `main`'s actual current HEAD, even though `main` had moved significantly since. `mergeStateStatus` stayed `BEHIND` for 9+ minutes with no indication anything was wrong.

**Symptom:** `mergeStateStatus` remains `BEHIND` well after `update-branch` reports success, and the eventual merge commit's second parent is not `main`'s actual current tip.

**Diagnosis:** After calling `update-branch`, check the resulting merge commit's second parent directly against `main`'s real tip:
```bash
gh pr view <N> --json headRefOid --jq .headRefOid   # PR branch tip after update-branch
git log -1 --format="%P" <merge-commit-sha>          # second hash is the merged-in main SHA
git rev-parse origin/main
```
If they don't match, the API used a stale snapshot.

**Fix:** Don't rely on the `update-branch` API for this repo. Instead, manually merge: create a worktree for the PR's branch, `git fetch origin` (the merge is only as current as this repo's local `origin/main` tracking ref), `git merge origin/main`, resolve any conflicts, `git push`. This is deterministic and uses the actual current `main` tip.

Motivating incident: [PR #722](https://github.com/merickvaughn/lifting-logbook/pull/722) merge session, 2026-07-08.

## Staging-deploy queue starvation — cross-PR mutex preemption

**Pattern:** `.github/workflows/staging.yml`'s `deploy-api`/`deploy-web` jobs serialize writes to the one shared staging Cloud Run service / Helm release via job-level concurrency groups (`staging-deploy-mutex-api`, `staging-deploy-mutex-web`, both `cancel-in-progress: false`). These groups are global, not per-PR. GitHub Actions keeps only the most-recently-queued run per concurrency group — when a third PR pushes while a second PR's deploy is already queued behind a first PR's running deploy, the second PR's queued run is silently cancelled and the third takes its place. Under sustained multi-PR throughput this can repeat for an unlucky PR across many cycles.

**Symptom:** The required `Staging Integration Tests` check fails with "deploy-web did not succeed (result: cancelled)" (since [#1042](https://github.com/merickvaughn/lifting-logbook/issues/1042); before it, "Staging did not become ready in time" or an empty `WEB_URL`), even on a PR whose diff cannot plausibly affect staging (e.g. docs-only). The `deploy-api` or `deploy-web` job's own result shows `cancelled` rather than `failure`.

**Diagnosis:**
```bash
gh run list --workflow=staging.yml -R merickvaughn/lifting-logbook --limit 20
```
Open the cancelled run's job log — GitHub Actions annotates the cancellation directly: `Canceling since a higher priority waiting request for staging-deploy-mutex-web exists`.

**Fix:** Re-run once the queue has a lull:
```bash
gh run rerun <run-id> --failed
```
This is a known, already-diagnosed CI mechanic, not a new bug — see [#673](https://github.com/merickvaughn/lifting-logbook/issues/673) for the full root-cause analysis and [ADR-030](../../docs/adr/ADR-030-github-merge-queue-adoption.md) for the accepted structural fix (GitHub merge queue). The queue went live 2026-07-22 ([#695](https://github.com/merickvaughn/lifting-logbook/issues/695)) and now serializes PRs onto staging one at a time, so this starvation pattern shouldn't recur for queue-processed PRs (see "Merge enqueues instead of landing" below) — if it does, that's a regression, not the expected wait.

Motivating incidents: [PR #703](https://github.com/merickvaughn/lifting-logbook/pull/703), [PR #711](https://github.com/merickvaughn/lifting-logbook/pull/711).

Since [#1208](https://github.com/merickvaughn/lifting-logbook/issues/1208), the `staging-deploy-mutex-*` groups are gone: the staging lock (next section) serializes the deploys instead, and its waiters are never cancelled, so this preemption can't happen. A `cancelled` deploy job now points at a cancelled run, such as a newer push to the same PR.

## Staging overwritten mid-test — the staging environment lock

**Pattern:** The mutex groups above serialize each *deploy*, but until [#1208](https://github.com/merickvaughn/lifting-logbook/issues/1208) nothing held staging between a run's deploy and its integration tests. A second run could redeploy staging under the first run's tests. On 2026-11-11 a `pull_request` run redeployed staging 50 seconds into merge-queue run [42945342678](https://github.com/merickvaughn/lifting-logbook/actions/runs/42945342678)'s tests (PR [#1207](https://github.com/merickvaughn/lifting-logbook/pull/1207), docs-only). Those tests hung until the 25-minute job limit, and the queue removed the PR. The merge queue doesn't prevent this: it serializes merge-queue entries, but `pull_request` runs and `deploy.yml`'s post-merge deploy write the same staging.

**Fix (in place):** a staging environment lock, [`scripts/staging-env-lock.py`](../../scripts/staging-env-lock.py). It's one GCS object, `ci-locks/staging-environment.json` in its own unversioned bucket in the staging project, `<GCP_STAGING_PROJECT_ID>-ci-locks` (the workflows' `STAGING_LOCK_BUCKET`, defined in [`infra/terraform/ci-locks.tf`](../../infra/terraform/ci-locks.tf)), so lock writes leave no versions behind in the Terraform state bucket ([#1217](https://github.com/merickvaughn/lifting-logbook/issues/1217)). It's created with `ifGenerationMatch=0` so only one run can hold it. In `staging.yml`, `lock-staging` waits for it (up to `STAGING_LOCK_TIMEOUT_MIN`, 45 minutes) after `build-images`. The test job releases it in an `always()` step as soon as the tests end, and `unlock-staging` repeats the release in an `always()` job for runs that never got that far, so a run's staging Terraform apply, deploy and tests are one critical section. `terraform-staging`, `deploy-api`, `deploy-web` and the test job each re-take it first with `--timeout-min 0`. That's instant for the run that holds it, and on `gh run rerun --failed`, which re-runs those jobs but not `lock-staging`, it takes a free lock or fails at once rather than wait. `deploy.yml`'s `deploy-staging` runs `terraform init`, waits up to 80 minutes for the lock, then applies staging Terraform, re-takes the lock to restart its 40-minute age clock, and deploys. It re-takes the lock again and runs the staging smoke test, the gate `deploy-production` needs, before releasing it, including `GET /version` == `github.sha` on web and api, so the gate can't probe another run's build ([#1052](https://github.com/merickvaughn/lifting-logbook/issues/1052); [`scripts/test_staging_smoke_under_lock.py`](../../scripts/test_staging_smoke_under_lock.py) checks this in CI). It holds the lock as that one job (`--holder-job "Deploy (staging)"`, since the run then waits hours at the production approval gate), and releases it in an `always()` step. No staging `terraform apply` runs outside the lock: before [#1216](https://github.com/merickvaughn/lifting-logbook/issues/1216), both workflows applied in a `terraform-staging` job ahead of the lock, so a run's apply could change staging's Cloud Run services, IAM or networking under another run's tests. `build-images` now runs first and takes the Artifact Registry path from `preflight`, which computes Terraform's `artifact_registry_repo` output; the apply job fails if the two disagree. [`scripts/test_staging_terraform_under_lock.py`](../../scripts/test_staging_terraform_under_lock.py) fails CI if a staging apply step runs before its job holds the lock.

It isn't a `concurrency:` group, for two reasons: a group lives on one job and this section spans five, and a group keeps one pending waiter, so a third run would cancel the second (the starvation pattern above, made likelier by holding the group through the tests). Waiters poll, and none is cancelled to make room for another (a waiter still gives up after `STAGING_LOCK_TIMEOUT_MIN`). `merge_group` and `push` waiters have priority: each keeps a fresh marker object next to the lock while it waits, and a `pull_request` waiter doesn't take a free lock while another run's marker is under a minute old, so PR pushes can't keep a merge-queue entry (60-minute queue check timeout) or a post-merge deploy waiting. Among `pull_request` waiters, the one that started waiting first goes next ([#2052](https://github.com/merickvaughn/lifting-logbook/issues/2052)): each keeps an entry, keyed by run id, in `ci-locks/staging-environment.json.queue`, and doesn't take a free lock while an entry that started earlier was refreshed in the last two minutes. A run that times out keeps the time it started waiting for 30 minutes after the timeout, without blocking anyone, so a re-run of all jobs rejoins at its old place. Before #2052 the first PR waiter to poll after a release won, and on 2026-12-10 one PR lost the lock on three attempts in a row. A lock is taken over when GitHub reports its holder done (a lost runner, a release that never ran). When GitHub can't say, the lock is taken over once it is 40 minutes old; a holder GitHub reports as still running keeps it, since its job timeouts bound the hold. Before its tests, the integration job runs [`scripts/check-staging-deployed-image.py`](../../scripts/check-staging-deployed-image.py), which fails fast, naming both images, if staging doesn't run this run's build. If the tests then fail, it runs again to say whether staging changed under them.

The lock only works once every writer takes it. A `pull_request` run uses the workflow from its own branch merged with `main`, so a branch cut before the lock reached `main` still takes it once that merge picks the change up; until then, as PR #1215's own first staging run showed, such a run deploys without it and the image check catches the overwrite.

**Symptoms now:**
- `Lock staging` runs for minutes, logging `Staging is held by run <id> (...)`. That's the expected wait for another run's deploy and tests, not a hang.
- `Staging is free, but pull-request run <id>, which started waiting earlier, goes first`: another PR run is ahead of this one in line. The order is merge-queue and post-merge runs first, then PR runs by when they started waiting. Nothing to do.
- A PR whose `Lock staging` times out (a `Staging lock timeout` annotation ending `Re-run all jobs (gh run rerun <run-id>) within 30 minutes`): re-run all jobs with that command within 30 minutes of the timeout. The re-run keeps the run id, so it rejoins ahead of every PR run that started waiting after it, and still behind those that started earlier. It rebuilds images first. A re-run started after 30 minutes goes to the back.
- `lock-staging did not succeed`: its step has a `Staging lock timeout` annotation (see the bullet above), or a `Staging lock error` annotation for a GCS or GitHub API failure.
- A `Staging lock queue` warning: the queue object couldn't be read or written, so this run waits without its place in line for now. The lock itself still holds; no action is needed unless it repeats.
- `Staging is held by ..., not this run, and this job doesn't wait` in a Terraform, deploy or test job: a re-run of failed jobs after another run took staging. Re-run all jobs (`gh run rerun <run-id>`) so this run waits and deploys again.
- `Staging is not running this run's build` on a first attempt: the lock didn't hold. Find the run that deployed the named image and why it skipped the lock (most likely a branch whose workflow predates it).
- The same error on a re-run of only the failed test job is expected if another run deployed staging in between. Re-run all jobs.
- A `Staging lock bucket recreated` warning: something deleted the lock bucket, most likely a re-run of a run whose Terraform config predates `ci-locks.tf`, whose apply destroys the bucket when no lock is in it. Acquire recreates it (`--recreate-in-project`), and `ci-locks.tf`'s `import` block adopts it on the next staging apply, so no action is needed ([#1261](https://github.com/merickvaughn/lifting-logbook/issues/1261)).

### Which database each run migrates

**Which database each run migrates.** Staging's Cloud SQL instance has two databases ([#1540](https://github.com/merickvaughn/lifting-logbook/issues/1540), [ADR-027](../../docs/adr/ADR-027-deploy-pipeline-migrations.md) 2026-11-30 addendum):

| # | Run | Migrate job | Database | API's `DATABASE_URL` secret |
|---|---|---|---|---|
| 1 | `staging.yml`, `pull_request` | `lifting-logbook-stg-migrate-pr`: resets the database, then applies every migration | `lifting_logbook_pr` | `lifting-logbook-stg-pr-database-url` |
| 2 | `staging.yml`, `merge_group` | `lifting-logbook-stg-migrate`: applies pending migrations | `lifting_logbook` (shared) | `lifting-logbook-stg-database-url` |
| 3 | `deploy.yml`, `deploy-staging` | `lifting-logbook-stg-migrate` | `lifting_logbook` (shared) | `lifting-logbook-stg-database-url` |

So an unmerged PR's migrations run against the shared database first in the merge queue. Each migrate job's Cloud Run log names its database (`[staging-migrate] Migrating database lifting_logbook`, or `Resetting and migrating database lifting_logbook_pr`), and the `-migrate-pr` job refuses any other database. Before resetting, it ends other sessions on the PR database, since the previous PR run's API may still be connected. A cancelled run can leave a job execution running after it releases the lock, so `staging.yml`'s migrate step waits for any running execution of its job to finish before starting one. One whose container Cloud Run never started doesn't count as running ([#2428](staging-ci-flakiness.md#resource-readiness-deadline-exceeded-cloud-run-never-started-the-container)). Each deploy sets `DATABASE_URL` explicitly, and the GKE API pods roll when it changes, through a pod annotation naming the secret. The integration job's "Verify staging runs this run's images" step fails if the API reads another run's database secret.

**What an emulator test on staging can rely on** ([#3215](https://github.com/merickvaughn/lifting-logbook/issues/3215), [ADR-027](../../docs/adr/ADR-027-deploy-pipeline-migrations.md) 2026-12-28 addendum):
- A `pull_request` run whose files are all in `apps/mobile/` (other than its `package.json` and `patches/`, which the images' `npm ci` reads), `docs/`, `sessions/`, `.claude/` or are root `*.md` files leaves staging alone: it doesn't deploy, reset the PR database or run the integration tests, its `Staging Integration Tests` check shows as skipped, which passes, and its PR comment reads "Staging skipped". Its merge-queue run still deploys and tests the merge. So pushes to mobile-only PRs never reset staging.
- Any other `pull_request` run still resets the PR database, but the `-migrate-pr` job then seeds the mobile test account from [`apps/mobile/README.md`](../../apps/mobile/README.md): two finished macrocycles of `5-3-1` and one under way, with maxes, history and goals, so the Today tab has a workout to show. Its Cloud Run log says `[staging-seed] Seeded the test account in lifting_logbook_pr`, or warns that seeding failed, which doesn't fail the run; a seed that didn't confirm also shows as a "Test account not seeded" warning on the run and a line in the PR's staging comment. The seed is keyed by the account's Clerk user id, `pr_seed_user_id` in [`terraform.tfvars.staging`](../../infra/terraform/terraform.tfvars.staging).
- What a test added by hand (a weigh-in, a logged set) is lost at the next such reset, which happens whenever an API or web PR runs; a test that needs it adds it again.
- A merge-queue run or post-merge deploy points staging at the shared database, where the account keeps whatever it had there.

Things that follow from this:
- After a `pull_request` run, staging serves the PR database, empty apart from the seeded test account, until the next merge-queue run or post-merge deploy. Rows created on staging meanwhile are wiped by the next PR run's reset, and a supplement sheet-mirror task queued against one database may fail after the switch. Neither is an app bug.
- If a merge-queue or post-merge API deploy fails (its deploy step is `continue-on-error`), traffic stays on the previous revision, which may still read the PR database.
- This routes PR runs away from the shared database. It isn't an access boundary: both databases share one instance, its roles and the owner login. A migration's role-level statements, such as `ALTER ROLE lifting_app`, change the role for both databases, and a reset doesn't undo them.

[`scripts/test_staging_migrate_pre_step.py`](../../scripts/test_staging_migrate_pre_step.py) fails CI if a `pull_request` run's migrate step, API deploy or GKE secret sync is routed to the shared database.

A run whose workflow predates #1540 destroys the PR database, its secrets and its job. That covers other branches' runs while #1540's PR was open, re-runs of older runs, and older `deploy.yml` runs. Such a run also keeps the API's live `DATABASE_URL`. If that was the PR secret, its Terraform apply or its API revision fails. For a branch, push a commit or rebase so its run uses the current workflow; the next run recreates them. For a `deploy.yml` run, or to unblock right away, point the API back at the shared database:

```bash
gcloud run services update lifting-logbook-stg-api --region=us-central1 --project=lifting-logbook-staging \
  --container=api --update-secrets=DATABASE_URL=lifting-logbook-stg-database-url:latest
```

**A failed migration from another branch doesn't block staging.** Every merge-queue entry migrates the shared staging database, and before [#1540](https://github.com/merickvaughn/lifting-logbook/issues/1540) every `pull_request` run did too. A failed `_prisma_migrations` row used to make every later deploy fail with `P3009` until someone ran `prisma migrate resolve` ([#1522](https://github.com/merickvaughn/lifting-logbook/issues/1522)). The staging migrate job now first runs [`apps/api/prisma/roll-back-foreign-failed-migrations.js`](../../apps/api/prisma/roll-back-foreign-failed-migrations.js), which marks rolled back each failed migration that isn't in the run's own build, unless another session holds Prisma Migrate's advisory lock (a migration may be running). It logs `[staging-migrate] Marking failed migration <name> rolled back` for each one. A failed migration the build does have still fails its run with `P3009`, which then needs the manual `resolve`. Schema changes a failed migration made stay in staging, and a dequeued merge-queue entry's successful migrations stay there. Production's job never runs the script; [`scripts/test_staging_migrate_pre_step.py`](../../scripts/test_staging_migrate_pre_step.py) checks both halves in CI.

**Extra staging slots** are designed, not built: [ADR-058](../adr/ADR-058-staging-slots.md), build issue [#2091](https://github.com/merickvaughn/lifting-logbook/issues/2091).

**Releasing a wedged lock by hand** (needs `roles/storage.objectAdmin` on the lock bucket): `gcloud storage cat gs://lifting-logbook-staging-ci-locks/ci-locks/staging-environment.json` shows the holder. Delete it with `gcloud storage rm` only once that run has finished. Waiters already take over a completed run's lock on their own.

## Merge enqueues instead of landing — GitHub merge queue on main

**What changed:** `main` has required a GitHub merge queue since
[#695](https://github.com/merickvaughn/lifting-logbook/issues/695) (live 2026-07-22; full decision
record in [ADR-030](../../docs/adr/ADR-030-github-merge-queue-adoption.md)). `gh pr merge <N> --squash`
([Standard Issue Workflow](../../CLAUDE.md#standard-issue-workflow) step 8 in `CLAUDE.md`) still succeeds, but per `gh pr merge --help` it no longer merges the
PR directly, and no strategy flag is actually required when targeting a merge-queue branch: if
required checks haven't finished, the call enables auto-merge; once they pass, the PR is added to the
queue, which performs the actual squash merge. This isn't a bug
([#880](https://github.com/merickvaughn/lifting-logbook/issues/880)), but a reader expecting an
immediate merge has no built-in signal that the PR is queued rather than merged. Confirmed live on
[PR #879](https://github.com/merickvaughn/lifting-logbook/pull/879) (2026-08-01):
```
$ gh pr merge 879 --squash
! The merge strategy for main is set by the merge queue
```
The PR was enqueued anyway — a bare re-run of `gh pr merge 879` afterward reported "already queued to
merge."

**Checking queue status:** neither `gh pr view --json` (merge-related fields are `autoMergeRequest`,
`mergeCommit`, `mergeStateStatus`, `mergeable`, `mergedAt`, `mergedBy`, `potentialMergeCommit` — no
queue-position field) nor `gh pr checks` shows queue state. GraphQL is the only reliable source. To
check whether a specific PR is queued and its position:
```bash
gh api graphql -f query='
query {
  repository(owner: "merickvaughn", name: "lifting-logbook") {
    mergeQueue(branch: "main") {
      entries(first: 10) {
        nodes {
          pullRequest { number }
          state
          position
        }
      }
    }
  }
}'
```
(an empty `nodes` array means nothing is currently queued for `main`). This answers a different
question than the `mergeQueue` config query in
[docs/operations/branch-protection.md](../../docs/operations/branch-protection.md#verifying-the-merge-queue-setting)
("Verifying the merge queue setting") — that one confirms the queue itself is configured correctly
(build concurrency, merge limits); this one confirms where a given PR sits in it.

**Emergency bypass:** `gh pr merge <N> --squash --admin` uses admin privileges to merge directly,
skipping the queue entirely (per `gh pr merge --help`, `--admin` also bypasses any other unmet merge
requirements) — requires admin access on the repo. Use sparingly: it defeats the queue's one-at-a-time
staging-validation guarantee (see ADR-030's Rationale section, linked above).

Motivating incident(s): [PR #879](https://github.com/merickvaughn/lifting-logbook/pull/879),
[#880](https://github.com/merickvaughn/lifting-logbook/issues/880).

## Mobile-only merge-queue entries skip Playwright, the DB tests and staging (the fast lane)

**What happens:** a merge-queue entry whose every changed file is in `apps/mobile/` or
`packages/design-tokens/` (except each one's `package.json` and `apps/mobile/patches/`), `docs/`,
`sessions/`, `.claude/` or a root `*.md` file takes the fast lane
([#3548](https://github.com/merickvaughn/lifting-logbook/issues/3548),
[ADR-030](../../docs/adr/ADR-030-github-merge-queue-adoption.md) 2027-01-01 amendment). Its
`Playwright E2E`, `DB Integration Tests` and `Staging Integration Tests` checks show **Skipped**,
which counts as passing, and the entry takes about as long as `Lint & Test` (9 to 13 minutes, not 25
to 30). `Lint & Test` always runs. A `packages/view-models` change never takes the fast lane, since
`apps/web` imports it. Pull-request runs are unaffected. The change is every PR in the merge group not
yet on `main`, so a group with any web or API change runs everything.

**Which lane did an entry take?** Open the entry's `CI` run and read the `Merge queue lane` job: it
prints `fast_lane=true` or `fast_lane=false` with the reason, and for a full run up to 20 of the files
that forced it. A fast-lane run also shows a `Merge queue fast lane` notice on the run page, and the
`Staging` run's Preflight shows it too, from the same classifier step. The classifier is
[`scripts/merge-queue-lane.mjs`](../../scripts/merge-queue-lane.mjs); run it locally with
`node --test scripts/merge-queue-lane.test.mjs`.

**Turning it off:** set the repository variable `MERGE_QUEUE_FAST_LANE` to `off`; any value but `on` counts (Settings →
Secrets and variables → Actions → Variables, or
`gh variable set MERGE_QUEUE_FAST_LANE --body off --repo merickvaughn/lifting-logbook`). Every entry
built after that runs everything, with no PR needed; delete the variable to turn the lane back on.
There is no per-PR switch: a mobile-only PR that should be tested on staging before merge needs the
variable set while it's in the queue.

**It fails safe.** Any error in the classifier, an empty diff, or a failed `Merge queue lane` job
runs everything, and the lane job stays green. A broken classifier shows as a
`Merge queue lane broken` warning on the run page, naming the reason. That warning is a fault to
fix: until it is, every entry takes the full 25 to 30 minutes.

**What still checks a fast-lane merge on staging:** `deploy.yml` deploys every push to `main` to
staging and runs its smoke test before `deploy-production`, so a staging fault a fast-lane entry
didn't catch shows up there, before production.

## `autoMergeRequest: null` during a merge-queue hand-off is expected — not a third "silently cleared" bug

**Pattern:** Watching `gh pr view <N> --json autoMergeRequest` while a PR progresses through the
flow described in "Merge enqueues instead of landing" above can catch `autoMergeRequest` transition
from a populated object to `null`, with `mergeStateStatus` reading `UNSTABLE` at that instant — even
though no force-push happened and `gh pr checks <N>` shows every check `pass` (i.e. neither
"silently cleared" Pattern below applies). This is the PR completing its hand-off from "auto-merge
armed, waiting on the PR's own required checks" into "now being processed by the merge queue
itself," which re-validates against its own temporary merge commit — that hand-off appears to also
clear the standalone `autoMergeRequest` field, since the intent has been converted into an actual
queue entry.

**Diagnosis:** Run the `mergeQueue` GraphQL query from "Checking queue status" above *before*
assuming either "silently cleared" Pattern below applies. If the PR appears in `entries` (`state:
AWAITING_CHECKS` or later), the hand-off succeeded and `autoMergeRequest: null` is expected — no
action needed. Only work through the two sections below if the PR is genuinely absent from the
queue.

**Fix:** None. Do not re-run `gh pr merge --squash` to "re-arm" a `null` you haven't confirmed is a
real drop — it redundantly resets `enabledAt`/`enabledBy` for no reason, since the PR merges
normally once the queue processes it.

Motivating incident: [PR #939](https://github.com/merickvaughn/lifting-logbook/pull/939) (issue
[#936](https://github.com/merickvaughn/lifting-logbook/issues/936)), 2026-08-23 — observed live
while that very PR was merging; see
[#942](https://github.com/merickvaughn/lifting-logbook/issues/942) for the full diagnostic trace.

## Auto-merge silently cleared — a non-required check's cancelled run

**Pattern:** `.github/workflows/review-gate.yml` triggers on `issue_comment` (needed because the
`/review` marker is posted as a PR *comment*, not a push) with `concurrency: cancel-in-progress: true`.
Posting a second `/review` comment — the "re-run /review to refresh a stale marker" pattern documented
above under "Merge enqueues instead of landing" — cancels any in-flight run of that same workflow. The
cancelled run's job id was `review-gate` (lowercase/hyphenated; the job has no `name:` override, so
GitHub's automatic Check-Run entry displayed literally as `review-gate`) — a *different*,
**non-required** check from the `Review Gate` (capitalized, space) **commit status** branch protection
actually requires. The latter is posted separately via the raw Commit Status API (`-f context=Review
Gate`, hardcoded in the workflow's script step), completely decoupled from the job id —
[ADR-031](../../docs/adr/ADR-031-mandatory-review-gate.md) states the design intent directly: "Branch
protection's required-check matching is API-agnostic — it matches on context/check name, not which API
reported it" ([GitHub Docs — Troubleshooting required status
checks](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/defining-the-mergeability-of-pull-requests/troubleshooting-required-status-checks)
confirms checks and commit statuses share the same name-based matching). Confirmed live:
`required_status_checks.contexts` lists only the capitalized `Review Gate` context, never `review-gate`.
Despite being non-required, the cancelled job's "fail" conclusion was enough for GitHub to silently drop
a standing `gh pr merge --squash` auto-merge request — observed/reproduced behavior, not something
GitHub's own auto-merge docs document either way (checked live).

**Symptom:** `gh pr view <N> --json autoMergeRequest` reads back `null` — with no error surfaced
anywhere — even though every *required* check has gone green, and `mergeStateStatus` reads `UNSTABLE`.
`gh pr checks <N>` shows the near-identical pair side by side with nothing but case and hyphenation to
tell them apart, e.g. (real output from PR #905):
```
review-gate	fail	55s
Review Gate	pass	0	Clean /review, no findings
```

**Diagnosis:** Confirm every *required* context is actually green, ignoring any non-required
lookalike:
```bash
gh api repos/merickvaughn/lifting-logbook/branches/main/protection/required_status_checks --jq .contexts
gh pr checks <N>
```
If every listed required context passes despite `autoMergeRequest: null`, the auto-merge request was
cleared by a non-required check's stale cancelled run, not a real blocker.

**Fix:** Re-issue the merge once required checks are confirmed green — it immediately re-queues with
no data loss:
```bash
gh pr merge <N> --squash
# "already queued to merge"
```

As of [#906](https://github.com/merickvaughn/lifting-logbook/issues/906), `review-gate.yml`'s job id
was renamed `review-gate` → `evaluate-review-marker` specifically to remove the visual collision in
`gh pr checks` output. The underlying mechanism — a non-required check's cancelled run clearing a
standing auto-merge request — is a GitHub-level behavior, not specific to this job, and can recur with
any workflow using `cancel-in-progress: true`; the fix above remains the durable remediation regardless
of job naming.

Motivating incident: [issue #906](https://github.com/merickvaughn/lifting-logbook/issues/906), found
while merging [PR #905](https://github.com/merickvaughn/lifting-logbook/pull/905) (2026-08-18).

## Auto-merge silently cleared — a force-push to the armed branch

**Pattern:** `gh pr merge <N> --squash` against this repo's merge-queue-protected `main` either
enqueues the PR immediately or arms `autoMergeRequest` so GitHub enqueues it once required checks
go green (see "Merge enqueues instead of landing" above). A **force-push** to that branch after the
request is armed — most commonly a `git rebase origin/main` + `git push --force-with-lease` while
the PR is still waiting on checks or a queue slot, needed because a sibling PR merged ahead of it
(a real scenario under this repo's concurrent-session throughput on shared files, not an edge case)
— silently clears the armed request, with no error or warning anywhere. Root cause (inferred, not
confirmed against GitHub's own docs): `autoMergeRequest` is presumably tied to the commit SHA it was
armed against, and a force-push changes `HEAD`'s SHA without GitHub carrying the auto-merge intent
forward to the new one.

**Symptom:** `gh pr view <N> --json autoMergeRequest` returns `null` after a rebase + force-push,
even though the identical query returned a populated object immediately after the earlier
`gh pr merge --squash` call that armed it.

**Fix:** After any force-push to a branch with a previously-armed `autoMergeRequest`, check and
re-arm — never assume a prior arming survives a subsequent rebase + force-push:
```bash
gh pr view <N> --json autoMergeRequest --jq .autoMergeRequest   # null means it was cleared
gh pr merge <N> --squash                                        # re-arms (or re-enqueues) it
```
This matters most for a PR that needs a rebase while it's actively waiting in the queue — check
`autoMergeRequest` again after every such force-push, not just once after the first `--squash` call.

Motivating incident: [PR #919](https://github.com/merickvaughn/lifting-logbook/pull/919) (issue
[#917](https://github.com/merickvaughn/lifting-logbook/issues/917)), 2026-08-21 — needed two rounds
of `git rebase origin/main` while queued behind sibling PRs merging ahead of it; the second rebase +
force-push cleared the arming unnoticed until `autoMergeRequest` was checked again and found `null`.
