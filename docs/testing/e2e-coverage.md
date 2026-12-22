# E2E Test Coverage

This document maps every critical user flow to its test coverage across the API layer (in-memory adapter and DB/Prisma adapter) and the frontend layer. Updated whenever new test files are added.

## Critical User Flows

| Flow | API (in-mem) | API (DB) | Frontend | Use case |
|---|---|---|---|---|
| Log a workout (lift records) | ✅ | ✅ | ✅ | [use-case-1](../spec/use-cases.md#use-case-1) |
| Onboarding — initialize first macrocycle | ❌ | ✅ | ✅ | [use-case-8](../spec/use-cases.md#use-case-8) |
| Advance a macrocycle | ✅ | ✅ | ✅ | [use-case-9](../spec/use-cases.md#use-case-9) |
| Recalculate training maxes | ✅ | ✅ | ❌ | [use-case-6](../spec/use-cases.md#use-case-6) |
| Reschedule a workout | ✅ | ✅ | ✅ | [use-case-3](../spec/use-cases.md#use-case-3) |
| Manage lifts (overrides) | ✅ | ✅ | ❌ | [use-case-2](../spec/use-cases.md#use-case-2) |
| Training max history / mark PR | ✅ | ✅ | ✅ | [use-case-7](../spec/use-cases.md#use-case-7), [use-case-5](../spec/use-cases.md#use-case-5) |
| Strength goals | ✅ | ✅ | ✅ | [use-case-11](../spec/use-cases.md#use-case-11) |
| Import lift records (CSV) | ❌ | ✅ | ❌ | [use-case-12](../spec/use-cases.md#use-case-12) |
| Body weight logging | ✅ | ✅† | ❌ | [use-case-13](../spec/use-cases.md#use-case-13) |
| History page — lift records + TM history together | ✅ each | ✅ | ✅ | [use-case-15](../spec/use-cases.md#use-case-15) |
| User settings (`GET`/`PATCH /users/me/settings`) | ✅ | ✅ | ❌ | [use-case-16](../spec/use-cases.md#use-case-16) |
| Custom programs (`GET`/`POST /programs/custom`) | ✅‡ | ✅ | ✅ | [use-case-18](../spec/use-cases.md#use-case-18) |
| Switch program (`POST /programs/:p/switch`) | ✅ | ✅ | ✅ | [use-case-19](../spec/use-cases.md#use-case-19) |
| Set up a missing training max (Settings, Finish workout, import result) | ✅ | ✅ | ✅ | [use-case-17](../spec/use-cases.md#use-case-17) |

**†** Body weight has no Prisma adapter. `BODY_WEIGHT_REPOSITORY` is always wired to `InMemoryBodyWeightRepository` — even when `DATABASE_URL` is set. The DB-spec test exercises the HTTP contract but cannot make DB-level persistence assertions.

The Use case column names the [use case](../spec/use-cases.md) each flow tests. "Training max history / mark PR" names two because the same page serves two jobs: reviewing history and marking a PR (J3), and editing maxes (J2).

**‡** Custom programs have an in-memory adapter since #1667 (`docs/domain-model.md` D17), so the in-memory spec covers create, read, update and delete, an unknown id's 404 and a too-short length's 400, and that a created program's spec can be read and switched to. It doesn't cover the check that a change keeps the current macrocycle's logged workouts, which only the Prisma adapter makes. User settings and switch program got their in-memory coverage in #1029/#1030.

## Test Files

| File | What it covers |
|---|---|
| `apps/api/src/testing/programs-contract.ts` | The programs contract: the programs HTTP cases, written once and run by the two programs specs below, one per backend (issue #1668). It reads stored state back through the backend's repositories, so each case holds for both. |
| `apps/api/src/programs/programs.e2e.spec.ts` | Runs the programs contract against the in-memory adapters. Runs on every `npm test`. |
| `apps/api/src/user-settings/user-settings.e2e.spec.ts` | `GET`/`PATCH /users/me/settings` via in-memory adapters (issue #1029). Runs on every `npm test`. |
| `apps/api/src/custom-programs/custom-programs.e2e.spec.ts` | `/programs/custom` routes with no database: empty list, 404 on `GET :id`, 503 on writes (issue #1479). Runs on every `npm test`. |
| `apps/api/src/programs/programs.db.e2e.spec.ts` | Runs the programs contract against the Prisma adapters, then the cases that apply to Postgres alone (CSV import columns, body weight, custom programs and lifts, stored-row ordering), each with a comment saying why. Postgres is auto-provisioned by Jest globalSetup (Testcontainers locally; service container in CI). HTTP requests run through the restricted `lifting_app` role (RLS-enforced) by default; direct DB seeding/cleanup and cross-user fixture setup use the owner/superuser connection via `LIFTING_TC_OWNER_DATABASE_URL`. Runs on every `npm test -w @lifting-logbook/api` when Docker is available. |
| `apps/api/src/testing/program-completion.ts` | Helpers for logging a whole workout or program through the API at its planned weights and reps, with groups and staged last sets (issue #1825). Used by the three completion specs below. |
| `apps/api/src/programs/grouped-program-completion.e2e.spec.ts` | Completes one workout, then a whole program, of each grouping type: a superset (the built-in 10×10), a circuit, a complex, a drop set and a rest-pause set (issue #1825). Checks each set saves with its group or stages and the maxes move by the program's rules. In-memory only: each program logs hundreds of sets, which the contract's Postgres run would make slow, and the grouped sets' storage is covered on Postgres by `grouped-sets.db.e2e.spec.ts`. Runs on every `npm test`. |
| `apps/api/src/programs/boring-but-big-completion.e2e.spec.ts` | Completes all 12 weeks of the built-in 5/3/1 Boring But Big (issue #1825): each main lift rises once per cycle, and the 5×10 slots, the assistance and the deload weeks move no max. In-memory only, for the same reason. Runs on every `npm test`. |
| `apps/api/src/programs/grouped-sets.db.e2e.spec.ts` | Logs a custom program day with a superset, a drop set and a rest-pause set as `lifting_app`, then reads each set back with its group and stages, from the workout and from the stored rows (issue #1825). Postgres only: the stored-row read uses the owner connection. |
| `apps/api/src/testing/workout-journey-contract.ts` | The workout journey through the API, written once for both backends (issue #2119): start a program, weigh in, add a custom lift, a complex and a saved group to the workout, log sets including a bodyweight lift, edit and delete a set, then check History, the weekly counts and the next macrocycle's maxes, including that a later weigh-in doesn't change a bodyweight lift's progression. Built on `programClient` from `program-completion.ts`. |
| `apps/api/src/programs/workout-journey.e2e.spec.ts` | Runs the workout journey against the in-memory adapters. Runs on every `npm test`. |
| `apps/api/src/programs/workout-journey.db.e2e.spec.ts` | Runs the workout journey against Postgres as `lifting_app`, cleaning up its `db-e2e-workout-journey-` users with the owner connection. Runs when Docker is available. |
| `apps/api/src/programs/macrocycle-runbook-forced-rls.db.e2e.spec.ts` | Runs the `macrocycle_runbook_*` functions as a role that owns the tables through membership but isn't superuser or `BYPASSRLS`, as the production migrator is, so `FORCE ROW LEVEL SECURITY` binds it (issue #1237). Asserts each function moves or reports the rows and leaves FORCE on. Runs in a database of its own; see below. |
| `apps/api/src/adapters/prisma/rls.db.e2e.spec.ts` | Row-Level Security enforcement and request-wiring tests (issues #511, #644). Connects as `lifting_app` for policy-enforcement assertions and full-app-boot HTTP tests; uses the owner connection only for cross-user seeding/cleanup and RLS-independent metadata checks against `pg_policy`/`pg_roles`. |
| `apps/api/src/observability/otel.e2e.spec.ts` | OTel + nestjs-pino trace correlation smoke test. |

## Frontend E2E Tests

Playwright smoke tests live in `apps/web/e2e/smoke.spec.ts`. They run against a lightweight
mock API server (`apps/web/e2e/mock-api.mjs`) that Playwright starts alongside the Next.js dev
server. No real database or running API is required.

`apps/web/e2e/workout-journey.spec.ts` (issue #2119) runs one workout from a weigh-in to History,
under `/__reset?withJourney=true&withComplex=true`, and checks what each page hands the next: the
weigh-in reaches the logger's added load and the strength goal, sets reach History, and a later
weigh-in moves the next workout and the goal but not the sets already logged. The narrow specs
cover each page; this one covers the hand-offs between them.

`apps/web/e2e/macrocycle-changes.spec.ts` (issue #2239) changes a macrocycle in progress through its
pages and reads the result back: rescheduling a workout, ending the macrocycle early, changing a
custom program's length, and switching program.

**Architecture note:** Next.js server components make API calls server-side, so `page.route()`
cannot intercept them. The mock server handles both server-side (Next.js → API) and browser-side
(`client-api.ts` → API) fetch calls by listening on the same port (3004) that both consumers target.

### Running locally

```bash
# Install browsers once
npx playwright install chromium --with-deps

# Run tests (starts mock API + Next.js dev server automatically)
npm run test:e2e -w @lifting-logbook/web

# Headed mode for debugging
npx playwright test --headed --project=chromium
```

### CI

The `e2e` job in `.github/workflows/ci.yml` runs after `lint-and-test` passes. Failures upload an
HTML report as a GitHub Actions artifact (`playwright-report`).

Tracking issue: [#259](https://github.com/merickvaughn/lifting-logbook/issues/259)

## Pages and the API Endpoints They Call

| Page | Endpoints |
|---|---|
| `/history` | `GET /programs/:p/lift-records`, `GET /programs/:p/training-maxes/history` |
| `/onboarding` (final step only) | `POST /programs/:p/macrocycles/initialize` |
| `/onboarding` (equipment step), `/settings/equipment` | `GET /equipment`, `PUT /equipment` |
| `/programs` | `GET /users/me/settings`, `GET /programs/custom` |
| Programs — switch | `POST /programs/:p/switch` |
| `/settings/training-maxes` | `GET /programs/:p/training-maxes`, `PATCH /programs/:p/training-maxes`, `GET /programs/:p/training-maxes/history`, `GET /programs/:p/training-maxes/missing`, `PUT`/`DELETE /programs/:p/training-maxes/missing/:liftId/dismissal` |
| Workout logger — Finish workout | `GET /programs/:p/training-maxes/missing?lifts=…`, `PATCH /programs/:p/training-maxes`, `PUT`/`DELETE /programs/:p/training-maxes/missing/:liftId/dismissal` |
| `/import` — lift-records result | `POST /programs/:p/import?mode=commit` (its `lifts`), `GET /programs/:p/training-maxes/missing?lifts=…`, `PATCH /programs/:p/training-maxes`, `PUT /programs/:p/training-maxes/missing/:liftId/dismissal` |
| `/settings/strength-goals` | `GET /programs/:p/strength-goals`, `PUT /programs/:p/strength-goals/:lift`, `DELETE /programs/:p/strength-goals/:lift` |

## Running the Tests

```bash
# Full suite (in-memory + DB). With Docker running, Jest globalSetup spins up
# a Postgres testcontainer automatically and runs migrations before tests:
npm test -w @lifting-logbook/api

# DB suite only:
npm run test:db -w @lifting-logbook/api

# CI passthrough: when DATABASE_URL is already set (e.g. the GitHub Actions
# postgres service container), globalSetup uses it directly and skips
# container startup. Run migrations yourself in this case before invoking jest.
```

## DB E2E connection defaults (issue #646)

Every DB E2E suite connects as the restricted **`lifting_app`** role by default — the same
non-superuser role the production application uses at runtime, with Row-Level Security fully
enforced (`FORCE ROW LEVEL SECURITY` on every userId-scoped table, per the `enable_rls`
migration). `jest.global-setup.js` provisions this role's password once and exposes it as
`LIFTING_TC_DATABASE_URL`.

A distinct, explicit opt-in, **`LIFTING_TC_OWNER_DATABASE_URL`**, exposes the superuser/owner
connection for suites that genuinely need to bypass RLS: seeding or cleaning up fixtures across
many synthetic users, or DB-layer assertions on RLS metadata itself that must run
role-independently.

**Rule of thumb:** if a test's Prisma calls stand in for what an authenticated HTTP request would
do, use the restricted sentinel — or better, let the app under test boot against the ambient
`DATABASE_URL`, which is already the restricted role. If a test needs to act as an omniscient
harness across multiple users' data, use the owner sentinel explicitly via
`datasources.db.url`. Never construct a Prisma client from ambient env when the intent is to
bypass RLS — ambient env now resolves to the restricted role by default.

This flips the pre-#646 default, under which every DB E2E suite connected as the superuser
bootstrap role and structurally could not detect a broken or missing RLS policy. That's exactly
how issue [#644](https://github.com/merickvaughn/lifting-logbook/issues/644) shipped and stayed live
for 3+ weeks: `RlsInterceptor` silently never set the `app.current_user_id` GUC, and no suite
besides `rls.db.e2e.spec.ts` ran with RLS actually capable of rejecting anything.

## Each Jest worker has its own database

Jest runs the DB E2E suites in parallel workers on one Postgres server. `jest.global-setup.js`
clones the migrated database once per worker (`<name>_<hash>_w1`, `<name>_<hash>_w2`, …), and
`jest.env.setup.js` points each worker's `LIFTING_TC_*` URLs at its own copy
([`jest.worker-db.js`](../../apps/api/jest.worker-db.js)). Suites in one worker run one at a
time, so no two suites share a database while they run.

`<hash>` is the first 8 hex characters of a SHA-256 of the checkout's `apps/api` path, so two
worktrees pointed at the same `DATABASE_URL` (the `docker-compose.test.yml` Postgres) never drop
each other's databases ([#1671](https://github.com/merickvaughn/lifting-logbook/issues/1671)).
Setup drops and recreates only its own checkout's names. On a server it didn't start,
`jest.global-teardown.js` drops them after the run. A run that crashes before teardown leaves
them until the next run in that checkout; to clear every leftover clone on the compose server
when no run is in progress:

```bash
docker-compose -f docker-compose.test.yml exec -T db psql -U lifting -d postgres -Atc \
  "SELECT format('DROP DATABASE %I WITH (FORCE);', datname) FROM pg_database WHERE datname ~ '^lifting_test_[0-9a-f]{8}_w[0-9]+$'" \
  | docker-compose -f docker-compose.test.yml exec -T db psql -U lifting -d postgres
```

Before [#1510](https://github.com/merickvaughn/lifting-logbook/issues/1510) every worker used the
same database. A migration test's `ALTER TABLE` in a rolled-back transaction then deadlocked
another worker's read of the same tables, and Postgres cancelled the read with a 500 after its
1-second `deadlock_timeout`. A database-wide `REVOKE` in the snapshots suite once failed an
overwrite's backup in another worker with a 503
([#1408](https://github.com/merickvaughn/lifting-logbook/issues/1408)).

Two things are still shared. Suites in the same worker run in turn on one database, so a test that
changes something for every user should undo it: refuse a write for the test's own user with a
`BEFORE INSERT` trigger, created with `OR REPLACE` and dropped in `finally` (the "can't be saved"
tests in `import-overwrite.db.e2e.spec.ts` and `snapshots.db.e2e.spec.ts`), and make schema
changes in a transaction the test rolls back. Roles are server-wide, so a `CREATE ROLE` or
`ALTER ROLE` reaches every worker: create a probe role inside a transaction that rolls back, as
the migration tests do.

A suite that can't roll back, because the functions it tests commit their own `ALTER TABLE`s,
takes a database of its own instead. `macrocycle-runbook-forced-rls.db.e2e.spec.ts` clones
`<worker database>_forced_rls` from the migrated template, which `jest.env.setup.js` exposes as
`LIFTING_TC_TEMPLATE_DATABASE_URL`, and creates its role as `<that name>_migrator`, so neither
collides with another worker or checkout. It drops both in `afterAll`, and drops any left by a
crashed run before it starts. The cleanup query above doesn't match these names; drop them by
hand if a run crashed and the checkout is gone ([#1237](https://github.com/merickvaughn/lifting-logbook/issues/1237)).

## Running locally when Docker is unavailable

The default behavior is **hard-fail with an actionable message** when Docker is
unreachable. globalSetup catches the underlying Testcontainers/daemon error and
re-throws a multi-line message that names the root cause and lists three recovery
options. This is intentional: a silent skip would let DB-touching changes ship
without local verification, with CI as the only gate.

When Docker answers but an image is missing and its pull fails (Docker's "No such image",
a Docker Hub rate limit), the message says so instead and suggests
`node apps/api/scripts/pull-testcontainers-images.js`, which pulls the Postgres and Ryuk
images through the `mirror.gcr.io` cache, then from Docker Hub up to three times. CI's
Lint & Test job runs that script before the tests ([#2571](https://github.com/merickvaughn/lifting-logbook/issues/2571)).

When Docker creates the container but it is gone before Testcontainers finishes starting it
(`404 no such container` with a container id, as when another run on the machine removes it),
globalSetup starts a new one, up to three attempts 5 s apart. If every attempt vanishes, the
message says the container kept disappearing, not that Docker is unreachable
([#2680](https://github.com/merickvaughn/lifting-logbook/issues/2680)).

The three recovery options the error names:

1. **Fix Docker Desktop.** On Windows, the most common cause is an unregistered
   `docker-desktop` WSL distro — see [issue #394](https://github.com/merickvaughn/lifting-logbook/issues/394)
   for the factory-reset procedure.
2. **Use `docker-compose.test.yml`.** Spin up the compose Postgres on 5433 and
   set `DATABASE_URL` so globalSetup takes the CI passthrough branch:
   ```bash
   docker-compose -f docker-compose.test.yml up -d --wait
   DATABASE_URL=postgresql://lifting:lifting@localhost:5433/lifting_test \
     npx prisma migrate deploy --schema=apps/api/prisma/schema.prisma
   DATABASE_URL=postgresql://lifting:lifting@localhost:5433/lifting_test \
     npm test -w @lifting-logbook/api
   ```
3. **Explicit skip via `LIFTING_SKIP_DB_E2E=1`.** Only valid when the diff
   under test touches no DB code (no changes under `apps/api/prisma/`, no
   repository changes, no schema changes). When set, globalSetup logs a warning
   and returns; the DB E2E spec's `describeOrSkip` then leaves its blocks
   pending so non-DB tests still run:
   ```bash
   LIFTING_SKIP_DB_E2E=1 npm test -w @lifting-logbook/api
   # or through turbo, which passes it on because turbo.json's test task lists it in env (#1167):
   LIFTING_SKIP_DB_E2E=1 npx turbo run test --filter=@lifting-logbook/api
   ```
   Cite issue #394 in the PR body when this escape hatch is used.
