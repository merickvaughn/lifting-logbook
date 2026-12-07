/**
 * One-time data migration for #1637, run by hand after the release that adds
 * `workout_lift_override.replacedByOccurrence` has deployed. Runbook: docs/runbooks/renumber-override-occurrences.md.
 *
 * Before #1637 a workout numbered each planned lift by its position (the nth of that lift in the
 * plan), and the logger stored each set under that number. #1637 numbers a planned lift by its
 * identity: a spec lift is its nth spec row, a swap is the occurrence stored on its row. For a
 * workout with a replace saved before #1637, this script:
 *
 * 1. Backfills each such replace's `replacedByOccurrence` with the number replay gives it today
 *    (`replaceOccurrences`), so a later re-save can no longer renumber it.
 * 2. Moves the workout's logged sets from the occurrence each planned lift had before #1637 to the
 *    one it has now, where the two differ: on a day with a swap to a lift the day also plans, the
 *    numbers changed places, and the sets would otherwise show under the other slot.
 *
 * A workout's sets are left where they are, and the workout reported, when moving them can't be
 * done safely: it already has an override saved after #1637 (its numbers are already the new
 * kind), the old and new plans list different lifts (a replace stored before #1637 acted on every
 * occurrence of its lift, and now acts on the first only), an affected lift has a set dated from
 * the deploy on (it may have been logged under the new numbers; `lift_record` keeps no write
 * time), or moving the sets would land some on an occurrence that holds sets of its own.
 *
 * It connects as the migrator/owner role (DATABASE_URL) because it works across every user, and
 * runs in one transaction that turns FORCE ROW LEVEL SECURITY off and back on (`withEveryUsersRows`),
 * so it locks the tables until it commits: run it while nobody is using the app. Before writing,
 * it saves every row it will change, with its prior value, to a JSON file in --backup-dir, and
 * refuses to write if it can't. It reads every changed row back before committing. --restore puts
 * the saved values back the same way, and can be run again safely. --user limits a run to one
 * user.
 *
 * Usage (from apps/api, after `npm run build -w @lifting-logbook/core -w @lifting-logbook/types`):
 *   npx ts-node scripts/renumber-override-occurrences.ts --deployed-on <YYYY-MM-DD> --dry-run [--user <userId>]
 *   npx ts-node scripts/renumber-override-occurrences.ts --deployed-on <YYYY-MM-DD> [--backup-dir <dir>] [--user <userId>]
 *   npx ts-node scripts/renumber-override-occurrences.ts --restore <backup.json>
 */
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { LiftOverride, applyLiftOverrides, isSameLift, replaceOccurrences } from '@lifting-logbook/core';
import { HybridLiftingProgramSpecRepository } from '../src/adapters/prisma/hybrid-program-spec.repository';
import { PrismaExecutor, runInteractive } from '../src/adapters/prisma/prisma-tx.util';
import { workoutDayRows } from '../src/programs/workout-day.util';
import { applyLiftOverrides as legacyApplyLiftOverrides } from './legacy-apply-lift-overrides';

/** One stored override row, with its id. */
export interface OverrideRow {
  id: string;
  lift: string;
  action: string;
  replacedBy: string | null;
  occurrence: number;
  replacedByOccurrence: number | null;
}

/** One logged set, with its id: only what the renumbering reads. */
export interface RecordRow {
  id: string;
  lift: string;
  occurrence: number;
  complex: string | null;
  date: Date;
}

export type SkipReason = 'already-new' | 'plan-differs' | 'logged-since-deploy' | 'occurrence-taken';

/** What the script changes in one workout. */
export interface WorkoutPlan {
  backfills: { id: string; replacedByOccurrence: number }[];
  moves: { id: string; from: number; to: number }[];
  /** Why the sets weren't moved, when they weren't; the backfill alone is always safe. */
  skipped?: SkipReason;
}

const toOverride = (r: OverrideRow): LiftOverride => ({
  lift: r.lift,
  action: r.action as LiftOverride['action'],
  ...(r.replacedBy !== null && { replacedBy: r.replacedBy }),
  ...(r.occurrence > 0 && { occurrence: r.occurrence }),
  ...(r.replacedByOccurrence !== null && { replacedByOccurrence: r.replacedByOccurrence }),
});

/** The nth of each lift in a list, from 0: how a workout numbered its planned lifts before #1637. */
function positional(lifts: readonly string[]): number[] {
  const seen = new Map<string, number>();
  return lifts.map((lift) => {
    const n = seen.get(lift) ?? 0;
    seen.set(lift, n + 1);
    return n;
  });
}

