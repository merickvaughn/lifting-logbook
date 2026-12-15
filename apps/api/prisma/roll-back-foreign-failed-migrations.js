// @ts-check
'use strict';
// Staging only: before `prisma migrate deploy`, mark as rolled back any failed migration that
// isn't in this build's prisma/migrations (#1522).
//
// Every merge-queue entry migrates the one shared staging database (and, before #1540, so did
// every unmerged PR's `pull_request` run). When a PR's migration fails there, Prisma records a failed row in
// _prisma_migrations and refuses to apply anything while it stays (P3009), so every other
// branch's deploy failed until someone resolved it by hand. On 2026-11-28 PR #1502's renamed
// migration did this and took unrelated PRs out of the merge queue.
//
// A failed migration this build doesn't have belongs to another branch, so this run can't fix
// it and shouldn't be blocked by it: marking it rolled back is what the manual recovery
// (`prisma migrate resolve --rolled-back`) did. A failed migration this build does have is left
// alone, so `migrate deploy` still fails loudly with P3009 for the branch it belongs to. The
// schema changes a failed migration made before failing stay in place either way.
//
// The Cloud Run job runs this only in staging (infra/terraform/cloud-run.tf). Production never
// runs it.

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const MIGRATIONS_DIR = path.join(__dirname, 'migrations');
const SCHEMA_PATH = path.join(__dirname, 'schema.prisma');

// Prisma Migrate holds `pg_advisory_lock(72707369)` for as long as it migrates (the string is in
// the 5.22 schema engine). A single bigint key shows in pg_locks as classid 0, objid the key and
// objsubid 1. While another session holds it, a migration may be running, so nothing is touched.
// An advisory lock belongs to one database, but pg_locks lists every database's, so the check
// reads only this one: staging's two databases share an instance (#1540), and a migrate of one
// mustn't stop the pre-step on the other (#2152).
const PRISMA_MIGRATE_LOCK_KEY = 72707369;

const LOG_PREFIX = '[staging-migrate]';

/**
 * @typedef {object} MigrationRow
 * @property {string} migration_name
 * @property {Date | null} finished_at
 * @property {Date | null} rolled_back_at
 */

/**
 * @typedef {object} RawQueryClient
 * @property {(query: TemplateStringsArray, ...values: unknown[]) => PromiseLike<any>} $queryRaw
 *   Rows come back untyped, as from PrismaClient's own `$queryRaw`.
 */

/** @returns {Set<string>} */
function localMigrationNames() {
  return new Set(
    fs
      .readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name),
  );
}

/**
 * The names of the failed rows (neither finished nor rolled back) that aren't in localNames.
 * @param {MigrationRow[]} rows
 * @param {Set<string>} localNames
 * @returns {string[]}
 */
function foreignFailedMigrations(rows, localNames) {
  const names = new Set();
  for (const row of rows) {
    if (row.finished_at !== null || row.rolled_back_at !== null) continue;
    if (!localNames.has(row.migration_name)) names.add(row.migration_name);
  }
  return [...names].sort();
}

/**
 * @param {string} name
 * @param {NodeJS.ProcessEnv} [env]
 */
function resolveRolledBack(name, env = process.env) {
  // execFile with no shell, so the name can't be read as shell syntax.
  execFileSync(
    process.execPath,
    [require.resolve('prisma/build/index.js'), 'migrate', 'resolve', '--rolled-back', name, `--schema=${SCHEMA_PATH}`],
    { stdio: 'inherit', env },
  );
}

/**
 * @param {object} options
 * @param {RawQueryClient} options.prisma
 * @param {(name: string) => void} options.resolve
 * @param {Set<string>} [options.localNames]
 * @param {(line: string) => void} [options.log]
 * @returns {Promise<string[]>} the names marked rolled back
 */
async function rollBackForeignFailedMigrations({ prisma, resolve, localNames = localMigrationNames(), log = console.log }) {
  /** @type {{ present: boolean }[]} */
  const [table] = await prisma.$queryRaw`SELECT to_regclass('_prisma_migrations') IS NOT NULL AS present`;
  if (!table?.present) return [];

  /** @type {{ running: boolean }[]} */
  const [lock] = await prisma.$queryRaw`
    SELECT EXISTS (
      SELECT 1 FROM pg_locks
      WHERE locktype = 'advisory' AND classid = 0 AND objid = ${PRISMA_MIGRATE_LOCK_KEY} AND objsubid = 1
        AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
    ) AS running`;
  if (lock?.running) {
    log(
      `${LOG_PREFIX} Another session holds Prisma Migrate's advisory lock, so a migration may be ` +
        'running. Left failed migrations in place; if migrate deploy fails with P3009, re-run (#1522).',
    );
    return [];
  }

  /** @type {MigrationRow[]} */
  const rows = await prisma.$queryRaw`
    SELECT migration_name, finished_at, rolled_back_at
    FROM _prisma_migrations
    WHERE finished_at IS NULL AND rolled_back_at IS NULL`;
  const names = foreignFailedMigrations(rows, localNames);
  for (const name of names) {
    log(
      `${LOG_PREFIX} Marking failed migration ${name} rolled back: it isn't in this build's ` +
        "prisma/migrations, so another branch's staging run left it. Any schema changes it " +
        'made before failing stay in place (#1522).',
    );
    resolve(name);
  }
  log(`${LOG_PREFIX} Rolled back ${names.length} failed migration(s) from other branches.`);
  return names;
}

module.exports = {
  PRISMA_MIGRATE_LOCK_KEY,
  foreignFailedMigrations,
  localMigrationNames,
  resolveRolledBack,
  rollBackForeignFailedMigrations,
};

if (require.main === module) {
  const { PrismaClient } = require('@prisma/client');
  const prisma = new PrismaClient();
  rollBackForeignFailedMigrations({ prisma, resolve: (name) => resolveRolledBack(name) })
    .catch((err) => {
      console.error(`${LOG_PREFIX} Checking for other branches' failed migrations failed:`, err);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
