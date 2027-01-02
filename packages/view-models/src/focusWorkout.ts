/**
 * Display helpers for focus work on the workout details page (#1058).
 *
 * Pure functions, ported from the prototype's `focus-workout.jsx` (`fwRx`, the interleave
 * order, `fwPlannedSec`), so the component stays about rendering and each rule is tested
 * on its own. See docs/proposals/2026-10-24-focus-work-accessory-blocks.md.
 */
import { FOCUS_PLACEMENTS, FOCUS_PROGRESSION_TYPES, FOCUS_STYLES } from '@lifting-logbook/types/values';
import { FOCUS_STYLE_SPECS, formatWeight, liftIdFor, STANDARD_DURATIONS, WAVE_RAISE_WEEK } from '@lifting-logbook/core';
import type {
  FocusDayPlanResponse,
  FocusDayState,
  FocusOverlap,
  FocusPlacement,
  FocusPlanGroupResponse,
  FocusPlanItemResponse,
  FocusPrescriptionResponse,
  FocusProgression,
  FocusSelection,
  FocusStylePrescriptionResponse,
  FocusTarget,
  FocusTimer,
  WeightUnit,
} from '@lifting-logbook/types';
import { isStrengthQuality } from '@lifting-logbook/types/values';
import { offTargetText, outsidePoolText } from './focusLifts';
import { DELOAD_REDUCE_RULE, FOCUS_STYLE_LABELS, FOCUS_STYLE_SHAPES } from './focusSetup';
import type { PlannedSet } from './workoutPlan';

/** What the day's focus work placement is called, and each placement's name, in the web's order. */
export const FOCUS_PLACEMENT_HEADING = 'Focus work placement';
export const FOCUS_PLACEMENT_LABELS: readonly [FocusPlacement, string][] = [
  ['before', 'Before'],
  ['after', 'After'],
  ['interleave', 'Interleave'],
];

export const FOCUS_SELECTION_LABEL: Record<FocusSelection, string> = {
  rules: 'Rules',
  rotate: 'Rotate',
  fixed: 'Fixed',
  pick: 'I pick',
};

export const FOCUS_PROGRESSION_LABEL: Record<FocusProgression, string> = {
  double: 'Double progression',
  manual: 'Fixed',
  percent_wave: '% of TM',
  rpe: 'RPE',
};

/** Completes "Squat trains glutes today, so …". */
const FOCUS_OVERLAP_DESCRIPTION: Record<FocusOverlap, string> = {
  swap: 'swapped to complementary lifts',
  reduce: 'one set fewer per lift',
  skip: 'focus work skipped today',
  anyway: 'doing the full prescription anyway',
};

/** The same for a strength quality's block, where only the lifts that overlap change (#2306). */
const QUALITY_OVERLAP_DESCRIPTION: Record<FocusOverlap, string> = {
  swap: 'a lift that overlaps is swapped for its swap target',
  reduce: 'one set fewer for a lift that overlaps',
  skip: 'a lift that overlaps is skipped',
  anyway: 'doing the full prescription anyway',
};

/** What planned work shares with a focus block: its area, or the muscles of a quality's lifts. */
export function sharedWork(area: FocusTarget): string {
  return isStrengthQuality(area) ? 'the same muscles' : area.toLowerCase();
}

/** "Squat trains", "Squat & Deadlift train". */
function liftsTrain(names: readonly string[], adverb = ''): string {
  return `${names.join(' & ')} ${adverb}${names.length > 1 ? 'train' : 'trains'}`;
}

/** The note under a block's heading when planned lifts overlap it, or null when none do. */
export function groupOverlapNote(
  { block, overlap }: Pick<FocusPlanGroupResponse, 'block' | 'overlap'>,
  name: (lift: string) => string,
): string | null {
  if (!overlap) return null;
  const response = (isStrengthQuality(block.area) ? QUALITY_OVERLAP_DESCRIPTION : FOCUS_OVERLAP_DESCRIPTION)[overlap.mode];
  return `${liftsTrain(overlap.lifts.map(name))} ${sharedWork(block.area)} today, so ${response}.`;
}

