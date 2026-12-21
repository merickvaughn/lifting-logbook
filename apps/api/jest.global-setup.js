// Jest globalSetup — provisions a Postgres instance for the DB E2E suite.
//
// Three paths:
//   1. CI (or any env that already exports DATABASE_URL): passthrough — re-expose
//      the existing URL via LIFTING_TC_DATABASE_URL so the spec can pick it up
//      without bypassing the env-isolation Proxy in jest.env.setup.js.
//   2. Explicit local opt-out (LIFTING_SKIP_DB_E2E=1): skip provisioning entirely;
//      the DB E2E spec's describeOrSkip will leave its blocks pending. Contract:
//      this escape hatch is only valid when the diff under test touches no DB
//      code (prisma schema, migrations, repositories). See issue #394.
//   3. Local: start an ephemeral postgres:16-alpine container via Testcontainers
//      (matches CI image), run `prisma migrate deploy` against it, and stash the
//      container handle on globalThis for teardown. Two distinct failure
//      messages so the headline matches reality (see Error Message Diligence
//      in global CLAUDE.md): `container.start()` failures throw
//      buildDockerUnavailableMessage (daemon unreachable), or
//      buildImagePullFailedMessage when an image is missing and its pull failed (#2571),
//      or buildContainerVanishedMessage when the container kept disappearing mid-start
//      (404 no such container, retried first; #2680);
//      `prisma migrate deploy` failures throw buildMigrationFailedMessage
//      (schema drift, SQL error, timeout — Docker is fine). A failure that is
//      only P1001 (can't reach the database) is retried, and after the last
//      attempt throws buildDatabaseUnreachableMessage instead (#2531).
//
// In paths 1 and 3, once the database is confirmed migrated (so the `lifting_app`
// role from the enable_rls migration exists), this file also provisions that
// role's login password and exposes TWO connection strings (issue #646):
//   - LIFTING_TC_DATABASE_URL: the restricted `lifting_app` role. This is the
//     DEFAULT every DB E2E spec should use — it's the same non-superuser role
//     the production app runs as, so Row-Level Security is actually enforced.
//     Postgres superusers bypass RLS entirely regardless of policy correctness,
//     which is exactly how issue #644 (RlsInterceptor silently never setting the
//     RLS GUC) went undetected for 3+ weeks — every DB E2E suite ran as superuser.
//   - LIFTING_TC_OWNER_DATABASE_URL: the bootstrap superuser/owner connection,
//     kept available as an explicit, named opt-in for suites that genuinely need
//     to bypass RLS (seeding/cleanup across many synthetic users, or asserting on
//     RLS metadata itself). Only read this sentinel with a comment explaining why
//     the suite needs to bypass RLS.
// buildRoleProvisioningFailedMessage covers failures in that provisioning step —
// by that point Docker and migrations are both known-good, so the failure is
// specific to the ALTER ROLE statement itself.
//
// In paths 1 and 3 it then clones the migrated database once per Jest worker, and
// jest.env.setup.js points each worker's two connection strings at its own copy, so no
// two suites share a database (#1510, jest.worker-db.js).
//
// In paths 1 and 3 the spec reads LIFTING_TC_DATABASE_URL / LIFTING_TC_OWNER_DATABASE_URL
// (not DATABASE_URL) because jest.env.setup.js force-blanks DATABASE_URL in every
// worker to keep the in-memory e2e suite wiring InMemoryRepositoryFactory. The DB
// E2E spec restores DATABASE_URL from one of the two sentinels inside its own
// beforeAll; jest.env.setup.js allows exactly those two specific writes through
// its Proxy.

const path = require('path');
const { execSync } = require('child_process');
const { createWorkerDatabases } = require('./jest.worker-db');

// Pinned to a digest so local and CI runs are byte-identical. Keep this in sync
// with .github/workflows/ci.yml's postgres service image. To update: pull the
// latest postgres:16-alpine, capture its digest, and update both call sites.
const POSTGRES_IMAGE = 'postgres:16-alpine@sha256:16bc17c64a573ef34162af9298258d1aec548232985b33ed7b1eac33ba35c229';
const MIGRATION_TIMEOUT_MS = 120_000;

// The restricted runtime role created (passwordless) by the enable_rls migration.
// Test-only password — never used outside an ephemeral Testcontainers instance or
// CI's throwaway service container.
const APP_ROLE = 'lifting_app';
const APP_ROLE_PASSWORD = 'lifting_app';

