import { randomUUID } from 'crypto';
import { Logger } from '@nestjs/common';
import {
  blockRange,
  blockStatus,
  defaultFocusPool,
  expandRollovers,
  isSameLift,
  isWaveEntry,
  keepsFocusMode,
  nextStart,
  parseIsoDate,
  programWorkoutKeys,
  recordLastSessions,
  recordsLastSession,
  resolveDayPrescriptions,
  withoutOwnSession,
  withoutStaleLastReps,
  sessionsFrom,
  withWaveStarts,
  withMacrocycleLength,
  type LiftingProgramSpec,
} from '@lifting-logbook/core';
import type { FocusBlock, FocusBlockResponse, FocusPoolEntry, FocusTarget, LiftRecord, StoredFocusBlock } from '@lifting-logbook/types';
import { DEFAULT_WEIGHT_INCREMENT, isStrengthQuality } from '@lifting-logbook/types/values';
import { RepositoryBundle } from '../ports/factory';
import { FocusBlockConflictError, FocusBlockNotFoundError, FocusBlockStaleError, InvalidRequestError } from '../ports/errors';
import { FocusBlockPatch, IFocusRepository } from '../ports/IFocusRepository';
import { MAX_WORKOUT_NUM } from '../programs/lift-record.limits';
import { isValidWorkoutNum } from '../programs/mappers';
import { currentMacrocycleOrFirst, resolveWorkoutDay, workoutDayRows } from '../programs/workout-day.util';
import { dayLiftsOf, loadStandingSwaps, plannedOverrides } from '../programs/standing-swaps.util';
import { macrocycleProgramSpec } from '../programs/macrocycle-spec.util';

const logger = new Logger('FocusBlocks');

// Shared with supplements, so they live outside the focus module.
export { parseIsoDateParam, parseToday } from '../iso-date-param';

export function parseWorkoutNum(value: string): number {
  const workoutNum = Number(value);
  if (!/^\d+$/.test(value) || !isValidWorkoutNum(workoutNum) || workoutNum > MAX_WORKOUT_NUM) {
    throw new InvalidRequestError(`workoutNum must be an integer from 1 to ${MAX_WORKOUT_NUM}`);
  }
  return workoutNum;
}

export function toFocusBlockResponse(block: StoredFocusBlock, today: string): FocusBlockResponse {
  const range = blockRange(block);
  return { ...block, status: blockStatus(block, today), rangeStart: range.start, rangeEnd: range.end };
}

/**
 * The user's focus blocks, after creating any auto-roll successor now due. Successors are
 * materialized on read rather than by a scheduled job: status is derived from dates, so a
 * block that ended while nobody loaded the app still owes its successor (ADR-039).
 *
 * Creation is idempotent on (series, start), so concurrent reads store each successor once;
 * the list is re-read afterwards so every caller sees the ids that were actually stored.
 *
 * A `percent_wave` successor's maxes go up by the user's default weight increment: the
 * successor is created outside any workout, so there is no program increment to use
 * (ADR-039, Amendment 2). Settings are read only when such a successor is due, which is
 * once per block, not on every read. The lifter's equipment is read only when any successor is
 * due, for the pool of one on a new target. When that read fails, this read stores no successor
 * and lists the blocks as they are: a successor stored then would keep a pool built from every
 * lift, since nothing rebuilds it, so the next read tries again.
 */
