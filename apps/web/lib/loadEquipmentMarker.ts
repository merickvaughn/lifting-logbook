import 'server-only';

import type { EquipmentItem, WorkoutLiftResponse } from '@lifting-logbook/types';
import { equipmentMarker, type LiftEquipmentMark } from '@lifting-logbook/view-models';
import { fetchAllLiftMetadata, fetchCustomLifts, fetchEquipment } from '@/lib/api';
import { withTimeout } from '@/lib/with-timeout';

/**
 * How long a page waits for the lifter's equipment before showing its lifts unmarked: the focus
 * plan's budget, since the lists are read one after another. At 1.5 s a busy server dropped the
 * marks in the usability test (#2288).
 */
export const EQUIPMENT_TIMEOUT_MS = 3000;

export type EquipmentMarker = (lift: string) => LiftEquipmentMark | undefined;

const NO_MARKS: EquipmentMarker = () => undefined;

/**
 * What marks a lift the lifter's equipment can't do (#2288). Marks none for a lifter with no saved
 * list, and none when any read fails or runs slow: a mark built without the stored substitutions
 * would save over them.
 */
export async function loadEquipmentMarker(caller: 'WorkoutDetailPage' | 'MacrocycleProgramPage'): Promise<EquipmentMarker> {
  const read = async (): Promise<EquipmentMarker> => {
    const { equipment } = await fetchEquipment();
    if (equipment === null) return NO_MARKS;
    const [metadata, customLifts] = await Promise.all([fetchAllLiftMetadata(), fetchCustomLifts()]);
    return equipmentMarker({ owned: equipment, metadata, customLifts });
  };
  // fallback-covered-by: apps/web/lib/__tests__/loadEquipmentMarker.test.ts
  const marker = read().catch((err: unknown) => {
    console.error(`[${caller}] equipment read failed, marking no lifts`, err);
    return NO_MARKS;
  });
  return withTimeout(marker, EQUIPMENT_TIMEOUT_MS, NO_MARKS, () =>
    console.warn(`[${caller}] equipment read slow, marking no lifts`),
  );
}

/**
 * The lifter's equipment, for the pools of new focus blocks and the order of the Add Lift list
 * (#2289). Undefined for a lifter with no saved list, and when the read fails or runs slow: the
 * pools and the list are then as they were before equipment, which the lifter can still change.
 */
export async function loadOwnedEquipment(
  caller: 'FocusPage' | 'CalendarPage' | 'LiftPickerPage',
): Promise<EquipmentItem[] | undefined> {
  const read = async () => (await fetchEquipment()).equipment ?? undefined;
  // fallback-covered-by: apps/web/lib/__tests__/loadEquipmentMarker.test.ts
  const owned = read().catch((err: unknown) => {
    console.error(`[${caller}] equipment read failed, using every lift`, err);
    return undefined;
  });
  return withTimeout(owned, EQUIPMENT_TIMEOUT_MS, undefined, () =>
    console.warn(`[${caller}] equipment read slow, using every lift`),
  );
}

/** What a workout's row says about equipment or a swap, by its place in the workout. */
export interface SlotEquipment {
  /** The lift the slot's swap stands in for, as stored. */
  replaces?: string;
  /** The program lift the lifter can't do: `replaces` for a saved swap, else the row's own. */
  mark?: LiftEquipmentMark;
  /** A saved swap wouldn't change the slot, because the lifter changed it by hand in this workout. */
  byHand?: true;
}

/**
 * What each of a workout's rows says, in the workout's order. Nothing is marked on a lift with sets
 * logged, or once the workout isn't `open` to train: it has been done, or won't be.
 */
export function slotEquipment(lifts: readonly WorkoutLiftResponse[], marker: EquipmentMarker, open: boolean): SlotEquipment[] {
  return lifts.map(({ lift, replaces, standingSwap, sets }) => {
    const replaced = replaces === undefined ? {} : { replaces };
    if (!open || sets.length > 0) return replaced;
    const mark = marker(standingSwap === 'applied' && replaces !== undefined ? replaces : lift);
    if (!mark) return replaced;
    return { ...replaced, mark, ...(standingSwap === undefined && { byHand: true as const }) };
  });
}