// Keep recovery copy in sync with docs/testing/e2e-coverage.md ("Running locally
// when Docker is unavailable") and the CLAUDE.md Testing prerequisites bullet.
// If you edit option text here, update both docs in the same PR.
function buildDockerUnavailableMessage(underlying) {
  return [
    '[jest.global-setup] Cannot start Postgres via Testcontainers — Docker appears unreachable.',
    '',
    'Recovery options:',
    '  1. Fix Docker Desktop (see issue #394 for the WSL distro reset procedure).',
    '  2. Set DATABASE_URL=postgresql://lifting:lifting@localhost:5433/lifting_test',
    '     after `docker-compose -f docker-compose.test.yml up -d`.',
    '  3. If your change does NOT touch apps/api/prisma or any DB repository,',
    '     set LIFTING_SKIP_DB_E2E=1 to skip the DB suite for this run, e.g.',
    '     `LIFTING_SKIP_DB_E2E=1 npm test -w @lifting-logbook/api`.',
    '',
    `Underlying error: ${underlying && underlying.message ? underlying.message : String(underlying)}`,
  ].join('\n');
}

// Distinct from buildDockerUnavailableMessage: Docker answered, but an image the setup starts
// wasn't local and pulling it failed (#2571; on CI, a Docker Hub failure left Testcontainers'
// Ryuk image missing). Docker Desktop advice would misdirect here.
function buildImagePullFailedMessage(underlying) {
  return [
    '[jest.global-setup] Cannot start Postgres via Testcontainers — an image it needs could not be pulled.',
    '',
    `Docker is running, but it didn't have ${POSTGRES_IMAGE} or Testcontainers' Ryuk image (testcontainers/ryuk), and pulling it failed.`,
    '',
    'Likely causes:',
    '  1. Docker Hub was briefly unavailable or rate-limited; run the tests again.',
    '  2. No access to Docker Hub from this machine. Pull both images, trying the mirror.gcr.io',
    '     cache first: `node apps/api/scripts/pull-testcontainers-images.js`.',
    '  3. If your change does NOT touch apps/api/prisma or any DB repository,',
    '     set LIFTING_SKIP_DB_E2E=1 to skip the DB suite for this run (see issue #394).',
    '',
    `Underlying error: ${underlying && underlying.message ? underlying.message : String(underlying)}`,
  ].join('\n');
}

// Distinct from buildDockerUnavailableMessage: Docker answered and created the container, then the
// container was gone before Testcontainers finished starting it (#2680), every attempt.
function buildContainerVanishedMessage(underlying, attempts) {
  return [
    `[jest.global-setup] Cannot start Postgres via Testcontainers — the container Docker created was gone before it finished starting, on all ${attempts} attempts.`,
    '',
    'Docker is running: it created the container, then answered 404 "no such container" for it.',
    '',
    'Likely causes:',
    '  1. Another test run on this machine removed it, for example its Ryuk reaper or a cleanup; run the tests again.',
    '  2. Docker Desktop restarted or was stopped during the run (check `docker ps -a`).',
    '  3. If it keeps happening and your change does NOT touch apps/api/prisma or any DB',
    '     repository, set LIFTING_SKIP_DB_E2E=1 for this run (see issue #394).',
    '',
    `Underlying error: ${underlying && underlying.message ? underlying.message : String(underlying)}`,
  ].join('\n');
}

// Docker's and Docker Hub's wording when an image is missing or its pull failed.
const IMAGE_PULL_FAILURE = /no such image|pull access denied|manifest unknown|toomanyrequests|error pulling image/i;
// Docker's 404 for a container id it no longer has. A missing image is also reported as HTTP 404
// "no such container - No such image: …", so this needs the container id after the colon.
const CONTAINER_VANISHED = /no such container: [0-9a-f]{6,}/i;

function errorText(err) {
  return err && err.message ? err.message : String(err);
}

function isContainerVanished(err) {
  const text = errorText(err);
  return CONTAINER_VANISHED.test(text) && !IMAGE_PULL_FAILURE.test(text);
}

function containerStartFailedMessage(err, attempts = 1) {
  if (IMAGE_PULL_FAILURE.test(errorText(err))) return buildImagePullFailedMessage(err);
  if (isContainerVanished(err)) return buildContainerVanishedMessage(err, attempts);
  return buildDockerUnavailableMessage(err);
}

// A container can be removed by something else on a shared Docker Desktop while it starts (#2680),
// so that 404 alone earns another attempt with a new container. Same bound as the P1001 retry below.
const START_ATTEMPTS = 3;
const START_RETRY_DELAY_MS = 5_000;

