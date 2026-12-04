import type { LiftOverride } from '../../models/LiftOverride';

/** One entry of a workout's planned lift list, once its overrides are applied. */
export interface PlannedLift {
  lift: string;
  /**
   * The lift whose slot a `replace` put this one in, followed back through a
   * chain of swaps to the lift the slot started with — for a spec lift, the name
   * its prescription is stored under, which the replacement inherits (issue
   * #1014); an added lift's slot has no prescription to inherit (#1026). Absent
   * for a lift in its own slot, including one swapped back to it, and for an
   * `add`.
   */
  replaces?: string;
  /**
   * Present, and true, on a lift an `add` put in the day (#1578), and on one swapped into such a
   * lift's slot: the day's plan has no slot of its own for it.
   */
  added?: true;
}

/** A workout's overrides, resolved once for both its plan and its logged sets. */
export interface AppliedLiftOverrides {
  /** The planned lifts, in order. */
  planned: PlannedLift[];
  /**
   * Stored lift name → the lift its logged sets are grouped under now. A swap
   * changes the movement, not the slot, so sets logged under any earlier name of
   * a slot — its spec lift, or a replacement it has since been swapped away
   * from — stay with the slot's current lift.
   */
  renamed: Map<string, string>;
  /** Stored lift names whose logged sets are hidden: a removed lift, and every earlier name of a removed slot. */
  removed: Set<string>;
  /**
   * Lifts the lifter chose to Combine (#1109): the plan lists one occurrence of each, and the
   * logged sets of every occurrence belong to it.
   */
  combined: Set<string>;
  /**
   * Lifts the plan lists more often than the program spec does, which the lifter hasn't answered
   * Combine or Leave as-is for (#1109): the workout's advisory.
   */
  duplicates: string[];
}

/**
 * Applies a workout's lift overrides to its spec-derived lift list, and resolves
 * in the same pass where each stored lift name's logged sets now belong — so the
 * plan and the logged sets cannot follow different rules for one swap (#1014).
 *
 * - `remove`: drops the lift. Its logged sets are hidden, along with those of
 *   every earlier name its slot held; so are an unplanned (ad hoc) lift's.
 * - `replace`: swaps the lift in place, keeping its position. The replacement
 *   keeps the slot (`replaces`) and the slot's logged sets — an added lift's
 *   slot too, since a lift's add and its replace are stored apart (#1026).
 *   Replacing an unplanned (ad hoc) lift regroups its logged sets under the
 *   replacement.
 * - `add`: appends the lift, even one already planned: the day then lists it twice, and
 *   `duplicates` says so (#1109). An add carries the `occurrence` it stands for, so an add made
 *   again after a replace of the first is kept apart from it.
 * - `combine` / `keep`: the lifter's answer to a duplicate of that lift. Combine drops its later
 *   occurrences from the plan (`combined`); Keep leaves them and silences the advisory.
 *
 * A lift the plan shows always owns the sets stored under its own name, even a
 * name an earlier override hid or regrouped: a set just logged against it must
 * not vanish.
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
  let planned: PlannedLift[] = specLifts.map((lift) => ({ lift }));
  // Every stored name an override has touched → the lift its sets belong to now
  // (null once removed). A name no override touched keeps its own sets.
  const owner = new Map<string, string | null>();
  const answered = new Set<string>();
  const combined = new Set<string>();
  const reassign = (from: string, to: string | null) => {
    for (const [name, current] of owner) {
      if (current === from) owner.set(name, to);
    }
    owner.set(from, to);
  };

  for (const o of overrides) {
    if (o.action === 'remove') {
      planned = planned.filter((l) => l.lift !== o.lift);
      reassign(o.lift, null);
    } else if (o.action === 'replace' && o.replacedBy) {
      const replacedBy = o.replacedBy;
      planned = planned.map((l) => {
        if (l.lift !== o.lift) return l;
        const slot = l.replaces ?? l.lift;
        // A swap keeps the slot, so an added slot stays added.
        const added = l.added && { added: l.added };
        return slot === replacedBy ? { lift: replacedBy, ...added } : { lift: replacedBy, replaces: slot, ...added };
      });
      reassign(o.lift, replacedBy);
    } else if (o.action === 'add') {
      planned.push({ lift: o.lift, added: true });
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

  // Combine keeps one occurrence: the one in the lift's own slot if it has one, which carries
  // the day's prescription, else the first.
  for (const lift of combined) {
    const entries = planned.filter((l) => l.lift === lift);
    if (entries.length < 2) continue;
    const kept = entries.find((l) => l.replaces === undefined) ?? entries[0];
    planned = planned.filter((l) => l.lift !== lift || l === kept);
  }

  for (const { lift } of planned) owner.delete(lift);

  const renamed = new Map<string, string>();
  const removed = new Set<string>();
  for (const [name, current] of owner) {
    if (current === null) removed.add(name);
    else if (current !== name) renamed.set(name, current);
  }
  return { planned, renamed, removed, combined, duplicates };
}