/**
 * The changes for one workout, from its spec lifts, its override rows in the order they were last
 * written, its logged sets, and the day #1637 deployed. Pure, so the decisions are unit-tested
 * without a database.
 */
export function planWorkout(
  dayLifts: readonly string[],
  rows: readonly OverrideRow[],
  records: readonly RecordRow[],
  deployedOn: Date,
): WorkoutPlan {
  const legacy = rows.filter((r) => r.action === 'replace' && r.replacedByOccurrence === null);
  if (legacy.length === 0) return { backfills: [], moves: [] };

  // The backfill stores the number replay gives each replace today, which changes no plan, so it
  // is safe whatever else the workout holds.
  const overrides = rows.map(toOverride);
  const given = replaceOccurrences(dayLifts, overrides);
  const backfills = rows.flatMap((r, i) => {
    const occurrence = given[i];
    return r.action === 'replace' && r.replacedByOccurrence === null && occurrence !== undefined
      ? [{ id: r.id, replacedByOccurrence: occurrence }]
      : [];
  });

  // A row saved after #1637: a replace with its occurrence stored, or a replace or remove that
  // names an occurrence. Its sets were logged under the new numbers, so the old plan can't tell
  // where they were.
  const isNew = (r: OverrideRow) =>
    r.replacedByOccurrence !== null || ((r.action === 'replace' || r.action === 'remove') && r.occurrence > 0);
  if (rows.some(isNew)) return { backfills, moves: [], skipped: 'already-new' };

  const backfilled = overrides.map((o, i) => (given[i] === undefined ? o : { ...o, replacedByOccurrence: given[i] }));
  const now = applyLiftOverrides(dayLifts, backfilled).planned;
  const before = legacyApplyLiftOverrides(dayLifts, overrides).planned;
  if (now.length !== before.length || now.some((l, i) => l.lift !== before[i]?.lift)) {
    return { backfills, moves: [], skipped: 'plan-differs' };
  }

  const was = positional(before.map((l) => l.lift));
  const changes = now.flatMap((l, i) => {
    const from = was[i] ?? 0;
    const to = l.occurrence ?? 0;
    return from === to ? [] : [{ lift: l.lift, from, to }];
  });
  if (changes.length === 0) return { backfills, moves: [] };

  const ordinary = records.filter((r) => r.complex === null);
  // A set dated from the deploy on may have been logged under the new numbers, and nothing stored
  // says which: leave the workout's sets for the owner to look at rather than guess.
  if (ordinary.some((r) => r.date >= deployedOn && changes.some((c) => isSameLift(r.lift, c.lift)))) {
    return { backfills, moves: [], skipped: 'logged-since-deploy' };
  }
  const moved = (r: RecordRow) => changes.find((c) => isSameLift(r.lift, c.lift) && r.occurrence === c.from);
  // Every occurrence sets move to must be empty, or be moving its own sets away.
  const taken = changes.some((c) =>
    ordinary.some((r) => isSameLift(r.lift, c.lift) && r.occurrence === c.to && !moved(r)),
  );
  if (taken) return { backfills, moves: [], skipped: 'occurrence-taken' };

  const moves = ordinary.flatMap((r) => {
    const change = moved(r);
    return change ? [{ id: r.id, from: r.occurrence, to: change.to }] : [];
  });
  return { backfills, moves };
}

/** The backup file's contents: every row the script changes, with the value it had. */
export interface Backup {
  capturedAt: string;
  overrides: { id: string; replacedByOccurrence: number | null }[];
  records: { id: string; occurrence: number }[];
}

/**
 * Sets occurrences in two steps, through values no set has, so a permutation (0 and 1 trading
 * places) never collides with the natural key part way through.
 */
async function setOccurrences(tx: Pick<PrismaClient, 'liftRecord'>, values: readonly { id: string; occurrence: number }[]): Promise<void> {
  const PARK = 1_000_000;
  for (const { id, occurrence } of values) {
    await tx.liftRecord.update({ where: { id }, data: { occurrence: PARK + occurrence } });
  }
  for (const { id, occurrence } of values) {
    await tx.liftRecord.update({ where: { id }, data: { occurrence } });
  }
}

type Tx = PrismaExecutor;

