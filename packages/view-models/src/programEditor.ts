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
// Next imports so they can be unit-tested directly. See issue #751. The editor's own checks and
// helpers follow the mapping, so the web and phone editors share them (#3249).
import {
  baseSpecMesocycleWeeks,
  completeLastSetPlan,
  groupTimingProblem,
  lastSetRowProblem,
  singletonGroups,
  type LastSetPlanDraft,
} from '@lifting-logbook/core';
import type {
  CustomProgramSpecResponseRow,
  CustomProgramSpecRow,
  GroupTiming,
  ProposedAdditionResponse,
  SetStyle,
  WarmUpBasis,
  WeekType,
} from '@lifting-logbook/types';
import {
  CUSTOM_PROGRAM_LENGTH_MAX,
  CUSTOM_PROGRAM_LENGTH_MIN,
  GROUP_TIMING_LIMITS,
  WEEK_TYPES,
} from '@lifting-logbook/types/values';
import { proposedAdditionError, proposedAdditionGone } from './proposedAdditions';

// What a copy of a built-in program starts from, for the phone editor, which doesn't load the
// package's main entry (#3251).
export { CUSTOM_PROGRAM_WEEKS, PROGRAMS, catalogProgramFor, templateSeedSpecs, templateWeeks } from './programs';

/** The editor edits exactly these three weeks (matches the API DTO's `@IsIn([1,2,3])`). */
export const WEEKS = [1, 2, 3] as const;
export type EditableWeek = (typeof WEEKS)[number];