export async function loadFocusBlocks(
  repos: Pick<RepositoryBundle, 'focus' | 'userSettings'>,
  today: string,
): Promise<StoredFocusBlock[]> {
  const { focus } = repos;
  const blocks = await focus.listBlocks();
  // Which successors are due, and whether any is `percent_wave`. The pool decides neither (a
  // `percent_wave` successor keeps its block's progression), so the unfiltered pool here gives the
  // same answer to both as the filtered one below; nothing else is read from `due`.
  const due = expandRollovers(blocks, today, defaultFocusPool, 0);
  if (due.length === 0) return blocks;
  // A successor on a new target starts from the lifts the lifter's equipment can do (#2289).
  let equipmentFailed = false;
  const [equipment, settings] = await Promise.all([
    // fallback-covered-by: apps/api/src/focus/focus.util.spec.ts
    repos.userSettings.getEquipment().catch((err: unknown) => {
      logger.warn({ err }, 'Equipment read failed; focus successors wait for the next read (#2289)');
      equipmentFailed = true;
      return null;
    }),
    due.some((successor) => successor.progression === 'percent_wave') ? repos.userSettings.getSettings() : undefined,
  ]);
  if (equipmentFailed) return blocks;
  const poolFor = (target: FocusTarget) => defaultFocusPool(target, equipment ?? undefined);
  const increment = settings === undefined ? 0 : (settings.defaultWeightIncrement ?? DEFAULT_WEIGHT_INCREMENT);
  const successors = expandRollovers(blocks, today, poolFor, increment);
  // expandRollovers gives placeholder ids; real ones are assigned here.
  await focus.createBlocksIfAbsent(successors.map((block) => ({ ...block, id: randomUUID() })));
  return focus.listBlocks();
}

const TIMER_FIELDS = ['prep', 'set', 'rest'] as const;

/**
 * Saves an edit to a block, and carries it into the block's successor while the successor is
 * still queued. A successor is stored on the first read after its block starts, with a copy of
 * the block as it was then, so without this an edit made mid-block would never reach it.
 *
 * The block is read under its row lock, so a pool written from it on a workout's plan read
 * can't land between this read and the update, which `withoutStaleLastReps` and the carry both
 * compare against (ADR-039, Amendment 5). A date edit moves the block's queued follow-on to
 * start the day after its new range. It is refused with `FocusBlockConflictError` before
 * anything is written when the block's new start or the follow-on's is another series block's
 * start, or when either new range would overlap a queued block in the series that the old one
 * didn't (Amendment 6).
 *
 * With `version`, the edit is refused with `FocusBlockStaleError` unless the block is still
 * at that version: a client sending a pool it read before another write (a training max
 * carried in, a recorded session, another tab's edit) would write that read back over it
 * (Amendment 7). It is checked under the lock, so inside the request's transaction no write can
 * land after the check.
 */
export async function saveBlockEdit(
  focus: IFocusRepository,
  id: string,
  patch: FocusBlockPatch,
  today: string,
  version?: number,
): Promise<StoredFocusBlock> {
  const [before] = await focus.lockBlocks([id]);
  if (!before) throw new FocusBlockNotFoundError(id);
  if (version !== undefined && version !== before.version) throw new FocusBlockStaleError(id, version, before.version);
  const blocks = await focus.listBlocks();
  const edit = patch.pool
    ? { ...patch, pool: withWaveStarts(wavePrior(blocks, before), withoutStaleLastReps(before.pool, patch.pool), waveDay(patch.start ?? before.start, today)) }
    : patch;
  const after: FocusBlock = { ...before, ...edit };
  // A macrocycle block is made with its macrocycle's dates, which a PATCH doesn't carry, and it
  // can't start after its end (#2672). Checked under the lock, against the block as it now is.
  if (after.period === 'macrocycle') {
    if (before.period !== 'macrocycle') {
      throw new InvalidRequestError("period can only be set to 'macrocycle' when the block is created");
    }
    // ISO dates compare correctly as strings.
    if (after.end !== undefined && after.start > after.end) {
      throw new InvalidRequestError(`start must be on or before the macrocycle's last workout, ${after.end}`);
    }
  }

  const followOn = await lockedFollowOn(focus, blocks, before, after, today);
  // Only the successor (the block on the day after) takes the block's settings (Amendment 4);
  // a follow-on the lifter queued later, inside the block's new range, only moves.
  const carry =
    !followOn ? {}
    : followOn.start === nextStart(before) ? successorPatch(before, after, followOn)
    : startAfter(after, followOn);
  checkSeriesDates(blocks, before, after, followOn, carry, today);
  if (!followOn || Object.keys(carry).length === 0) return focus.updateBlock(id, edit);

  const carryIntoFollowOn = async () => {
    try {
      await focus.updateBlock(followOn.id, carry);
    } catch (e) {
      // The lock lasts only as long as a transaction, and a repository on the base client has
      // none: deleted since it was read (declined in another tab), there is nothing left to
      // carry into, and the block's own edit is still saved.
      if (!(e instanceof FocusBlockNotFoundError)) throw e;
    }
  };
  // Starts are unique within a series, so a follow-on moving later moves first, in case the
  // block's new start is the follow-on's old one; one moving earlier waits for the block.
  if (carry.start !== undefined && carry.start > followOn.start) {
    await carryIntoFollowOn();
    return focus.updateBlock(id, edit);
  }
  const updated = await focus.updateBlock(id, edit);
  await carryIntoFollowOn();
  return updated;
}

