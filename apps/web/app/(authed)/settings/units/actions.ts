'use server';

import { revalidatePath } from 'next/cache';
import { updateUserSettings } from '@/lib/api';
import type { LengthUnit, UserSettingsResponse, WeightUnit } from '@lifting-logbook/types';

// Server-side boundary: lib/api.ts is 'server-only', so a client component cannot import
// it directly. Mirrors settings/weight-rounding/actions.ts's saveWeightIncrement.
export async function saveUnit(unit: WeightUnit): Promise<UserSettingsResponse> {
  const result = await updateUserSettings({ unit });
  revalidatePath('/settings/units');
  return result;
}

// The unit body measurements are shown in (#1866), set here and from History > Measurements.
export async function saveLengthUnit(lengthUnit: LengthUnit): Promise<UserSettingsResponse> {
  const result = await updateUserSettings({ lengthUnit });
  revalidatePath('/settings/units');
  revalidatePath('/history');
  return result;
}
