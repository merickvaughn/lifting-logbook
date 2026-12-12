import type { GroupTiming, LastSetPlan } from '@lifting-logbook/types';
import type { LiftOverride } from '../../models/LiftOverride';
import { AppliedLiftOverrides, PlannedLift, applyLiftOverrides } from './applyLiftOverrides';
import { timesLoneLift } from '../sets/groupTiming';

/**
 * A spec row, or anything shaped like one: it names the lift it prescribes, its group (#1739) and
 * the group's timing (#2064), and its last-set plan (#1740).
 */
interface LiftRow {
  lift: string;
  group?: string | null | undefined;
  groupTiming?: GroupTiming | null | undefined;
  lastSet?: LastSetPlan | null | undefined;
}

/**
 * The spec row prescribing each of a workout day's lifts, index-aligned with `lifts`:
 * a lift's own row, or for a Manage Lifts replacement the row of the slot it `replaces`,
 * whose prescription it inherits (the caller prices it from the replacement's own
 * training max). `undefined` where the day plans none: a lift logged ad hoc, or one
 * added through Manage Lifts or swapped into an added lift's slot (#1026).
 *
 * Where the day plans a lift more than once, a slot takes the row of its occurrence: the
 * second occurrence of a lift takes the lift's second row (#1027), even once the first is
 * removed, since a slot keeps its occurrence (#1637).
 *
 * This is the page rule. The workout pages resolve a lift with it from the response's
 * `replaces`, and {@link resolveDayPrescriptions} resolves each planned lift with it, so
 * a change here reaches progression too. `dayRows` are the day's own spec rows
 * (`specRowsForWorkoutDay`).
 */
export function plannedLiftRows<Row extends LiftRow>(
  dayRows: readonly Row[],
  lifts: readonly PlannedLift[],
): (Row | undefined)[] {
  const rowsByLift = new Map<string, Row[]>();
  for (const row of dayRows) {
    const rows = rowsByLift.get(row.lift);
    if (rows) rows.push(row);
    else rowsByLift.set(row.lift, [row]);
  }
  // A swap changes the movement, not the slot, so a replacement takes its slot's row (#1014).
  return lifts.map(({ lift, occurrence, replaces, replacesOccurrence, added }) => {
    if (added) return undefined;
    if (replaces !== undefined) return rowsByLift.get(replaces)?.[replacesOccurrence ?? 0];
    return rowsByLift.get(lift)?.[occurrence ?? 0];
  });
}

/** A workout day's overrides applied, and the spec row each stored lift name takes. */
export interface DayPrescriptions<Row> extends AppliedLiftOverrides {
  /**
   * Stored lift name → its row on this day, for progression. Each planned lift takes
   * its row by the page rule ({@link plannedLiftRows}); a lift planned more than once
   * takes its first occurrence's row (#1027), preferring a slot of its own over one a
   * swap put it in.
   * Two more rules apply only here, because only progression sees sets stored under
   * names the plan no longer shows:
   *
   * - sets under a slot's earlier name (one `renamed` moves) take the slot's row;
   * - a spec lift the plan no longer shows, such as a removed one, keeps its own row.
   *
   * A name the day prescribes nothing for is absent.
   */
  rowByStoredLift: Map<string, Row>;
}

/**
 * Resolves a workout day's prescriptions: applies the workout's lift overrides to the
 * day's spec lifts, a lift the day plans twice listed twice (#1027), and maps each
 * stored lift name to the row that prescribes it. Each planned lift carries its row's
 * `group` while at least two of the day's planned lifts share it (#1739), and its row's
 * `lastSet` plan (#1740). The workout endpoint plans a day's
 * lifts with it and `updateMaxes` progresses a day's sets with it, so the two cannot
 * follow different rules for one swap (#1014, #1028).
 *
 * `overrides` must arrive in the order each was last written, as for
 * `applyLiftOverrides`.
 */
export function resolveDayPrescriptions<Row extends LiftRow>(
  dayRows: readonly Row[],
  overrides: readonly LiftOverride[],
): DayPrescriptions<Row> {
  const applied = applyLiftOverrides(
    dayRows.map(({ lift }) => lift),
    overrides,
  );

  const rowByStoredLift = new Map<string, Row>();
  const plannedRows = plannedLiftRows(dayRows, applied.planned);
  // A lift's own slot first, then a slot a swap put it in: where a swap makes a lift
  // appear twice, the lift still progresses by its own row (#1027, #1109).
  for (const ownSlot of [true, false]) {
    applied.planned.forEach(({ lift, replaces }, i) => {
      const row = plannedRows[i];
      if (row && (replaces === undefined) === ownSlot && !rowByStoredLift.has(lift)) rowByStoredLift.set(lift, row);
    });
  }
  for (const { from, to } of applied.renamed.values()) {
    const row = rowByStoredLift.get(to.lift);
    if (row && !rowByStoredLift.has(from.lift)) rowByStoredLift.set(from.lift, row);
  }
  for (const row of dayRows) if (!rowByStoredLift.has(row.lift)) rowByStoredLift.set(row.lift, row);

  // Each planned lift is in its row's group (#1739), so a swap keeps its slot's group and an add
  // is in none. A group the overrides left with one member, by a remove or a Combine, is no group.
  const members = new Map<string, number>();
  for (const row of plannedRows) if (row?.group) members.set(row.group, (members.get(row.group) ?? 0) + 1);
  // Each planned lift has its row's last-set plan too (#1740): a swap keeps its slot's, an add has none.
  const planned = applied.planned.map((lift, i) => {
    const group = plannedRows[i]?.group;
    const groupTiming = plannedRows[i]?.groupTiming;
    const lastSet = plannedRows[i]?.lastSet;
    return {
      ...lift,
      // The group's timing (#2064) goes with it: a group the overrides undid has no timing either.
      // A work/rest timing times one lift as well as several (#2150), so it keeps a group of one.
      ...(group &&
        ((members.get(group) ?? 0) > 1 || timesLoneLift(groupTiming)) && {
          group,
          ...(groupTiming && { groupTiming }),
        }),
      ...(lastSet && { lastSet }),
    };
  });

  return { ...applied, planned, rowByStoredLift };
}
