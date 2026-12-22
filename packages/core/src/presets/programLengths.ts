import { WeekNumber, WeekType } from '@lifting-logbook/types';
import { addDaysUTC } from '../utils/dates';

/**
 * How a program's weeks are periodized for plan display.
 *
 * - 'repeating': autoregulated / repeating-block programs (Leangains, RPT). Every
 *   week is a training week; progression is AMRAP-driven (via `updateMaxes` from
 *   actual lift records), not a fixed weekly bump. Rendered as a single flat
 *   "Training" span — never a fabricated deload/test week.
 * - 'mesocycle': structured, periodized programs (5/3/1). The repeating block is a
 *   mesocycle (what 5/3/1 calls a "wave"); the plan shows one phase per mesocycle.
 */
export type ProgramPhaseStyle = 'repeating' | 'mesocycle';

export interface ProgramLengthMeta {
  /** Authoritative total program length in weeks — the single source of truth. */
  lengthWeeks: number;
  /** Size of the repeating block (the mesocycle) in {@link PRESET_BASE_SPECS} (its max `week`). */
  mesocycleWeeks: number;
  /** Plan-display periodization style. */
  phaseStyle: ProgramPhaseStyle;
}

/**
 * Canonical program-length registry — the single source of truth for how long a
 * built-in program runs and how it is periodized. Both API schedule generation
 * (`macrocycle-generation.service.ts`) and web onboarding copy (`packages/view-models/src/programs.ts`)
 * derive from this, replacing three previously-disagreeing sources: the onboarding
 * `weeks` literal, the 1-week preset block, and the `Math.max(...spec.week)`-derived
 * duration (which collapsed Leangains to "1 total week"). See issue #680.
 *
 * Keyed by the same program IDs as {@link PRESET_BASE_SPECS}. Programs without an
 * entry (custom user programs, not-yet-wired presets) fall back to their base-spec
 * block length via {@link programLengthWeeks}, preserving the historical
 * `Math.max(...spec.week)` behavior.
 *
 * KEEP IN SYNC: every {@link PRESET_BASE_SPECS} key must have an entry here — a
 * seeded (schedulable) program without a canonical length silently collapses to
 * its 1-block length. This is the third registry alongside PRESET_BASE_SPECS and
 * apps/api `PROGRAM_DEFAULTS`; the reciprocal guard lives in `programLengths.test.ts`.
 */
export const PROGRAM_LENGTHS: Record<string, ProgramLengthMeta> = {
  // 1-week repeating block tiled across 12 weeks; autoregulated (RPT + IF protocol).
  leangains: { lengthWeeks: 12, mesocycleWeeks: 1, phaseStyle: 'repeating' },
  // 1-week repeating block tiled across 8 weeks; autoregulated (reverse-pyramid).
  rpt: { lengthWeeks: 8, mesocycleWeeks: 1, phaseStyle: 'repeating' },
  // 3-week 5/3/1 mesocycle ("wave") tiled across a 12-week macrocycle (4 mesocycles).
  '5-3-1': { lengthWeeks: 12, mesocycleWeeks: 3, phaseStyle: 'mesocycle' },
  // 1-week block run for the article's 6 weeks; linear progression (#1825).
  'gvt-10x10': { lengthWeeks: 6, mesocycleWeeks: 1, phaseStyle: 'repeating' },
  // Wendler's 4-week cycle (three work weeks and a deload), three times (#1825).
  '531-bbb': { lengthWeeks: 12, mesocycleWeeks: 4, phaseStyle: 'mesocycle' },
  // Javorek's complexes: 4 weeks, adding a round a week (#1818).
  'javorek-complexes': { lengthWeeks: 4, mesocycleWeeks: 4, phaseStyle: 'mesocycle' },
};

/**
 * The size of a base spec's repeating block: the max `week` present in the rows
 * (0 for an empty spec). Reads `week` only, so it accepts both the domain
 * {@link LiftingProgramSpec} and its serialized `LiftingProgramSpecResponse`.
 */
export function baseSpecMesocycleWeeks(
  spec: ReadonlyArray<{ week: WeekNumber }>,
): number {
  return spec.reduce((max, s) => Math.max(max, s.week), 0);
}

/**
 * The authoritative program length in weeks. Prefers the canonical
 * {@link PROGRAM_LENGTHS} registry. A custom program's spec rows carry the length the
 * lifter set (`lengthWeeks`, #1552), which applies next, but never below the block
 * size, so a short setting can't drop spec weeks. With neither, the length is the
 * base-spec block size, the historical `Math.max(...spec.week)` behavior.
 */
