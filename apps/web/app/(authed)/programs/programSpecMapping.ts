// Pure day/instance <-> CustomProgramSpecRow mapping for the program editor.
//
// The editor models a program as an ordered list of workout days, each holding
// ordered exercise *instances*. A single lift may appear on multiple days (or
// more than once within a day) because an instance is keyed by its position
// (day -> `offset`, within-day index -> `order`), never by lift name.
//
// The persisted shape (CustomProgramSpecRow[]) is flat: one row per
// (week, offset, lift, order). The day/instance structure is shared across the
// editor's three weeks; only the loading params (sets/reps/etc.) vary per week.
// These helpers convert between the two shapes. They are kept free of React /
// Next imports so they can be unit-tested directly. See issue #751.
import { completeLastSetPlan, groupTimingProblem, lastSetRowProblem, type LastSetPlanDraft } from '@lifting-logbook/core';
import type { CustomProgramSpecResponseRow, CustomProgramSpecRow, GroupTiming, WarmUpBasis, WeekType } from '@lifting-logbook/types';
import { WEEK_TYPES } from '@lifting-logbook/types/values';

/** The editor edits exactly these three weeks (matches the API DTO's `@IsIn([1,2,3])`). */
export const WEEKS = [1, 2, 3] as const;
export type EditableWeek = (typeof WEEKS)[number];

/** Defensive UI bounds — the API imposes no array max, so the client caps size. */
export const MAX_DAYS = 7;
export const MAX_INSTANCES_PER_DAY = 12;

/**
 * All CustomProgramSpecRow loading fields — including wtDecrementPct / weekType
 * that the editor UI does not surface — so an edit/clone round-trip
 * carries them through without data loss.
 */
export type WeekParams = {
  sets: number;
  reps: number;
  amrap: boolean;
  increment: number;
  warmUpPct: string;
  wtDecrementPct: number;
  activation: string;
  weekType?: WeekType;
  /**
   * The row's progression override (#1210). Not edited here, but carried through so an edit
   * keeps a cloned preset's or backfilled row's `amrap_gated`.
   */
  progression?: CustomProgramSpecRow['progression'];
  repsLow?: CustomProgramSpecRow['repsLow'];
  /** The share of the lift's max the row plans from, as a fraction (#1526). Unset is 100%. */
  loadPct?: CustomProgramSpecRow['loadPct'];
  /** True for a row whose logged sets don't move the lift's max (#1527). Unset moves it. */
  holdsMax?: CustomProgramSpecRow['holdsMax'];
  /**
   * The row's group on its day, one letter (#1739): the day's rows of a week with the same letter
   * are a superset or circuit. Unset is none. Kept per week, as a spec file can group a slot on
   * some weeks only; the editor sets one letter on all three.
   */
  group?: string;
  /**
   * How the week's group is timed (#2064), as the editor holds it while it's edited (#2067), so a
   * number can be blank. Unset is none. Every slot of the group carries the same value, and it is
   * saved only while the row is still in a group.
   */
  groupTiming?: GroupTimingDraft;
  /**
   * The week's plan for its last working set (#1740): drop or rest-pause stages, as the editor
   * holds it while it's edited, so a field can be blank. Unset is none. The editor checks it with
   * core's `completeLastSetPlan` before a save.
   */
  lastSet?: LastSetPlanDraft;
  /** True for a row whose sets climb (#1819). Not edited here, but carried through a save. */
  ascending?: boolean;
  /** Each set's rep target, in the order done (#1819). Not edited here, but carried through a save. */
  setReps?: number[];
};

export type LiftInstance = {
  /** Client-only React key; never serialized to the API. */
  id: string;
  lift: string;
  weeks: Record<EditableWeek, WeekParams>;
  /**
   * Ids of the lift modifications this slot starts with on (#1155). One list for the slot, the same
   * on all three weeks' rows.
   */
  modifications: string[];
};

export type WorkoutDayModel = {
  /** Client-only React key; never serialized to the API. */
  id: string;
  /**
   * The `offset` this day was loaded with, so an edit/clone round-trip keeps the source
   * spacing (#761). Absent on days added in the editor.
   */
  offset?: number;
  instances: LiftInstance[];
};

