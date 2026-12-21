import 'server-only';

import type { WorkoutLiftResponse } from '@lifting-logbook/types';
import { equipmentMarker, type LiftEquipmentMark } from '@lifting-logbook/view-models';
import { fetchAllLiftMetadata, fetchCustomLifts, fetchEquipment } from '@/lib/api';
import { EQUIPMENT_TIMEOUT_MS } from '@/lib/equipment-timeout';
import { withTimeout } from '@/lib/with-timeout';

export type EquipmentMarker = (lift: string) => LiftEquipmentMark | undefined;

const NO_MARKS: EquipmentMarker = () => undefined;

/**
 * The marker for a lifter who hasn't saved an equipment list: it marks nothing. A page tells it
 * apart from a failed or slow read, which marks nothing too, by identity (#2534).
 */
export const NO_SAVED_LIST: EquipmentMarker = () => undefined;

/**
 * What marks a lift the lifter's equipment can't do (#2288). Marks none for a lifter with no saved
 * list ({@link NO_SAVED_LIST}), and none when any read fails or runs slow: a mark built without the
 * stored substitutions would save over them.
 */
export async function loadEquipmentMarker(caller: 'WorkoutDetailPage' | 'MacrocycleProgramPage'): Promise<EquipmentMarker> {
  const read = async (): Promise<EquipmentMarker> => {
    const { equipment } = await fetchEquipment();
    if (equipment === null) return NO_SAVED_LIST;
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