export function programLengthWeeks(
  program: string,
  spec: ReadonlyArray<{ week: WeekNumber; lengthWeeks?: number; macrocycleLengthWeeks?: number }>,
): number {
  // A length chosen for this macrocycle (#2675) comes first, floored at the block like a custom
  // program's own length.
  const chosen = chosenMacrocycleLengthWeeks(spec);
  if (chosen !== undefined) return Math.max(chosen, baseSpecMesocycleWeeks(spec));
  return programOwnLengthWeeks(program, spec);
}

/** The length chosen for the macrocycle whose spec this is (#2675), if one was. */
export function chosenMacrocycleLengthWeeks(
  spec: ReadonlyArray<{ macrocycleLengthWeeks?: number }>,
): number | undefined {
  return spec.find((row) => row.macrocycleLengthWeeks !== undefined)?.macrocycleLengthWeeks;
}

/**
 * The program's own length in weeks, ignoring any length chosen for one macrocycle: the
 * default the next-macrocycle wizard offers (#2675).
 */
export function programOwnLengthWeeks(
  program: string,
  spec: ReadonlyArray<{ week: WeekNumber; lengthWeeks?: number }>,
): number {
  const registered = PROGRAM_LENGTHS[program]?.lengthWeeks;
  if (registered !== undefined) return registered;
  const block = baseSpecMesocycleWeeks(spec);
  const set = spec.find((row) => row.lengthWeeks !== undefined)?.lengthWeeks;
  return set === undefined ? block : Math.max(set, block);
}

/** The longest a macrocycle can run, in weeks: the custom-program limit (#1552, #2675). */
export const MACROCYCLE_LENGTH_MAX_WEEKS = 52;

/**
 * The step a macrocycle's length is chosen in (#2675): the program's block in weeks. A program
 * built from mesocycles (5/3/1's 3-week waves, BBB's 4 weeks) runs whole mesocycles; a repeating
 * program has a one-week block, so it runs any number of weeks. 0 for an empty spec.
 */
export function macrocycleLengthStepWeeks(
  program: string,
  spec: ReadonlyArray<{ week: WeekNumber }>,
): number {
  return PROGRAM_LENGTHS[program]?.mesocycleWeeks ?? baseSpecMesocycleWeeks(spec);
}

/**
 * Why `lengthWeeks` can't be a macrocycle's length for this program, or null when it can: at
 * least one block, at most {@link MACROCYCLE_LENGTH_MAX_WEEKS}, and a whole number of blocks.
 */
export function macrocycleLengthError(
  program: string,
  spec: ReadonlyArray<{ week: WeekNumber }>,
  lengthWeeks: number,
): string | null {
  const step = macrocycleLengthStepWeeks(program, spec);
  if (step <= 0) return 'This program has no workouts to schedule.';
  const max = Math.floor(MACROCYCLE_LENGTH_MAX_WEEKS / step) * step;
  if (!Number.isInteger(lengthWeeks) || lengthWeeks < step || lengthWeeks > max) {
    return `A macrocycle of this program runs ${step} to ${max} weeks.`;
  }
  if (lengthWeeks % step !== 0) {
    return `This program runs in ${step}-week mesocycles, so a macrocycle runs a multiple of ${step} weeks.`;
  }
  return null;
}

/**
 * One macrocycle's spec rows with the length chosen for it on each (#2675), the shape
 * {@link programLengthWeeks} reads first. A null or undefined length leaves the rows as they
 * are, so the macrocycle runs the program's own length.
 */
export function withMacrocycleLength<T extends object>(
  spec: readonly T[],
  lengthWeeks: number | null | undefined,
): (T & { macrocycleLengthWeeks?: number })[] {
  return lengthWeeks == null ? [...spec] : spec.map((row) => ({ ...row, macrocycleLengthWeeks: lengthWeeks }));
}

/**
 * A custom program's spec rows with the program's length on each (#1552), the shape
 * {@link programLengthWeeks} reads. A null or undefined length leaves the rows as they
 * are, so the program runs one block.
 */
export function withLengthWeeks<T extends object>(
  spec: readonly T[],
  lengthWeeks: number | null | undefined,
): (T & { lengthWeeks?: number })[] {
  return lengthWeeks == null ? [...spec] : spec.map((row) => ({ ...row, lengthWeeks }));
}

