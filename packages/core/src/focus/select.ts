import type {
  FocusArea,
  FocusBlock,
  FocusDayState,
  FocusOverlap,
  FocusPoolEntry,
  FocusSelection,
  FocusTarget,
} from '@lifting-logbook/types';
import {
  FOCUS_AREA_MUSCLES,
  isStrengthQuality,
} from '@lifting-logbook/types/values';
import { builtInLiftFor } from '../catalog/builtInLift';
import { isSameLift } from '../catalog/liftIdentity';
import type { ResolvedMuscleTargets } from '../catalog/muscles';
import { focusPoolEntryFor } from './pool';

/** Lift name → muscles. Built by `buildMuscleTargetResolver`, so user overrides apply. */
export type FocusMuscleResolver = (lift: string) => Pick<ResolvedMuscleTargets, 'primary'>;

/** Why a pool lift is not done today. */
export type FocusSkipReason = 'rule' | 'rotation' | 'fixed' | 'overlap' | 'deload';

export interface FocusSkippedLift {
  lift: string;
  reason: FocusSkipReason;
  /**
   * `rule`: the planned lift that triggered the rule. `fixed`: the lift fixed mode uses.
   * `overlap`: the planned lifts it overlaps, joined with " & ". `rotation` and
   * `deload`: empty.
   */
  detail: string;
  /** `rule`: the lift that would have stood in, when it is already on today's list (#2539). */
  standIn?: string;
}

/** A focus lift selected for today. */
export interface FocusItem {
  entry: FocusPoolEntry;
  lift: string;
  sets: number;
  /** Set count before an overlap Reduce took one off. */
  reducedFrom?: number;
  /** The pool lift an overlap Swap replaced. */
  swappedFrom?: string;
  /** The pool lift a rule's substitute (`ruleInstead`) replaced. */
  insteadOf?: string;
  /** Set count before a deload week's Reduce halved it. */
  deloadFrom?: number;
  /**
   * True when the lift doesn't train the block's area, or isn't one of its strength quality's
   * lifts (#2702). Any lift can be chosen, so this is said rather than refused. Left out when the
   * lift's muscles or qualities aren't known, since nothing can be said about it.
   */
  offTarget?: true;
}

/** The planned lifts that overlap a block's work today, and how the block responds. */
export interface FocusOverlapInfo {
  lifts: string[];
  mode: FocusOverlap;
}

export interface FocusSelectionResult {
  items: FocusItem[];
  skipped: FocusSkippedLift[];
  /** In `pick` mode, the lifts offered to choose from. Empty otherwise. */
  suggestions: FocusPoolEntry[];
  overlap: FocusOverlapInfo | null;
  /** The selection mode used today: the day's override, or the block's own. */
  mode: FocusSelection;
}

/** True when one of the lift's primary muscles is in the area. */
export function trainsArea(lift: string, area: FocusArea, resolveMuscles: FocusMuscleResolver): boolean {
  const groups: readonly string[] = FOCUS_AREA_MUSCLES[area];
  return resolveMuscles(lift).primary.some((muscle) => groups.includes(muscle));
}

/**
 * False when `lift` is known not to suit `target` (#2702): an area's lift none of whose primary
 * muscles are in the area, or a catalog lift not tagged with the strength quality. True when it
 * suits it, and when that can't be told: a lift with no muscles, or a custom lift in a quality
 * block, since only catalog lifts carry qualities.
 */
export function suitsFocusTarget(lift: string, target: FocusTarget, resolveMuscles: FocusMuscleResolver): boolean {
  if (isStrengthQuality(target)) {
    const entry = builtInLiftFor(lift);
    return entry === undefined || entry.qualities.includes(target);
  }
  return resolveMuscles(lift).primary.length === 0 || trainsArea(lift, target, resolveMuscles);
}

/** The planned lifts that share a primary muscle with `lift`. */
function sharingMuscles(lift: string, plannedLifts: readonly string[], resolveMuscles: FocusMuscleResolver): string[] {
  const muscles: readonly string[] = resolveMuscles(lift).primary;
  return plannedLifts.filter((planned) => resolveMuscles(planned).primary.some((muscle) => muscles.includes(muscle)));
}

/** A record's own value for `key` — never one inherited from `Object.prototype`. */
function own<T>(record: Readonly<Record<string, T>> | undefined, key: string): T | undefined {
  return record && Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;
}

/** True when a `rule` entry's lift is planned today, so the rule keeps it out. */
function ruleExcludes(entry: FocusPoolEntry, plannedLifts: readonly string[]): boolean {
  return (
    entry.include === 'rule' &&
    entry.ruleLift !== '' &&
    plannedLifts.some((planned) => isSameLift(planned, entry.ruleLift))
  );
}

/**
 * The place in a rotation of `size` lifts a workout starts from. When the workouts in a week are a
 * multiple of the lifts, or the other way round, a lift's turn keeps falling on the same days, and
 * one the program plans on those days would never be picked. So for a pool with a `rule` lift the
 * order moves on by one each time the weeks and the lifts line up.
 */
