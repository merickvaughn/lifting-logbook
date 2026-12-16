/**
 * Display helpers for focus work on the workout details page (#1058).
 *
 * Pure functions, ported from the prototype's `focus-workout.jsx` (`fwRx`, the interleave
 * order, `fwPlannedSec`), so the component stays about rendering and each rule is tested
 * on its own. See docs/proposals/2026-10-24-focus-work-accessory-blocks.md.
 */
import { formatWeight, STANDARD_DURATIONS } from '@lifting-logbook/core';
import type {
  FocusDayState,
  FocusOverlap,
  FocusPlanGroupResponse,
  FocusPlanItemResponse,
  FocusPrescriptionResponse,
  FocusProgression,
  FocusSelection,
  FocusTarget,
  FocusTimer,
  WeightUnit,
} from '@lifting-logbook/types';
import { isStrengthQuality } from '@lifting-logbook/types/values';
import { DELOAD_REDUCE_RULE, type PlannedSet } from '@lifting-logbook/view-models';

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
  hint: string;
}

export function describePrescription(rx: FocusPrescriptionResponse, unit: WeightUnit): FocusPrescriptionText {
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
 * a stored lift as (#1780).
 */
export function skipReason(
  skip: FocusPlanGroupResponse['skipped'][number],
  area: FocusTarget,
  name: (lift: string) => string,
): string {
  switch (skip.reason) {
    case 'rule':
      return `your rule: ${name(skip.detail)} is planned`;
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

/**
 * The interleaved list. With a saved order, its ids that still exist come first, in that
 * order, and anything new is appended. Without one, a focus lift follows each planned lift
 * until either runs out.
 */
export function interleavedOrder(
  planned: readonly string[],
  focus: readonly string[],
  saved: readonly string[] | null,
): string[] {
  if (saved) {
    const present = new Set([...planned, ...focus]);
    const kept = saved.filter((id, index) => present.has(id) && saved.indexOf(id) === index);
    const keptSet = new Set(kept);
    return [...kept, ...[...planned, ...focus].filter((id) => !keptSet.has(id))];
  }
  const out: string[] = [];
  let next = 0;
  for (const id of planned) {
    out.push(id);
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
  plannedLifts: readonly string[],
  groups: readonly FocusPlanGroupResponse[],
  dayState: Pick<FocusDayState, 'placement' | 'order'>,
): WorkoutOrderEntry[] {
  const planned: WorkoutOrderEntry[] = plannedRowIds(plannedLifts).map((id, liftIndex) => ({
    kind: 'planned',
    id,
    liftIndex,
  }));
  const listed = new Set(plannedLifts);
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

/** The weight and reps a focus lift's sets start from in the logging form. */
export function prescribedSet(rx: FocusPrescriptionResponse): { weight: number; reps: number } {
  switch (rx.progression) {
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

/** `order` with the id at `from` moved to `to`. Out-of-range moves return it unchanged. */
export function moveRow(order: readonly string[], from: number, to: number): string[] {
  if (from < 0 || from >= order.length || to < 0 || to >= order.length || from === to) return [...order];
  const next = [...order];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}
