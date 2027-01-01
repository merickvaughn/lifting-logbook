/**
 * One-off repair for #3513 (step 3a, #3558), run by hand against one account. Runbook:
 * docs/runbooks/repair-duplicate-training-maxes.md.
 *
 * Before #3303's fix, a training-max import could store a file's other spelling of a catalog lift
 * as a second max beside the stored one (`Back Squat` beside `Squat`, one program). The owner
 * decides which max of each pair to keep, so this script doesn't: it writes a plan listing each
 * pair with every max's spelling, weight and date and an empty `keep`, the owner fills in `keep`
 * with the id of the max to keep, and the script deletes the others.
 *
 * Every step runs in one transaction scoped to the plan's user (`app.current_user_id`, so row-level
 * security shows that user's rows to the migrator):
 * - --make-plan only reads, and rolls back.
 * - Applying refuses the whole plan when a `keep` is missing or isn't one of its pair's ids, or a
 *   listed max is missing, another user's, or changed since the plan was made.
 * - Before the first delete, applying saves every row it will delete, whole, to a JSON file in
 *   --backup-dir, and refuses to write if it can't. It reads the result back before committing.
 * - A dry run makes the same deletions and rolls them back.
 * - --restore re-creates the saved rows by id, and can be run again safely.
 * Training-max history is left alone: it records values that stay true under either spelling.
 *
 * Usage (from apps/api):
 *   npx ts-node scripts/repair-duplicate-training-maxes.ts --make-plan --user <id> --out <plan.json>
 *   npx ts-node scripts/repair-duplicate-training-maxes.ts --plan <plan.json> --dry-run
 *   npx ts-node scripts/repair-duplicate-training-maxes.ts --plan <plan.json> --backup-dir <dir>
 *   npx ts-node scripts/repair-duplicate-training-maxes.ts --restore <backup.json>
 */
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { liftIdFor } from '@lifting-logbook/core';
import { PrismaExecutor, runInteractive } from '../src/adapters/prisma/prisma-tx.util';

type Tx = PrismaExecutor;

// Prisma's default 5 s would end the transaction before scopeTo's lock timeout could fire.
const TX_OPTIONS = { maxWait: 60_000, timeout: 120_000 };

/** One stored max, as the plan shows it to the owner. */
export interface PlanMax {
  id: string;
  /** The spelling the max is stored under. */
  lift: string;
  weight: number;
  /** ISO timestamp, as stored. */
  dateUpdated: string;
}

/** Two or more maxes for one catalog lift in one program; the owner keeps one. */
export interface PlanPair {
  program: string;
  /** The catalog lift id every spelling resolves to. */
  catalogLift: string;
  maxes: PlanMax[];
  /** The id of the max to keep, filled in by the owner. */
  keep: string;
}

export interface RepairPlan {
  userId: string;
  madeAt: string;
  pairs: PlanPair[];
}

export interface RepairBackup {
  userId: string;
  capturedAt: string;
  /** Every deleted row, whole. */
  deleted: { id: string; userId: string; program: string; lift: string; weight: number; dateUpdated: string }[];
}

/** Thrown when the plan doesn't match the database; nothing is written. */
export class PlanMismatchError extends Error {}

const text = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

/** Groups one user's maxes into pairs by program and catalog lift. Custom lifts never pair. */
export function findPairs(maxes: { id: string; program: string; lift: string; weight: number; dateUpdated: Date }[]): PlanPair[] {
  const groups = new Map<string, PlanPair>();
  for (const m of maxes) {
    const catalogLift = liftIdFor(m.lift);
    if (catalogLift === undefined) continue;
    const key = `${m.program}\u0000${catalogLift}`;
    const pair = groups.get(key) ?? { program: m.program, catalogLift, maxes: [], keep: '' };
    pair.maxes.push({ id: m.id, lift: m.lift, weight: m.weight, dateUpdated: m.dateUpdated.toISOString() });
    groups.set(key, pair);
  }
  return [...groups.values()]
    .filter((p) => p.maxes.length > 1)
    .map((p) => ({ ...p, maxes: [...p.maxes].sort((a, b) => a.dateUpdated.localeCompare(b.dateUpdated)) }))
    .sort((a, b) => a.program.localeCompare(b.program) || a.catalogLift.localeCompare(b.catalogLift));
}

/**
 * Checks a filled-in plan before anything connects. Every pair needs a `keep` naming one of its
 * own maxes; listing every problem at once lets the owner fix the file in one pass.
 */
