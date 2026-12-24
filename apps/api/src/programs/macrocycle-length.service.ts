import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import type {
  ChangeMacrocycleLengthResponse,
  LoggedPastEndChoice,
  MacrocycleLengthScheduleChange,
  UserWorkoutSchedule,
} from '@lifting-logbook/types';
import {
  addDaysUTC,
  LiftingProgramSpec,
  MACROCYCLE_LENGTH_MAX_WEEKS,
  macrocycleLengthStepWeeks,
  liftRecordNaturalKey,
  noScheduleWorkoutDateUTC,
  parseLiftRecordNaturalKey,
  programOwnLengthWeeks,
  programWorkoutKeys,
  toIsoDate,
  toUTCMidnight,
  withMacrocycleLength,
} from '@lifting-logbook/core';
import { RepositoryBundle } from '../ports';
import { InvalidRequestError, RequestConflictError } from '../ports/errors';
import { ScheduledWorkout } from '../ports/IMacrocycleScheduledWorkoutRepository';
import {
  assertMacrocycleWritable,
  lockForMacrocycleWrite,
  lockForRenumbering,
  macrocycleIdFor,
  notCurrent,
} from './macrocycle-history.util';
import { assertMacrocycleLength } from './macrocycle-spec.util';
import { redatedScheduledWorkouts, scheduleDatesFrom } from './macrocycle-generation.service';

/** The current macrocycle's per-workout state that a length change reads (#2726). */
export interface LengthChangeState {
  macrocycleDate: Date;
  /** How many workouts the macrocycle runs before the change. */
  currentWorkouts: number;
  rows: readonly ScheduledWorkout[];
  /** Each logged workout's first logged day. */
  logged: ReadonlyMap<number, Date>;
  skipped: ReadonlySet<number>;
  dateOverrides: ReadonlyMap<number, Date>;
  workoutSchedule: UserWorkoutSchedule | null;
}

export interface LengthChangeChoice {
  schedule: MacrocycleLengthScheduleChange;
  loggedPastEnd?: LoggedPastEndChoice;
  today: Date;
}

export interface LengthChangePlan {
  workouts: number;
  loggedPastEnd: number[];
  shortestHoldingWeeks: number | null;
  canMove: boolean;
  /** Old workout number to new, for the workouts logged past the end that move. */
  moves: Map<number, number>;
  /** Workouts past the new end whose dates, skips and lift changes go: all but the kept logged ones. */
  cleared: number[];
  /** Unlogged workouts the change drops from the end. */
  dropped: number;
  /** The macrocycle's scheduled rows after the change. */
  rows: ScheduledWorkout[];
  lastDate: Date | null;
}

/**
 * Plans changing a running macrocycle's length (#2726), writing nothing, so a dry run and the
 * change itself agree. `spec` is the program's own spec, before any macrocycle length.
 *
 * - Workout numbers never change, except for workouts logged past a shortened end that the lifter
 *   chose to move: they go, in order, onto the last unlogged days of the shorter run.
 * - Workouts logged past the end that are kept stay with their rows, outside the schedule.
 * - Everything else past the end (scheduled rows, date changes, skips) goes.
 * - `extend` keeps every date and dates the added workouts by the schedule from the day after the
 *   last one; with no scheduled rows the macrocycle stays unscheduled and the new days take their
 *   spec dates. `redistribute` re-dates every unlogged workout from `today`, as re-dating does.
 *
 * Returns null when the schedule dates too few workouts, after the caller logs it.
 */