/** How a focus lift's sets read: the collapsed summary, each set's spec, and a hint. */
export interface FocusPrescriptionText {
  summary: string;
  perSet: string;
  /** Each set's own spec, where the sets differ (#2540); {@link setSpec} reads it. */
  setSpecs?: readonly string[];
  hint: string;
}

/** Set `setNum`'s spec: its own where the sets differ, else the one every set shares. */
export function setSpec(text: FocusPrescriptionText, setNum: number): string {
  return text.setSpecs?.[setNum - 1] ?? text.perSet;
}

/**
 * A lift running a program's style (#2540): its sets' weights, which differ in a reverse pyramid,
 * the all-out set, and whether the last session raised the weights.
 */
function describeStyle(rx: FocusStylePrescriptionResponse, unit: WeightUnit, inDeloadWeek: boolean): FocusPrescriptionText {
  const reps = rx.reps[0] ?? 0;
  const setSpecs = rx.weights.map(
    (weight, i) => {
      const count = rx.reps[i] ?? reps;
      return `${count} ${count === 1 ? 'rep' : 'reps'} @ ${formatWeight(weight, 'lbs', unit)}${rx.amrapSet === i + 1 ? ', all-out' : ''}`;
    },
  );
  const last = rx.lastReps && rx.lastReps.length > 0 ? `Last time: ${rx.lastReps.join(', ')}. ` : '';
  if (rx.waveWeek !== undefined) return describeWave(rx, rx.waveWeek, setSpecs, last, inDeloadWeek, unit);
  // Both single-row styles plan their all-out set first.
  const allOut = rx.amrapSet === null ? '' : ', top set all-out';
  const target =
    rx.amrapSet === null ?
      rx.progressed ? `Every set hit ${reps}, so the weight is up.` : `Hit ${reps} on all ${rx.sets} sets and the weight goes up next time.`
    : rx.progressed ? `The top set hit ${reps}, so the weight is up.`
    : `Hit ${reps} on the top set and the weight goes up next time.`;
  return {
    summary: `${rx.sets} × ${reps}${allOut}`,
    perSet: setSpecs[0] ?? `${reps} reps`,
    setSpecs,
    hint: `${FOCUS_STYLE_LABELS[rx.style]}: ${FOCUS_STYLE_SHAPES[rx.style]}. ${last}${target}`,
  };
}

/**
 * The 5/3/1 wave (#2570): which week of the wave it is, its sets (heaviest last, the last all-out
 * unless the deload or a cut left it out), and when the max rises: once the 5/3/1 week is logged,
 * which a program deload week's sets never count for.
 */
function describeWave(
  rx: FocusStylePrescriptionResponse,
  week: number,
  setSpecs: string[],
  last: string,
  inDeloadWeek: boolean,
  unit: WeightUnit,
): FocusPrescriptionText {
  const weeks = FOCUS_STYLE_SPECS[rx.style].weeks?.length ?? week;
  const waveDeload = week === weeks;
  const shape = rx.reps.every((reps) => reps === rx.reps[0]) ? `${rx.sets} × ${rx.reps[0] ?? 0}` : rx.reps.join('/');
  // What the raise is and the max it gives, when the API says (#2582); an older API doesn't.
  const by =
    rx.waveRaise !== undefined && rx.waveMax !== undefined ?
      ` by ${formatWeight(rx.waveRaise, 'lbs', unit)}, to ${formatWeight(rx.waveMax + rx.waveRaise, 'lbs', unit)},`
    : '';
  const next =
    week === WAVE_RAISE_WEEK ?
      inDeloadWeek ? 'A deload week’s sets don’t count, so the max stays for the next wave.'
      : `Logging this week raises the max${by} for the next wave.`
    : week < WAVE_RAISE_WEEK ? `The max goes up${by} once week ${WAVE_RAISE_WEEK} is logged.`
    : 'The next wave starts after this week.';
  return {
    summary: `Week ${week} of ${weeks}${waveDeload ? ', deload' : ''}: ${shape}${rx.amrapSet === null ? '' : ', last set all-out'}`,
    perSet: setSpecs[0] ?? shape,
    setSpecs,
    // The row's summary already says this week's sets, so the hint leaves out the four weeks the
    // Focus page lists, which both usability testers found repeated (#2582).
    hint: `${FOCUS_STYLE_LABELS[rx.style]}. ${last}${next}`,
  };
}