// Runs `start` (one attempt, which resolves to the started container) until it succeeds, retrying
// only a vanished container. Any other failure throws containerStartFailedMessage at once.
async function startContainer(start, options = {}) {
  const attempts = options.attempts ?? START_ATTEMPTS;
  const delayMs = options.delayMs ?? START_RETRY_DELAY_MS;
  const sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await start();
    } catch (err) {
      if (!isContainerVanished(err) || attempt >= attempts) {
        throw new Error(containerStartFailedMessage(err, attempt));
      }
      console.warn(
        `[jest.global-setup] The Postgres container was gone before it finished starting (404 no such container); ` +
          `trying again in ${delayMs / 1000}s (attempt ${attempt + 1} of ${attempts}).`,
      );
      await sleep(delayMs);
    }
  }
}

// Distinct from buildDockerUnavailableMessage: by the time we hit this path,
// the container has already started successfully, so the failure is in
// `prisma migrate deploy` itself — schema drift, SQL error, Prisma version
// mismatch, or migration timeout — NOT Docker reachability. Reporting "Docker
// appears unreachable" here would misdirect the contributor (see global
// CLAUDE.md → Error Message Diligence; lifting-logbook PR #423 review).
function buildMigrationFailedMessage(underlying) {
  return [
    '[jest.global-setup] `prisma migrate deploy` failed against the started Testcontainers Postgres.',
    '',
    'Docker IS reachable — the container started cleanly. The failure is in the migration step itself.',
    '',
    'Likely causes:',
    '  1. Schema drift between apps/api/prisma/schema.prisma and the migrations/ history.',
    '  2. A SQL error in a new migration (run with DEBUG=prisma:* for the full trace).',
    '  3. Prisma CLI / engine version mismatch (rare; rerun `npm install` and retry).',
    '  4. Migration timeout (current limit: ' + (MIGRATION_TIMEOUT_MS / 1000) + 's — increase MIGRATION_TIMEOUT_MS if migrations have grown).',
    '',
    `Underlying error: ${underlying && underlying.message ? underlying.message : String(underlying)}`,
  ].join('\n');
}

// A container that has just started can refuse a connection for a moment (#2531, seen once
// locally on Windows), so a P1001 alone earns another attempt. Three attempts 5 s apart bound the
// extra wait at 10 s, the same few-seconds scale as the CI migrate retries (#2382, #2418).
const MIGRATE_ATTEMPTS = 3;
const MIGRATE_RETRY_DELAY_MS = 5_000;

// Distinct from buildMigrationFailedMessage: every attempt failed with P1001, so the migrations
// never ran and can't be the cause.
function buildDatabaseUnreachableMessage(underlying, attempts) {
  return [
    `[jest.global-setup] Could not reach the started Testcontainers Postgres: \`prisma migrate deploy\` failed with P1001 (can't reach database server) on all ${attempts} attempts.`,
    '',
    'The migrations never ran, so they are not the cause. Docker started the container, but nothing could connect to it.',
    '',
    'Likely causes:',
    '  1. The container stopped or restarted after it started (check `docker ps -a`).',
    '  2. Docker Desktop networking or the machine was under heavy load; run the tests again.',
    '  3. If it keeps happening and your change does NOT touch apps/api/prisma or any DB',
    '     repository, set LIFTING_SKIP_DB_E2E=1 for this run (see issue #394).',
    '',
    `Underlying error: ${underlying && underlying.message ? underlying.message : String(underlying)}`,
  ].join('\n');
}

// True when the failure is P1001 and no other Prisma error code. Prisma prints the code on
// stderr, which execSync puts on the error when stdio is piped.
function isDatabaseUnreachable(err) {
  const text = [err && err.stdout, err && err.stderr, err && err.message]
    .filter(Boolean)
    .map(String)
    .join('\n');
  const codes = new Set(text.match(/\bP\d{4}\b/g) || []);
  return codes.size === 1 && codes.has('P1001');
}

