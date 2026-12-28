import { complexIdOf, liftOccurrenceKey } from '@lifting-logbook/core';
import type { BarbellComplexResponse, EquipmentItem } from '@lifting-logbook/types';

import { missingEquipmentText } from './equipmentSwaps';
import { liftMatchesQuery, NO_CUSTOM_LIFTS, plannedLiftName, type CustomLiftName } from './liftNames';
import { liftDisplayName } from './workoutPlan';

// Manage Lifts and its lift picker, shared by web and mobile (#3168).

/** One lift a picker offers: its name, and what it needs that the lifter lacks ('' when nothing). */
export interface LiftPickerOption {
  lift: string;
  needs: string;
}

/**
 * The lifts a picker lists for `query`: those matching any spelling (#2117), the ones the lifter's
 * equipment allows first and the rest saying what they need (#2289), each group in the catalog's
 * order. With no saved equipment (`owned` undefined) every lift is listed as it comes.
 */
export function liftPickerOptions(
  catalog: readonly string[],
  query: string,
  owned: readonly EquipmentItem[] | undefined,
): LiftPickerOption[] {
  const options = catalog
    .filter((lift) => liftMatchesQuery(lift, query))
    .map((lift) => ({ lift, needs: owned === undefined ? '' : missingEquipmentText(lift, owned) }));
  return [...options.filter((o) => o.needs === ''), ...options.filter((o) => o.needs !== '')];
}

/** One row of Manage Lifts: a lift the workout lists, as stored and as shown. */
export interface ManageLiftRow {
  /** The row's key: a day can plan one lift twice (#1027). */
  key: string;
  /** The lift as stored, which the row's writes send. */
  lift: string;
  /** Which occurrence of `lift` the row is, above 0 only where the day lists it twice (#1637). */
  occurrence: number | undefined;
  /** The workout has no sets logged for it yet. */
  planned: boolean;
  /** Its name: a complex's for a complex slot (#1495), a custom lift's for its id (#1807). */
  name: string;
  /** The name its buttons use: "Squat (2 of 2)" where the day lists it twice (#1868). */
  rowName: string;
  /** A complex has no lift settings to edit; its lifts are edited in Settings. */
  editable: boolean;
}

/** The rows of Manage Lifts for a workout's `lifts`, in the workout's order. */
export function manageLiftRows(
  lifts: readonly { lift: string; planned: boolean; occurrence?: number }[],
  complexes: readonly Pick<BarbellComplexResponse, 'id' | 'name'>[] = [],
  customLifts: readonly CustomLiftName[] = NO_CUSTOM_LIFTS,
): ManageLiftRow[] {
  const liftName = plannedLiftName(lifts, customLifts);
  const nameOf = (lift: string) => (complexIdOf(lift) === undefined ? liftName(lift) : liftDisplayName(lift, complexes));
  return lifts.map(({ lift, planned, occurrence }, index) => {
    const name = nameOf(lift);
    const count = lifts.filter((l) => l.lift === lift).length;
    const place = lifts.slice(0, index + 1).filter((l) => l.lift === lift).length;
    return {
      key: liftOccurrenceKey(lift, occurrence),
      lift,
      occurrence,
      planned,
      name,
      rowName: count > 1 ? `${name} (${place} of ${count})` : name,
      editable: complexIdOf(lift) === undefined,
    };
  });
}

/** What a lift-override write sends: add a lift, swap one for another, or take one out. */
export type LiftOverrideBody =
  | { action: 'add'; lift: string }
  | { action: 'replace'; lift: string; replacedBy: string; occurrence?: number }
  | { action: 'remove'; lift: string; occurrence?: number };

/**
 * The write a pick sends: an add, or a swap of `replacing` (its `occurrence` where the day lists
 * it twice, #1637).
 */
export function pickBody(
  picked: string,
  replacing?: { lift: string; occurrence?: number | undefined } | undefined,
): LiftOverrideBody {
  return replacing === undefined
    ? { action: 'add', lift: picked }
    : {
        action: 'replace',
        lift: replacing.lift,
        replacedBy: picked,
        ...(replacing.occurrence ? { occurrence: replacing.occurrence } : {}),
      };
}