/** `inDeloadWeek`: the workout is in a program deload week, which only a wave's hint words differently. */
export function describePrescription(rx: FocusPrescriptionResponse, unit: WeightUnit, inDeloadWeek = false): FocusPrescriptionText {
  switch (rx.progression) {
    case 'double': {
      const reps = rx.repsLow === rx.repsHigh ? String(rx.repsHigh) : `${rx.repsLow}–${rx.repsHigh}`;
      const last = rx.lastReps && rx.lastReps.length > 0 ? `Last time: ${rx.lastReps.join(', ')}. ` : '';
      const next = rx.progressed
        ? `Every set hit ${rx.repsHigh}, so the weight is up: start at ${rx.repsLow}.`
        : `Hit ${rx.repsHigh} on every set and the weight goes up next time.`;
      return {
        summary: `${rx.sets} × ${reps}`,
        // No weight on a bodyweight lift until it goes up (#2477).
        perSet: rx.weight > 0 ? `${reps} reps @ ${formatWeight(rx.weight, 'lbs', unit)}` : `${reps} reps`,
        hint: `${last}${next}`,
      };
    }
    case 'manual': {
      // No weight yet, as on a hold or a carry a strength quality starts with (#2306).
      if (rx.reps === 1 && rx.weight === 0) {
        return {
          summary: `${rx.sets} × 1 rep`,
          perSet: '1 rep',
          hint: 'Fixed prescription. For a hold or a carry, 1 rep is one timed effort.',
        };
      }
      const load = rx.weight > 0 ? ` @ ${formatWeight(rx.weight, 'lbs', unit)}` : '';
      return {
        summary: `${rx.sets} × ${rx.reps}`,
        perSet: `${rx.reps} ${rx.reps === 1 ? 'rep' : 'reps'}${load}`,
        hint: 'Fixed prescription. You set the weight.',
      };
    }
    case 'percent_wave':
      return {
        summary: `${rx.sets} × ${rx.reps} @ ${rx.percent}%`,
        perSet: `${rx.reps} reps @ ${formatWeight(rx.weight, 'lbs', unit)}`,
        hint: `${rx.percent}% of a ${formatWeight(rx.trainingMax, 'lbs', unit)} training max.`,
      };
    case 'rpe':
      return {
        summary: `${rx.sets} × ${rx.reps} @ RPE ${rx.rpe}`,
        perSet: `${rx.reps} reps @ RPE ${rx.rpe}`,
        hint: `Pick a weight that leaves about ${rx.repsInReserve} rep${rx.repsInReserve === 1 ? '' : 's'} in reserve.`,
      };
    case 'style':
      return describeStyle(rx, unit, inDeloadWeek);
    default: {
      const unknown: never = rx;
      throw new Error(`Unknown focus progression: ${JSON.stringify(unknown)}`);
    }
  }
}

/** `m:ss`, as the timer shows durations. */
export function formatClock(seconds: number): string {
  const n = Math.abs(Math.round(seconds));
  return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
}

export function timerHint(timer: FocusTimer): string {
  return `Timer: ${formatClock(timer.prep)} setup · ${formatClock(timer.set)} set · ${formatClock(timer.rest)} rest.`;
}

/** Whole minutes, as the summary grid and the guide compare them. */
export function toMinutes(seconds: number): number {
  return Math.round(seconds / 60);
}

/**
 * Estimated seconds for the planned lifts on the Standard timer preset: each set's prep,
 * the set, and the rest after it. An estimate for the summary grid, not the timer's own
 * queue, which reads the lifter's settings.
 */
export function plannedSeconds(sets: readonly Pick<PlannedSet, 'type'>[]): number {
  const d = STANDARD_DURATIONS;
  return sets.reduce(
    (total, set) => total + d.prep + (set.type === 'warmup' ? d.warmupSet + d.restWarmup : d.workSet + d.restWork),
    0,
  );
}

