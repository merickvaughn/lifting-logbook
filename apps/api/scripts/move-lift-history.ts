/**
 * One-off data move for #2845, run by hand once the release that adds Cable Lateral Raise to the
 * catalog has deployed. Runbook: docs/runbooks/move-lift-history.md.
 *
 * Import stored an RPT sheet's `C. Lat Raise` rows under `lateral-raise`, and keeps no record of the
 * spelling a row came from. Which rows were cable is known only from the lifter's sheets, so this
 * script doesn't decide: it reads a plan file naming each row to move by id, built from that
 * evidence, and moves exactly those rows from one lift to another for one user:
 *
 * - `lift_record`, `training_max`, `training_max_history` and `custom_program_spec` rows, by id;
 * - optionally, training maxes to create for the `from` lift (the max an import overwrote, taken
 *   from its batch pre-image), each refused if the program already has one.
 *
 * It runs in one transaction scoped to the plan's user (`app.current_user_id`, so row-level
 * security shows that user's rows to the migrator). It refuses the whole plan when a named row is
 * missing, belongs to another user or isn't on `from`, or when a moved set or max would collide
 * with one already on `to`. Before writing, it saves each row's id and lift, and the ids of the rows
 * it creates, to a JSON file in --backup-dir, and refuses to write if it can't. It reads every
 * change back before committing. A dry run makes the same changes and rolls them back. --restore
 * puts the saved lifts back and deletes the created rows, and can be run again safely.
 *
 * Usage (from apps/api):
 *   npx ts-node scripts/move-lift-history.ts --plan <plan.json> --dry-run
 *   npx ts-node scripts/move-lift-history.ts --plan <plan.json> --backup-dir <dir>
 *   npx ts-node scripts/move-lift-history.ts --restore <backup.json>
 */
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { PrismaExecutor, runInteractive } from '../src/adapters/prisma/prisma-tx.util';

type Tx = PrismaExecutor;

/** The tables a plan can move rows in, by their name in the plan and backup. */
const TABLES = ['liftRecord', 'trainingMax', 'trainingMaxHistory', 'customProgramSpec'] as const;
type Table = (typeof TABLES)[number];

// A move and its restore get the same budget: the migrator connection is remote, and Prisma's
// default 5 s would end the transaction before scopeTo's 40 s lock timeout could fire.
const TX_OPTIONS = { maxWait: 60_000, timeout: 120_000 };

interface CreatedMax {
  program: string;
  weight: number;
  /** ISO date, as the import pre-image has it. */
  dateUpdated: string;
}

export interface MovePlan {
  userId: string;
  from: string;
  to: string;
  rows: Partial<Record<Table, string[]>>;
  /** Training maxes to create for `from`, one per program. */
  createFromMaxes?: CreatedMax[];
}

export interface MoveBackup {
  userId: string;
  from: string;
  to: string;
  capturedAt: string;
  /** Every row moved, with the lift it had. */
  moved: Partial<Record<Table, { id: string; lift: string }[]>>;
  /** The ids of the training maxes created. */
  createdMaxIds: string[];
}

type Counts = Record<Table | 'createdMaxes', number>;

/** Thrown when the plan doesn't match the database; nothing is written. */
export class PlanMismatchError extends Error {}

/** Checks a plan's shape before anything connects. */
export function parsePlan(raw: unknown): MovePlan {
  const plan = raw as MovePlan;
  const text = (v: unknown) => typeof v === 'string' && v.length > 0;
  if (!plan || !text(plan.userId) || !text(plan.from) || !text(plan.to) || typeof plan.rows !== 'object') {
    throw new Error('A plan needs userId, from, to and rows');
  }
  if (plan.from === plan.to) throw new Error('from and to are the same lift');
  for (const key of Object.keys(plan.rows)) {
    if (!(TABLES as readonly string[]).includes(key)) throw new Error(`Unknown table in plan: ${key}`);
    const ids = plan.rows[key as Table];
    if (!Array.isArray(ids) || !ids.every(text)) throw new Error(`rows.${key} must be a list of ids`);
    if (new Set(ids).size !== ids.length) throw new Error(`rows.${key} names a row twice`);
  }
  for (const max of plan.createFromMaxes ?? []) {
    if (!text(max.program) || !Number.isFinite(max.weight) || max.weight <= 0 || Number.isNaN(Date.parse(max.dateUpdated))) {
      throw new Error('Each createFromMaxes entry needs program, a positive weight and dateUpdated');
    }
  }
  const programs = (plan.createFromMaxes ?? []).map((max) => max.program);
  if (new Set(programs).size !== programs.length) throw new Error('createFromMaxes names a program twice');
  return plan;
}

