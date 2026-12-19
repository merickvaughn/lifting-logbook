import 'server-only';

import type { EquipmentItem } from '@lifting-logbook/types';
import { fetchEquipment } from '@/lib/api';
import { EQUIPMENT_TIMEOUT_MS } from '@/lib/equipment-timeout';
import { withTimeout } from '@/lib/with-timeout';

/**
 * The lifter's equipment, for the pools of new focus blocks and the order of the Add Lift list
 * (#2289). Undefined for a lifter with no saved list, and when the read fails or runs slow: the
 * pools and the list are then as they were before equipment, which the lifter can still change.
 */
export async function loadOwnedEquipment(
  caller: 'FocusPage' | 'CalendarPage' | 'LiftPickerPage',
): Promise<EquipmentItem[] | undefined> {
  const read = async () => (await fetchEquipment()).equipment ?? undefined;
  // fallback-covered-by: apps/web/lib/__tests__/loadOwnedEquipment.test.ts
  const owned = read().catch((err: unknown) => {
    console.error(`[${caller}] equipment read failed, using every lift`, err);
    return undefined;
  });
  return withTimeout(owned, EQUIPMENT_TIMEOUT_MS, undefined, () =>
    console.warn(`[${caller}] equipment read slow, using every lift`),
  );
}
