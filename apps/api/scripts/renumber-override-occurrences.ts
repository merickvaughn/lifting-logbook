/**
 * One-time data migration for #1637, run by hand after the release that adds
 * `workout_lift_override.replacedByOccurrence` has deployed. Runbook: docs/runbooks/renumber-override-occurrences.md.
 *
 * Before #1637 a workout numbered each planned lift by its position (the nth of that lift in the
 * plan), and the logger stored each set under that number. #1637 numbers a planned lift by its
 * identity: a spec lift is its nth spec row, a swap is the occurrence stored on its row. And a
 * replace or remove saved before #1637 acted on every occurrence of its lift; now a row acts on
 * one. For a workout with a replace or remove saved before #1637, this script:
 *
 * 1. Backfills each such replace's `replacedByOccurrence` with the number replay gives it today
 *    (`replaceOccurrences`), so a later re-save can no longer renumber it.
 * 2. Where a replace or remove acted on more than one occurrence, points its row at the first and
 *    adds a row for each other one, with the same write time, so the plan lists what it did.
 * 3. Moves the workout's logged sets from the occurrence each planned lift had before #1637 to the
 *    one it has now, where the two differ: on a day with a swap to a lift the day also plans, the
 *    numbers changed places, and the sets would otherwise show under the other slot.
 *
 * A workout's sets are left where they are, and the workout reported, when moving them can't be
 * done safely: it already has an override saved after #1637 (its numbers are already the new
 * kind; a remove written from --deployed-on on counts as one), the plan can't be rebuilt as it
 * was (two of its rows share a write time, so their order isn't known), an affected lift has a
 * set dated from the deploy on (it may have been logged under the new numbers; `lift_record`
 * keeps no write time), moving the sets would land some on an occurrence that holds sets of its
 * own, or a set it would move is one an import's undo finds by its natural key.
 *
 * It connects as the migrator/owner role (DATABASE_URL) because it works across every user, and
 * runs in one transaction that turns FORCE ROW LEVEL SECURITY off and back on (`withEveryUsersRows`),
 * so it locks the tables until it commits: run it while nobody is using the app. Before writing,
 * it saves every row it will change, with its prior value, to a JSON file in --backup-dir, and
 * refuses to write if it can't. It reads every changed row back before committing. --restore puts
 * the saved values back the same way, deletes the rows it added, and can be run again safely.
 * --user limits a run to one user. A dry run makes the same changes and rolls them back.
 *
 * Usage (from apps/api, after `npm run build -w @lifting-logbook/core -w @lifting-logbook/types`):
 *   npx ts-node scripts/renumber-override-occurrences.ts --deployed-on <YYYY-MM-DD> --dry-run [--user <userId>]
 *   npx ts-node scripts/renumber-override-occurrences.ts --deployed-on <YYYY-MM-DD> --backup-dir <dir> [--user <userId>]
 *   npx ts-node scripts/renumber-override-occurrences.ts --restore <backup.json>
 */
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import {
  LiftOverride,
  LiftingProgramSpec,
  applyLiftOverrides,
  isSameLift,
  liftRecordNaturalKey,
  replaceOccurrences,
} from '@lifting-logbook/core';
import { HybridLiftingProgramSpecRepository } from '../src/adapters/prisma/hybrid-program-spec.repository';
import { InMemoryLiftingProgramSpecRepository } from '../src/adapters/in-memory/lifting-program-spec.adapter';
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
  /** When the row was last written: the order rows replay in, with the id breaking a tie. */
  createdAt?: Date;
}

/** One logged set, with its id: only what the renumbering reads. */
export interface RecordRow {
  id: string;
  lift: string;
  occurrence: number;
  complex: string | null;
  date: Date;
  /** Absent in tests that don't need it: any set number then counts as the same. */
  setNum?: number;
}

export type SkipReason = 'already-new' | 'plan-differs' | 'logged-since-deploy' | 'occurrence-taken' | 'in-import-batch';