/**
 * Checks a backup file before a restore trusts it. A missing `createdMaxIds` would otherwise
 * become an empty filter, and the restore would delete every max the user has on `from`.
 */
export function parseBackup(raw: unknown): MoveBackup {
  const b = raw as MoveBackup;
  const text = (v: unknown) => typeof v === 'string' && v.length > 0;
  if (!b || !text(b.userId) || !text(b.from) || !text(b.to) || typeof b.moved !== 'object' || b.moved === null) {
    throw new Error('A backup needs userId, from, to and moved');
  }
  if (!Array.isArray(b.createdMaxIds) || !b.createdMaxIds.every(text)) throw new Error('createdMaxIds must be a list of ids');
  for (const [key, rows] of Object.entries(b.moved)) {
    if (!(TABLES as readonly string[]).includes(key)) throw new Error(`Unknown table in backup: ${key}`);
    if (!Array.isArray(rows) || !rows.every((r) => text(r?.id) && text(r?.lift))) {
      throw new Error(`moved.${key} must be a list of { id, lift }`);
    }
  }
  return b;
}

// The four tables have the same `id`, `userId` (or program owner) and `lift` columns; Prisma's
// delegates differ in type, so each access goes through this one switch.
async function readRows(tx: Tx, table: Table, ids: string[]): Promise<{ id: string; lift: string; userId: string }[]> {
  const where = { id: { in: ids } };
  switch (table) {
    case 'liftRecord':
      return tx.liftRecord.findMany({ where, select: { id: true, lift: true, userId: true } });
    case 'trainingMax':
      return tx.trainingMax.findMany({ where, select: { id: true, lift: true, userId: true } });
    case 'trainingMaxHistory':
      return tx.trainingMaxHistory.findMany({ where, select: { id: true, lift: true, userId: true } });
    case 'customProgramSpec': {
      const rows = await tx.customProgramSpec.findMany({ where, select: { id: true, lift: true, program: { select: { userId: true } } } });
      return rows.map((r) => ({ id: r.id, lift: r.lift, userId: r.program.userId }));
    }
  }
}

async function setLift(tx: Tx, table: Table, ids: string[], from: string, to: string): Promise<number> {
  const where = { id: { in: ids }, lift: from };
  const data = { lift: to };
  switch (table) {
    case 'liftRecord':
      return (await tx.liftRecord.updateMany({ where, data })).count;
    case 'trainingMax':
      return (await tx.trainingMax.updateMany({ where, data })).count;
    case 'trainingMaxHistory':
      return (await tx.trainingMaxHistory.updateMany({ where, data })).count;
    case 'customProgramSpec':
      return (await tx.customProgramSpec.updateMany({ where, data })).count;
  }
}

/** Sets and maxes are unique by lift within their key, so a move can't land on one already there. */
async function collisions(tx: Tx, plan: MovePlan): Promise<string[]> {
  const found: string[] = [];
  const recordIds = plan.rows.liftRecord ?? [];
  if (recordIds.length > 0) {
    // One query for the sets and one for everything already on `to`, matched on the natural key.
    const sets = await tx.liftRecord.findMany({ where: { id: { in: recordIds } } });
    const key = (s: (typeof sets)[number]) =>
      [s.userId, s.program, s.macrocycleNum, s.workoutNum, s.date.toISOString(), s.occurrence, s.setNum].join('|');
    const onTo = new Map(
      (await tx.liftRecord.findMany({ where: { userId: plan.userId, lift: plan.to } })).map((s) => [key(s), s.id]),
    );
    for (const s of sets) {
      const clash = onTo.get(key(s));
      if (clash) found.push(`lift_record ${s.id} would collide with ${clash}`);
    }
  }
  const maxIds = plan.rows.trainingMax ?? [];
  const moving = maxIds.length > 0 ? await tx.trainingMax.findMany({ where: { id: { in: maxIds } } }) : [];
  const userMaxes = await tx.trainingMax.findMany({ where: { userId: plan.userId, lift: { in: [plan.from, plan.to] } } });
  for (const m of moving) {
    const clash = userMaxes.find((x) => x.program === m.program && x.lift === plan.to);
    if (clash) found.push(`training_max ${m.id} would collide with ${clash.id}`);
  }
  for (const max of plan.createFromMaxes ?? []) {
    const held = userMaxes.find((x) => x.program === max.program && x.lift === plan.from);
    if (held && !moving.some((m) => m.id === held.id)) {
      found.push(`program ${max.program} already has a ${plan.from} max (${held.id})`);
    }
  }
  return found;
}