/**
 * The queued block that follows `before` in its series, read again under its row lock: the
 * carry is computed from its current values, so an edit to it saved in another request must
 * land first, not be overwritten (ADR-039, Amendment 5). That is the successor, starting the
 * day after `before` ends, or else the first queued block in the series that starts after
 * `before`'s old range and inside its new one, which a lengthened block would otherwise
 * overlap (Amendment 6). Gone by now (declined in another tab): there is nothing to carry into.
 */
async function lockedFollowOn(
  focus: IFocusRepository,
  blocks: readonly FocusBlock[],
  before: FocusBlock,
  after: FocusBlock,
  today: string,
): Promise<FocusBlock | undefined> {
  const successorStart = nextStart(before);
  const oldEnd = blockRange(before).end;
  const newEnd = blockRange(after).end;
  const isFollowOn = (block: FocusBlock) =>
    block.id !== before.id &&
    block.series === before.series &&
    blockStatus(block, today) === 'queued' &&
    (block.start === successorStart || (block.start > oldEnd && block.start <= newEnd));
  const listed = blocks
    .filter(isFollowOn)
    .sort((a, b) => Number(b.start === successorStart) - Number(a.start === successorStart) || a.start.localeCompare(b.start))[0];
  if (!listed) return undefined;
  const [followOn] = (await focus.lockBlocks([listed.id])).filter(isFollowOn);
  return followOn;
}

/**
 * Throws `FocusBlockConflictError` when the edit would put two blocks in the series on one
 * start, or overlap a queued block in the series that neither block overlapped before. It runs
 * before either write, against the blocks as listed; a start taken after the list was read is
 * refused by the unique constraint, and the request's transaction rolls back the other write.
 */
function checkSeriesDates(
  blocks: readonly FocusBlock[],
  before: FocusBlock,
  after: FocusBlock,
  followOn: FocusBlock | undefined,
  carry: FocusBlockPatch,
  today: string,
): void {
  const others = blocks.filter((b) => b.series === before.series && b.id !== before.id && b.id !== followOn?.id);
  // A follow-on that moves frees its start; one that stays keeps it.
  const staying = followOn && carry.start === undefined ? [followOn] : [];
  for (const start of [after.start === before.start ? undefined : after.start, carry.start]) {
    const taken = start !== undefined && [...others, ...staying].some((b) => b.start === start);
    if (taken) throw new FocusBlockConflictError(before.series, start);
  }
  const moves: [FocusBlock, FocusBlock][] = [[before, after]];
  if (followOn && carry.start !== undefined) moves.push([followOn, { ...followOn, ...carry }]);
  for (const [was, now] of moves) {
    const clash = others.find((b) => blockStatus(b, today) === 'queued' && overlaps(now, b) && !overlaps(was, b));
    if (clash) throw new FocusBlockConflictError(before.series, clash.start);
  }
}