/** True while row-level security still hides other users' rows from this connection. */
async function rowsHidden(tx: Tx): Promise<boolean> {
  const rows = await tx.$queryRaw<{ hidden: boolean }[]>`
    SELECT row_security_active('workout_lift_override') OR row_security_active('lift_record') AS hidden`;
  return rows[0]?.hidden !== false;
}

/**
 * Runs `fn` in one transaction that can see every user's overrides and sets. The migrator owns the
 * tables but isn't a superuser or BYPASSRLS, and they have FORCE ROW LEVEL SECURITY, so it sees no
 * rows (ADR-042). As the macrocycle runbook does, this turns FORCE off with
 * `macrocycle_set_forced_rls(false)` for the transaction and back on before it commits. The ALTER
 * TABLE locks the nine tables until then, so run it while nobody is using the app. If anything
 * fails, the transaction rolls back, FORCE included.
 */
async function withEveryUsersRows<T>(prisma: PrismaClient, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return runInteractive(
    prisma,
    async (tx) => {
      await tx.$executeRaw`SET LOCAL lock_timeout = '40s'`;
      const forced = await rowsHidden(tx);
      console.log(forced ? 'Row-level security hid other users’ rows: FORCE is off until this transaction ends.' : 'This role sees every user’s rows.');
      if (forced) {
        await tx.$executeRaw`SELECT "macrocycle_set_forced_rls"(false)`;
        if (await rowsHidden(tx)) throw new Error('Row-level security still hides rows after macrocycle_set_forced_rls(false)');
      }
      const result = await fn(tx);
      if (forced) await tx.$executeRaw`SELECT "macrocycle_set_forced_rls"(true)`;
      return result;
    },
    { maxWait: 60_000, timeout: 300_000 },
  );
}

/** Reads back every changed row and throws if one doesn't hold the value it should. */
async function verify(tx: Tx, overrides: Backup['overrides'], records: Backup['records']): Promise<void> {
  const o = await tx.workoutLiftOverride.findMany({ where: { id: { in: overrides.map((r) => r.id) } } });
  const r = await tx.liftRecord.findMany({ where: { id: { in: records.map((x) => x.id) } } });
  const oById = new Map(o.map((x) => [x.id, x.replacedByOccurrence]));
  const rById = new Map(r.map((x) => [x.id, x.occurrence]));
  const bad = [
    ...overrides.filter((x) => oById.get(x.id) !== x.replacedByOccurrence).map((x) => `override ${x.id}`),
    ...records.filter((x) => rById.get(x.id) !== x.occurrence).map((x) => `lift_record ${x.id}`),
  ];
  if (bad.length > 0) throw new Error(`read-back mismatch on ${bad.length} row(s): ${bad.slice(0, 10).join(', ')}`);
}

export interface RunResult {
  workouts: number;
  backfilled: number;
  moved: number;
  skipped: { userId: string; program: string; macrocycleNum: number; workoutNum: number; reason: SkipReason }[];
  backupFile?: string;
}