export function planLengthChange(
  program: string,
  spec: readonly LiftingProgramSpec[],
  lengthWeeks: number,
  state: LengthChangeState,
  choice: LengthChangeChoice,
  logger: Logger,
): LengthChangePlan | null {
  const runSpec = withMacrocycleLength(spec, lengthWeeks);
  const days = programWorkoutKeys(program, runSpec);
  const n = days.length;
  const loggedNums = [...state.logged.keys()];
  const loggedPastEnd = loggedNums.filter((w) => w > n).sort((a, b) => a - b);

  // The shortest whole number of blocks whose workouts reach the last logged one.
  let shortestHoldingWeeks: number | null = null;
  if (loggedPastEnd.length > 0) {
    const last = Math.max(...loggedNums);
    const step = macrocycleLengthStepWeeks(program, spec);
    for (let weeks = step; step > 0 && weeks <= MACROCYCLE_LENGTH_MAX_WEEKS; weeks += step) {
      if (programWorkoutKeys(program, withMacrocycleLength(spec, weeks)).length >= last) {
        shortestHoldingWeeks = weeks;
        break;
      }
    }
  }

  const unlogged = Array.from({ length: n }, (_, i) => i + 1).filter((w) => !state.logged.has(w));
  const targets = loggedPastEnd.length > 0 ? unlogged.slice(-loggedPastEnd.length) : [];
  const canMove = loggedPastEnd.length > 0 && targets.length === loggedPastEnd.length;
  const moves = new Map<number, number>();
  if (choice.loggedPastEnd === 'move' && canMove) {
    loggedPastEnd.forEach((w, i) => {
      const to = targets[i];
      if (to !== undefined) moves.set(w, to);
    });
  }

  // Logged workouts after the change, by their new numbers.
  const logged = new Map(state.logged);
  for (const [from, to] of moves) {
    const date = state.logged.get(from);
    if (date) logged.set(to, date);
    logged.delete(from);
  }
  const keptPastEnd = choice.loggedPastEnd === 'keep' ? new Set(loggedPastEnd) : new Set<number>();
  const pastEnd = new Set(
    [...state.rows.map((r) => r.workoutNum), ...state.dateOverrides.keys(), ...state.skipped, ...loggedPastEnd].filter(
      (w) => w > n,
    ),
  );
  const cleared = [...pastEnd].filter((w) => !keptPastEnd.has(w)).sort((a, b) => a - b);
  let dropped = 0;
  for (let w = n + 1; w <= state.currentWorkouts; w++) if (!state.logged.has(w)) dropped++;

  const clearedSet = new Set(cleared);
  const overrides = new Map([...state.dateOverrides].filter(([w]) => !clearedSet.has(w)));
  const skipped = new Set([...state.skipped].filter((w) => !clearedSet.has(w) && !logged.has(w)));
  const baseRows = state.rows.filter((r) => !clearedSet.has(r.workoutNum));

  let rows: ScheduledWorkout[];
  if (choice.schedule === 'redistribute') {
    const result = redatedScheduledWorkouts(
      program,
      runSpec,
      {
        rows: baseRows,
        done: new Set([...logged.keys(), ...skipped]),
        rescheduled: new Set(overrides.keys()),
        workoutSchedule: state.workoutSchedule,
        macrocycleDate: state.macrocycleDate,
        from: choice.today,
      },
      logger,
    );
    if (!result) return null;
    rows = result.rows;
  } else {
    rows = [...baseRows];
    const dated = new Set(baseRows.map((r) => r.workoutNum));
    // Only a scheduled macrocycle is dated by the schedule; an unscheduled one stays so.
    if (state.workoutSchedule && baseRows.length > 0) {
      const missing = days.flatMap((day, i) => {
        const w = i + 1;
        return dated.has(w) || logged.has(w) || overrides.has(w) ? [] : [{ workoutNum: w, weekNum: day.week }];
      });
      if (missing.length > 0) {
        const latest = latestDate(days.length, (w) => logged.get(w) ?? overrides.get(w) ?? rowDate(baseRows, w));
        const from = latest ? addDaysUTC(latest, 1) : state.macrocycleDate;
        const dates = scheduleDatesFrom(state.workoutSchedule, state.macrocycleDate, from, missing.length);
        if (dates.length !== missing.length) {
          logger.error(
            { program, toDate: missing.length, dated: dates.length, schedule: state.workoutSchedule },
            'distributeWorkouts dated too few workouts; the macrocycle length is not changed (#2726)',
          );
          return null;
        }
        rows.push(...missing.flatMap((m, i) => {
          const scheduledDate = dates[i];
          return scheduledDate ? [{ ...m, scheduledDate }] : [];
        }));
        rows.sort((a, b) => a.workoutNum - b.workoutNum);
      }
    }
  }

  const lastDate = latestDate(n, (w) => {
    const day = days[w - 1];
    return (
      logged.get(w) ??
      overrides.get(w) ??
      rowDate(rows, w) ??
      (day && noScheduleWorkoutDateUTC(state.macrocycleDate, day.week, day.offset))
    );
  });
  return {
    workouts: n,
    loggedPastEnd,
    shortestHoldingWeeks,
    canMove,
    moves,
    cleared,
    dropped,
    rows,
    lastDate,
  };
}