function rotationStart(rotationIndex: number, size: number, workoutsPerWeek: number, hasRule: boolean): number {
  let alignment = workoutsPerWeek;
  while (alignment % size !== 0) alignment += workoutsPerWeek;
  const shift = hasRule && workoutsPerWeek > 0 ? Math.floor(rotationIndex / alignment) : 0;
  return (((rotationIndex + shift) % size) + size) % size;
}

/**
 * Picks a block's lifts for one workout.
 *
 * Include rules run first: `off` and `swap` lifts are never selected directly, and a `rule`
 * lift drops out when its `ruleLift` is planned, unless its `ruleInstead` names a usable pool lift
 * (not `off`, not kept out by its own rule): the rule lift then stays in the mode's choice, so the
 * rotation is unmoved, and the substitute replaces it afterwards, falling back to a skip when the
 * substitute is already on today's list. In pick mode a pick of either name selects it, and the
 * suggestions show the substitute. The selection mode then chooses among the
 * rest, with `always` lifts on top of `rotate`, `fixed` and `pick`. Last, when a planned
 * lift's primary muscles train the area, the overlap mode applies: Skip drops everything,
 * Reduce takes one set off each lift (never below 1), Swap replaces each lift with its
 * `swapTo` (keeping the first of any duplicates, and keeping the original when the target
 * is `off` or excluded by its own rule today), and Do it anyway changes nothing. In a strength
 * quality's block it applies only to the lifts that share a primary muscle with a planned one.
 *
 * Rotate steps through the flex lifts by `rotationIndex`, those a rule keeps out today included,
 * and takes the next one that isn't kept out. Stepping through today's eligible lifts instead would
 * favor some, since that list changes from day to day. Pass a counter that keeps increasing across
 * weeks — the workout's number since the block started — so a pool larger than the workouts in a
 * week still cycles through every lift. The workout's index within its week repeats each week
 * instead. `workoutsPerWeek` keeps a lift's turn from always falling on a day that plans it; 0 when
 * the week isn't known.
 *
 * Lift names are compared exactly, except that a rule lift matches a planned lift by any spelling,
 * and a pick names a pool lift by any spelling (#2719); the caller passes planned lifts and pool
 * lifts by name.
 */