/** Plans every workout with a replace saved before #1637 and, unless `dryRun`, applies the plan. */
export async function run(
  prisma: PrismaClient,
  options: { dryRun: boolean; backupDir: string; deployedOn: Date; userId?: string | undefined },
): Promise<RunResult> {
  return withEveryUsersRows(prisma, async (tx) => {
    const workouts = await tx.workoutLiftOverride.findMany({
      where: { action: 'replace', replacedByOccurrence: null, ...(options.userId && { userId: options.userId }) },
      distinct: ['userId', 'program', 'macrocycleNum', 'workoutNum'],
      select: { userId: true, program: true, macrocycleNum: true, workoutNum: true },
    });
    const backup: Backup = { capturedAt: new Date().toISOString(), overrides: [], records: [] };
    const after: Backup = { capturedAt: backup.capturedAt, overrides: [], records: [] };
    const result: RunResult = { workouts: workouts.length, backfilled: 0, moved: 0, skipped: [] };

    for (const w of workouts) {
      // A custom program's spec keeps FORCE on, so it's read as its owner.
      await tx.$executeRaw`SELECT set_config('app.current_user_id', ${w.userId}, true)`;
      // The repository reads only `customProgram`, which the transaction client has.
      const spec = await new HybridLiftingProgramSpecRepository(tx as PrismaClient, w.userId).getProgramSpec(w.program);
      const dayLifts = workoutDayRows(w.program, w.workoutNum, spec).dayRows.map((r) => r.lift);
      const where = { userId: w.userId, program: w.program, macrocycleNum: w.macrocycleNum, workoutNum: w.workoutNum };
      const rows = await tx.workoutLiftOverride.findMany({ where, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
      const records = await tx.liftRecord.findMany({ where, select: { id: true, lift: true, occurrence: true, complex: true, date: true } });
      const plan = planWorkout(dayLifts, rows, records, options.deployedOn);
      if (plan.skipped) result.skipped.push({ ...w, reason: plan.skipped });
      for (const b of plan.backfills) {
        backup.overrides.push({ id: b.id, replacedByOccurrence: null });
        after.overrides.push(b);
      }
      for (const m of plan.moves) {
        backup.records.push({ id: m.id, occurrence: m.from });
        after.records.push({ id: m.id, occurrence: m.to });
      }
    }
    result.backfilled = after.overrides.length;
    result.moved = after.records.length;
    if (options.dryRun || (after.overrides.length === 0 && after.records.length === 0)) return result;

    // Back up first, and never overwrite an earlier backup: if this can't be written, nothing is.
    fs.mkdirSync(options.backupDir, { recursive: true });
    const backupFile = path.join(options.backupDir, `renumber-override-occurrences-${backup.capturedAt.replace(/[:.]/g, '-')}.json`);
    fs.writeFileSync(backupFile, JSON.stringify(backup, null, 2), { flag: 'wx' });
    result.backupFile = backupFile;

    for (const b of after.overrides) {
      await tx.workoutLiftOverride.update({ where: { id: b.id }, data: { replacedByOccurrence: b.replacedByOccurrence } });
    }
    await setOccurrences(tx, after.records);
    // Read back before committing: a mismatch rolls the whole run back.
    await verify(tx, after.overrides, after.records);
    return result;
  });
}

/** Puts back every value a backup holds. Running it again changes nothing. */
export async function restore(prisma: PrismaClient, backup: Backup): Promise<void> {
  await withEveryUsersRows(prisma, async (tx) => {
    for (const o of backup.overrides) {
      await tx.workoutLiftOverride.update({ where: { id: o.id }, data: { replacedByOccurrence: o.replacedByOccurrence } });
    }
    await setOccurrences(tx, backup.records);
    await verify(tx, backup.overrides, backup.records);
  });
}

/** Reads and checks a backup file, so --restore never acts on a malformed one. */
export function readBackup(file: string): Backup {
  const data = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<Backup>;
  const ok =
    typeof data.capturedAt === 'string' &&
    Array.isArray(data.overrides) &&
    Array.isArray(data.records) &&
    data.overrides.every((o) => typeof o.id === 'string' && (o.replacedByOccurrence === null || Number.isInteger(o.replacedByOccurrence))) &&
    data.records.every((r) => typeof r.id === 'string' && Number.isInteger(r.occurrence));
  if (!ok) throw new Error(`${file} is not a renumber-override-occurrences backup`);
  return data as Backup;
}

async function main(argv: readonly string[]): Promise<void> {
  const arg = (name: string) => {
    const i = argv.indexOf(name);
    return i === -1 ? undefined : argv[i + 1];
  };
  const prisma = new PrismaClient();
  try {
    const restoreFile = arg('--restore');
    if (restoreFile) {
      const backup = readBackup(restoreFile);
      await restore(prisma, backup);
      console.log(`Restored ${backup.overrides.length} override(s) and ${backup.records.length} set(s) from ${restoreFile}.`);
      return;
    }
    const dryRun = argv.includes('--dry-run');
    const deployed = arg('--deployed-on');
    if (!deployed || !/^\d{4}-\d{2}-\d{2}$/.test(deployed)) {
      throw new Error('--deployed-on <YYYY-MM-DD> is required: the day the #1637 release reached production');
    }
    const deployedOn = new Date(`${deployed}T00:00:00Z`);
    const result = await run(prisma, {
      dryRun,
      deployedOn,
      backupDir: arg('--backup-dir') ?? path.join(process.cwd(), 'backups'),
      userId: arg('--user'),
    });
    console.log(`${dryRun ? 'Dry run: would change' : 'Changed'} ${result.workouts} workout(s): ${result.backfilled} replace(s) backfilled, ${result.moved} set(s) moved.`);
    for (const s of result.skipped) {
      console.log(`  sets not moved (${s.reason}): user ${s.userId}, program ${s.program}, macrocycle ${s.macrocycleNum}, workout ${s.workoutNum}`);
    }
    if (result.backupFile) console.log(`Backup: ${result.backupFile} (undo with --restore ${result.backupFile})`);
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
}