export function parsePlan(raw: unknown): RepairPlan {
  const plan = raw as RepairPlan;
  if (!plan || !text(plan.userId) || !Array.isArray(plan.pairs)) throw new Error('A plan needs userId and pairs');
  const problems: string[] = [];
  const seen = new Set<string>();
  plan.pairs.forEach((pair, i) => {
    const where = `pair ${i + 1} (${pair?.catalogLift ?? '?'} in ${pair?.program ?? '?'})`;
    if (!pair || !text(pair.program) || !text(pair.catalogLift) || !Array.isArray(pair.maxes) || pair.maxes.length < 2) {
      problems.push(`${where}: needs program, catalogLift and at least two maxes`);
      return;
    }
    for (const m of pair.maxes) {
      const valid =
        m && text(m.id) && text(m.lift) && Number.isFinite(m.weight) && m.weight > 0 && !Number.isNaN(Date.parse(m.dateUpdated));
      if (!valid) problems.push(`${where}: each max needs id, lift, a positive weight and dateUpdated`);
      else if (seen.has(m.id)) problems.push(`${where}: max ${m.id} is listed twice`);
      else seen.add(m.id);
    }
    if (!text(pair.keep)) problems.push(`${where}: keep is empty; write the id of the max to keep`);
    else if (!pair.maxes.some((m) => m?.id === pair.keep)) problems.push(`${where}: keep ${pair.keep} isn't one of this pair's maxes`);
  });
  if (problems.length > 0) throw new Error(`The plan isn't ready:\n  ${problems.join('\n  ')}`);
  return plan;
}

/** Checks a backup before a restore trusts it. */
export function parseBackup(raw: unknown): RepairBackup {
  const b = raw as RepairBackup;
  if (!b || !text(b.userId) || !Array.isArray(b.deleted)) throw new Error('A backup needs userId and deleted');
  for (const r of b.deleted) {
    const valid =
      r && text(r.id) && r.userId === b.userId && text(r.program) && text(r.lift) && Number.isFinite(r.weight) && !Number.isNaN(Date.parse(r.dateUpdated));
    if (!valid) throw new Error('Each deleted row needs id, the backup user, program, lift, weight and dateUpdated');
  }
  return b;
}

async function scopeTo(tx: Tx, userId: string): Promise<void> {
  await tx.$executeRaw`SET LOCAL lock_timeout = '40s'`;
  await tx.$executeRaw`SELECT set_config('app.current_user_id', ${userId}, true)`;
}

/** Thrown to roll a read or a dry run back, carrying its result out. */
class RollBack<T> {
  constructor(readonly value: T) {}
}

async function inRollback<T>(prisma: PrismaClient, fn: (tx: Tx) => Promise<T>): Promise<T> {
  try {
    await runInteractive(prisma, async (tx) => {
      throw new RollBack(await fn(tx));
    }, TX_OPTIONS);
  } catch (err) {
    if (err instanceof RollBack) return err.value as T;
    throw err;
  }
  throw new Error('unreachable: the transaction committed');
}

/** Reads one user's maxes and returns the plan for the owner to fill in. Writes nothing. */
export async function makePlan(prisma: PrismaClient, userId: string): Promise<RepairPlan> {
  const maxes = await inRollback(prisma, async (tx) => {
    await scopeTo(tx, userId);
    return tx.trainingMax.findMany({ where: { userId } });
  });
  return { userId, madeAt: new Date().toISOString(), pairs: findPairs(maxes) };
}

/**
 * Deletes every max the plan doesn't keep, or with `dryRun` does so and rolls back. `writeBackup`
 * is called with the backup before the first write; it must throw if it can't save it.
 */
export async function runRepair(
  prisma: PrismaClient,
  plan: RepairPlan,
  opts: { dryRun: boolean; writeBackup?: (backup: RepairBackup) => void },
): Promise<{ deleted: number; kept: number; backup: RepairBackup }> {
  const listed = plan.pairs.flatMap((p) => p.maxes);
  const dropIds = plan.pairs.flatMap((p) => p.maxes.filter((m) => m.id !== p.keep).map((m) => m.id));
  const work = async (tx: Tx) => {
    await scopeTo(tx, plan.userId);
    const rows = await tx.trainingMax.findMany({ where: { id: { in: listed.map((m) => m.id) } } });
    const byId = new Map(rows.map((r) => [r.id, r]));
    const problems: string[] = [];
    for (const m of listed) {
      const row = byId.get(m.id);
      if (!row) problems.push(`training_max ${m.id} not found for this user`);
      else if (row.userId !== plan.userId) problems.push(`training_max ${m.id} belongs to another user`);
      else if (row.lift !== m.lift || row.weight !== m.weight || row.dateUpdated.toISOString() !== new Date(m.dateUpdated).toISOString()) {
        problems.push(`training_max ${m.id} changed since the plan was made: now ${row.lift} ${row.weight} on ${row.dateUpdated.toISOString()}`);
      }
    }
    if (problems.length > 0) throw new PlanMismatchError(`The plan doesn't match the database:\n  ${problems.join('\n  ')}`);

    const backup: RepairBackup = {
      userId: plan.userId,
      capturedAt: new Date().toISOString(),
      deleted: dropIds.map((id) => {
        const r = byId.get(id);
        if (!r) throw new Error(`unreachable: ${id} was checked above`);
        return { id: r.id, userId: r.userId, program: r.program, lift: r.lift, weight: r.weight, dateUpdated: r.dateUpdated.toISOString() };
      }),
    };
    if (!opts.dryRun) opts.writeBackup?.(backup);

    const deleted = (await tx.trainingMax.deleteMany({ where: { id: { in: dropIds }, userId: plan.userId } })).count;
    if (deleted !== dropIds.length) throw new Error(`deleted ${deleted} of ${dropIds.length}`);
    // Read back: every dropped max is gone and every kept one is still there.
    const keepIds = plan.pairs.map((p) => p.keep);
    const left = await tx.trainingMax.findMany({ where: { id: { in: listed.map((m) => m.id) } }, select: { id: true } });
    const leftIds = new Set(left.map((r) => r.id));
    if (dropIds.some((id) => leftIds.has(id)) || keepIds.some((id) => !leftIds.has(id))) throw new Error('read-back: the maxes left are not the ones kept');
    return { deleted, kept: keepIds.length, backup };
  };
  return opts.dryRun ? inRollback(prisma, work) : runInteractive(prisma, work, TX_OPTIONS);
}