export function selectForDay(
  block: FocusBlock,
  plannedLifts: readonly string[],
  rotationIndex: number,
  dayState: Pick<FocusDayState, 'modes' | 'picks'> | undefined,
  resolveMuscles: FocusMuscleResolver,
  workoutsPerWeek = 0,
): FocusSelectionResult {
  const mode = own(dayState?.modes, block.id) ?? block.selection;
  const skipped: FocusSkippedLift[] = [];
  const eligible: FocusPoolEntry[] = [];
  /** A rule lift kept out today that does another pool lift instead: original → substitute. */
  const substitutes = new Map<FocusPoolEntry, FocusPoolEntry>();
  let suggestions: FocusPoolEntry[] = [];

  for (const entry of block.pool) {
    if (entry.include === 'off' || entry.include === 'swap') continue;
    if (ruleExcludes(entry, plannedLifts)) {
      const target = entry.ruleInstead ? block.pool.find((other) => other.lift === entry.ruleInstead) : undefined;
      if (target?.include === 'always') {
        // Every mode chooses an `always` lift, so it is on today's list already. Skipping here,
        // rather than after the mode chooses, leaves the turn to the next flex lift.
        skipped.push({ lift: entry.lift, reason: 'rule', detail: entry.ruleLift, standIn: target.lift });
        continue;
      }
      if (target && target !== entry && target.include !== 'off' && !ruleExcludes(target, plannedLifts)) {
        // The original keeps its place in the mode's choice; the substitute takes it afterwards.
        substitutes.set(entry, target);
      } else {
        skipped.push({ lift: entry.lift, reason: 'rule', detail: entry.ruleLift });
        continue;
      }
    }
    eligible.push(entry);
  }

  const always = eligible.filter((entry) => entry.include === 'always');
  const flex = eligible.filter((entry) => entry.include !== 'always');
  let chosen: FocusPoolEntry[];
  switch (mode) {
    case 'rotate': {
      chosen = [...always];
      if (flex.length > 0) {
        const pool = block.pool.filter((entry) => entry.include === 'auto' || entry.include === 'rule');
        const hasRule = pool.some((entry) => entry.include === 'rule');
        const at = rotationStart(rotationIndex, pool.length, workoutsPerWeek, hasRule);
        const pick = [...pool.slice(at), ...pool.slice(0, at)].find((entry) => flex.includes(entry));
        for (const entry of flex) {
          if (entry === pick) chosen.push(entry);
          else skipped.push({ lift: entry.lift, reason: 'rotation', detail: '' });
        }
      }
      break;
    }
    case 'fixed': {
      chosen = [...always];
      const [first, ...rest] = flex;
      if (first) {
        chosen.push(first);
        for (const entry of rest) skipped.push({ lift: entry.lift, reason: 'fixed', detail: first.lift });
      }
      break;
    }
    case 'pick': {
      // A pick can name a pool lift by another spelling (#2719): `Lateral Raise` for a pool's
      // `lateral-raise`. It picks that entry, the exact name first, rather than planning a second lift.
      const poolNameFor = (pick: string) =>
        (block.pool.find((entry) => entry.lift === pick) ?? block.pool.find((entry) => isSameLift(entry.lift, pick)))?.lift ?? pick;
      const picks = (own(dayState?.picks, block.id) ?? []).map(poolNameFor);
      chosen = eligible.filter((entry) => {
        const substitute = substitutes.get(entry);
        return (
          entry.include === 'always' ||
          picks.includes(entry.lift) ||
          (substitute !== undefined && picks.includes(substitute.lift))
        );
      });
      suggestions = [...new Set(flex.map((entry) => substitutes.get(entry) ?? entry))];
      // Any lift can be picked, not just the suggestions (#2702): an Off or "Only in its place"
      // pool lift with its own prescription, any other with a new pool lift's for the block's
      // target (a quality's reps). It isn't in the pool, so nothing records or progresses it. A pool lift kept
      // out by its rule today stays out, and a substitute picked through its rule lift is chosen
      // above.
      const offered = new Set([...eligible, ...suggestions].map((entry) => entry.lift));
      for (const lift of new Set(picks)) {
        if (offered.has(lift)) continue;
        const pooled = block.pool.find((entry) => entry.lift === lift);
        if (pooled === undefined) chosen.push(focusPoolEntryFor(lift, block.area));
        else if (pooled.include === 'off' || pooled.include === 'swap') chosen.push(pooled);
      }
      break;
    }
    case 'rules':
      chosen = eligible;
      break;
    default: {
      const unknown: never = mode;
      throw new Error(`Unknown focus selection mode: ${String(unknown)}`);
    }
  }

  const taken = new Set(chosen.filter((entry) => !substitutes.has(entry)).map((entry) => entry.lift));
  let items: FocusItem[] = [];
  for (const entry of chosen) {
    const target = substitutes.get(entry);
    if (!target) {
      items.push({ entry, lift: entry.lift, sets: entry.sets });
    } else if (taken.has(target.lift)) {
      // The substitute is already on today's list: fall back to skipping.
      skipped.push({ lift: entry.lift, reason: 'rule', detail: entry.ruleLift, standIn: target.lift });
    } else {
      taken.add(target.lift);
      items.push({ entry: target, lift: target.lift, sets: target.sets, insteadOf: entry.lift });
    }
  }
  let overlap: FocusOverlapInfo | null = null;
  const planned = [...new Set(plannedLifts)];
  const { area } = block;
  // An area block overlaps as a whole, whether or not it has a lift today. A quality isn't a
  // muscle, so its block is judged lift by lift (#2306).
  const byArea = isStrengthQuality(area) ? null : planned.filter((lift) => trainsArea(lift, area, resolveMuscles));
  const byLift = new Map(items.map(({ lift }) => [lift, byArea ?? sharingMuscles(lift, planned, resolveMuscles)]));
  const overlapsToday = (lift: string) => byLift.get(lift) ?? [];
  const overlapBy = byArea ?? planned.filter((lift) => items.some((item) => overlapsToday(item.lift).includes(lift)));
  if (overlapBy.length > 0) {
    overlap = { lifts: overlapBy, mode: block.overlap };
    if (block.overlap === 'skip') {
      items = items.filter((item) => {
        const who = overlapsToday(item.lift);
        if (who.length > 0) {
          // A substitute's rule lift sat out by its rule; say so, so it doesn't vanish from the day.
          const original = item.insteadOf === undefined ? undefined : block.pool.find((entry) => entry.lift === item.insteadOf);
          if (original) skipped.push({ lift: original.lift, reason: 'rule', detail: original.ruleLift });
          skipped.push({ lift: item.lift, reason: 'overlap', detail: who.join(' & ') });
        }
        return who.length === 0;
      });
    } else if (block.overlap === 'reduce') {
      items = items.map((item) =>
        item.sets > 1 && overlapsToday(item.lift).length > 0
          ? { ...item, sets: item.sets - 1, reducedFrom: item.sets }
          : item,
      );
    } else if (block.overlap === 'swap') {
      const seen = new Set<string>();
      items = items
        .map((item): FocusItem => {
          if (overlapsToday(item.lift).length === 0) return item;
          const target = block.pool.find((entry) => entry.lift === item.entry.swapTo);
          const usable = target && target.include !== 'off' && !ruleExcludes(target, plannedLifts);
          // A swapped substitute still stands in for its rule lift, so the note keeps both.
          return usable
            ? {
                entry: target,
                lift: target.lift,
                sets: target.sets,
                swappedFrom: item.lift,
                ...(item.insteadOf === undefined ? {} : { insteadOf: item.insteadOf }),
              }
            : item;
        })
        .filter((item) => {
          if (seen.has(item.lift)) return false;
          seen.add(item.lift);
          return true;
        });
    }
  }

  items = items.map((item) => (suitsFocusTarget(item.lift, area, resolveMuscles) ? item : { ...item, offTarget: true }));

  return { items, skipped, suggestions, overlap, mode };
}
