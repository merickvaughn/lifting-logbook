import type { GroupTiming, LastSetPlan } from '@lifting-logbook/types';
import type { LiftOverride } from '../../models/LiftOverride';

/** One occurrence of a lift in a workout: the lift, and which of its occurrences, from 0. */
export interface LiftOccurrence {
  lift: string;
  occurrence: number;
}

/**
 * One lift occurrence's identity within a workout, as a string key: the workout
 * response groups logged sets by it and the logger keys its sets by it. It leads with
 * the occurrence's digits, so no lift name can make two keys collide.
 */
export function liftOccurrenceKey(lift: string, occurrence: number | undefined): string {
  return `${occurrence ?? 0}:${lift}`;
}

/** One entry of a workout's planned lift list, once its overrides are applied. */
export interface PlannedLift {
  lift: string;
  /**
   * Which occurrence of `lift` this entry is, from 0, present only above 0 (#1027, #1637). It is
   * the entry's identity, not its position: a spec lift is its nth row of that lift, an add is the
   * occurrence it was saved with, and a lift swapped in is the occurrence its replace row stores
   * ({@link nextReplaceOccurrence}). So swapping, removing or adding one occurrence never
   * renumbers another, and each keeps its logged sets, which are stored with this number.
   */
  occurrence?: number;
  /**
   * The lift whose slot a `replace` put this one in, followed back through a
   * chain of swaps to the lift the slot started with — for a spec lift, the name
   * its prescription is stored under, which the replacement inherits (issue
   * #1014); an added lift's slot has no prescription to inherit (#1026). Absent
   * for a lift in its own slot, including one swapped back to it, and for an
   * `add`.
   */
  replaces?: string;
  /** Which occurrence of `replaces` the slot started as, present only above 0 (#1637). */
  replacesOccurrence?: number;
  /**
   * Present, and true, on a lift an `add` put in the day (#1578), and on one swapped into such a
   * lift's slot: the day's plan has no slot of its own for it.
   */
  added?: true;
  /**
   * The group the day plans this entry in (#1739), from its row by the page rule, so a swapped-in
   * lift keeps its slot's group and an added one has none. Set by `resolveDayPrescriptions`, which
   * leaves it off every member of a group the overrides left with fewer than two.
   */
  group?: string;
  /**
   * How the day times `group` (#2064), from the same row, set with it by `resolveDayPrescriptions`.
   * A program-day group has none.
   */
  groupTiming?: GroupTiming;
  /**
   * The program-day group `group` comes from (#1743), set by `applyDayGroups`. Absent for a row's
   * group and for an entry in none.
   */
  dayGroupId?: string;
  /**
   * The plan the day's row has for this entry's last working set (#1740), from its row by the page
   * rule, so a swapped-in lift keeps its slot's plan and an added one has none. Set by
   * `resolveDayPrescriptions`.
   */
  lastSet?: LastSetPlan;
}

/** A workout's overrides, resolved once for both its plan and its logged sets. */
export interface AppliedLiftOverrides {
  /** The planned lifts, in order. */
  planned: PlannedLift[];
  /**
   * Stored lift occurrence (by {@link liftOccurrenceKey}) → the planned lift occurrence its logged
   * sets are grouped under now. A swap changes the movement, not the slot, so sets logged under
   * any earlier name of a slot — its spec lift, or a replacement it has since been swapped away
   * from — stay with the slot's current lift.
   */
  renamed: Map<string, { from: LiftOccurrence; to: LiftOccurrence }>;
  /**
   * Stored lift occurrences (by {@link liftOccurrenceKey}) whose logged sets are hidden: a removed
   * lift, and every earlier name of a removed slot.
   */
  removed: Map<string, LiftOccurrence>;
  /**
   * Lifts the lifter chose to Combine (#1109): the plan lists each as often as the spec does (at
   * least once), and the logged sets of the occurrences it no longer lists belong to the last it
   * lists.
   */
  combined: Set<string>;
  /**
   * Lifts the plan lists more often than the program spec does, which the lifter hasn't answered
   * Combine or Leave as-is for (#1109): the workout's advisory.
   */
  duplicates: string[];
}