let idCounter = 0;
/**
 * Monotonic client-only id for stable React keys. `idCounter` is module-level
 * mutable state, so its values are NOT deterministic across SSR/hydration or
 * concurrent requests — which is harmless here because these ids are used only as
 * React keys / closure handles and are never serialized to the API (`specsFromDays`
 * emits none), so any divergence has no observable effect.
 */
export function uid(): string {
  idCounter += 1;
  return `pe-${idCounter}`;
}

/** Loading params for a freshly added instance — mirrors the pre-#751 DEFAULT_ROW. */
function defaultWeekParams(increment: number): WeekParams {
  return {
    sets: 3,
    reps: 5,
    amrap: false,
    increment,
    warmUpPct: '0.4,0.5,0.6',
    wtDecrementPct: 0.1,
    // No activation movement (#973); the column names one, never a classification.
    activation: '',
  };
}

/** Three identical default weeks for a new instance. */
export function defaultWeeks(increment: number): Record<EditableWeek, WeekParams> {
  return {
    1: defaultWeekParams(increment),
    2: defaultWeekParams(increment),
    3: defaultWeekParams(increment),
  };
}

/**
 * A stored row's week type as a save sends it (#1685). A row stored before #1187 may hold any
 * value, which the API now refuses: one that matches a week type once case and spaces are ignored
 * (`Test `) becomes it, and any other is left out, so the row saves as a training week.
 */
export function savedWeekType(stored: string | undefined): WeekType | undefined {
  const key = stored?.replace(/\s+/g, '').toLowerCase();
  return WEEK_TYPES.find((t) => t === key);
}

function pickWeekParams(row: CustomProgramSpecResponseRow): WeekParams {
  const params: WeekParams = {
    sets: row.sets,
    reps: row.reps,
    amrap: row.amrap,
    increment: row.increment,
    warmUpPct: row.warmUpPct,
    wtDecrementPct: row.wtDecrementPct,
    activation: row.activation,
  };
  const weekType = savedWeekType(row.weekType);
  if (weekType !== undefined) params.weekType = weekType;
  if (row.progression !== undefined) params.progression = row.progression;
  if (row.repsLow !== undefined) params.repsLow = row.repsLow;
  if (row.loadPct != null) params.loadPct = row.loadPct;
  if (row.holdsMax === true) params.holdsMax = true;
  if (row.group != null) params.group = row.group;
  if (row.groupTiming != null) params.groupTiming = row.groupTiming;
  if (row.lastSet != null) params.lastSet = row.lastSet;
  if (row.ascending === true) params.ascending = true;
  if (row.setReps != null && row.setReps.length > 0) params.setReps = [...row.setReps];
  return params;
}

/**
 * A week's last-set plan as saved (#1740): the draft completed with the defaults a blank field
 * takes, or null for none. A draft that doesn't hold together throws rather than saving as null,
 * which would clear the stored plan: `collectSpecs` checks every draft with
 * {@link lastSetDraftProblem}, and refuses the save, before it flattens the days.
 */
function savedLastSet(draft: LastSetPlanDraft | undefined): CustomProgramSpecRow['lastSet'] {
  if (draft === undefined) return null;
  const checked = completeLastSetPlan(draft);
  if ('problem' in checked) throw new Error(`An unchecked last-set plan reached a save: ${checked.problem.message}`);
  return checked.plan;
}

/**
 * Why a week's last-set draft on the slot planning `lift` can't be saved, or null when it can
 * (#1740): the plan's own problem, or any plan on a complex, by core's row check.
 */
export function lastSetDraftProblem(draft: LastSetPlanDraft | undefined, lift: string): string | null {
  if (draft === undefined) return null;
  const checked = completeLastSetPlan(draft);
  if ('problem' in checked) return checked.problem.message;
  const rowProblem = lastSetRowProblem(lift, checked.plan);
  return rowProblem === undefined ? null : rowProblem.message;
}

/** A group timing as it's edited (#2067): a number the lifter cleared is unset. */
export type GroupTimingDraft =
  | { kind: 'cap'; seconds?: number }
  | { kind: 'interval'; seconds?: number; rounds?: number }
  | { kind: 'workrest'; workSeconds?: number; restSeconds?: number; rounds?: number };