/**
 * Why a pool lift is not on today's list, completing "<lift> skipped: …". `name` is what to show
 * a stored lift as (#1780). A rule lift whose substitute didn't stand in because it is already on
 * today's list says so (#2539).
 */
export function skipReason(
  skip: FocusPlanGroupResponse['skipped'][number],
  area: FocusTarget,
  name: (lift: string) => string,
): string {
  switch (skip.reason) {
    case 'rule': {
      const why = `your rule: ${name(skip.detail)} is planned`;
      return skip.standIn === undefined ? why : `${why}, and ${name(skip.standIn)} is already in today’s focus work`;
    }
    case 'rotation':
      return 'rotation, up on another day';
    case 'fixed':
      return `fixed mode uses ${name(skip.detail)}`;
    case 'overlap':
      // Core joins more than one planned lift with " & ".
      return liftsTrain(skip.detail.split(' & ').map(name), 'already ') + ` ${sharedWork(area)}`;
    case 'deload':
      return 'deload week';
    default: {
      // A newer API can send a reason this build doesn't know yet (`deload` reached a browser
      // still on the old bundle, #2234). Say the lift is out today rather than crash the page.
      const unknown: never = skip.reason;
      void unknown;
      return 'not planned today';
    }
  }
}

/**
 * The reduced or swapped note under a focus lift, or null when it runs as planned. `name` is what
 * to show a stored lift as (#1780).
 */
export function overlapNote(
  item: FocusPlanItemResponse,
  group: FocusPlanGroupResponse,
  name: (lift: string) => string,
): string | null {
  if (!group.overlap) return null;
  // A quality's overlap lists every planned lift that overlaps any of its lifts, so the note under
  // one of them doesn't name them.
  const who = isStrengthQuality(group.block.area) ? ['planned work'] : group.overlap.lifts.map(name);
  const why = `${liftsTrain(who)} ${sharedWork(group.block.area)} today`;
  if (item.reducedFrom !== undefined) return `Reduced ${item.reducedFrom} → ${item.sets} sets: ${why}`;
  if (item.swappedFrom !== undefined) return `Swapped from ${name(item.swappedFrom)}: ${why}`;
  return null;
}

/**
 * The note under a focus lift that stands in for a rule lift (#2539): "Instead of Lateral Raise:
 * Overhead Press is planned", or null for a lift that replaced nothing. Needs no overlap.
 */
export function insteadNote(
  item: Pick<FocusPlanItemResponse, 'insteadOf'>,
  group: Pick<FocusPlanGroupResponse, 'block'>,
  name: (lift: string) => string,
): string | null {
  if (item.insteadOf === undefined) return null;
  const ruleLift = group.block.pool.find((entry) => entry.lift === item.insteadOf)?.ruleLift;
  return `Instead of ${name(item.insteadOf)}: ${ruleLift ? `${name(ruleLift)} is planned` : 'your rule'}`;
}

/**
 * The note under a block's heading in a deload week (#2234): what the block's deload choice did
 * to its focus work, or null in any other week and when the choice is No change. Also null when
 * the field is missing, as from an API revision before #2234 while a deploy rolls out.
 */
export function deloadGroupNote(group: Pick<FocusPlanGroupResponse, 'deload'>): string | null {
  if (group.deload === 'reduce') return `Deload week, so ${DELOAD_REDUCE_RULE}.`;
  if (group.deload === 'skip') return 'Deload week, so focus work is skipped to give the week to recovery.';
  return null;
}

/** The note under a focus lift a deload week's Reduce cut, or null when it didn't. */
export function deloadNote(item: Pick<FocusPlanItemResponse, 'deloadFrom' | 'sets'>): string | null {
  return item.deloadFrom === undefined ? null : `Deload week: ${item.deloadFrom} → ${item.sets} sets`;
}

/** One focus lift's row today: the web's detail page and the phone's list it the same way (#3438). */
export interface FocusLiftText {
  summary: string;
  /** "Focus sets · <style or progression>". */
  groupLabel: string;
  perSet: string;
  setSpecs?: readonly string[];
  /** The prescription's hint, then the block's timer. */
  hint: string;
  /** Why it differs from the block's plan, joined; null when nothing does. */
  note: string | null;
}