/** What the script changes in one workout. */
export interface WorkoutPlan {
  backfills: { id: string; replacedByOccurrence: number }[];
  /**
   * A replace or remove saved before #1637 acted on every occurrence of its lift; now a row acts
   * on one. Where that changes the plan, the row is pointed at the first occurrence it acted on
   * (`retargets`) and a row is added for each other one (`inserts`, replayed right after it).
   */
  retargets?: { id: string; occurrence: number }[];
  inserts?: (OverrideRow & { after: string })[];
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
 * written, its logged sets, the day #1637 deployed, and the ids of the sets an import's undo
 * still holds by key. Pure, so the decisions are unit-tested without a database.
 */
export function planWorkout(
  dayLifts: readonly string[],
  rows: readonly OverrideRow[],
  records: readonly RecordRow[],
  deployedOn: Date,
  imported: ReadonlySet<string> = new Set(),
): WorkoutPlan {
  // A remove saved before #1637 dropped every occurrence of its lift; one saved since drops one.
  // Both store occurrence 0, so a remove written from the deploy on counts as new (below).
  const legacy = rows.filter(
    (r) => (r.action === 'replace' && r.replacedByOccurrence === null) || (r.action === 'remove' && r.occurrence === 0),
  );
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
  // names an occurrence, or a remove written from the deploy on. Its sets were logged under the new
  // numbers, so the old plan can't tell where they were.
  const isNew = (r: OverrideRow) =>
    r.replacedByOccurrence !== null ||
    ((r.action === 'replace' || r.action === 'remove') && r.occurrence > 0) ||
    (r.action === 'remove' && r.createdAt !== undefined && r.createdAt >= deployedOn);
  if (rows.some(isNew)) return { backfills, moves: [], skipped: 'already-new' };

  const before = legacyApplyLiftOverrides(dayLifts, overrides).planned;
  const sameLifts = (now: readonly { lift: string }[]) =>
    now.length === before.length && now.every((l, i) => l.lift === before[i]?.lift);
  const backfilled = overrides.map((o, i) => (given[i] === undefined ? o : { ...o, replacedByOccurrence: given[i] }));
  let now = applyLiftOverrides(dayLifts, backfilled).planned;
  let rewrite: Pick<WorkoutPlan, 'backfills' | 'retargets' | 'inserts'> = { backfills };
  if (!sameLifts(now)) {
    const expanded = expandLegacy(dayLifts, rows);
    const ties = rows.some((r) => r.createdAt && rows.some((s) => s !== r && s.createdAt?.getTime() === r.createdAt?.getTime()));
    const xGiven = replaceOccurrences(dayLifts, expanded.map(toOverride));
    const xRows = expanded.map((r, i) => {
      const occurrence = xGiven[i];
      return r.action === 'replace' && occurrence !== undefined ? { ...r, replacedByOccurrence: occurrence } : r;
    });
    const xNow = applyLiftOverrides(dayLifts, xRows.map(toOverride)).planned;
    if (ties || !sameLifts(xNow)) return { backfills, moves: [], skipped: 'plan-differs' };
    const original = new Map(rows.map((r) => [r.id, r]));
    now = xNow;
    rewrite = {
      backfills: xRows.flatMap((r) =>
        original.has(r.id) && r.action === 'replace' && r.replacedByOccurrence !== null
          ? [{ id: r.id, replacedByOccurrence: r.replacedByOccurrence }]
          : [],
      ),
      retargets: xRows.flatMap((r) => {
        const was = original.get(r.id);
        return was && was.occurrence !== r.occurrence ? [{ id: r.id, occurrence: r.occurrence }] : [];
      }),
      inserts: xRows.flatMap((r) => {
        const after = r.id.split('~')[0] ?? r.id;
        return original.has(r.id) ? [] : [{ ...r, after }];
      }),
    };
  }

  const was = positional(before.map((l) => l.lift));
  const changes = now.flatMap((l, i) => {
    const from = was[i] ?? 0;
    const to = l.occurrence ?? 0;
    return from === to ? [] : [{ lift: l.lift, from, to }];
  });
  if (changes.length === 0) return { ...rewrite, moves: [] };

  // Where the sets stay put, so do the rows: the plain backfill changes no plan.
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
  const moves = ordinary.flatMap((r) => {
    const change = moved(r);
    return change ? [{ id: r.id, from: r.occurrence, to: change.to }] : [];
  });
  // A complex's set isn't moved, but it shares the natural key (date, lift, occurrence, set
  // number), and an import can store one at a low occurrence: a move onto its key would collide.
  const movingIds = new Set(moves.map((m) => m.id));
  const onComplexKey = moves.some((m) => {
    const r = ordinary.find((x) => x.id === m.id);
    return records.some(
      (x) =>
        x.complex !== null &&
        !movingIds.has(x.id) &&
        r !== undefined &&
        x.lift === r.lift &&
        x.occurrence === m.to &&
        x.date.getTime() === r.date.getTime() &&
        (x.setNum === undefined || r.setNum === undefined || x.setNum === r.setNum),
    );
  });
  if (taken || onComplexKey) return { backfills, moves: [], skipped: 'occurrence-taken' };
  // An import's undo finds its sets by natural key, occurrence included: a moved set would no
  // longer be found, or another set be found in its place. `imported` holds the sets whose key,
  // before or after the move, an import batch holds.
  if (moves.some((m) => imported.has(m.id))) return { backfills, moves: [], skipped: 'in-import-batch' };
  return { ...rewrite, moves };
}

/**
 * The rows rewritten so each replace or remove saved before #1637 acts on what it acted on then:
 * every occurrence of its lift the plan listed when it applied. The first keeps the row's id,
 * pointed at that occurrence; each other one is a new row, `<id>~<nn>`, which replays right after
 * it: it has the same write time, and an id that extends another sorts after it under any
 * collation. `planWorkout` doesn't expand a workout where another row shares that write time.
 */
function expandLegacy(dayLifts: readonly string[], rows: readonly OverrideRow[]): OverrideRow[] {
  const out: OverrideRow[] = [];
  for (const r of rows) {
    if (r.action !== 'replace' && r.action !== 'remove') {
      out.push(r);
      continue;
    }
    // Counted before a Combine folds the list, as the old replay acted on the unfolded list.
    const unfolded = out.filter((o) => o.action !== 'combine' && o.action !== 'keep').map(toOverride);
    const listed = applyLiftOverrides(dayLifts, unfolded)
      .planned.filter((l) => l.lift === r.lift)
      .map((l) => l.occurrence ?? 0);
    if (listed.length === 0) {
      out.push(r);
      continue;
    }
    listed.forEach((occurrence, n) =>
      out.push(n === 0 ? { ...r, occurrence } : { ...r, id: `${r.id}~${String(n).padStart(2, '0')}`, occurrence }),
    );
  }
  return out;
}

/** The backup file's contents: every row the script changes, with the value it had. */
export interface Backup {
  capturedAt: string;
  overrides: { id: string; replacedByOccurrence: number | null }[];
  /** Replace and remove rows the run pointed at another occurrence, with the one they had. */
  retargeted: { id: string; occurrence: number }[];
  /** Override rows the run added, which a restore deletes. */
  created: string[];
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
    SELECT row_security_active('workout_lift_override') OR row_security_active('lift_record')
      OR row_security_active('import_batch') AS hidden`;
  return rows[0]?.hidden !== false;
}

/** Thrown to roll a dry run's transaction back, carrying its result out. */
class RollBack<T> {
  constructor(readonly result: T) {}
}

/**
 * Runs `fn` in one transaction that can see every user's overrides and sets. The migrator owns the
 * tables but isn't a superuser or BYPASSRLS, and they have FORCE ROW LEVEL SECURITY, so it sees no
 * rows (ADR-042). As the macrocycle runbook does, this turns FORCE off with
 * `macrocycle_set_forced_rls(false)` for the transaction and back on before it commits. The ALTER
 * TABLE locks the nine tables until then, so run it while nobody is using the app, dry run
 * included. If anything fails, the transaction rolls back, FORCE included; with `commit` false it
 * always rolls back.
 */
async function withEveryUsersRows<T>(prisma: PrismaClient, fn: (tx: Tx) => Promise<T>, commit = true): Promise<T> {
  try {
    return await runInteractive(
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
        if (!commit) throw new RollBack(result);
        if (forced) await tx.$executeRaw`SELECT "macrocycle_set_forced_rls"(true)`;
        return result;
      },
      { maxWait: 60_000, timeout: 300_000 },
    );
  } catch (err) {
    if (err instanceof RollBack) return err.result as T;
    throw err;
  }
}

/**
 * Reads back every changed row and throws if one doesn't hold the value it should: `created` rows
 * must exist and `deleted` ones must not.
 */
async function verify(
  tx: Tx,
  want: Pick<Backup, 'overrides' | 'retargeted' | 'records'> & { created?: readonly string[]; deleted?: readonly string[] },
): Promise<void> {
  const ids = [...want.overrides, ...want.retargeted].map((x) => x.id).concat(want.created ?? [], want.deleted ?? []);
  const o = await tx.workoutLiftOverride.findMany({ where: { id: { in: ids } } });
  const r = await tx.liftRecord.findMany({ where: { id: { in: want.records.map((x) => x.id) } } });
  const oById = new Map(o.map((x) => [x.id, x]));
  const rById = new Map(r.map((x) => [x.id, x.occurrence]));
  const bad = [
    ...want.overrides.filter((x) => oById.get(x.id)?.replacedByOccurrence !== x.replacedByOccurrence).map((x) => `override ${x.id}`),
    ...want.retargeted.filter((x) => oById.get(x.id)?.occurrence !== x.occurrence).map((x) => `override ${x.id}`),
    ...(want.created ?? []).filter((id) => !oById.has(id)).map((id) => `override ${id} (not created)`),
    ...(want.deleted ?? []).filter((id) => oById.has(id)).map((id) => `override ${id} (not deleted)`),
    ...want.records.filter((x) => rById.get(x.id) !== x.occurrence).map((x) => `lift_record ${x.id}`),
  ];
  if (bad.length > 0) throw new Error(`read-back mismatch on ${bad.length} row(s): ${bad.slice(0, 10).join(', ')}`);
}

export interface RunResult {
  /** Workouts the run changes. */
  workouts: number;
  backfilled: number;
  /** Replace and remove rows pointed at an occurrence, and rows added beside them. */
  retargeted: number;
  created: number;
  moved: number;
  skipped: { userId: string; program: string; macrocycleNum: number; workoutNum: number; reason: SkipReason }[];
  backupFile?: string;
}

/**
 * Plans every workout with a replace or remove that may predate #1637 and, unless `dryRun`,
 * applies the plan.
 */
export async function run(
  prisma: PrismaClient,
  options: { dryRun: boolean; backupDir?: string | undefined; deployedOn: Date; userId?: string | undefined },
): Promise<RunResult> {
  const builtIn = new InMemoryLiftingProgramSpecRepository();
  const specs = new Map<string, LiftingProgramSpec[]>();
  // The natural keys each user's import batches for a program hold.
  const importedKeys = new Map<string, Set<string>>();
  const done = await withEveryUsersRows(prisma, async (tx) => {
    const workouts = await tx.workoutLiftOverride.findMany({
      where: {
        OR: [
          { action: 'replace', replacedByOccurrence: null },
          { action: 'remove', occurrence: 0 },
        ],
        ...(options.userId && { userId: options.userId }),
      },
      distinct: ['userId', 'program', 'macrocycleNum', 'workoutNum'],
      select: { userId: true, program: true, macrocycleNum: true, workoutNum: true },
    });
    const backup: Backup = { capturedAt: new Date().toISOString(), overrides: [], retargeted: [], created: [], records: [] };
    const after: Backup = { ...backup, overrides: [], retargeted: [], created: [], records: [] };
    const inserts: Parameters<typeof tx.workoutLiftOverride.create>[0]['data'][] = [];
    const result: RunResult = { workouts: 0, backfilled: 0, retargeted: 0, created: 0, moved: 0, skipped: [] };

    for (const w of workouts) {
      const specKey = `${w.userId}\u0000${w.program}`;
      let spec = specs.get(specKey);
      if (!spec) {
        // A custom program's spec keeps FORCE on, so it's read as its owner.
        await tx.$executeRaw`SELECT set_config('app.current_user_id', ${w.userId}, true)`;
        // The repository reads only `customProgram`, which the transaction client has.
        spec = await new HybridLiftingProgramSpecRepository(tx as PrismaClient, w.userId, builtIn).getProgramSpec(w.program);
        specs.set(specKey, spec);
      }
      const dayLifts = workoutDayRows(w.program, w.workoutNum, spec).dayRows.map((r) => r.lift);
      const where = { userId: w.userId, program: w.program, macrocycleNum: w.macrocycleNum, workoutNum: w.workoutNum };
      const rows = await tx.workoutLiftOverride.findMany({ where, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
      const records = await tx.liftRecord.findMany({
        where,
        select: { id: true, lift: true, occurrence: true, complex: true, date: true, macrocycleNum: true, workoutNum: true, setNum: true },
      });
      let keys = importedKeys.get(specKey);
      if (!keys) {
        const batches = await tx.importBatch.findMany({ where: { userId: w.userId, program: w.program }, select: { preImage: true } });
        keys = new Set(batches.flatMap((b) => Object.keys((b.preImage ?? {}) as Record<string, unknown>)));
        importedKeys.set(specKey, keys);
      }
      const held = keys;
      // A batch's key for a set at this occurrence: today's, or one saved before #884, which has no
      // date and which undo matches at occurrence 0 on any date.
      const heldAt = (r: (typeof records)[number], occurrence: number) =>
        held.has(liftRecordNaturalKey({ ...r, occurrence })) ||
        (occurrence === 0 && held.has(`${r.macrocycleNum}:${r.workoutNum}:${r.lift}:${r.setNum}`));
      const imported = new Set(records.filter((r) => heldAt(r, r.occurrence)).map((r) => r.id));
      let plan = planWorkout(dayLifts, rows, records, options.deployedOn, imported);
      // A set may also move onto a key a batch holds: that batch's undo would then find it.
      const recordById = new Map(records.map((r) => [r.id, r]));
      if (plan.moves.some((m) => { const r = recordById.get(m.id); return r !== undefined && heldAt(r, m.to); })) {
        plan = planWorkout(dayLifts, rows, records, options.deployedOn, new Set(plan.moves.map((m) => m.id)));
      }
      if (plan.skipped) result.skipped.push({ ...w, reason: plan.skipped });
      const retargets = plan.retargets ?? [];
      const added = plan.inserts ?? [];
      if (plan.backfills.length + retargets.length + added.length + plan.moves.length > 0) result.workouts++;
      for (const b of plan.backfills) {
        backup.overrides.push({ id: b.id, replacedByOccurrence: null });
        after.overrides.push(b);
      }
      const byId = new Map(rows.map((r) => [r.id, r]));
      for (const t of retargets) {
        backup.retargeted.push({ id: t.id, occurrence: byId.get(t.id)?.occurrence ?? 0 });
        after.retargeted.push(t);
      }
      for (const a of added) {
        backup.created.push(a.id);
        after.created.push(a.id);
        inserts.push({
          ...where,
          id: a.id,
          lift: a.lift,
          action: a.action,
          replacedBy: a.replacedBy,
          occurrence: a.occurrence,
          replacedByOccurrence: a.replacedByOccurrence,
          ...(a.createdAt && { createdAt: a.createdAt }),
        });
      }
      for (const m of plan.moves) {
        backup.records.push({ id: m.id, occurrence: m.from });
        after.records.push({ id: m.id, occurrence: m.to });
      }
    }
    result.backfilled = after.overrides.length;
    result.retargeted = after.retargeted.length;
    result.created = after.created.length;
    result.moved = after.records.length;
    if (result.workouts === 0) return result;
    if (!options.dryRun) {
      if (!options.backupDir) throw new Error('--backup-dir is required to apply: the backup is the only way back');
      // Back up first, and never overwrite an earlier backup: if this can't be written, nothing
      // is. It's saved as .pending and renamed once the transaction commits, so a file left
      // .pending describes a run that rolled back.
      fs.mkdirSync(options.backupDir, { recursive: true });
      const backupFile = path.join(options.backupDir, `renumber-override-occurrences-${backup.capturedAt.replace(/[:.]/g, '-')}.json`);
      if (fs.existsSync(backupFile)) throw new Error(`${backupFile} already exists`);
      fs.writeFileSync(`${backupFile}.pending`, JSON.stringify(backup, null, 2), { flag: 'wx' });
      result.backupFile = backupFile;
    }

    // A dry run makes these writes too, and rolls them back, so a write that would fail fails
    // there first, and its time includes them.
    for (const b of after.overrides) {
      await tx.workoutLiftOverride.update({ where: { id: b.id }, data: { replacedByOccurrence: b.replacedByOccurrence } });
    }
    // Retargets first: a legacy row leaves occurrence 0, which an added row may then take.
    for (const t of after.retargeted) {
      await tx.workoutLiftOverride.update({ where: { id: t.id }, data: { occurrence: t.occurrence } });
    }
    for (const data of inserts) await tx.workoutLiftOverride.create({ data });
    await setOccurrences(tx, after.records);
    // Read back before committing: a mismatch rolls the whole run back.
    await verify(tx, after);
    return result;
  }, !options.dryRun);
  // Committed: the backup now describes changes that are in the database.
  if (done.backupFile) fs.renameSync(`${done.backupFile}.pending`, done.backupFile);
  return done;
}

export interface RestoreResult {
  overrides: number;
  /** Override rows pointed back at the occurrence they had, and rows the run added deleted. */
  retargeted: number;
  deleted: number;
  records: number;
  /** Backed-up rows that no longer exist: an override re-saved or deleted, a set deleted. */
  missing: string[];
  /** Rows left where they are because another row now holds the occurrence they had. */
  blocked: string[];
}

/**
 * Puts back every value a backup holds that it still can, and reads them back. The app keeps
 * changing rows after an apply, so a row that no longer exists is skipped, as is a set whose old
 * occurrence another set has taken since; both are reported. Running it again changes nothing.
 */
export async function restore(prisma: PrismaClient, backup: Backup): Promise<RestoreResult> {
  return withEveryUsersRows(prisma, async (tx) => {
    // The rows the run added go first, freeing the occurrences the retargeted rows go back to.
    const { count: deleted } = await tx.workoutLiftOverride.deleteMany({ where: { id: { in: backup.created } } });
    const blocked: string[] = [];
    const liveRetargeted = await tx.workoutLiftOverride.findMany({ where: { id: { in: backup.retargeted.map((o) => o.id) } } });
    const wasOccurrence = new Map(backup.retargeted.map((o) => [o.id, o.occurrence]));
    const retargeted: Backup['retargeted'] = [];
    for (const o of liveRetargeted) {
      const occurrence = wasOccurrence.get(o.id) ?? o.occurrence;
      if (o.occurrence === occurrence) continue;
      const { userId, program, macrocycleNum, workoutNum, lift, action } = o;
      const holder = await tx.workoutLiftOverride.findFirst({
        where: { userId, program, macrocycleNum, workoutNum, lift, action, occurrence },
        select: { id: true },
      });
      if (holder) {
        blocked.push(`override ${o.id}`);
        continue;
      }
      await tx.workoutLiftOverride.update({ where: { id: o.id }, data: { occurrence } });
      retargeted.push({ id: o.id, occurrence });
    }

    const liveOverrides = new Set(
      (await tx.workoutLiftOverride.findMany({ where: { id: { in: backup.overrides.map((o) => o.id) } }, select: { id: true } })).map((o) => o.id),
    );
    const overrides = backup.overrides.filter((o) => liveOverrides.has(o.id));
    for (const o of overrides) {
      await tx.workoutLiftOverride.update({ where: { id: o.id }, data: { replacedByOccurrence: o.replacedByOccurrence } });
    }

    const target = new Map(backup.records.map((r) => [r.id, r.occurrence]));
    const live = await tx.liftRecord.findMany({ where: { id: { in: backup.records.map((r) => r.id) } } });
    let moving = live.filter((r) => r.occurrence !== target.get(r.id));
    // A set can't go back where another set now is. Leaving it may block one that was to take its
    // place, so check again until nothing changes.
    for (let changed = true; changed; ) {
      changed = false;
      const movingIds = moving.map((r) => r.id);
      for (const r of moving) {
        const { userId, program, macrocycleNum, workoutNum, date, lift, setNum } = r;
        const occurrence = target.get(r.id) ?? r.occurrence;
        const holder = await tx.liftRecord.findFirst({
          where: { userId, program, macrocycleNum, workoutNum, date, lift, setNum, occurrence, id: { notIn: movingIds } },
          select: { id: true },
        });
        if (holder) {
          blocked.push(`lift_record ${r.id}`);
          moving = moving.filter((m) => m.id !== r.id);
          changed = true;
          break;
        }
      }
    }
    const records = moving.map((r) => ({ id: r.id, occurrence: target.get(r.id) ?? r.occurrence }));
    await setOccurrences(tx, records);
    await verify(tx, { overrides, retargeted, records, deleted: backup.created });

    const liveRecords = new Set(live.map((r) => r.id));
    const liveRetargetedIds = new Set(liveRetargeted.map((o) => o.id));
    return {
      overrides: overrides.length,
      retargeted: retargeted.length,
      deleted,
      records: records.length,
      missing: [
        ...backup.overrides.filter((o) => !liveOverrides.has(o.id)).map((o) => `override ${o.id}`),
        // A replace that was both backfilled and retargeted is listed once, above.
        ...backup.retargeted
          .filter((o) => !liveRetargetedIds.has(o.id) && !backup.overrides.some((b) => b.id === o.id))
          .map((o) => `override ${o.id}`),
        ...backup.records.filter((r) => !liveRecords.has(r.id)).map((r) => `lift_record ${r.id}`),
      ],
      blocked,
    };
  });
}

/** Reads and checks a backup file, so --restore never acts on a malformed one. */
export function readBackup(file: string): Backup {
  const data = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<Backup>;
  const ok =
    typeof data.capturedAt === 'string' &&
    Array.isArray(data.overrides) &&
    Array.isArray(data.records) &&
    Array.isArray(data.retargeted) &&
    Array.isArray(data.created) &&
    data.retargeted.every((o) => typeof o.id === 'string' && Number.isInteger(o.occurrence)) &&
    data.created.every((id) => typeof id === 'string') &&
    data.overrides.every((o) => typeof o.id === 'string' && (o.replacedByOccurrence === null || Number.isInteger(o.replacedByOccurrence))) &&
    data.records.every((r) => typeof r.id === 'string' && Number.isInteger(r.occurrence));
  if (!ok) throw new Error(`${file} is not a renumber-override-occurrences backup`);
  return data as Backup;
}

async function main(argv: readonly string[]): Promise<void> {
  const arg = (name: string) => {
    const i = argv.indexOf(name);
    const value = i === -1 ? undefined : argv[i + 1];
    if (i !== -1 && (value === undefined || value.startsWith('--'))) throw new Error(`${name} needs a value`);
    return value;
  };
  // Checked before connecting, so a mistyped command never holds the tables.
  const known = new Set(['--restore', '--dry-run', '--deployed-on', '--backup-dir', '--user']);
  const unknown = argv.filter((a) => a.startsWith('--') && !known.has(a));
  if (unknown.length > 0) throw new Error(`unknown option(s): ${unknown.join(', ')}`);
  if (!arg('--restore') && !argv.includes('--dry-run') && !arg('--backup-dir')) {
    throw new Error('--backup-dir is required to apply: the backup is the only way back');
  }
  const prisma = new PrismaClient();
  try {
    const restoreFile = arg('--restore');
    if (restoreFile) {
      const restored = await restore(prisma, readBackup(restoreFile));
      console.log(
        `Restored ${restored.overrides} override(s), pointed ${restored.retargeted} back, deleted ${restored.deleted} the run added, and moved ${restored.records} set(s) back, from ${restoreFile}.`,
      );
      for (const m of restored.missing) console.log(`  no longer exists, skipped: ${m}`);
      for (const b of restored.blocked) console.log(`  its old occurrence is taken, left where it is: ${b}`);
      return;
    }
    const started = Date.now();
    const dryRun = argv.includes('--dry-run');
    const deployed = arg('--deployed-on');
    if (!deployed || !/^\d{4}-\d{2}-\d{2}$/.test(deployed)) {
      throw new Error('--deployed-on <YYYY-MM-DD> is required: the day the #1637 release reached production');
    }
    const deployedOn = new Date(`${deployed}T00:00:00Z`);
    const result = await run(prisma, {
      dryRun,
      deployedOn,
      backupDir: arg('--backup-dir'),
      userId: arg('--user'),
    });
    console.log(
      `${dryRun ? 'Dry run, rolled back: would change' : 'Changed'} ${result.workouts} workout(s): ${result.backfilled} replace(s) backfilled, ${result.retargeted} override(s) pointed at an occurrence, ${result.created} added, ${result.moved} set(s) moved, in ${((Date.now() - started) / 1000).toFixed(1)} s.`,
    );
    for (const s of result.skipped) {
      console.log(`  sets not moved (${s.reason}): user ${s.userId}, program ${s.program}, macrocycle ${s.macrocycleNum}, workout ${s.workoutNum}`);
    }
    if (result.backupFile) console.log(`Backup: ${result.backupFile} (undo with --restore ${result.backupFile})`);
    else if (!dryRun) console.log('Nothing to change, so no backup was written.');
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