/**
 * Why a group timing draft can't be saved, or null when it can (#2067): a blank number, or core's
 * bounds message.
 */
export function groupTimingDraftProblem(draft: GroupTimingDraft | undefined): string | null {
  if (draft === undefined) return null;
  const timing = completeGroupTiming(draft);
  if (timing === null) {
    if (draft.kind === 'cap') return "Give the time cap's minutes";
    if (draft.kind === 'workrest') return 'Give the work seconds, the rest seconds and the rounds';
    return "Give the interval's seconds and its rounds";
  }
  return groupTimingProblem(timing);
}

/** The draft as a timing, or null while a number is blank. */
function completeGroupTiming(draft: GroupTimingDraft): GroupTiming | null {
  if (draft.kind === 'workrest') {
    const { workSeconds, restSeconds, rounds } = draft;
    return workSeconds === undefined || restSeconds === undefined || rounds === undefined
      ? null
      : { kind: 'workrest', workSeconds, restSeconds, rounds };
  }
  if (draft.seconds === undefined) return null;
  if (draft.kind === 'cap') return { kind: 'cap', seconds: draft.seconds };
  return draft.rounds === undefined ? null : { kind: 'interval', seconds: draft.seconds, rounds: draft.rounds };
}

/**
 * A row's group timing as saved: null for none or for a row in no group. A draft that can't be
 * saved throws rather than saving as null, which would clear the stored timing: `collectSpecs`
 * checks every draft with {@link groupTimingDraftProblem} before it flattens the days.
 */
function savedGroupTiming(params: WeekParams): GroupTiming | null {
  if (params.group == null || params.groupTiming === undefined) return null;
  const timing = completeGroupTiming(params.groupTiming);
  if (timing === null) throw new Error('An unchecked group timing reached a save.');
  return timing;
}

/**
 * Flattens the day/instance model to persisted rows.
 *
 * - `offset` = the day's loaded `offset` when it is still past the previous
 *   non-empty day's, else the next free offset. A loaded program keeps its
 *   spacing (no-schedule dates are cycleStart + offset, so a Mon/Wed/Fri 0/2/4
 *   preset must not collapse to Mon/Tue/Wed — #761), and days added in the
 *   editor follow on contiguously. Empty days emit nothing.
 * - `order` = 1-based position of the instance within its day (the API requires
 *   `order >= 1`).
 * - one row per (week × instance); weeks are always 1/2/3.
 *
 * Only the CustomProgramSpecRow fields are emitted — the client-only `id` never
 * reaches the wire (the API's ValidationPipe rejects unknown props).
 */
export function specsFromDays(days: WorkoutDayModel[], warmUpBasis: WarmUpBasis = 'top_set'): CustomProgramSpecRow[] {
  const rows: CustomProgramSpecRow[] = [];
  const offsets = dayOffsets(days);
  days
    .flatMap((day, dayIdx) => {
      const offset = offsets[dayIdx];
      return offset === null || offset === undefined ? [] : [{ day, offset }];
    })
    .forEach(({ day, offset }) => {
      day.instances.forEach((inst, i) => {
        for (const week of WEEKS) {
          const params = inst.weeks[week];
          rows.push({
            week,
            offset,
            order: i + 1,
            lift: inst.lift,
            ...params,
            // Sent explicitly, null when unset, so a row with no override is stored without one
            // rather than keeping whatever a deleted row at the same position held (#1210).
            progression: params.progression ?? null,
            // The editor shows `reps` but not the carried `repsLow`. If the lifter lowers reps
            // below it, clear it rather than send a range the API rejects and the UI can't fix.
            repsLow: params.repsLow != null && params.repsLow <= params.reps ? params.repsLow : null,
            // Sent explicitly too, null for a row that plans from the whole max (#1526).
            loadPct: params.loadPct ?? null,
            // And null for a row that moves the max (#1527), so a save can't keep a stored value
            // the editor no longer shows.
            holdsMax: params.holdsMax === true ? true : null,
            // The week's group, null for none, so a save clears a group the editor no longer
            // shows (#1739).
            group: params.group ?? null,
            // And its timing (#2064), null for none or for a row the lifter took out of its group.
            groupTiming: savedGroupTiming(params),
            // And the week's last-set plan, null for none (#1740).
            lastSet: savedLastSet(params.lastSet),
            // The set order and per-set targets the editor carries but doesn't show (#1819). A
            // target list that no longer has one per set, after the lifter changed Sets, is
            // cleared rather than sent for the API to refuse, as `repsLow` is above.
            ascending: params.ascending === true ? true : null,
            setReps: params.setReps?.length === params.sets ? params.setReps : null,
            // Sent even when empty, so clearing the last one clears it in the store (#1155).
            modifications: inst.modifications,
            // The program's warm-up basis on every row (#2697), which the API holds the same on all.
            warmUpBasis,
          });
        }
      });
    });
  return rows;
}

