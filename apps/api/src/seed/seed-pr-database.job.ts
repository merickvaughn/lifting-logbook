import { PrismaClient } from '@prisma/client';
import { buildSeedPlan, writeSeedPlan } from './seed-plan';

/**
 * Seeds staging's pull-request database for the mobile test account after each reset (#3215).
 *
 * A `pull_request` staging run resets `lifting_logbook_pr` and points staging at it (#1540), which
 * used to leave the test account in `apps/mobile/README.md` with no data in the middle of an
 * emulator test. The `-migrate-pr` Cloud Run job (infra/terraform/cloud-run.tf) runs this after
 * `prisma migrate reset`:
 *
 *     node dist/seed/seed-pr-database.job.js
 *
 * It writes `buildSeedPlan` (two finished macrocycles, one under way, maxes, history and goals)
 * for the Clerk user id in `SEED_USER_ID`. With no id set it does nothing. It refuses any database
 * whose name doesn't end in `_pr`, so a wrong secret can't seed the shared staging database.
 */

export interface SeedJobLogEntry {
  severity: 'INFO' | 'WARNING' | 'ERROR';
  message: string;
  database?: string;
  macrocycles?: number;
  liftRecords?: number;
  error?: string;
}

export interface SeedJobInput {
  userId: string | undefined;
  databaseUrl: string | undefined;
  now: Date;
  write: (plan: ReturnType<typeof buildSeedPlan>) => Promise<void>;
  log: (entry: SeedJobLogEntry) => void;
}

/** The database name at the end of a Postgres URL, without its query string. */
export function databaseName(url: string): string {
  const path = url.split('?')[0] ?? '';
  return path.slice(path.lastIndexOf('/') + 1);
}

/** Runs the job and returns the process exit code. Every outcome is logged once. */
export async function runSeedJob({ userId, databaseUrl, now, write, log }: SeedJobInput): Promise<number> {
  if (!userId) {
    log({ severity: 'WARNING', message: '[staging-seed] SEED_USER_ID is not set; the PR database is left unseeded (#3215)' });
    return 0;
  }
  const database = databaseName(databaseUrl ?? '');
  if (!database.endsWith('_pr')) {
    log({ severity: 'ERROR', message: `[staging-seed] Refusing to seed ${database || '(no database)'}: this job seeds only the PR database (#3215)`, database });
    return 1;
  }
  try {
    const plan = buildSeedPlan(now, userId);
    await write(plan);
    log({
      severity: 'INFO',
      message: `[staging-seed] Seeded the test account in ${database} (#3215)`,
      database,
      macrocycles: plan.macrocycles.length,
      liftRecords: plan.liftRecords.length,
    });
    return 0;
  } catch (err) {
    log({ severity: 'ERROR', message: `[staging-seed] Seeding ${database} failed (#3215)`, database, error: err instanceof Error ? err.message : String(err) });
    return 1;
  }
}

/** One JSON line on stdout, which Cloud Logging reads as a structured entry with its severity. */
function logJson(entry: SeedJobLogEntry): void {
  console.log(JSON.stringify(entry));
}

async function main(): Promise<void> {
  const prisma = new PrismaClient();
  try {
    process.exitCode = await runSeedJob({
      userId: process.env.SEED_USER_ID,
      databaseUrl: process.env.DATABASE_URL,
      now: new Date(),
      write: (plan) => writeSeedPlan(prisma, plan),
      log: logJson,
    });
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) void main();