async function scopeTo(tx: Tx, userId: string): Promise<void> {
  await tx.$executeRaw`SET LOCAL lock_timeout = '40s'`;
  await tx.$executeRaw`SELECT set_config('app.current_user_id', ${userId}, true)`;
}

/** Thrown to roll a dry run back, carrying its counts out. */
class RollBack {
  constructor(readonly counts: Counts) {}
}

function emptyCounts(): Counts {
  return { liftRecord: 0, trainingMax: 0, trainingMaxHistory: 0, customProgramSpec: 0, createdMaxes: 0 };
}

/**
 * Applies `plan`, or with `dryRun` makes the same changes and rolls them back. `writeBackup` is
 * called with the backup before the first write; it must throw if it can't save it.
 */
export async function runMove(
  prisma: PrismaClient,
  plan: MovePlan,
  opts: { dryRun: boolean; writeBackup?: (backup: MoveBackup) => void },
): Promise<{ counts: Counts; backup: MoveBackup }> {
  let backup: MoveBackup | undefined;
  try {
    const counts = await runInteractive(
      prisma,
      async (tx) => {
        await scopeTo(tx, plan.userId);
        const problems: string[] = [];
        const moved: MoveBackup['moved'] = {};
        for (const table of TABLES) {
          const ids = plan.rows[table] ?? [];
          if (ids.length === 0) continue;
          const rows = await readRows(tx, table, ids);
          const byId = new Map(rows.map((r) => [r.id, r]));
          for (const id of ids) {
            const row = byId.get(id);
            if (!row) problems.push(`${table} ${id} not found for this user`);
            else if (row.userId !== plan.userId) problems.push(`${table} ${id} belongs to another user`);
            else if (row.lift !== plan.from) problems.push(`${table} ${id} is on ${row.lift}, not ${plan.from}`);
          }
          moved[table] = rows.map((r) => ({ id: r.id, lift: r.lift }));
        }
        problems.push(...(await collisions(tx, plan)));
        if (problems.length > 0) throw new PlanMismatchError(`The plan doesn't match the database:\n  ${problems.join('\n  ')}`);

        // The ids of the maxes to create are chosen here, so the backup names them before they exist.
        const toCreate = (plan.createFromMaxes ?? []).map((max) => ({ ...max, id: `move-lift-history-${randomUUID()}` }));
        backup = {
          userId: plan.userId, from: plan.from, to: plan.to, capturedAt: new Date().toISOString(), moved,
          createdMaxIds: toCreate.map((m) => m.id),
        };
        if (!opts.dryRun) opts.writeBackup?.(backup);

        const counts = emptyCounts();
        for (const table of TABLES) {
          const ids = plan.rows[table] ?? [];
          if (ids.length === 0) continue;
          counts[table] = await setLift(tx, table, ids, plan.from, plan.to);
          if (counts[table] !== ids.length) throw new Error(`${table}: moved ${counts[table]} of ${ids.length}`);
        }
        for (const max of toCreate) {
          await tx.trainingMax.create({
            data: { id: max.id, userId: plan.userId, program: max.program, lift: plan.from, weight: max.weight, dateUpdated: new Date(max.dateUpdated) },
          });
          counts.createdMaxes += 1;
        }

        // Read back every change before committing.
        for (const table of TABLES) {
          const ids = plan.rows[table] ?? [];
          if (ids.length === 0) continue;
          const after = await readRows(tx, table, ids);
          const wrong = after.filter((r) => r.lift !== plan.to);
          if (after.length !== ids.length || wrong.length > 0) throw new Error(`${table}: read-back found rows not on ${plan.to}`);
        }
        const created = await tx.trainingMax.count({ where: { id: { in: backup.createdMaxIds }, lift: plan.from } });
        if (created !== toCreate.length) throw new Error('read-back: a created max is missing');

        if (opts.dryRun) throw new RollBack(counts);
        return counts;
      },
      TX_OPTIONS,
    );
    if (!backup) throw new Error('unreachable: no backup');
    return { counts, backup };
  } catch (err) {
    if (err instanceof RollBack && backup) return { counts: err.counts, backup };
    throw err;
  }
}