function rowDate(rows: readonly ScheduledWorkout[], workoutNum: number): Date | undefined {
  return rows.find((r) => r.workoutNum === workoutNum)?.scheduledDate;
}

/** The latest of workouts 1..`count`'s dates; workouts with none are skipped. */
function latestDate(count: number, dateOf: (workoutNum: number) => Date | undefined): Date | null {
  let latest: Date | null = null;
  for (let w = 1; w <= count; w++) {
    const date = dateOf(w);
    if (date && (!latest || date > latest)) latest = date;
  }
  return latest ? toUTCMidnight(latest) : null;
}

type LengthRepos = Pick<
  RepositoryBundle,
  | 'macrocycle'
  | 'macrocycleDashboard'
  | 'macrocycleScheduledWorkout'
  | 'liftingProgramSpec'
  | 'liftRecord'
  | 'userSettings'
  | 'workoutDateOverride'
  | 'workoutSkipOverride'
  | 'workoutLiftOverride'
  | 'workoutEndMark'
  | 'focus'
  | 'importBatch'
>;

/**
 * Rewrites the import keys of the sets a shortening moved (#2726), so undoing their import still
 * finds them: a lift-records batch names each set it created by its natural key, which holds the
 * workout number.
 */
async function rekeyMovedSets(
  repos: Pick<RepositoryBundle, 'importBatch'>,
  program: string,
  macrocycleNum: number,
  moves: ReadonlyMap<number, number>,
): Promise<void> {
  const updates = [];
  for (const batch of await repos.importBatch.listWithKeysOn(program, 'lift-records', { on: [macrocycleNum] })) {
    let changed = false;
    const entries = Object.entries(batch.preImage).map(([key, entry]) => {
      const set = parseLiftRecordNaturalKey(key);
      const to = set?.macrocycleNum === macrocycleNum ? moves.get(set.workoutNum) : undefined;
      if (!set || to === undefined) return [key, entry] as const;
      changed = true;
      return [liftRecordNaturalKey({ ...set, workoutNum: to }), entry] as const;
    });
    if (changed) updates.push({ id: batch.id, preImage: Object.fromEntries(entries) });
  }
  if (updates.length > 0) await repos.importBatch.updatePreImages(updates);
}

@Injectable()
export class MacrocycleLengthService {
  private readonly logger = new Logger(MacrocycleLengthService.name);