/** Defensive UI bounds — the API imposes no array max, so the client caps size. */
export const MAX_DAYS = 7;
export const MAX_INSTANCES_PER_DAY = 12;
/** A week's sets and reps, each from 1 to 20, as both editors' number boxes take them. */
export const SETS_REPS_MIN = 1;
export const SETS_REPS_MAX = 20;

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
function savedLastSet(draft: LastSetPlanDraft | undefined): NonNullable<CustomProgramSpecRow['lastSet']> | null {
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
      // Each group keeps its first row as `head`, so a group is never empty to the type checker.
      const byInstance = new Map<string, { head: CustomProgramSpecResponseRow; rows: CustomProgramSpecResponseRow[] }>();
      for (const r of rows) {
        const key = `${r.order} ${r.lift}`;
        const group = byInstance.get(key);
        if (group) group.rows.push(r);
        else byInstance.set(key, { head: r, rows: [r] });
      }

      const instances: LiftInstance[] = [...byInstance.values()]
        .sort((a, b) => {
          const orderDiff = a.head.order - b.head.order;
          return orderDiff !== 0 ? orderDiff : a.head.lift.localeCompare(b.head.lift);
        })
        .map(({ head, rows: instRows }) => {
          const lift = (instRows.find((r) => r.week === 1) ?? head).lift;
          const pick = (w: EditableWeek): WeekParams => {
            const row =
              instRows.find((r) => r.week === w) ??
              instRows.find((r) => r.week === 1) ??
              head;
            return pickWeekParams(row);
          };
          const first = instRows.find((r) => r.week === 1) ?? head;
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

/**
 * Each loaded day's offset, and the offset a save of `days` gives it: null for a day removed, or
 * left with no lifts, which isn't saved. `loadedSpecs` are the rows the editor opened with.
 */
export function savedDayOffsets(
  loadedSpecs: readonly { offset: number }[],
  days: readonly WorkoutDayModel[],
): Map<number, number | null> {
  const offsets = dayOffsets(days);
  const savedOffsetOf = new Map<number, number | null>();
  for (const s of loadedSpecs) savedOffsetOf.set(s.offset, null);
  days.forEach((d, idx) => {
    if (d.offset !== undefined && savedOffsetOf.has(d.offset)) savedOffsetOf.set(d.offset, offsets[idx] ?? null);
  });
  return savedOffsetOf;
}

/** Whether a save moved or dropped any loaded day, so proposed additions may name a day it changed. */
export function daysMoved(savedOffsetOf: ReadonlyMap<number, number | null>): boolean {
  return [...savedOffsetOf].some(([loaded, saved]) => loaded !== saved);
}

/** A proposed addition's day, changed because the save moved or dropped the day it named. */
export type DayFix = { id: string; day: number | null };

/** The entries naming `programId` whose stored day (offset + 1) the save moved or dropped. */
export function dayFixes(
  entries: readonly ProposedAdditionResponse[],
  programId: string,
  savedOffsetOf: ReadonlyMap<number, number | null>,
  skip: ReadonlySet<string>,
): DayFix[] {
  return entries.flatMap((e) => {
    if (e.programId !== programId || e.day === null || skip.has(e.id)) return [];
    const saved = savedOffsetOf.get(e.day - 1) ?? null;
    const day = saved === null ? null : saved + 1;
    return day === e.day ? [] : [{ id: e.id, day }];
  });
}

/** A proposed addition promoted into a day, by the day's editor id and the row it added (#2854). */
export type StagedPromote = { dayId: string; instId: string };

/** A planned row moved to proposed additions: its day, its place in the day, and the row (#2854). */
export type StagedMove = { dayId: string; index: number; inst: LiftInstance };

/** What a program save does to the proposed additions, worked out when it saved (#2854). */
export type ListPlan = {
  /** Promoted entries whose row was saved: they leave the list. */
  deletes: readonly string[];
  /** Rows moved out, each an entry naming its saved day, or no day if that day wasn't saved. */
  creates: readonly { lift: string; day: number | null }[];
  /** The day fixes, or null until they're worked out from the list. */
  fixes: readonly DayFix[] | null;
  /** The list as it stood at the save, or null when it must be read first. */
  entries: readonly ProposedAdditionResponse[] | null;
  /** Each loaded day's offset, and the offset the save gave it (null: not saved). */
  savedOffsetOf: ReadonlyMap<number, number | null>;
  /**
   * Entries this plan has already created. Each already names its saved day, so a day fix, which
   * reads days as loaded, must leave it alone (#3347).
   */
  made: readonly string[];
};

/**
 * What a save of `days` does to the list, from the editor as it was saved (#2854): a promoted entry
 * whose row was saved leaves the list (one whose row was removed before the save stays), a moved
 * row becomes an entry naming the day it was on, and, when the save moved or dropped a loaded day,
 * the entries naming one follow it. `loadedSpecs` are the rows the editor opened with.
 */
export function planListChanges(input: {
  loadedSpecs: readonly { offset: number }[];
  days: readonly WorkoutDayModel[];
  promotes: ReadonlyMap<string, StagedPromote>;
  moves: readonly StagedMove[];
  entries: readonly ProposedAdditionResponse[] | null;
}): ListPlan {
  const { days } = input;
  const rows = new Set(days.flatMap((d) => d.instances.map((i) => i.id)));
  const offsets = dayOffsets(days);
  const savedOffsetOf = savedDayOffsets(input.loadedSpecs, days);
  return {
    deletes: [...input.promotes].filter(([, p]) => rows.has(p.instId)).map(([id]) => id),
    creates: input.moves.map((m) => {
      const offset = offsets[days.findIndex((d) => d.id === m.dayId)] ?? null;
      return { lift: m.inst.lift, day: offset === null ? null : offset + 1 };
    }),
    // Only a save that moved or dropped a loaded day leaves entries to fix.
    fixes: daysMoved(savedOffsetOf) ? null : [],
    entries: input.entries,
    savedOffsetOf,
    made: [],
  };
}

/** The list calls a plan makes: the web's client-api functions and the phone's API client both fit. */
export type ProposedAdditionsApi = {
  fetchProposedAdditions(): Promise<ProposedAdditionResponse[]>;
  createProposedAddition(body: { lift: string; programId: string; day: number | null }): Promise<ProposedAdditionResponse>;
  updateProposedAddition(id: string, body: { day: number | null }): Promise<ProposedAdditionResponse>;
  deleteProposedAddition(id: string): Promise<unknown>;
};

/** What carrying out a list plan did. */
export type ListPlanOutcome = {
  /** What the lifter is told and the part left for a retry, or null when all of it landed. */
  left: { message: string; plan: ListPlan } | null;
  /**
   * The list as the calls left it, from the list the screen holds: a list read while carrying out
   * the plan replaces it, and one the screen couldn't read (null) or hasn't yet (undefined) is kept.
   */
  update: (prev: readonly ProposedAdditionResponse[] | null | undefined) => ProposedAdditionResponse[] | null | undefined;
};

/**
 * Carries out a list plan for the saved program `programId` (#2854): deletes the promoted entries,
 * creates the moved ones, then fixes the days of entries naming a day the save moved or dropped,
 * reading the list first if the plan doesn't hold it. A delete or a day fix for an entry removed on
 * another device (404) counts as done. `report` hears each failed call, for the app's error log;
 * a caller with no log passes a no-op, so dropping the reports is a choice it states.
 */
export async function runListPlan(
  api: ProposedAdditionsApi,
  programId: string,
  plan: ListPlan,
  report: (op: string, err: unknown, context: Record<string, string>) => void,
): Promise<ListPlanOutcome> {
  let failure: string | null = null;
  const fail = (op: string, err: unknown, action: string, context: Record<string, string> = {}) => {
    report(op, err, context);
    failure ??= proposedAdditionError(err, action);
  };
  // A call for an entry removed on another device (404) has nothing left to do.
  const missing = (r: PromiseSettledResult<unknown> | undefined) => r?.status === 'rejected' && proposedAdditionGone(r.reason);

  const deleted = await Promise.allSettled(plan.deletes.map((id) => api.deleteProposedAddition(id)));
  const gone = new Set(plan.deletes.filter((_, i) => deleted[i]?.status === 'fulfilled' || missing(deleted[i])));
  deleted.forEach((r, i) => {
    if (r.status === 'rejected' && !missing(r)) fail('deleteProposedAddition', r.reason, 'remove a promoted lift from the list', { entry: plan.deletes[i] ?? '' });
  });

  const created = await Promise.allSettled(plan.creates.map((c) => api.createProposedAddition({ ...c, programId })));
  const added = created.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
  created.forEach((r) => {
    if (r.status === 'rejected') fail('createProposedAddition', r.reason, 'add a moved lift to the list');
  });
  // Created now or by an earlier attempt: these name their saved day already.
  const made = [...plan.made, ...added.map((e) => e.id)];

  // An entry naming a day the save moved follows it; one naming a day the save dropped keeps the
  // program and loses the day, as when a program is deleted.
  let read: ProposedAdditionResponse[] | null = null;
  let fixes = plan.fixes;
  if (fixes === null) {
    let entries = plan.entries;
    if (entries === null) {
      try {
        read = await api.fetchProposedAdditions();
        entries = read;
      } catch (err) {
        fail('fetchProposedAdditions', err, 'check the lifts naming a day this save changed');
      }
    }
    if (entries !== null) fixes = dayFixes(entries, programId, plan.savedOffsetOf, new Set([...gone, ...made]));
  }
  const updated = new Map<string, ProposedAdditionResponse>();
  const removed = new Set<string>();
  let fixesLeft: readonly DayFix[] | null = null;
  if (fixes !== null) {
    const list = fixes;
    const fixed = await Promise.allSettled(list.map((f) => api.updateProposedAddition(f.id, { day: f.day })));
    // A fix for an entry removed on another device is dropped, with the entry, so a retry doesn't
    // repeat it.
    fixed.forEach((r, i) => {
      const id = list[i]?.id ?? '';
      if (r.status === 'fulfilled') updated.set(r.value.id, r.value);
      else if (missing(r)) removed.add(id);
      else fail('updateProposedAddition', r.reason, 'update the day of a lift whose day this save changed', { entry: id });
    });
    fixesLeft = list.filter((_, i) => fixed[i]?.status === 'rejected' && !missing(fixed[i]));
  }

  // A list read here already holds the creates and lacks the deletes; it also stands in for a list
  // the screen couldn't read, which is otherwise left as it is.
  const update: ListPlanOutcome['update'] = (prev) => {
    if (read === null && !prev) return prev;
    // A list the screen read while the calls were out may already hold what they created.
    const held = (prev ?? []).filter((e) => !gone.has(e.id));
    const base = read ?? [...held, ...added.filter((a) => held.every((e) => e.id !== a.id))];
    return base.filter((e) => !removed.has(e.id)).map((e) => updated.get(e.id) ?? e);
  };

  if (failure === null) return { left: null, update };
  return {
    left: {
      message: failure,
      plan: {
        deletes: plan.deletes.filter((id) => !gone.has(id)),
        creates: plan.creates.filter((_, i) => created[i]?.status === 'rejected'),
        fixes: fixesLeft,
        entries: null,
        savedOffsetOf: plan.savedOffsetOf,
        made,
      },
    },
    update,
  };
}

export const WEEK_LABELS: Record<EditableWeek, string> = {
  1: 'Week 1',
  2: 'Week 2',
  3: 'Week 3',
};

/** The Last set select's options (#1740). Never the bare words "drop set" as a control's name. */
export const LAST_SET_STYLES: readonly { value: SetStyle; label: string }[] = [
  { value: 'drop', label: 'Drop' },
  { value: 'rest_pause', label: 'Rest-pause' },
];

/** A week's params with its last-set draft set, or unset for none (#1740). */
export function withLastSet(params: WeekParams, draft: LastSetPlanDraft | undefined): WeekParams {
  const { lastSet: _old, ...rest } = params;
  return draft === undefined ? rest : { ...rest, lastSet: draft };
}

/**
 * A draft with a new style (#1740): its stages, stage reps and rule kept, and the field only the
 * old style has dropped, so switching between drop and rest-pause doesn't leave a field the new
 * style refuses.
 */
export function withStyle(draft: LastSetPlanDraft | undefined, style: SetStyle): LastSetPlanDraft {
  const { dropPct, restSeconds, ...kept } = draft ?? {};
  return {
    ...kept,
    style,
    ...(style === 'drop' && dropPct != null && { dropPct }),
    ...(style === 'rest_pause' && restSeconds != null && { restSeconds }),
  };
}

/**
 * The editor's message for the first last-set plan that can't be saved (#1740), naming the week,
 * the day as the editor numbers it, and the lift, then core's message, which names the field.
 */
export function lastSetError(days: readonly WorkoutDayModel[], label: (lift: string) => string): string | null {
  for (const [dayIdx, day] of days.entries()) {
    for (const inst of day.instances) {
      for (const week of WEEKS) {
        const problem = lastSetDraftProblem(inst.weeks[week].lastSet, inst.lift);
        if (problem !== null) return `Week ${week}, Day ${dayIdx + 1}, ${label(inst.lift)}: ${problem}`;
      }
    }
  }
  return null;
}

/**
 * Why a week's back-off decrement can't be saved, or null when it can (#2858): set i plans
 * `1 - (i - 1) * wtDecrementPct` of the load, so past `1 / (sets - 1)` the last set's weight is
 * below zero, which the API refuses (`WtDecrementWithinSetBound`, rule-83).
 */
export function backOffProblem(params: WeekParams): string | null {
  const max = backOffMax(params);
  return max === null ? null : `At most ${max}% with ${params.sets} sets`;
}

/**
 * The largest percent the field takes with the row's sets, when its value is past it, else null.
 * Rounded down to four decimals, so the maximum a message names is one a save accepts: 16.6667%
 * with 7 sets would still be refused, 16.6666% isn't.
 */
function backOffMax({ sets, wtDecrementPct }: WeekParams): number | null {
  if (sets <= 1 || 1 - (sets - 1) * wtDecrementPct >= 0) return null;
  return Math.floor((100 / (sets - 1)) * 1e4) / 1e4;
}

/** The editor's message for the first back-off decrement that can't be saved (#2858). */
export function backOffError(days: readonly WorkoutDayModel[], label: (lift: string) => string): string | null {
  for (const [dayIdx, day] of days.entries()) {
    for (const inst of day.instances) {
      for (const week of WEEKS) {
        const params = inst.weeks[week];
        const max = backOffMax(params);
        if (max === null) continue;
        return (
          `Week ${week}, Day ${dayIdx + 1}, ${label(inst.lift)}: Back-off % can be at most ` +
          `${max}% with ${params.sets} sets, or the last set's weight goes below zero.`
        );
      }
    }
  }
  return null;
}

/** A stored fraction as the whole percent the field shows: 0.7 is 70, not 70.00000000000001. */
export const percentOf = (share: number | null | undefined): string =>
  share == null ? '' : String(Number((share * 100).toFixed(4)));

/**
 * The group letters a day's slot can pick (#1739). A lift timed work/rest is a group on its own
 * (#2150), so a day of n lifts has room for n groups, from A. A stored letter past them, such as one
 * an import wrote, stays listed.
 */
export function groupLetters(lifts: number, stored: readonly string[]): string[] {
  const letters = Array.from({ length: lifts }, (_, i) => String.fromCharCode(65 + i));
  return [...letters, ...new Set(stored.filter((g) => g !== '' && !letters.includes(g)))];
}

/** The group select's value for a slot whose weeks have different groups, which a spec file can give. */
export const GROUP_VARIES = 'varies';

/** A slot's groups, one per week, '' for none (#1739). */
export const weekGroups = (inst: LiftInstance): string[] => WEEKS.map((w) => inst.weeks[w].group ?? '');

/** The slot's one group, '' for none, or {@link GROUP_VARIES} when its weeks differ (#1739). */
export function slotGroup(inst: LiftInstance): string {
  const [first = '', ...rest] = weekGroups(inst);
  return rest.every((g) => g === first) ? first : GROUP_VARIES;
}

/**
 * The slot's one activation movement, '' for none, or null when its weeks name different ones,
 * which a spec file can give (#973).
 */
export function slotActivation(inst: LiftInstance): string | null {
  const [first = '', ...rest] = WEEKS.map((w) => inst.weeks[w].activation);
  return rest.every((a) => a === first) ? first : null;
}

/**
 * A week's params with `group` set, or unset for '' (#1739). The slot takes the timing of the group
 * it joins, from `timing`, the timing its other members have that week (#2064): a timing kept from
 * its old group would make the group's rows disagree, and the API refuses that.
 */
export function withGroup(params: WeekParams, group: string, timing: GroupTimingDraft | undefined): WeekParams {
  if (params.group === group) return params;
  const { group: _old, groupTiming: _oldTiming, ...rest } = params;
  if (group === '') return rest;
  return timing === undefined ? { ...rest, group } : { ...rest, group, groupTiming: timing };
}

/** The timing the slots of `day` other than `instId` in `group` have on `week`, if any (#2064). */
export function memberTiming(day: WorkoutDayModel, instId: string, week: EditableWeek, group: string): GroupTimingDraft | undefined {
  if (group === '') return undefined;
  return day.instances.find((other) => other.id !== instId && other.weeks[week].group === group)?.weeks[week].groupTiming;
}

/** The Timing select's value for a group whose slots or weeks give different timings (#2067). */
export const TIMING_VARIES = 'varies';

/**
 * The letters of `day`'s slots, in order (#2067): the groups a Timing select is shown for. A letter
 * no two slots share on any week is `lone` (#2150): one lift, which only a work/rest timing may
 * time. Counted per week, so a slot whose group differs by week (from a spec file) still counts
 * toward each letter it holds.
 */
export function dayGroups(day: WorkoutDayModel): { group: string; lone: boolean }[] {
  const shared = new Set<string>();
  const all = new Set<string>();
  for (const w of WEEKS) {
    const counts = new Map<string, number>();
    for (const inst of day.instances) {
      const group = inst.weeks[w].group;
      if (group) counts.set(group, (counts.get(group) ?? 0) + 1);
    }
    for (const [group, n] of counts) {
      all.add(group);
      if (n > 1) shared.add(group);
    }
  }
  return [...all].sort().map((group) => ({ group, lone: !shared.has(group) }));
}

/** Every week's timing draft of the slots of `day` in `group`, '' standing for none (#2067). */
function groupDrafts(day: WorkoutDayModel, group: string): (GroupTimingDraft | '')[] {
  return day.instances.flatMap((inst) =>
    WEEKS.flatMap((w) => (inst.weeks[w].group === group ? [inst.weeks[w].groupTiming ?? ''] : [])),
  );
}

/** The group's one timing draft, undefined for none, or {@link TIMING_VARIES} when its rows differ. */
export function groupTimingOf(day: WorkoutDayModel, group: string): GroupTimingDraft | undefined | typeof TIMING_VARIES {
  // A key in a fixed field order, so two equal drafts built in different orders still match.
  const keyOf = (d: GroupTimingDraft | '') => {
    if (d === '') return '';
    if (d.kind === 'workrest') return `${d.kind}|${d.workSeconds ?? ''}|${d.restSeconds ?? ''}|${d.rounds ?? ''}`;
    return `${d.kind}|${d.seconds ?? ''}|${d.kind === 'interval' ? d.rounds ?? '' : ''}`;
  };
  const [first = '', ...rest] = groupDrafts(day, group);
  const key = keyOf(first);
  if (!rest.every((d) => keyOf(d) === key)) return TIMING_VARIES;
  return first === '' ? undefined : first;
}

/**
 * A cap typed in minutes, as whole seconds (#2067). A value outside 1 to 60 minutes is kept
 * unrounded, so Save refuses it instead of rounding 0.995 up into range.
 */
export function capSeconds(minutes: number): number {
  const seconds = minutes * 60;
  const { MIN_CAP_SECONDS, MAX_CAP_SECONDS } = GROUP_TIMING_LIMITS;
  return seconds < MIN_CAP_SECONDS || seconds > MAX_CAP_SECONDS ? seconds : Math.round(seconds);
}

/** A work/rest timing's three boxes (#2150): its label, bound and the end of its accessible name. */
export const WORK_REST_FIELDS = [
  { field: 'workSeconds', label: 'Work', unit: 'seconds, ', max: GROUP_TIMING_LIMITS.MAX_INTERVAL_SECONDS, aria: 'work seconds' },
  { field: 'restSeconds', label: 'Rest', unit: 'seconds, ', max: GROUP_TIMING_LIMITS.MAX_INTERVAL_SECONDS, aria: 'rest seconds' },
  { field: 'rounds', label: 'Rounds', unit: '', max: GROUP_TIMING_LIMITS.MAX_ROUNDS, aria: 'rounds' },
] as const;

/** An interval (#2067) or work/rest (#2150) draft with one number set, or unset for a cleared box. */
export function withTimingNumber<
  T extends Extract<GroupTimingDraft, { kind: 'interval' | 'workrest' }>,
  K extends Exclude<keyof T, 'kind'>,
>(timing: T, field: K, value: number | null): Omit<T, K> | (Omit<T, K> & Record<K, number>) {
  const { [field]: _old, ...rest } = timing;
  return value === null ? rest : { ...rest, [field]: value };
}

/**
 * A new timing of `kind`, at the values the proposals' examples use: a 15-minute cap, 60 s x 10,
 * and a Tabata's 20 s on, 10 s off, 8 rounds (#2150).
 */
export function freshTiming(kind: GroupTimingDraft['kind']): GroupTimingDraft {
  if (kind === 'cap') return { kind, seconds: 900 };
  if (kind === 'workrest') return { kind, workSeconds: 20, restSeconds: 10, rounds: 8 };
  return { kind, seconds: 60, rounds: 10 };
}

/**
 * The editor's message for the first group timing that can't be saved (#2067), naming the day and
 * group, then the problem. Every grouped row's draft is checked, so none reaches a save unchecked.
 */
export function groupTimingError(days: readonly WorkoutDayModel[]): string | null {
  for (const [dayIdx, day] of days.entries()) {
    for (const inst of day.instances) {
      for (const week of WEEKS) {
        const { group, groupTiming } = inst.weeks[week];
        const problem = group === undefined ? null : groupTimingDraftProblem(groupTiming);
        if (problem !== null) return `Day ${dayIdx + 1}, group ${group}: ${problem}.`;
      }
    }
  }
  return null;
}

/**
 * The editor's own message for a group with one lift on a day of a week (#1739), naming the day
 * as the editor numbers it. Core's `singletonGroups` finds them, but its message names a spec
 * file's offset, and a production server action hides the API's message.
 */
export function loneGroupError(days: readonly WorkoutDayModel[]): string | null {
  const rows = days.flatMap((day, dayIdx) =>
    day.instances.flatMap((inst) =>
      WEEKS.map((week) => {
        const { group, groupTiming } = inst.weeks[week];
        return { week, offset: dayIdx, group, groupTiming };
      }),
    ),
  );
  // A work/rest timing keeps a group of one (#2150), so the message says how to keep the letter.
  const [lone] = singletonGroups(rows);
  if (!lone) return null;
  return (
    `Week ${lone.week}, Day ${lone.offset + 1}: group ${lone.group} has only one lift. ` +
    'A group needs two or more: two make a superset, three or more a circuit. ' +
    'One lift on its own can be timed work/rest.'
  );
}

/** What the editor holds when the lifter saves (#3249). */
export type EditorSaveInput = {
  name: string;
  /** The length box's text, '' for none. */
  lengthText: string;
  /** True when the length box holds text that isn't a number yet, such as "3e". */
  lengthBadInput?: boolean;
  days: WorkoutDayModel[];
  warmUpBasis: WarmUpBasis;
  /** A lift's name as the editor shows it, for the messages that name a lift. */
  liftLabel: (lift: string) => string;
};

/** The rows and length a save sends, or the message that stops it. */
export type EditorSaveResult = { specs: CustomProgramSpecRow[]; length: number | null } | { error: string };

/**
 * The checks a save runs before it sends anything, in the order the editor shows them, then the
 * rows and length it sends (#3249). Moved from the web editor's `collectSpecs`, so the web and
 * phone editors refuse the same programs with the same words.
 */
export function editorSave(input: EditorSaveInput): EditorSaveResult {
  const { name, lengthText, lengthBadInput, days, warmUpBasis, liftLabel } = input;
  if (!name.trim()) return { error: 'Name is required.' };
  const length = lengthText.trim() === '' ? null : Number(lengthText);
  if (
    lengthBadInput === true ||
    (length !== null &&
      !(Number.isInteger(length) && length >= CUSTOM_PROGRAM_LENGTH_MIN && length <= CUSTOM_PROGRAM_LENGTH_MAX))
  ) {
    return {
      error: `Macrocycle length must be a whole number of weeks from ${CUSTOM_PROGRAM_LENGTH_MIN} to ${CUSTOM_PROGRAM_LENGTH_MAX}.`,
    };
  }
  // Before the days are flattened: a last-set draft that can't be saved is refused here, never
  // sent as no plan (#1740).
  const lastSet = lastSetError(days, liftLabel);
  if (lastSet !== null) return { error: lastSet };
  // A back-off decrement past its bound for the row's sets, which the API refuses (#2858).
  const backOff = backOffError(days, liftLabel);
  if (backOff !== null) return { error: backOff };
  // And a group timing with a blank or out-of-bounds number, never sent as none (#2067).
  const timing = groupTimingError(days);
  if (timing !== null) return { error: timing };
  const specs = specsFromDays(days, warmUpBasis);
  if (specs.length === 0) return { error: 'Add at least one lift to a workout day.' };
  const block = baseSpecMesocycleWeeks(specs);
  if (length !== null && length < block) {
    return { error: `Macrocycle length can't be shorter than the ${block} weeks below.` };
  }
  const loneGroup = loneGroupError(days);
  if (loneGroup !== null) return { error: loneGroup };
  return { specs, length };
}