/**
 * What a focus lift's row says (#1058). `inOrder` is whether {@link workoutOrder} gives it a place of
 * its own: one it leaves out is already on today's list under the same name, and runs there.
 */
export function focusLiftText(
  group: FocusPlanGroupResponse,
  item: FocusPlanItemResponse,
  unit: WeightUnit,
  liftName: (lift: string) => string,
  inOrder: boolean,
): FocusLiftText {
  const { block } = group;
  const rx = describePrescription(item.prescription, unit, group.deload !== null);
  const note =
    [
      insteadNote(item, group, liftName),
      overlapNote(item, group, liftName),
      deloadNote(item),
      // Any lift can be picked; one that doesn't suit the block is said, not refused (#2702).
      item.offTarget ? offTargetText(liftName(item.lift), block.area) : null,
      // A lift picked from outside the pool is planned today, but nothing records it (#2702).
      block.pool.some((entry) => entry.lift === item.lift) ? null : outsidePoolText(liftName(item.lift)),
    ]
      .filter((n) => n !== null)
      .join('. ') || (inOrder ? null : 'Already on today’s list, so it runs there.');
  return {
    summary: rx.summary,
    groupLabel: `Focus sets · ${item.prescription.progression === 'style' ? FOCUS_STYLE_LABELS[item.prescription.style] : FOCUS_PROGRESSION_LABEL[block.progression]}`,
    perSet: rx.perSet,
    ...(rx.setSpecs && { setSpecs: rx.setSpecs }),
    hint: `${rx.hint} ${timerHint(block.timer)}`,
    note,
  };
}

/** Said in place of focus work when the day's plan can't be read, or is slow. */
export const FOCUS_WORK_FAILED = 'Focus work couldn’t load, so only the planned lifts are shown.';

// ---------------------------------------------------------------------------
// Row ids and the interleaved order
// ---------------------------------------------------------------------------

