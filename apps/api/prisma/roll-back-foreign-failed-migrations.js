'use strict';
// Staging only: before `prisma migrate deploy`, mark as rolled back any failed migration that
// isn't in this build's prisma/migrations (#1522).
//
// Every staging run, including an unmerged PR's `pull_request` run, migrates the one shared
// staging database. When a PR's migration fails there, Prisma records a failed row in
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

// The migrate job sets no task timeout, so Cloud Run's default of 10 minutes applies: a row
// started longer ago than that no longer has a job running it. A younger one may still be
// migrating, so it's left alone.
const MIN_AGE_MS = 10 * 60 * 1000;

const LOG_PREFIX = '[staging-migrate]';

function localMigrationNames(dir = MIGRATIONS_DIR) {
  return new Set(
    fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name),
  );
}

// Splits the failed rows that aren't in localNames into those to roll back and those started too
// recently to touch. A name with any recent failed row counts as recent, because
// `migrate resolve --rolled-back` marks every failed row of that name.
function foreignFailedMigrations(rows, localNames, now, minAgeMs = MIN_AGE_MS) {
  const old = new Set();
  const tooRecent = new Set();
  for (const row of rows) {
    if (row.finished_at !== null || row.rolled_back_at !== null) continue;
    if (localNames.has(row.migration_name)) continue;
    const ageMs = now.getTime() - new Date(row.started_at).getTime();
    (ageMs < minAgeMs ? tooRecent : old).add(row.migration_name);
  }
  return {
    rollBack: [...old].filter((name) => !tooRecent.has(name)).sort(),
    tooRecent: [...tooRecent].sort(),
  };
}

function resolveRolledBack(name, env = process.env) {
  // execFile with no shell, so the name can't be read as shell syntax.
  execFileSync(
    process.execPath,
    [require.resolve('prisma/build/index.js'), 'migrate', 'resolve', '--rolled-back', name, `--schema=${SCHEMA_PATH}`],
    { stdio: 'inherit', env },
  );
}

async function rollBackForeignFailedMigrations({
  prisma,
  resolve,
  localNames = localMigrationNames(),
  now = new Date(),
  log = console.log,
}) {
  const [{ present }] =
    await prisma.$queryRaw`SELECT to_regclass('_prisma_migrations') IS NOT NULL AS present`;
  if (!present) return [];

  const rows = await prisma.$queryRaw`
    SELECT migration_name, started_at, finished_at, rolled_back_at
    FROM _prisma_migrations
    WHERE finished_at IS NULL AND rolled_back_at IS NULL`;
  const { rollBack, tooRecent } = foreignFailedMigrations(rows, localNames, now);

  for (const name of tooRecent) {
    log(
      `${LOG_PREFIX} Left failed migration ${name} in place: it isn't in this build, but it ` +
        'started less than 10 minutes ago, so its migrate job may still be running. If ' +
        'migrate deploy fails with P3009, re-run this job once it is older (#1522).',
    );
  }
  for (const name of rollBack) {
    log(
      `${LOG_PREFIX} Marking failed migration ${name} rolled back: it isn't in this build's ` +
        "prisma/migrations, so another branch's staging run left it. Any schema changes it " +
        'made before failing stay in place (#1522).',
    );
    resolve(name);
  }
  log(`${LOG_PREFIX} Rolled back ${rollBack.length} failed migration(s) from other branches.`);
  return rollBack;
}

module.exports = {
  MIN_AGE_MS,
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