/**
 * Maps a program week (`1..lengthWeeks`) back to its week within the repeating
 * block. This is the inverse of {@link expandSpecToLength}'s tiling: the workouts
 * controller derives a tiled workout's planned lifts from its block week, so it
 * must pick the *same* block week `expandSpecToLength` tiled into that program
 * week — sharing this one function keeps the two in lockstep (issue #740).
 * `mesocycleWeeks <= 0` (empty spec) returns the program week unchanged.
 */
export function mesocycleWeekForProgramWeek(week: number, mesocycleWeeks: number): number {
  return mesocycleWeeks > 0 ? ((week - 1) % mesocycleWeeks) + 1 : week;
}

/**
 * The spec rows that plan one workout day: the rows of the block week that program
 * `week` tiles from ({@link mesocycleWeekForProgramWeek}) at day `offset`, in `order`.
 *
 * A workout carries its *program* week, but the stored spec — and the spec endpoint
 * serving it — is one untiled block. Matching a row's `week` against the program week
 * finds nothing from the second block on (Leangains/RPT week 2, 5-3-1 week 4), and
 * matching the week without the offset lists every day's lifts on every day (issue
 * #1014). The workouts controller (which lifts a day plans), the web (each lift's
 * prescription) and the Macrocycle Dashboard (each card's lifts, `buildWorkoutDays`) all
 * resolve a day here, so they start from the same rows, a lift the day plans twice
 * included twice (#1027).
 *
 * `offset` is required: a caller without one has no day, and must decide what that
 * means rather than fall back to the whole week.
 */
export function specRowsForWorkoutDay<T extends { week: WeekNumber; offset: number; order: number }>(
  spec: readonly T[],
  week: number,
  offset: number,
): T[] {
  const mesocycleWeek = mesocycleWeekForProgramWeek(week, baseSpecMesocycleWeeks(spec));
  return spec
    .filter((row) => row.week === mesocycleWeek && row.offset === offset)
    .sort((a, b) => a.order - b.order);
}

/**
 * The week type of the program week a macrocycle is in on `today`, read from the block
 * week that program week tiles from ({@link mesocycleWeekForProgramWeek}).
 *
 * The program week comes from the program's own numbering ({@link programWorkoutKeys}),
 * not the calendar: it is the week of the latest workout dated on or before `today`, or
 * the first workout's before the macrocycle starts, and the last workout's once it has
 * ended. Each workout is dated as the Macrocycle Dashboard dates it: its override, else
 * its scheduled date, else its spec-relative date ({@link noScheduleWorkoutDateUTC}). A
 * schedule sets its own pace, so a Mon/Wed/Fri 5-3-1 reaches program week 12 in
 * calendar week 8 (ADR-037), and a scheduled row supplies only a date: rows saved before
 * #1023 carry a calendar week, and a row past the program's last day dates no workout.
 * Feeds the dashboard's `currentWeekType` and the training-max history `source` (#1028).
 */
export function weekTypeForDate(
  program: string,
  macrocycleStartDate: Date,
  programSpec: ReadonlyArray<{ week: WeekNumber; offset: number; weekType?: WeekType }>,
  dates: {
    scheduled: ReadonlyArray<{ workoutNum: number; scheduledDate: Date }>;
    overrides: ReadonlyMap<number, Date>;
  },
  today: Date = new Date(),
): WeekType {
  const scheduled = new Map(dates.scheduled.map((s) => [s.workoutNum, s.scheduledDate]));
  const days = programWorkoutKeys(program, programSpec);
  let week = days[0]?.week;
  let latest = -Infinity;
  days.forEach((day, i) => {
    const date =
      dates.overrides.get(i + 1) ??
      scheduled.get(i + 1) ??
      noScheduleWorkoutDateUTC(macrocycleStartDate, day.week, day.offset);
    if (date.getTime() <= today.getTime() && date.getTime() >= latest) {
      latest = date.getTime();
      week = day.week;
    }
  });
  if (week === undefined) return 'training';
  const mesocycleWeek = mesocycleWeekForProgramWeek(week, baseSpecMesocycleWeeks(programSpec));
  return programSpec.find((ps) => ps.week === mesocycleWeek)?.weekType ?? 'training';
}

/**
 * Tiles a base spec (one repeating block) across `lengthWeeks` by repeating the
 * block's rows with incremented `week` numbers. Read-time expansion only — stored
 * specs are never mutated, so there is no DB migration and revert is a pure code
 * change (see issue #680). The block size is the max `week` present in `baseSpec`.
 *
 * Week numbering is contiguous `1..lengthWeeks`. A partial trailing block is
 * included: e.g. a 3-week block across 8 weeks yields weeks 1..8 with the final
 * block truncated at week 8 (weeks 7,8 = block weeks 1,2).
 *
 * Returns `[]` for an empty base spec (zero-spec guard) or `lengthWeeks <= 0`,
 * so callers computing `Math.max(...expanded.map(s => s.week))` must still guard
 * the empty case (`Math.max(...[])` is `-Infinity`).
 *
 * Generic over the row type so both the domain {@link LiftingProgramSpec} (API)
 * and its serialized `LiftingProgramSpecResponse` (web) can be tiled without a
 * cast — only the `week` field is read or rewritten.
 */