/** FNV-1a (32-bit) as 8 hex digits: a short, stable stand-in for a lift name in an id. */
function nameHash(name: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < name.length; i++) {
    hash ^= name.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/**
 * `<prefix><hash>#<n>` per lift, where `n` counts earlier occurrences of the same lift.
 * Named rather than positional, so a saved order survives a lift being added or removed
 * elsewhere in the workout. Counted, so the same lift twice still gets two ids (#971).
 * Hashed, so an id stays well inside the API's 100-character limit on `order` entries
 * however long the lift's name is.
 */
function occurrenceIds(prefix: string, lifts: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return lifts.map((lift) => {
    const n = seen.get(lift) ?? 0;
    seen.set(lift, n + 1);
    return `${prefix}${nameHash(lift)}#${n}`;
  });
}

/** Persisted ids for the planned lifts, in plan order. */
export function plannedRowIds(lifts: readonly string[]): string[] {
  return occurrenceIds('p:', lifts);
}

/** Persisted ids for one focus block's lifts today, in its order. */
export function focusRowIds(blockId: string, lifts: readonly string[]): string[] {
  return occurrenceIds(`f:${blockId}:`, lifts);
}

/** A planned lift as the day's order reads it: `group` is the superset or circuit it is planned in. */
export interface OrderLift {
  lift: string;
  group?: string | undefined;
}

/** Each grouped planned lift's row id to its group (#2462). A letter only one lift has groups nothing. */
export function plannedRowGroups(lifts: readonly OrderLift[]): Map<string, string> {
  const ids = plannedRowIds(lifts.map(({ lift }) => lift));
  return new Map(
    lifts.flatMap(({ group }, i) => {
      const id = ids[i];
      const grouped = group !== undefined && lifts.filter((other) => other.group === group).length > 1;
      return grouped && id !== undefined ? [[id, group] as const] : [];
    }),
  );
}

/**
 * `order` cut into what is performed as one: a group's lifts together, where the first of them is,
 * as the timer plays them (`flattenSets` in packages/core), or a lift on its own.
 */
function orderUnits(order: readonly string[], groupOf: ReadonlyMap<string, string>): string[][] {
  const units: string[][] = [];
  const byGroup = new Map<string, string[]>();
  for (const id of order) {
    const group = groupOf.get(id);
    const open = group === undefined ? undefined : byGroup.get(group);
    if (open) {
      open.push(id);
      continue;
    }
    const unit = [id];
    units.push(unit);
    if (group !== undefined) byGroup.set(group, unit);
  }
  return units;
}

/**
 * The interleaved list. With a saved order, its ids that still exist come first, in that
 * order, and anything new is appended. Without one, a focus lift follows each planned lift
 * until either runs out. Either way a superset's or circuit's lifts (`groupOf`) stay together,
 * so a focus lift follows the whole group (#2462).
 */
export function interleavedOrder(
  planned: readonly string[],
  focus: readonly string[],
  saved: readonly string[] | null,
  groupOf: ReadonlyMap<string, string> = new Map(),
): string[] {
  if (saved) {
    const present = new Set([...planned, ...focus]);
    const kept = saved.filter((id, index) => present.has(id) && saved.indexOf(id) === index);
    const keptSet = new Set(kept);
    return orderUnits([...kept, ...[...planned, ...focus].filter((id) => !keptSet.has(id))], groupOf).flat();
  }
  const out: string[] = [];
  let next = 0;
  for (const unit of orderUnits(planned, groupOf)) {
    out.push(...unit);
    const f = focus[next];
    if (f !== undefined) {
      out.push(f);
      next++;
    }
  }
  return [...out, ...focus.slice(next)];
}

/** One entry of a workout's performance order: a planned lift by position, or a focus lift. */
export type WorkoutOrderEntry =
  | { kind: 'planned'; id: string; liftIndex: number }
  | { kind: 'focus'; id: string; group: FocusPlanGroupResponse; item: FocusPlanItemResponse };

/**
 * Every lift of the day in the order it is performed (#1060): focus work before or after
 * the planned lifts, or mixed in by {@link interleavedOrder}. Focus blocks keep the API's
 * group order and each its own item order, as the workout details page renders them.
 *
 * The one owner of that order: the timer queues lifts by it, the details page maps each
 * row to its place in the queue by it, and the logging page lists lifts by it. Given the
 * same planned lifts, the three agree; the logging page first folds logged focus lifts
 * (which the API returns as extra unplanned lifts) back out of its planned list.
 *
 * A focus lift with the same name as a planned lift, or as an earlier focus lift, is left
 * out: a focus entry carries no occurrence, so its sets would log as the first
 * occurrence's and could not be told apart from them. Offering a duplicate like this
 * as a second occurrence is #1109.
 */
export function workoutOrder(
  plannedLifts: readonly OrderLift[],
  groups: readonly FocusPlanGroupResponse[],
  dayState: Pick<FocusDayState, 'placement' | 'order'>,
): WorkoutOrderEntry[] {
  const planned: WorkoutOrderEntry[] = plannedRowIds(plannedLifts.map(({ lift }) => lift)).map((id, liftIndex) => ({
    kind: 'planned',
    id,
    liftIndex,
  }));
  const listed = new Set(plannedLifts.map(({ lift }) => lift));
  const focus: WorkoutOrderEntry[] = groups.flatMap((group) => {
    const ids = focusRowIds(
      group.block.id,
      group.items.map((item) => item.lift),
    );
    return group.items.flatMap((item, index) => {
      if (listed.has(item.lift)) return [];
      listed.add(item.lift);
      return [{ kind: 'focus' as const, id: ids[index] ?? '', group, item }];
    });
  });
  switch (dayState.placement) {
    case 'before':
      return [...focus, ...planned];
    case 'after':
      return [...planned, ...focus];
    case 'interleave': {
      const byId = new Map([...planned, ...focus].map((entry) => [entry.id, entry]));
      return interleavedOrder(
        planned.map((entry) => entry.id),
        focus.map((entry) => entry.id),
        dayState.order,
        plannedRowGroups(plannedLifts),
      ).flatMap((id) => {
        const entry = byId.get(id);
        return entry ? [entry] : [];
      });
    }
    default: {
      const unknown: never = dayState.placement;
      throw new Error(`Unknown focus placement: ${String(unknown)}`);
    }
  }
}

/**
 * The weight and reps a focus lift's set `setNum` starts from in the logging form. Only a
 * program's style plans each set differently (#2540); a set past its plan, logged before the
 * plan was trimmed, starts from its last set.
 */
export function prescribedSet(rx: FocusPrescriptionResponse, setNum: number): { weight: number; reps: number } {
  switch (rx.progression) {
    case 'style': {
      const i = Math.min(setNum, rx.weights.length) - 1;
      return { weight: rx.weights[i] ?? 0, reps: rx.reps[i] ?? 0 };
    }
    // The top of the range: hitting it on every set is what moves the weight up. Once it
    // has moved, the bottom of the range.
    case 'double':
      return { weight: rx.weight, reps: rx.progressed ? rx.repsLow : rx.repsHigh };
    case 'manual':
    case 'percent_wave':
      return { weight: rx.weight, reps: rx.reps };
    // An RPE prescription names no weight; the lifter picks one.
    case 'rpe':
      return { weight: 0, reps: rx.reps };
    default: {
      const unknown: never = rx;
      throw new Error(`Unknown focus progression: ${JSON.stringify(unknown)}`);
    }
  }
}

/**
 * `order` with the id at `from` moved to `to`. Out-of-range moves return it unchanged. A grouped
 * lift moved to a place in its own group changes places there; moved out of it, the whole group
 * goes, and a lift moved onto a group goes past all of it (#2462). `order` already keeps each
 * group together, as {@link interleavedOrder} returns it.
 */
export function moveRow(
  order: readonly string[],
  from: number,
  to: number,
  groupOf: ReadonlyMap<string, string> = new Map(),
): string[] {
  const id = order[from];
  const target = order[to];
  if (id === undefined || target === undefined || from === to) return [...order];
  const group = groupOf.get(id);
  if (group === undefined || group !== groupOf.get(target)) {
    const units = orderUnits(order, groupOf);
    const at = units.findIndex((unit) => unit.includes(id));
    const onto = units.findIndex((unit) => unit.includes(target));
    units.splice(onto, 0, ...units.splice(at, 1));
    return units.flat();
  }
  const next = [...order];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/**
 * Whether a workout lift is a focus lift's logged sets: focus sets are logged as ordinary
 * lift records against the workout, which the API returns as an extra lift not in the plan.
 */
export function isLoggedFocusLift(
  lift: { lift: string },
  plan: FocusDayPlanResponse,
  lifts: readonly { lift: string }[],
): boolean {
  return (
    !plan.plannedLifts.includes(lift.lift) &&
    plan.groups.some((group) =>
      group.items.some((item) => item.lift === lift.lift || isStoredIdOf(lift.lift, item.lift, lifts)),
    )
  );
}

/**
 * Whether `stored` holds a focus lift's sets by its catalog id (#1135). Not when the workout
 * lists the focus lift under its own name: those sets belong to that entry, and this one has
 * to stay listed so its sets can be read.
 */
function isStoredIdOf(stored: string, focusLift: string, lifts: readonly { lift: string }[]): boolean {
  return liftIdFor(focusLift) === stored && !lifts.some((lift) => lift.lift === focusLift);
}

/**
 * Whether every value the pages switch on is one this build knows. The API ships before
 * the apps, so a newer placement or progression would otherwise throw while rendering
 * (`workoutOrder`, `describePrescription`) instead of falling back to the planned lifts.
 */
export function isKnownFocusShape(plan: FocusDayPlanResponse): boolean {
  return (
    FOCUS_PLACEMENTS.includes(plan.dayState.placement) &&
    plan.groups.every((group) =>
      group.items.every(({ prescription }) =>
        prescription.progression === 'style' ?
          FOCUS_STYLES.includes(prescription.style)
        : FOCUS_PROGRESSION_TYPES.includes(prescription.progression),
      ),
    )
  );
}