/** Re-creates each deleted max by id. A max already back is skipped, so this is safe to run again. */
export async function runRestore(prisma: PrismaClient, backup: RepairBackup): Promise<number> {
  return runInteractive(prisma, async (tx) => {
    await scopeTo(tx, backup.userId);
    const present = new Set(
      (await tx.trainingMax.findMany({ where: { id: { in: backup.deleted.map((r) => r.id) } }, select: { id: true } })).map((r) => r.id),
    );
    const missing = backup.deleted.filter((r) => !present.has(r.id));
    // A new max under the same spelling since the repair holds the key; refuse rather than guess.
    const taken = await tx.trainingMax.findMany({
      where: { userId: backup.userId, OR: missing.map((r) => ({ program: r.program, lift: r.lift })) },
      select: { id: true, program: true, lift: true },
    });
    if (missing.length > 0 && taken.length > 0) {
      throw new PlanMismatchError(`Can't restore; these spellings have a max again:\n  ${taken.map((t) => `${t.lift} in ${t.program} (${t.id})`).join('\n  ')}`);
    }
    for (const r of missing) {
      await tx.trainingMax.create({ data: { ...r, dateUpdated: new Date(r.dateUpdated) } });
    }
    const back = await tx.trainingMax.count({ where: { id: { in: backup.deleted.map((r) => r.id) } } });
    if (back !== backup.deleted.length) throw new Error('read-back: a restored max is missing');
    return missing.length;
  }, TX_OPTIONS);
}

function argValue(args: string[], flag: string): string | undefined {
  const i = args.indexOf(flag);
  if (i < 0) return undefined;
  const value = args[i + 1];
  if (!value || value.startsWith('--')) throw new Error(`${flag} needs a value`);
  return value;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const making = args.includes('--make-plan');
  const restorePath = argValue(args, '--restore');
  const planPath = argValue(args, '--plan');
  const backupDir = argValue(args, '--backup-dir');
  const dryRun = args.includes('--dry-run');
  if ([making, !!restorePath, !!planPath].filter(Boolean).length !== 1) {
    throw new Error('Pass one of --make-plan --user <id> --out <file>, --plan <file> (with --dry-run or --backup-dir), or --restore <backup>');
  }
  if (planPath && !dryRun && !backupDir) throw new Error('--backup-dir is required to apply: the backup is the only way back');

  const prisma = new PrismaClient();
  try {
    if (making) {
      const user = argValue(args, '--user');
      const out = argValue(args, '--out');
      if (!user || !out) throw new Error('--make-plan needs --user <id> and --out <file>');
      const plan = await makePlan(prisma, user);
      // `wx` refuses to overwrite a plan the owner may already have filled in.
      fs.writeFileSync(out, JSON.stringify(plan, null, 2), { flag: 'wx' });
      console.log(`Wrote ${plan.pairs.length} pair(s) to ${out}. Fill in each keep, then dry-run.`);
      return;
    }
    if (restorePath) {
      const restored = await runRestore(prisma, parseBackup(JSON.parse(fs.readFileSync(restorePath, 'utf8'))));
      console.log(`Restored ${restored} max(es).`);
      return;
    }
    const plan = parsePlan(JSON.parse(fs.readFileSync(planPath as string, 'utf8')));
    const file = backupDir ? path.join(backupDir, `repair-duplicate-training-maxes-${new Date().toISOString().replace(/[:.]/g, '-')}.json`) : '';
    const { deleted, kept } = await runRepair(prisma, plan, {
      dryRun,
      writeBackup: (backup) => {
        // The .pending suffix marks a run not yet committed; see the runbook.
        fs.writeFileSync(`${file}.pending`, JSON.stringify(backup, null, 2), { flag: 'wx' });
      },
    });
    if (!dryRun) fs.renameSync(`${file}.pending`, file);
    console.log(
      dryRun
        ? `Dry run, rolled back: would delete ${deleted} max(es) and keep ${kept}.`
        : `Deleted ${deleted} max(es), kept ${kept}. Backup: ${file}`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