/**
 * A planned entry while overrides are applied: its slot is where it started, and `held` is every
 * lift occurrence the slot has been, the slot itself first.
 */
interface Entry {
  lift: string;
  occurrence: number;
  slot: LiftOccurrence;
  held: LiftOccurrence[];
  added?: true;
}

/**
 * Applies a workout's lift overrides to its spec-derived lift list, and resolves
 * in the same pass where each stored lift occurrence's logged sets now belong — so the
 * plan and the logged sets cannot follow different rules for one swap (#1014).
 *
 * Each planned entry has an occurrence of its lift that identifies it ({@link PlannedLift.occurrence}),
 * and a `replace` or `remove` acts on the entry of its `lift` and `occurrence` (default 0) only
 * (#1637): on a workout that lists a lift twice, the other occurrence is left alone.
 *
 * - `remove`: drops the entry. Its logged sets are hidden, along with those of
 *   every earlier name its slot held; so are an unplanned (ad hoc) lift's.
 * - `replace`: swaps the entry in place, keeping its position. The replacement
 *   keeps the slot (`replaces`) and the slot's logged sets — an added lift's
 *   slot too, since a lift's add and its replace are stored apart (#1026).
 *   The replacement is the occurrence of it the row stores (`replacedByOccurrence`, chosen by
 *   {@link nextReplaceOccurrence}); a replace stored before that field is numbered here: the
 *   slot's own occurrence when swapped back to the slot's own lift, else the next unused one.
 *   Replacing an unplanned (ad hoc) lift regroups its logged sets under the replacement.
 * - `add`: stands for occurrence `occurrence` (default 0) of the lift, and appends it unless an
 *   entry already is that occurrence: so an add stored before #1109, at occurrence 0, still does
 *   nothing for a lift already planned, and one saved through {@link nextAddOccurrence} always
 *   appends, even a planned lift, which the day then lists twice and `duplicates` reports (#1109).
 * - `combine` / `keep`: the lifter's answer to a duplicate of that lift. Combine drops the
 *   occurrences past those the spec plans (at least one stays) from the plan (`combined`); Keep leaves them and silences the advisory. A later
 *   add or swap that lists the lift again re-opens the question, so the new duplicate isn't
 *   silently folded away or left unreported.
 *
 * A lift occurrence the plan shows always owns the sets stored under it, even one an earlier
 * override hid or regrouped: a set just logged against it must not vanish.
 *
 * Overrides must arrive in the order each was last written — the repositories
 * guarantee it — because a chain depends on it: Squat → Front Squat → Box Squat
 * applies its second swap only after the first has put Front Squat in the list,
 * and a swap made again after being undone must apply after the undo.
 */
export function applyLiftOverrides(
  specLifts: readonly string[],
  overrides: readonly LiftOverride[],
): AppliedLiftOverrides {
  return replay(specLifts, overrides).applied;
}