/** Puts each moved row back on the lift it had and deletes the created maxes. Safe to run again. */
export async function runRestore(prisma: PrismaClient, backup: MoveBackup): Promise<Counts> {
  return runInteractive(prisma, async (tx) => {
    await scopeTo(tx, backup.userId);
    const counts = emptyCounts();
    // Delete the created maxes first: one holds (user, program, from), the key a moved max returns to.
    counts.createdMaxes = (
      await tx.trainingMax.deleteMany({ where: { id: { in: backup.createdMaxIds }, userId: backup.userId, lift: backup.from } })
    ).count;
    // One update per table and old lift; setLift only touches rows still on `to`.
    for (const table of TABLES) {
      const byLift = new Map<string, string[]>();
      for (const row of backup.moved[table] ?? []) byLift.set(row.lift, [...(byLift.get(row.lift) ?? []), row.id]);
      for (const [lift, ids] of byLift) counts[table] += await setLift(tx, table, ids, backup.to, lift);
    }
    for (const table of TABLES) {
      const rows = backup.moved[table] ?? [];
      if (rows.length === 0) continue;
      const after = await readRows(tx, table, rows.map((r) => r.id));
      const want = new Map(rows.map((r) => [r.id, r.lift]));
      if (after.some((r) => want.get(r.id) !== r.lift)) throw new Error(`${table}: read-back found a row not restored`);
    }
    return counts;
  }, TX_OPTIONS);
}

function printCounts(label: string, counts: Counts): void {
  console.log(label);
  console.table(Object.entries(counts).map(([table, rows]) => ({ table, rows })));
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
  const restorePath = argValue(args, '--restore');
  const planPath = argValue(args, '--plan');
  const backupDir = argValue(args, '--backup-dir');
  const dryRun = args.includes('--dry-run');
  if (!restorePath && !planPath) throw new Error('Pass --plan <file> (with --dry-run or --backup-dir) or --restore <backup>');
  if (restorePath && (planPath || dryRun || backupDir)) throw new Error('--restore takes no other flags');
  if (planPath && !dryRun && !backupDir) throw new Error('--backup-dir is required to apply: the backup is the only way back');

  const prisma = new PrismaClient();
  try {
    if (restorePath) {
      const backup = parseBackup(JSON.parse(fs.readFileSync(restorePath, 'utf8')));
      printCounts('Restored rows:', await runRestore(prisma, backup));
      return;
    }
    const plan = parsePlan(JSON.parse(fs.readFileSync(planPath as string, 'utf8')));
    const file = backupDir ? path.join(backupDir, `move-lift-history-${new Date().toISOString().replace(/[:.]/g, '-')}.json`) : '';
    const { counts } = await runMove(prisma, plan, {
      dryRun,
      writeBackup: (backup) => {
        // `wx` refuses to overwrite an earlier backup; the .pending suffix marks a run not yet committed.
        fs.writeFileSync(`${file}.pending`, JSON.stringify(backup, null, 2), { flag: 'wx' });
      },
    });
    if (!dryRun) fs.renameSync(`${file}.pending`, file);
    printCounts(dryRun ? `Dry run, rolled back. ${plan.from} → ${plan.to} would move:` : `Moved ${plan.from} → ${plan.to}. Backup: ${file}`, counts);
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