export function expandSpecToLength<T extends { week: WeekNumber }>(
  baseSpec: readonly T[],
  lengthWeeks: number,
): T[] {
  const mesocycleWeeks = baseSpecMesocycleWeeks(baseSpec);
  if (mesocycleWeeks <= 0 || lengthWeeks <= 0) return [];

  // Group rows by their in-block week once, preserving each week's row order.
  const rowsByWeek = new Map<number, T[]>();
  for (const row of baseSpec) {
    const arr = rowsByWeek.get(row.week) ?? [];
    arr.push(row);
    rowsByWeek.set(row.week, arr);
  }

  const expanded: T[] = [];
  for (let week = 1; week <= lengthWeeks; week++) {
    const mesocycleWeek = mesocycleWeekForProgramWeek(week, mesocycleWeeks);
    for (const row of rowsByWeek.get(mesocycleWeek) ?? []) {
      expanded.push({ ...row, week });
    }
  }
  return expanded;
}

/**
 * The distinct `(week, offset)` workout-day keys of a spec, ordered by week then
 * offset; the Nth entry (1-based) is `workoutNum` N.
 *
 * Module-private: only a spec already tiled to the canonical length numbers a
 * macrocycle, and numbering the stored block instead was the #740 bug. Callers use
 * {@link programWorkoutKeys}, which tiles first (issue #1023).
 */
function orderedWorkoutKeys(
  spec: ReadonlyArray<{ week: WeekNumber; offset: number }>,
): { week: WeekNumber; offset: number }[] {
  const seen = new Set<string>();
  const keys: { week: WeekNumber; offset: number }[] = [];
  for (const row of spec) {
    const key = `${row.week}:${row.offset}`;
    if (seen.has(key)) continue;
    seen.add(key);
    keys.push({ week: row.week, offset: row.offset });
  }
  return keys.sort((a, b) => a.week - b.week || a.offset - b.offset);
}

/**
 * A program's workout days in `workoutNum` order: the `(week, offset)` keys of its
 * spec tiled to its canonical length. Workout N is entry N-1; a `workoutNum` past
 * the end is not a workout of the program.
 *
 * This is the one numbering of a macrocycle's workouts, in both modes. The macrocycle
 * dashboard grid (`buildWorkoutDays`), the workout endpoint, the macrocycle dashboard
 * response and schedule generation (`saveScheduledDates`) all read it. A schedule
 * dates these days and never numbers them, so a schedule that trains more or fewer
 * days a week than the program, or a different number each week, changes only the
 * dates (issue #1023, ADR-037).
 */
export function programWorkoutKeys(
  program: string,
  spec: ReadonlyArray<{ week: WeekNumber; offset: number }>,
): { week: WeekNumber; offset: number }[] {
  return orderedWorkoutKeys(expandSpecToLength(spec, programLengthWeeks(program, spec)));
}

/**
 * The UTC calendar date of a no-schedule workout day, from its `(week, offset)`
 * key relative to the macrocycle start: `macrocycleStart + (week-1)*7 + offset` days.
 * Without a schedule a program week is 7 calendar days, so a workout in program
 * week W at in-week `offset` lands `(W-1)*7 + offset` days after the macrocycle start.
 * Week 1 (`week === 1`) is just `macrocycleStart + offset`. A schedule sets its own
 * pace (ADR-037); a program day it gave no date falls back to this one.
 *
 * The single source of truth for the spec-relative workout date, shared by the web
 * Macrocycle Dashboard grid (`buildWorkoutDays`), the API workout-detail fallback
 * (`toWorkoutResponse`) and the macrocycle dashboard response, so a card's date and the
 * detail page it opens can never drift (issue #745). This is the date-side
 * companion to {@link programWorkoutKeys}, the `workoutNum ↔ (week, offset)`
 * numbering the same callers share (issues #740, #1023).
 */
export function noScheduleWorkoutDateUTC(
  macrocycleStart: Date,
  week: number,
  offset: number,
): Date {
  return addDaysUTC(macrocycleStart, (week - 1) * 7 + offset);
}