function replay(
  specLifts: readonly string[],
  overrides: readonly LiftOverride[],
): {
  applied: AppliedLiftOverrides;
  issued: Map<string, number>;
  entries: Entry[];
  owner: Map<string, { from: LiftOccurrence; to: LiftOccurrence | null }>;
  given: (number | undefined)[];
} {
  // For each override, the occurrence of its replacement a replace was given.
  const given: (number | undefined)[] = overrides.map(() => undefined);
  // The next occurrence of each lift not yet given to an entry: occurrences are never reused, so
  // an override saved for one can't later address another (#1637).
  const issued = new Map<string, number>();
  const use = (lift: string, occurrence: number) =>
    issued.set(lift, Math.max(issued.get(lift) ?? 0, occurrence + 1));
  let planned: Entry[] = [];
  const holds = (lift: string, occurrence: number) =>
    planned.some((l) => l.lift === lift && l.occurrence === occurrence);
  // `wanted` if no entry holds it (an add's saved occurrence, a swap's stored one, or a slot
  // swapped back to its own lift), else the next unissued one.
  const issue = (lift: string, wanted?: number): number => {
    const occurrence = wanted !== undefined && !holds(lift, wanted) ? wanted : (issued.get(lift) ?? 0);
    use(lift, occurrence);
    return occurrence;
  };
  for (const lift of specLifts) {
    const occurrence = issue(lift);
    const slot = { lift, occurrence };
    planned.push({ lift, occurrence, slot, held: [slot] });
  }
  // Every stored lift occurrence an override has touched → the one its sets belong to now (null
  // once removed), by key. A lift occurrence no override touched keeps its own sets.
  const owner = new Map<string, { from: LiftOccurrence; to: LiftOccurrence | null }>();
  const answered = new Set<string>();
  const combined = new Set<string>();
  const reassign = (from: LiftOccurrence, to: LiftOccurrence | null) => {
    const fromKey = liftOccurrenceKey(from.lift, from.occurrence);
    for (const entry of owner.values()) {
      if (entry.to && liftOccurrenceKey(entry.to.lift, entry.to.occurrence) === fromKey) entry.to = to;
    }
    owner.set(fromKey, { from, to });
  };
  const reopen = (lift: string) => {
    answered.delete(lift);
    combined.delete(lift);
  };

  for (const [index, o] of overrides.entries()) {
    const target = { lift: o.lift, occurrence: o.occurrence ?? 0 };
    const isTarget = (l: Entry) => l.lift === target.lift && l.occurrence === target.occurrence;
    if (o.action === 'remove') {
      planned = planned.filter((l) => !isTarget(l));
      reassign(target, null);
    } else if (o.action === 'replace' && o.replacedBy) {
      const replacedBy = o.replacedBy;
      const entry = planned.find(isTarget);
      if (!entry) {
        // An unplanned (ad hoc) lift, or a slot an earlier row removed: its sets go to the
        // occurrence the replacement was given, never to whichever entry has the target's number.
        const occurrence = o.replacedByOccurrence ?? target.occurrence;
        use(replacedBy, occurrence);
        reassign(target, { lift: replacedBy, occurrence });
        given[index] = occurrence;
        continue;
      }
      const back = entry.slot.lift === replacedBy;
      const occurrence = issue(replacedBy, o.replacedByOccurrence ?? (back ? entry.slot.occurrence : undefined));
      given[index] = occurrence;
      const swapped: Entry = {
        ...entry,
        lift: replacedBy,
        occurrence,
        held: [...entry.held, { lift: replacedBy, occurrence }],
      };
      planned = planned.map((l) => (l === entry ? swapped : l));
      reassign(target, { lift: replacedBy, occurrence });
      if (!back) reopen(replacedBy);
    } else if (o.action === 'add') {
      // By identity, not by count: the add is its occurrence unless an entry already is (#1637).
      if (!holds(o.lift, target.occurrence)) {
        const occurrence = issue(o.lift, target.occurrence);
        const slot = { lift: o.lift, occurrence };
        planned.push({ lift: o.lift, occurrence, slot, held: [slot], added: true });
        reopen(o.lift);
      }
    } else if (o.action === 'combine' || o.action === 'keep') {
      answered.add(o.lift);
      if (o.action === 'combine') combined.add(o.lift);
      else combined.delete(o.lift);
    }
  }

  const specCounts = new Map<string, number>();
  for (const lift of specLifts) specCounts.set(lift, (specCounts.get(lift) ?? 0) + 1);
  const planCounts = new Map<string, number>();
  for (const { lift } of planned) planCounts.set(lift, (planCounts.get(lift) ?? 0) + 1);
  const duplicates = [...planCounts]
    .filter(([lift, n]) => n > (specCounts.get(lift) ?? 0) && n > 1 && !answered.has(lift))
    .map(([lift]) => lift);

  // Combine keeps as many occurrences as the spec plans, at least one: the lift's own slots first,
  // which carry the day's prescriptions, then the earliest others. A lift the spec plans twice
  // keeps both; only the extra one folds away.
  for (const lift of combined) {
    const entries = planned.filter((l) => l.lift === lift);
    const keep = Math.max(1, specCounts.get(lift) ?? 0);
    if (entries.length <= keep) continue;
    const own = (l: Entry) => l.slot.lift === l.lift && l.slot.occurrence === l.occurrence;
    const kept = new Set([...entries.filter(own), ...entries.filter((l) => !own(l))].slice(0, keep));
    planned = planned.filter((l) => l.lift !== lift || kept.has(l));
  }

  const touched = new Map(owner);
  for (const { lift, occurrence } of planned) owner.delete(liftOccurrenceKey(lift, occurrence));

  const renamed = new Map<string, { from: LiftOccurrence; to: LiftOccurrence }>();
  const removed = new Map<string, LiftOccurrence>();
  for (const [key, { from, to }] of owner) {
    if (to === null) removed.set(key, from);
    else if (liftOccurrenceKey(to.lift, to.occurrence) !== key) renamed.set(key, { from, to });
  }
  return {
    applied: { planned: planned.map(toPlannedLift), renamed, removed, combined, duplicates },
    issued,
    entries: planned,
    owner: touched,
    given,
  };
}

