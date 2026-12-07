/**
 * FROZEN: `packages/core/src/services/workout/applyLiftOverrides.ts` as it was on `main` before
 * #1637 (commit 94b29e45), kept only so `renumber-override-occurrences.ts` can work out the
 * occurrence each planned lift had then, which is the occurrence the logger stored its sets
 * under. Don't change it, and don't import it from app code.
 */
import type { LiftOverride } from '@lifting-logbook/core';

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
   * Lifts the lifter chose to Combine (#1109): the plan lists each as often as the spec does (at
   * least once), and the logged sets of the occurrences past those belong to the last it lists.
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
 * - `add`: stands for occurrence `occurrence` (default 0) of the lift, and appends it unless the
 *   list already holds that many: so an add stored before #1109, at occurrence 0, still does
 *   nothing for a lift already planned, and one saved through {@link nextAddOccurrence} always
 *   appends, even a planned lift, which the day then lists twice and `duplicates` reports (#1109).
 * - `combine` / `keep`: the lifter's answer to a duplicate of that lift. Combine drops the
 *   occurrences past those the spec plans (at least one stays) from the plan (`combined`); Keep leaves them and silences the advisory. A later
 *   add or swap that lists the lift again re-opens the question, so the new duplicate isn't
 *   silently folded away or left unreported.
 *
 * A lift the plan shows always owns the sets stored under its own name, even a
 * name an earlier override hid or regrouped: a set just logged against it must
 * not vanish. (A swap or remove still addresses a lift by name, not by occurrence, so on a
 * duplicated lift it acts on every occurrence, and sets are keyed by displayed occurrence:
 * #1637.)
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
  const reopen = (lift: string) => {
    answered.delete(lift);
    combined.delete(lift);
  };

  for (const o of overrides) {
    if (o.action === 'remove') {
      planned = planned.filter((l) => l.lift !== o.lift);
      reassign(o.lift, null);
    } else if (o.action === 'replace' && o.replacedBy) {
      const replacedBy = o.replacedBy;
      let swappedIn = false;
      planned = planned.map((l) => {
        if (l.lift !== o.lift) return l;
        const slot = l.replaces ?? l.lift;
        // A swap keeps the slot, so an added slot stays added.
        const added = l.added && { added: l.added };
        if (slot === replacedBy) return { lift: replacedBy, ...added };
        swappedIn = true;
        return { lift: replacedBy, replaces: slot, ...added };
      });
      reassign(o.lift, replacedBy);
      if (swappedIn) reopen(replacedBy);
    } else if (o.action === 'add') {
      if (planned.filter((l) => l.lift === o.lift).length <= (o.occurrence ?? 0)) {
        planned.push({ lift: o.lift, added: true });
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
    const kept = new Set(
      [...entries.filter((l) => l.replaces === undefined), ...entries.filter((l) => l.replaces !== undefined)].slice(0, keep),
    );
    planned = planned.filter((l) => l.lift !== lift || kept.has(l));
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

/**
 * The `occurrence` a new `add` of `lift` is saved with (#1109), so that, applied after the
 * workout's existing overrides, it appends the lift: at least as many as the plan lists now, and
 * past every add of the lift already stored, so it never overwrites one. It is also at least the
 * count the spec plans, unless the lift has a stored `remove`: otherwise an add of a spec lift the
 * day swapped away would be 0, and a later re-save of that swap, which moves it after the add,
 * would put the spec slot back and make the add do nothing. Adding a removed lift back gets 0,
 * which replaces the `remove`: the slot is restored rather than a second copy appended.
 */
export function nextAddOccurrence(
  specLifts: readonly string[],
  overrides: readonly LiftOverride[],
  lift: string,
): number {
  // Counted before a Combine folds the list, as `applyLiftOverrides` counts when it reaches the add.
  const unfolded = overrides.filter((o) => o.action !== 'combine' && o.action !== 'keep');
  const listed = applyLiftOverrides(specLifts, unfolded).planned.filter((l) => l.lift === lift).length;
  const added = overrides.filter((o) => o.lift === lift && o.action === 'add').map((o) => (o.occurrence ?? 0) + 1);
  const removed = overrides.some((o) => o.lift === lift && o.action === 'remove');
  const planned = removed ? 0 : specLifts.filter((l) => l === lift).length;
  return Math.max(listed, planned, ...added);
}