// Runs `run` (one migrate-deploy attempt, which throws on failure) until it succeeds, retrying only
// a lone P1001. Any other failure throws buildMigrationFailedMessage at once.
async function runMigrateDeploy(run, options = {}) {
  const attempts = options.attempts ?? MIGRATE_ATTEMPTS;
  const delayMs = options.delayMs ?? MIGRATE_RETRY_DELAY_MS;
  const sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  for (let attempt = 1; ; attempt += 1) {
    try {
      run();
      return;
    } catch (err) {
      if (!isDatabaseUnreachable(err)) throw new Error(buildMigrationFailedMessage(err));
      if (attempt >= attempts) throw new Error(buildDatabaseUnreachableMessage(err, attempts));
      console.warn(
        `[jest.global-setup] prisma migrate deploy could not reach the database (P1001); ` +
          `trying again in ${delayMs / 1000}s (attempt ${attempt + 1} of ${attempts}).`,
      );
      await sleep(delayMs);
    }
  }
}

// Distinct from the two messages above: by the time this fires, Docker is
// reachable AND migrations have already succeeded (this only runs after a
// successful CI passthrough or a successful local migrate-deploy), so the
// failure is specific to provisioning the lifting_app role's login password.
function buildRoleProvisioningFailedMessage(underlying) {
  return [
    '[jest.global-setup] Failed to provision the `lifting_app` role\'s login password.',
    '',
    'Docker is reachable and migrations succeeded — the failure is specific to this step.',
    '',
    'Likely causes:',
    '  1. The enable_rls migration (20260611000000_enable_rls) has not actually run,',
    '     so the `lifting_app` role does not exist yet — check the migration history.',
    '  2. The owner/superuser connection used here lacks privilege to ALTER ROLE —',
    '     should not happen against the bootstrap superuser Testcontainers/CI creates.',
    '  3. A network or auth issue reaching the database specific to this connection.',
    '',
    `Underlying error: ${underlying && underlying.message ? underlying.message : String(underlying)}`,
  ].join('\n');
}

// Clones ownerUrl with the lifting_app role's credentials substituted in — same
// host/port/database, only the role differs.
function appRoleUrl(ownerUrl) {
  const u = new URL(ownerUrl);
  u.username = APP_ROLE;
  u.password = APP_ROLE_PASSWORD;
  return u.toString();
}

// Bounds the ALTER ROLE call the same way MIGRATION_TIMEOUT_MS bounds the migrate-deploy
// step above: without this, a connectivity loss in the (narrow) window between a successful
// migration and this step would hang globalSetup indefinitely instead of failing fast with
// buildRoleProvisioningFailedMessage. Does not abort the underlying query directly (Prisma has
// no query-cancellation API) — the subsequent $disconnect() in provisionAppRolePassword's
// `finally` forces the connection closed, which is sufficient to unblock the process.
const ROLE_PROVISIONING_TIMEOUT_MS = 15_000;

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms),
    ),
  ]);
}

// Sets a known login password on the lifting_app role (created passwordless by the
// enable_rls migration) using the owner/superuser connection, which alone has
// privilege to ALTER ROLE. Idempotent — safe to call on every run.
async function provisionAppRolePassword(ownerUrl) {
  const { PrismaClient } = require('@prisma/client');
  const owner = new PrismaClient({ datasources: { db: { url: ownerUrl } } });
  try {
    await withTimeout(
      owner.$executeRawUnsafe(
        `ALTER ROLE "${APP_ROLE}" WITH LOGIN PASSWORD '${APP_ROLE_PASSWORD}'`,
      ),
      ROLE_PROVISIONING_TIMEOUT_MS,
      'lifting_app role provisioning',
    );
  } finally {
    await owner.$disconnect().catch(() => {});
  }
}

// Truthy variants the opt-out accepts. Anything else that is set-but-not-listed
// triggers a near-miss warning so a typoed value doesn't silently fall through
// to the hard-fail path.
const SKIP_DB_E2E_TRUTHY = new Set(['1', 'true', 'yes']);