/**
 * The occurrence of its replacement that each override, if a replace, is given when the overrides
 * are applied in order, index-aligned with `overrides` (`undefined` for any other action). Storing
 * these as `replacedByOccurrence` on a replace saved before that field fixes its number where
 * replay puts it today, so a later re-save can no longer renumber it (#1637).
 */
export function replaceOccurrences(
  specLifts: readonly string[],
  overrides: readonly LiftOverride[],
): (number | undefined)[] {
  return replay(specLifts, overrides).given;
}

function toPlannedLift({ lift, occurrence, slot, added }: Entry): PlannedLift {
  const own = slot.lift === lift && slot.occurrence === occurrence;
  return {
    lift,
    ...(occurrence > 0 && { occurrence }),
    ...(!own && { replaces: slot.lift }),
    ...(!own && slot.occurrence > 0 && { replacesOccurrence: slot.occurrence }),
    ...(added && { added }),
  };
}

/**
 * How an add of `lift` restores a removed occurrence of it (#1637), or `undefined` when none of it
 * is removed: the lowest removed occurrence, and whether an add must be stored for it. A spec slot
 * or a swapped one comes back when its `remove` row is deleted, and storing an add for it would
 * leave a row that appends a copy once a later re-save deletes the swap that made the slot. An added
 * lift's remove deleted its add, so it needs the add stored again, at its occurrence.
 */
export function restoration(
  specLifts: readonly string[],
  overrides: readonly LiftOverride[],
  lift: string,
): { occurrence: number; storesAdd: boolean } | undefined {
  const isRemove = (o: LiftOverride) => o.lift === lift && o.action === 'remove';
  const removed = overrides.filter(isRemove).map((o) => o.occurrence ?? 0);
  if (removed.length === 0) return undefined;
  const occurrence = Math.min(...removed);
  const without = overrides.filter((o) => !isRemove(o) || (o.occurrence ?? 0) !== occurrence);
  const back = replay(specLifts, unfolded(without)).entries.some((l) => l.lift === lift && l.occurrence === occurrence);
  return { occurrence, storesAdd: !back };
}

/**
 * The stored rows behind `target` when it is a lift an `add` put in the workout (#1788): the slot's
 * add and every replace that swapped the slot along the way to `target`. Deleting them removes the
 * lift as if it had never been added, so the numbers they held are free again; storing a `remove`
 * instead keeps them held, and enough add, swap and remove cycles reach `MAX_LIFT_OCCURRENCE`.
 * `undefined` when `target` isn't an added lift. Only for a lift with no logged sets: a `remove`
 * is what hides those.
 */