function overlaps(a: FocusBlock, b: FocusBlock): boolean {
  const x = blockRange(a);
  const y = blockRange(b);
  return x.start <= y.end && y.start <= x.end;
}

/**
 * The entries whose `waveStart` a pool edit keeps: the block's own wave lifts, then the pool of the
 * series block it follows, as a block created in the series keeps (ADR-039, Amendment 16). So the
 * setup page copying a block's pool into its successor doesn't restart the wave there (#2580).
 */
function wavePrior(blocks: readonly FocusBlock[], block: FocusBlock): FocusPoolEntry[] {
  const followed = blocks
    .filter((b) => b.series === block.series && b.start < block.start)
    .reduce<FocusBlock | undefined>((latest, b) => (latest && latest.start > b.start ? latest : b), undefined);
  return [...block.pool.filter(isWaveEntry), ...(followed?.pool ?? [])];
}

/** Moves `followOn` to start the day after `after` ends, if it doesn't already. */
function startAfter(after: FocusBlock, followOn: FocusBlock): FocusBlockPatch {
  const start = nextStart(after);
  return start === followOn.start ? {} : { start };
}

/**
 * What a queued successor takes from its block's edit. Selection, overlap, deload, progression,
 * period, align and each timer value follow when the successor still holds the block's value
 * from before the edit; one the lifter changed on the successor stays. Selection and progression
 * don't follow between a strength quality and anything else, which each have their own. Under `percent_wave`,
 * each shared lift's max moves by the same amount the block's did, which keeps an edit already
 * made to the successor's max (ADR-039, Amendments 2 and 4). The successor moves to start the
 * day after the block's new range ends, so the series has no overlap and no gap (Amendment 6).
 */
function successorPatch(before: FocusBlock, after: FocusBlock, successor: FocusBlock): FocusBlockPatch {
  const patch: FocusBlockPatch = {};
  const follows = (field: 'selection' | 'overlap' | 'deload' | 'progression' | 'period' | 'align') =>
    before[field] !== after[field] && successor[field] === before[field];
  const sameMode = keepsFocusMode(after.area, successor.area);
  if (sameMode && follows('selection')) patch.selection = after.selection;
  if (follows('overlap')) patch.overlap = after.overlap;
  if (follows('deload')) patch.deload = after.deload;
  if (sameMode && follows('progression')) patch.progression = after.progression;
  if (follows('period')) patch.period = after.period;
  if (follows('align')) patch.align = after.align;
  Object.assign(patch, startAfter(after, successor));

  const timer = { ...successor.timer };
  for (const key of TIMER_FIELDS) {
    if (before.timer[key] !== after.timer[key] && successor.timer[key] === before.timer[key]) timer[key] = after.timer[key];
  }
  if (TIMER_FIELDS.some((key) => timer[key] !== successor.timer[key])) patch.timer = timer;

  const pool = poolCarry(before, after, successor);
  if (pool) patch.pool = pool;
  return patch;
}

/** Fields `recordLastSessions` writes on the block alone, which its copy never follows. */
const RECORDED_FIELDS: ReadonlySet<string> = new Set(['lastReps', 'lastDate']);

