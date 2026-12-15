// One database per Jest worker (#1510), cloned from the migrated test database.
//
// Several DB E2E suites run DDL in a transaction they roll back: the migration tests' ALTER
// TABLE, CREATE POLICY and CREATE TRIGGER. That takes an exclusive lock on a table, and with
// every worker on one database, a suite in another worker reading the same tables could
// deadlock with it. Postgres then cancels one side after deadlock_timeout (1 s): on 2026-11-27,
// data-export.db.e2e.spec.ts's program-spec preview returned 500 because
// progression.db.e2e.spec.ts was running the backfill rerun's ALTER TABLE "custom_program" at
// the same moment. Suites within one worker run one at a time, so a database per worker leaves
// no two suites sharing one.
//
// The names also carry a short hash of this checkout's path (#1671). Worktrees that point
// DATABASE_URL at the one docker-compose.test.yml Postgres would otherwise derive the same
// names, and one worktree's setup would force-drop the databases another's workers were using.
//
// jest.global-setup.js creates the databases, jest.env.setup.js points each worker's
// connection strings at its own, and jest.global-teardown.js drops them after a run against a
// server it did not start, so worktrees that are later deleted leave nothing behind.

const crypto = require('crypto');
const path = require('path');

// Stable for one checkout and different between checkouts. Windows paths are case-insensitive,
// so the drive letter's case (c: or C:) must not change the hash.
function checkoutHash(root) {
  const resolved = path.resolve(root);
  const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  return crypto.createHash('sha256').update(key).digest('hex').slice(0, 8);
}

// Workers are numbered from 1; a --runInBand run is worker 1. `root` defaults to this file's
// directory, which setup (parent process) and each worker share within one checkout.
function workerDatabaseName(base, workerId, root = __dirname) {
  return `${base}_${checkoutHash(root)}_w${workerId}`;
}

// The database and role macrocycle-runbook-forced-rls.db.e2e.spec.ts creates beside its worker's
// database (#1237). The suite leaves them for teardown to drop: DROP DATABASE forces an immediate
// checkpoint, which flushes the whole server's dirty pages, and took 10 to 12 s alone and 42 s in a
// loaded run, past the suite's 30 s afterAll timeout (#2115). Setup drops any left by a run that
// died before its teardown, so the suite's own DROP ... IF EXISTS finds nothing to drop.
function forcedRlsNames(workerDbName) {
  return { database: `${workerDbName}_forced_rls`, role: `${workerDbName}_forced_rls_migrator` };
}

async function dropForcedRls(client, workerDbName) {
  const { database, role } = forcedRlsNames(workerDbName);
  await client.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
  await client.query(`DROP ROLE IF EXISTS "${role}"`);
}

function workerDatabaseUrl(url, workerId) {
  const u = new URL(url);
  u.pathname = `/${workerDatabaseName(decodeURIComponent(u.pathname.slice(1)), workerId)}`;
  return u.toString();
}

// Runs `fn(client, base)` on the server's `postgres` database: CREATE DATABASE ... TEMPLATE
// fails while any session, this one included, is connected to the template.
async function withMaintenanceClient(ownerUrl, fn) {
  const { Client } = require('pg');
  const base = decodeURIComponent(new URL(ownerUrl).pathname.slice(1));
  const maintenance = new URL(ownerUrl);
  maintenance.pathname = '/postgres';
  const client = new Client({ connectionString: maintenance.toString() });
  await client.connect();
  try {
    await fn(client, base);
  } finally {
    await client.end();
  }
}

// Replaces this checkout's databases left by an earlier run, so each starts from the
// template's current schema. Only this checkout's names are dropped.
async function createWorkerDatabases(ownerUrl, count) {
  await withMaintenanceClient(ownerUrl, async (client, base) => {
    for (let id = 1; id <= count; id++) {
      const name = workerDatabaseName(base, id);
      await dropForcedRls(client, name);
      await client.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      await client.query(`CREATE DATABASE "${name}" TEMPLATE "${base}"`);
    }
  });
}

async function dropWorkerDatabases(ownerUrl, count) {
  await withMaintenanceClient(ownerUrl, async (client, base) => {
    for (let id = 1; id <= count; id++) {
      const name = workerDatabaseName(base, id);
      await dropForcedRls(client, name);
      await client.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    }
  });
}

module.exports = { createWorkerDatabases, dropWorkerDatabases, forcedRlsNames, workerDatabaseName, workerDatabaseUrl };