/**
 * Each day's `offset` as {@link specsFromDays} saves it, or null for a day with no lifts, which
 * isn't saved. A proposed addition names a day by this offset plus one (#2854), which is the
 * editor's day number only when the days have no gaps.
 */
export function dayOffsets(days: readonly WorkoutDayModel[]): (number | null)[] {
  let prevOffset = -1;
  return days.map((day) => {
    if (day.instances.length === 0) return null;
    prevOffset = Math.max(day.offset ?? 0, prevOffset + 1);
    return prevOffset;
  });
}

/**
 * Reconstructs the day/instance model from persisted rows.
 *
 * Rows are grouped into days by `offset` (ascending), then into instances by
 * `(order, lift)` within a day — one instance per distinct lift at a position.
 * Grouping by `order` alone would silently drop a lift whenever two *different*
 * lifts share the same `(offset, order)`: the natural key is `(week, offset,
 * lift, order)`, so the store permits that shape (e.g. via spec import), and
 * `specsFromDays` renumbers `order` on the next save so no collision results.
 * Instances sort by `order` (ascending), then by lift name — deterministic even
 * when a position holds more than one lift. An instance's lift/params come from
 * its week-1 row (constant across weeks for a given position); a week with no
 * row falls back to week 1, then to the first row present. Legacy programs whose
 * rows are all `offset: 0` collapse to a single populated day.
 */
export function daysFromSpecs(specs: CustomProgramSpecResponseRow[]): WorkoutDayModel[] {
  const byOffset = new Map<number, CustomProgramSpecResponseRow[]>();
  for (const s of specs) {
    const arr = byOffset.get(s.offset);
    if (arr) arr.push(s);
    else byOffset.set(s.offset, [s]);
  }

  return [...byOffset.keys()]
    .sort((a, b) => a - b)
    .map((offset) => {
      const rows = byOffset.get(offset) ?? [];
      // Group by (order, lift): one instance per distinct lift at a position, so
      // two different lifts sharing (offset, order) both survive edit-load. `order`
      // is a non-negative integer, so "<order> <lift>" maps (order, lift) to a key
      // injectively (the text before the first space is always exactly the order).
      const byInstance = new Map<string, CustomProgramSpecResponseRow[]>();
      for (const r of rows) {
        const key = `${r.order} ${r.lift}`;
        const arr = byInstance.get(key);
        if (arr) arr.push(r);
        else byInstance.set(key, [r]);
      }

      const instances: LiftInstance[] = [...byInstance.values()]
        .sort((a, b) => {
          const orderDiff = a[0].order - b[0].order;
          return orderDiff !== 0 ? orderDiff : a[0].lift.localeCompare(b[0].lift);
        })
        .map((instRows) => {
          const lift = (instRows.find((r) => r.week === 1) ?? instRows[0]).lift;
          const pick = (w: EditableWeek): WeekParams => {
            const row =
              instRows.find((r) => r.week === w) ??
              instRows.find((r) => r.week === 1) ??
              instRows[0];
            return pickWeekParams(row);
          };
          const first = instRows.find((r) => r.week === 1) ?? instRows[0];
          return {
            id: uid(),
            lift,
            weeks: { 1: pick(1), 2: pick(2), 3: pick(3) },
            modifications: first.modifications ?? [],
          };
        });

      return { id: uid(), offset, instances };
    });
}