  /**
   * Changes the current macrocycle's length (#2726), or with `dryRun` says what the change would
   * do. A change takes the macrocycle lock exclusively, as re-dating does: which workouts move or
   * keep their rows depends on what is logged, skipped and rescheduled, so none of those may land
   * between the reads and the writes. A dry run holds it shared and writes nothing, not even a
   * missing macrocycle row. Every write shares the request's transaction.
   */
  async changeLength(
    repos: LengthRepos,
    program: string,
    macrocycleNum: number,
    input: {
      lengthWeeks: number;
      schedule?: MacrocycleLengthScheduleChange;
      loggedPastEnd?: LoggedPastEndChoice;
      today: Date;
      dryRun?: boolean;
      expectedLoggedPastEnd?: readonly number[];
    },
  ): Promise<ChangeMacrocycleLengthResponse> {
    await lockForMacrocycleWrite(repos);
    // A dry run only reads, so the shared lock keeps its reads consistent without holding up the
    // lifter's other writes while they type.
    if (!input.dryRun) await lockForRenumbering(repos);
    const dashboard = await repos.macrocycleDashboard.getMacrocycleDashboard(program);
    // Only the macrocycle in progress changes length; a stale page is a 409.
    if (dashboard.macrocycleNum !== macrocycleNum) throw notCurrent(program, dashboard.macrocycleNum);
    await assertMacrocycleLength(repos, program, input.lengthWeeks);
    const row = await repos.macrocycle.findByNumber(program, macrocycleNum);
    if (row) assertMacrocycleWritable(program, row);
    // A macrocycle started without a row (an older API revision) runs the program's length; its row
    // is made only when the change is saved.
    const currentLengthWeeks = row?.lengthWeeks ?? null;

    // One read after another: the request's queries share one transaction's connection.
    const spec = await repos.liftingProgramSpec.getProgramSpec(program);
    const { workoutSchedule } = await repos.userSettings.getSettings();
    const rows = await repos.macrocycleScheduledWorkout.getScheduledWorkouts(program, macrocycleNum);
    const counts = await repos.liftRecord.getLoggedSetCounts(program, macrocycleNum);
    const skipped = await repos.workoutSkipOverride.getSkipsForMacrocycle(program, macrocycleNum);
    const dateOverrides = await repos.workoutDateOverride.getOverridesForMacrocycle(program, macrocycleNum);
    const logged = new Map<number, Date>();
    for (const { workoutNum, firstDate } of counts) {
      const first = logged.get(workoutNum);
      if (!first || firstDate < first) logged.set(workoutNum, firstDate);
    }

    const schedule = input.schedule ?? 'extend';
    const plan = planLengthChange(
      program,
      spec,
      input.lengthWeeks,
      {
        macrocycleDate: dashboard.macrocycleDate,
        currentWorkouts: programWorkoutKeys(program, withMacrocycleLength(spec, currentLengthWeeks)).length,
        rows,
        logged,
        skipped,
        dateOverrides,
        workoutSchedule,
      },
      { schedule, ...(input.loggedPastEnd && { loggedPastEnd: input.loggedPastEnd }), today: input.today },
      this.logger,
    );
    if (!plan) throw new InternalServerErrorException('The schedule could not date the workouts.');

    const response = (applied: boolean): ChangeMacrocycleLengthResponse => ({
      macrocycleNum,
      lengthWeeks: input.lengthWeeks,
      workouts: plan.workouts,
      lastDate: plan.lastDate ? toIsoDate(plan.lastDate) : null,
      loggedPastEnd: plan.loggedPastEnd,
      shortestHoldingWeeks: plan.shortestHoldingWeeks,
      canMove: plan.canMove,
      moved: [...plan.moves].map(([from, to]) => ({ from, to })),
      dropped: plan.dropped,
      applied,
    });
    if (input.dryRun) return response(false);

    // The save holds to what the lifter checked: a workout logged past the end since then would
    // otherwise be kept or moved without their seeing it.
    const expected = input.expectedLoggedPastEnd;
    if (expected && expected.join(',') !== plan.loggedPastEnd.join(',')) {
      throw new RequestConflictError(
        'Workouts were logged since you checked this change. Check it again before saving.',
        { code: 'length-plan-changed' },
      );
    }

    if (plan.loggedPastEnd.length > 0) {
      if (!input.loggedPastEnd) {
        throw new InvalidRequestError(
          `Workouts ${plan.loggedPastEnd.join(', ')} are logged past the new end. Choose whether to keep them as extra or move them.`,
          { code: 'logged-past-end', fields: { loggedPastEnd: plan.loggedPastEnd } },
        );
      }
      if (input.loggedPastEnd === 'move' && !plan.canMove) {
        throw new InvalidRequestError(
          'The shorter macrocycle has too few workouts left to move the logged ones onto. Keep them as extra, or shorten it less.',
          { code: 'logged-past-end-no-room' },
        );
      }
    }

    // A length equal to the program's own is stored as none, so the macrocycle follows the program.
    const own = programOwnLengthWeeks(program, spec);
    const stored = input.lengthWeeks === own ? null : input.lengthWeeks;
    const id = row?.id ?? (await macrocycleIdFor(repos, dashboard));
    if (!id) throw new InternalServerErrorException('The macrocycle has no row to store its length on.');
    await repos.macrocycle.update(id, { lengthWeeks: stored });
    if (plan.moves.size > 0) {
      await repos.liftRecord.renumberWorkoutSets(program, macrocycleNum, plan.moves);
      await rekeyMovedSets(repos, program, macrocycleNum, plan.moves);
    }
    await repos.workoutDateOverride.deleteOverrides(program, macrocycleNum, plan.cleared);
    // A skip on a cleared workout goes, and so does one on a day a logged workout moved onto.
    for (const workoutNum of [...plan.cleared, ...plan.moves.values()]) {
      if (skipped.has(workoutNum)) await repos.workoutSkipOverride.unskipWorkout(program, macrocycleNum, workoutNum);
    }
    // A moved workout keeps the lift changes and focus choices it was logged under, in place of its
    // new day's, so its plan still frames its sets. A cleared workout's go with it.
    const liftOverrides = await repos.workoutLiftOverride.getOverridesForMacrocycle(program, macrocycleNum);
    const focusStates = await repos.focus.getDayStatesForMacrocycle(program, macrocycleNum);
    for (const [from, to] of plan.moves) {
      const replaced = liftOverrides.get(to);
      if (replaced?.length) await repos.workoutLiftOverride.dropOverrides(program, macrocycleNum, to, replaced);
      for (const override of liftOverrides.get(from) ?? []) {
        await repos.workoutLiftOverride.upsertOverride(program, macrocycleNum, to, override);
      }
      const state = focusStates.get(from);
      if (state) await repos.focus.saveDayState(program, macrocycleNum, to, state);
      else if (focusStates.has(to)) await repos.focus.deleteDayStates(program, macrocycleNum, [to]);
    }
    for (const workoutNum of plan.cleared) {
      const list = liftOverrides.get(workoutNum);
      if (list?.length) await repos.workoutLiftOverride.dropOverrides(program, macrocycleNum, workoutNum, list);
    }
    await repos.focus.deleteDayStates(program, macrocycleNum, plan.cleared);
    // A moved workout stays ended on its new day, and a cleared day or one a workout moved onto
    // keeps no mark of its own (#2850).
    const ended = await repos.workoutEndMark.getEndedForMacrocycle(program, macrocycleNum);
    const vacated = new Set([...plan.moves.keys(), ...plan.cleared]);
    const endedAfter = new Set([...ended].filter((workoutNum) => !vacated.has(workoutNum)));
    for (const [from, to] of plan.moves) {
      if (ended.has(from)) endedAfter.add(to);
      else endedAfter.delete(to);
    }
    await repos.workoutEndMark.clearEnds(
      program,
      macrocycleNum,
      [...ended].filter((workoutNum) => !endedAfter.has(workoutNum)),
    );
    await repos.workoutEndMark.endWorkouts(
      program,
      [...endedAfter].filter((workoutNum) => !ended.has(workoutNum)).map((workoutNum) => ({ macrocycleNum, workoutNum })),
    );
    await repos.macrocycleScheduledWorkout.saveScheduledWorkouts(program, macrocycleNum, plan.rows);
    this.logger.log(
      {
        program,
        macrocycleNum,
        fromWeeks: currentLengthWeeks,
        toWeeks: input.lengthWeeks,
        schedule,
        loggedPastEnd: plan.loggedPastEnd.length,
        moved: plan.moves.size,
        cleared: plan.cleared.length,
        dropped: plan.dropped,
      },
      'Changed the macrocycle length (#2726)',
    );
    return response(true);
  }
}