module.exports = async function globalSetup(globalConfig) {
  if (process.env.DATABASE_URL) {
    const ownerUrl = process.env.DATABASE_URL;
    try {
      await provisionAppRolePassword(ownerUrl);
    } catch (err) {
      throw new Error(buildRoleProvisioningFailedMessage(err));
    }
    await createWorkerDatabases(ownerUrl, globalConfig.maxWorkers);
    process.env.LIFTING_TC_OWNER_DATABASE_URL = ownerUrl;
    process.env.LIFTING_TC_DATABASE_URL = appRoleUrl(ownerUrl);
    // Clear DATABASE_URL so worker setupFiles' BLOCK list takes effect uniformly.
    // The spec restores it from one of the two sentinels above in beforeAll.
    delete process.env.DATABASE_URL;
    console.log(
      '[jest.global-setup] CI passthrough — provisioned lifting_app; it is now the default DB E2E connection.',
    );
    return;
  }

  const skipRaw = process.env.LIFTING_SKIP_DB_E2E;
  if (skipRaw !== undefined && skipRaw !== '') {
    if (SKIP_DB_E2E_TRUTHY.has(skipRaw.toLowerCase())) {
      console.warn(
        `[jest.global-setup] LIFTING_SKIP_DB_E2E=${skipRaw} — skipping DB E2E provisioning. ` +
          'DB-touching changes will not be locally verified. See issue #394.',
      );
      // Intentionally do not set LIFTING_TC_DATABASE_URL — the spec's
      // describeOrSkip will leave its blocks pending.
      return;
    }
    // Set but unrecognized — almost always a typo (e.g. "on", "skip", "Y").
    // Warn loudly so the contributor sees their value was ignored before we
    // proceed into the hard-fail path.
    console.warn(
      `[jest.global-setup] LIFTING_SKIP_DB_E2E="${skipRaw}" is not a recognized truthy value ` +
        `(accepted: ${[...SKIP_DB_E2E_TRUTHY].join(', ')}). Treating as unset — falling through ` +
        'to Testcontainers provisioning.',
    );
  }

  const { PostgreSqlContainer } = require('@testcontainers/postgresql');
  console.log(`[jest.global-setup] Starting ${POSTGRES_IMAGE} via Testcontainers...`);

  // A failed start leaves no handle to stash. startContainer retries a container that vanished
  // mid-start, and otherwise throws the actionable message for the cause: an unreachable daemon,
  // a failed image pull, or a container that kept vanishing.
  const container = await startContainer(() =>
    new PostgreSqlContainer(POSTGRES_IMAGE)
      .withDatabase('lifting_test')
      .withUsername('lifting')
      .withPassword('lifting')
      .start(),
  );

  // Stash the handle before running migrations so globalTeardown can stop the
  // container even if migration fails (otherwise the started container would
  // leak — Ryuk cleanup is not guaranteed on every Docker Desktop config).
  globalThis.__LL_PG_CONTAINER__ = container;

  const url = container.getConnectionUri();
  const schemaPath = path.join(__dirname, 'prisma', 'schema.prisma');

  console.log('[jest.global-setup] Running prisma migrate deploy...');
  // Output is piped, not inherited, so a failure's P1001 is on the error for
  // runMigrateDeploy to read; it is echoed so the run still shows Prisma's output.
  const migrateOnce = () => {
    try {
      const out = execSync(`npx prisma migrate deploy --schema=${schemaPath}`, {
        env: { ...process.env, DATABASE_URL: url },
        stdio: 'pipe',
        encoding: 'utf8',
        timeout: MIGRATION_TIMEOUT_MS,
      });
      if (out) process.stdout.write(out);
    } catch (err) {
      if (err && err.stdout) process.stdout.write(String(err.stdout));
      if (err && err.stderr) process.stderr.write(String(err.stderr));
      throw err;
    }
  };
  try {
    await runMigrateDeploy(migrateOnce);
  } catch (err) {
    await container.stop().catch(() => {});
    globalThis.__LL_PG_CONTAINER__ = undefined;
    throw err;
  }

  try {
    await provisionAppRolePassword(url);
  } catch (err) {
    // Mirror the migrate-failure branch above: stop the container and clear its
    // handle BEFORE throwing, so a role-provisioning failure can't leak it.
    await container.stop().catch(() => {});
    globalThis.__LL_PG_CONTAINER__ = undefined;
    throw new Error(buildRoleProvisioningFailedMessage(err));
  }

  try {
    await createWorkerDatabases(url, globalConfig.maxWorkers);
  } catch (err) {
    await container.stop().catch(() => {});
    globalThis.__LL_PG_CONTAINER__ = undefined;
    throw err;
  }

  process.env.LIFTING_TC_OWNER_DATABASE_URL = url;
  process.env.LIFTING_TC_DATABASE_URL = appRoleUrl(url);
  console.log(
    '[jest.global-setup] Postgres testcontainer ready — lifting_app is the default DB E2E connection.',
  );
};

// For jest.global-setup.spec.ts; Jest itself only calls the default export.
module.exports.runMigrateDeploy = runMigrateDeploy;
module.exports.startContainer = startContainer;
module.exports.containerStartFailedMessage = containerStartFailedMessage;
// For scripts/pull-testcontainers-images.js, which pulls this image ahead of CI's tests (#2571).
module.exports.POSTGRES_IMAGE = POSTGRES_IMAGE;