const sameValue = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * The fields of a pool entry the lifter can change, as `[key, value]`, less the recorded ones and,
 * when `raised` (a `percent_wave` lift without a style, whose copy's max went up at rollover), the
 * training max, which moves by the block's change instead (`trainingMaxChanges`).
 */
function editableFields(entry: FocusPoolEntry, raised: boolean): Map<string, unknown> {
  return new Map(
    Object.entries(entry).filter(([key]) => !RECORDED_FIELDS.has(key) && !(raised && key === 'trainingMax')),
  );
}

/**
 * The successor's pool after the block's pool edit, or null when nothing in it changes.
 *
 * Under `percent_wave`, each shared lift's max moves by as much as the block's did (Amendment 2).
 * A successor in the block's own target copied its pool at rollover (#2580), so the edit follows
 * it there by the rule the settings follow: each field of a lift's entry the edit changed takes
 * the new value where the successor still holds the old one; a lift the edit added is added
 * unless the successor already has it; and a lift the edit removed goes where the successor's
 * entry is unchanged from the block's. An entry the lifter edited on the successor keeps that
 * edit. A carried weight drops the copy's `lastReps`, done at the old weight (#1221).
 */
function poolCarry(before: FocusBlock, after: FocusBlock, successor: FocusBlock): FocusPoolEntry[] | null {
  const percent = after.progression === 'percent_wave';
  const changes = percent ? trainingMaxChanges(before, after) : new Map<string, number>();
  // A block moved to another target has another area's lifts, which aren't the successor's.
  const copied = successor.area === before.area && after.area === before.area;
  const find = (pool: readonly FocusPoolEntry[], lift: string) => pool.find((entry) => entry.lift === lift);
  const raised = (entry: FocusPoolEntry) => percent && entry.style === undefined;

  let changed = false;
  const pool: FocusPoolEntry[] = [];
  for (const entry of successor.pool) {
    const change = changes.get(entry.lift);
    let carried = change === undefined ? entry : { ...entry, trainingMax: entry.trainingMax + change };
    const prior = copied ? find(before.pool, entry.lift) : undefined;
    if (prior) {
      const next = find(after.pool, entry.lift);
      const priorFields = editableFields(prior, raised(prior));
      if (!next) {
        // Removed from the block: gone from the successor too, unless the lifter edited it there.
        if (sameValue([...priorFields].sort(), [...editableFields(entry, raised(prior))].sort())) {
          changed = true;
          continue;
        }
      } else {
        const nextFields = editableFields(next, raised(next));
        const updated: Record<string, unknown> = { ...carried };
        for (const key of new Set([...priorFields.keys(), ...nextFields.keys()])) {
          const old = priorFields.get(key);
          const now = nextFields.get(key);
          if (sameValue(old, now) || !sameValue(updated[key], old)) continue;
          if (now === undefined) delete updated[key];
          else updated[key] = now;
          if (key === 'weight') delete updated.lastReps;
        }
        if (!sameValue(updated, carried)) carried = updated as unknown as FocusPoolEntry;
      }
    }
    if (carried !== entry) changed = true;
    pool.push(carried);
  }
  if (copied) {
    for (const next of after.pool) {
      if (find(before.pool, next.lift) || find(successor.pool, next.lift)) continue;
      pool.push(next);
      changed = true;
    }
  }
  return changed ? pool : null;
}

/** How far each lift's training max moved in the edit, for the lifts whose max did. */
function trainingMaxChanges(before: FocusBlock, after: FocusBlock): Map<string, number> {
  const changes = new Map<string, number>();
  for (const entry of after.pool) {
    const prior = before.pool.find((old) => old.lift === entry.lift);
    // A style lift's max is its last session's, recorded on its own (#2540).
    if (entry.style !== undefined) continue;
    if (prior && prior.trainingMax !== entry.trainingMax) changes.set(entry.lift, entry.trainingMax - prior.trainingMax);
  }
  return changes;
}

/** Whether a block has lifts whose last session `recordLastSessions` records. */
const recordsSessions = (block: Pick<StoredFocusBlock, 'progression' | 'pool'>): boolean =>
  block.pool.some((entry) => recordsLastSession(block, entry));

/**
 * Records each active block's last session per pool lift that has one (`recordLastSessions`)
 * and stores the blocks that changed, so their prescriptions progress from what was
 * logged (#1221). Written on the focus plan read, like a successor, rather than on each
 * lift-record write: a record doesn't say which block it was for, and a set logged
 * mid-session must not move that session's own plan (ADR-039, Amendment 3).
 *
 * Returns `blocks` with the stored changes applied, for planning `workout`. Its own sets
 * aren't recorded here and never progress it, whatever its date: the next workout's plan
 * records them (Amendment 9). A deload-week session a block's Reduce choice cut isn't
 * recorded either (Amendment 10), nor, in a strength quality's block, is the program's own
 * work on one of its lifts (Amendment 12).
 *
 * A block of another progression is recorded too when one of its lifts runs a program's
 * `style`, which progresses from its last session the same way (Amendment 15).
 */
export async function recordFocusSessions(
  repos: Pick<RepositoryBundle, 'focus' | 'liftRecord' | 'customLift' | 'liftingProgramSpec' | 'macrocycle' | 'workoutLiftOverride'>,
  blocks: StoredFocusBlock[],
  today: string,
  workout: Pick<LiftRecord, 'program' | 'macrocycleNum' | 'workoutNum'>,
): Promise<StoredFocusBlock[]> {
  const recording = blocks.filter((block) => recordsSessions(block) && blockStatus(block, today) === 'active');
  if (recording.length === 0) return blocks;

  // Records can store a custom lift by its uuid; recordLastSessions matches by name.
  const poolLifts = new Set(
    recording.flatMap((block) => block.pool.filter((entry) => recordsLastSession(block, entry)).map((entry) => entry.lift)),
  );
  const customs = await repos.customLift.list();
  const nameById = new Map(customs.filter((lift) => poolLifts.has(lift.name)).map((lift) => [lift.id, lift.name] as const));
  // Nothing before the earliest block's start can be recorded, so it isn't read, except a style
  // lift's sessions since its own last one, or a wave lift's since its wave began, which a
  // successor copied at rollover (`sessionsFrom`).
  const from = recording
    .flatMap((block) => {
      const { start } = blockRange(block);
      return [start, ...block.pool.map((entry) => sessionsFrom(entry, start))];
    })
    .reduce((a, b) => (a < b ? a : b));
  const all = (
    await repos.liftRecord.getRecordsForLifts([...poolLifts, ...nameById.keys()], parseIsoDate(today), parseIsoDate(from))
  ).map((record) => ({ ...record, lift: nameById.get(record.lift) ?? record.lift }));
  const isOwn = (record: LiftRecord) =>
    record.program === workout.program &&
    record.macrocycleNum === workout.macrocycleNum &&
    record.workoutNum === workout.workoutNum;
  const own = all.filter(isOwn);
  const records = all.filter((record) => !isOwn(record));
  const planned = (block: StoredFocusBlock): StoredFocusBlock =>
    recordsSessions(block) ? { ...block, pool: withoutOwnSession(block.pool, own) } : block;

  const deloadWeek = await deloadWeekLookup(repos, recording, records);
  const plannedByProgram = await plannedByProgramLookup(repos, recording, records, customs);

  // Only blocks with a session to record are written, and only those are locked, so a plan
  // read with nothing new doesn't wait on other requests.
  const due = recording.filter(
    (block) => recordLastSessions(block, records, today, deloadWeek, plannedByProgram) !== null,
  );

  // The pool written is computed from the block's current pool, so it's read again under the
  // row lock: a setup edit saved since `blocks` was read lands first and is kept (ADR-039,
  // Amendment 5). A lift that edit added has no records read here, and is recorded on the
  // next plan read. Each block read again replaces its older copy in what's returned.
  const current = new Map<string, StoredFocusBlock>();
  for (const block of await repos.focus.lockBlocks(due.map((block) => block.id))) {
    const pool =
      recordsSessions(block) && blockStatus(block, today) === 'active'
        ? recordLastSessions(block, records, today, deloadWeek, plannedByProgram)
        : null;
    current.set(block.id, pool ? await repos.focus.updateBlock(block.id, { pool }) : block);
  }
  return blocks.map((block) => planned(current.get(block.id) ?? block));
}

/** True when one of a workout's program rows is in a deload week (#2234). */
const isDeloadDay = (dayRows: readonly LiftingProgramSpec[]): boolean =>
  dayRows.some((row) => row.weekType === 'deload');

/**
 * Whether a record's workout is in a deload week of its program, as the program is now. Programs
 * are read only when some block reduces its deload weeks or has a style lift: no other block asks.
 * A program that no longer exists has no rows, so no deload week.
 */
async function deloadWeekLookup(
  repos: Pick<RepositoryBundle, 'liftingProgramSpec' | 'macrocycle'>,
  blocks: readonly StoredFocusBlock[],
  records: readonly LiftRecord[],
): Promise<(record: LiftRecord) => boolean> {
  if (!blocks.some((block) => block.deload === 'reduce' || block.pool.some((entry) => entry.style !== undefined))) {
    return () => false;
  }
  const specs = await specsOf(repos, records);
  return (record) =>
    isDeloadDay(workoutDayRows(record.program, record.workoutNum, specs.get(specKey(record)) ?? []).dayRows);
}

/** The programs read for a list of records, so the two lookups on one plan read share one read. */
const specsRead = new WeakMap<readonly LiftRecord[], Promise<Map<string, LiftingProgramSpec[]>>>();

/** A record's macrocycle, the key {@link specsOf} reads by. */
const specKey = ({ program, macrocycleNum }: Pick<LiftRecord, 'program' | 'macrocycleNum'>): string =>
  JSON.stringify([program, macrocycleNum]);

/**
 * Each record's program, as it is now, by its macrocycle ({@link specKey}): with the length chosen
 * for that macrocycle (#2675), so a workout past the program's own length still has its day.
 */
function specsOf(
  repos: Pick<RepositoryBundle, 'liftingProgramSpec' | 'macrocycle'>,
  records: readonly LiftRecord[],
): Promise<Map<string, LiftingProgramSpec[]>> {
  const read = specsRead.get(records);
  if (read) return read;
  const macrocycles = new Map(records.map((record) => [specKey(record), record] as const));
  // Each program's spec once, and each macrocycle's row for its length.
  const programs = [...new Set(records.map((record) => record.program))];
  const specs = Promise.all(
    programs.map(async (program) => [program, await repos.liftingProgramSpec.getProgramSpec(program)] as const),
  ).then(async (read) => {
    const byProgram = new Map(read);
    const pairs = await Promise.all(
      [...macrocycles].map(async ([key, { program, macrocycleNum }]) => {
        const row = await repos.macrocycle.findByNumber(program, macrocycleNum);
        return [key, withMacrocycleLength(byProgram.get(program) ?? [], row?.lengthWeeks)] as const;
      }),
    );
    return new Map(pairs);
  });
  specsRead.set(records, specs);
  return specs;
}

/**
 * Whether the program planned a record's own lift in its workout: one of its program day's lifts,
 * as the program is now, with the lift changes made to that workout. The workout page lists such a
 * lift once, as the program's, so its sets aren't a strength quality's work (#2477). `records`
 * name custom lifts. Programs and changes are read only for a quality's block or one with a
 * style lift (#2540): an area's double progression counts every set.
 */
export async function plannedByProgramLookup(
  repos: Pick<RepositoryBundle, 'liftingProgramSpec' | 'macrocycle' | 'workoutLiftOverride'>,
  blocks: readonly Pick<FocusBlock, 'area' | 'pool'>[],
  records: readonly LiftRecord[],
  customs: readonly { id: string; name: string }[],
): Promise<(record: LiftRecord) => boolean> {
  if (!blocks.some(({ area, pool }) => isStrengthQuality(area) || pool.some((entry) => entry.style !== undefined))) {
    return () => false;
  }
  const specs = await specsOf(repos, records);
  const macrocycles = new Map(records.map((record) => [specKey(record), record] as const));
  const overrides = new Map(
    await Promise.all(
      [...macrocycles].map(
        async ([key, { program, macrocycleNum }]) =>
          [key, await repos.workoutLiftOverride.getOverridesForMacrocycle(program, macrocycleNum)] as const,
      ),
    ),
  );
  const nameById = new Map(customs.map((lift) => [lift.id, lift.name] as const));
  return (record) => {
    const { dayRows } = workoutDayRows(record.program, record.workoutNum, specs.get(specKey(record)) ?? []);
    const changes = overrides.get(specKey(record))?.get(record.workoutNum) ?? [];
    return resolveDayPrescriptions(dayRows, changes).planned.some(({ lift }) =>
      isSameLift(nameById.get(lift) ?? lift, record.lift),
    );
  };
}

export interface FocusWorkoutContext {
  macrocycleNum: number;
  /** The day's planned lifts after overrides, by name. */
  plannedLifts: string[];
  /** The plate increment a percent-of-training-max focus weight rounds to. */
  increment: number;
  /** The workouts in this one's program week; 0 for one past the program's end. */
  workoutsPerWeek: number;
  /** One of the day's program rows is in a deload week, so each block's deload choice applies (#2234). */
  deloadWeek: boolean;
}

/**
 * What a workout's focus plan needs from the program: the macrocycle, the day's planned
 * lifts and the plate increment. The planned lifts come from `resolveWorkoutDay`, the same
 * derivation `WorkoutsController.getWorkout` lists, so focus overlap is judged against the
 * lifts the workout page shows.
 */
export async function loadFocusWorkoutContext(
  repos: RepositoryBundle,
  program: string,
  workoutNum: number,
): Promise<FocusWorkoutContext> {
  const { macrocycleNum } = await currentMacrocycleOrFirst(repos, program);
  const customLiftsRead = repos.customLift.list();
  // A lifter with equipment saved may have standing swaps, which only a workout with no sets takes
  // (#2288): its records are read for such a lifter only, alongside the swaps and the other reads.
  const owned = repos.userSettings.getEquipment();
  const standing = owned.then(async (items) => {
    if (items === null) return { swapFor: undefined, logged: false };
    const [swapFor, records] = await Promise.all([
      loadStandingSwaps(repos, { owned, customLifts: () => customLiftsRead }),
      repos.liftRecord.getLiftRecords(program, macrocycleNum, workoutNum),
    ]);
    return { swapFor, logged: records.length > 0 };
  });
  const [spec, storedOverrides, scheduledWorkouts, settings, customLifts, { swapFor, logged }] = await Promise.all([
    macrocycleProgramSpec(repos, program, macrocycleNum),
    repos.workoutLiftOverride.getOverrides(program, macrocycleNum, workoutNum),
    repos.macrocycleScheduledWorkout.getScheduledWorkouts(program, macrocycleNum),
    repos.userSettings.getSettings(),
    customLiftsRead,
    standing,
  ]);
  const { overrides: liftOverrides } = plannedOverrides(dayLiftsOf(program, workoutNum, spec), storedOverrides, swapFor, logged);
  const { workoutKey, dayRows, planned } = resolveWorkoutDay(program, workoutNum, spec, scheduledWorkouts, liftOverrides);

  // A lift can be stored by a custom lift's uuid; focus pools and rules name lifts.
  const nameById = new Map(customLifts.map((lift) => [lift.id, lift.name] as const));
  const plannedLifts = [...new Set(planned.map(({ lift }) => nameById.get(lift) ?? lift))];

  // The program's own increment, as for its planned lifts; the user's default when the
  // day has none.
  const increment = dayRows[0]?.increment ?? settings.defaultWeightIncrement ?? DEFAULT_WEIGHT_INCREMENT;
  const deloadWeek = isDeloadDay(dayRows);
  const workoutsPerWeek = programWorkoutKeys(program, spec).filter(({ week }) => week === workoutKey?.week).length;
  return { macrocycleNum, plannedLifts, increment, workoutsPerWeek, deloadWeek };
}

/** The day a lift put on the wave now starts it (#2570): today, or the block's start if later. */
export const waveDay = (start: string, today: string): string => (start > today ? start : today);