export function addedLiftRows(
  specLifts: readonly string[],
  overrides: readonly LiftOverride[],
  target: LiftOccurrence,
): LiftOverride[] | undefined {
  const entry = replay(specLifts, unfolded(overrides)).entries.find(
    (l) => l.lift === target.lift && l.occurrence === target.occurrence,
  );
  if (!entry?.added) return undefined;
  const held = new Set(entry.held.map((h) => liftOccurrenceKey(h.lift, h.occurrence)));
  return overrides.filter(
    (o) =>
      (o.action === 'add' && o.lift === entry.slot.lift && (o.occurrence ?? 0) === entry.slot.occurrence) ||
      (o.action === 'replace' && held.has(liftOccurrenceKey(o.lift, o.occurrence))),
  );
}

/**
 * The `occurrence` a new `add` of `lift` is saved with (#1109), so that, applied after the
 * workout's existing overrides, it appends the lift: past every occurrence of the lift the
 * workout has had, so it neither overwrites an earlier add nor takes the number an override of
 * another occurrence is stored under (#1637). It is also at least the count the spec plans: otherwise
 * an add of a spec lift the day swapped away could be 0, and a later re-save of that swap, which
 * moves it after the add, would put the spec slot back and make the add do nothing. A removed
 * lift is restored instead ({@link restoration}).
 */
export function nextAddOccurrence(
  specLifts: readonly string[],
  overrides: readonly LiftOverride[],
  lift: string,
): number {
  return unusedOccurrence(unfolded(overrides), replay(specLifts, unfolded(overrides)).issued, lift);
}

/**
 * The occurrence of `replacedBy` that a `replace` of `target` makes the slot, stored on the row as
 * `replacedByOccurrence` (#1637). A slot swapped to a lift it has been before is that occurrence
 * again: one it held, or one whose sets the replay already gives it, which is how a slot that went
 * round several lifts, or whose earlier rows a re-save reordered, finds its old number. So repeated
 * swaps reuse numbers rather than climb, and the slot's sets from then come back with it. Otherwise
 * it is a number no entry or stored row of the lift has used, so it addresses no other
 * occurrence's sets.
 */
export function nextReplaceOccurrence(
  specLifts: readonly string[],
  overrides: readonly LiftOverride[],
  target: LiftOccurrence,
  replacedBy: string,
): number {
  const rows = unfolded(overrides);
  const { issued, entries, owner } = replay(specLifts, rows);
  const entry = entries.find((l) => l.lift === target.lift && l.occurrence === target.occurrence);
  const free = (occurrence: number) => !entries.some((l) => l.lift === replacedBy && l.occurrence === occurrence);
  const held = entry?.held.filter((h) => h.lift === replacedBy).map((h) => h.occurrence) ?? [];
  const owned = [...owner.values()]
    .filter(({ from, to }) => from.lift === replacedBy && to?.lift === target.lift && to.occurrence === target.occurrence)
    .map(({ from }) => from.occurrence);
  const before = [...held, ...owned].filter(free);
  if (entry && before.length > 0) return Math.min(...before);
  return unusedOccurrence(rows, issued, replacedBy);
}

/** The overrides as `applyLiftOverrides` numbers them, before a Combine folds the list. */
const unfolded = (overrides: readonly LiftOverride[]) =>
  overrides.filter((o) => o.action !== 'combine' && o.action !== 'keep');

/**
 * Past every occurrence of `lift` the replay issued and every stored row names, including one no
 * longer listed: its row still holds the number.
 */
function unusedOccurrence(rows: readonly LiftOverride[], issued: ReadonlyMap<string, number>, lift: string): number {
  const named = rows.flatMap((o) => [
    ...(o.lift === lift ? [(o.occurrence ?? 0) + 1] : []),
    ...(o.replacedBy === lift && o.replacedByOccurrence !== undefined ? [o.replacedByOccurrence + 1] : []),
  ]);
  return Math.max(issued.get(lift) ?? 0, ...named);
}
