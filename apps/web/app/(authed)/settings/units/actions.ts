'use server';

import { revalidatePath } from 'next/cache';
import { updateUserSettings } from '@/lib/api';
import type { BodyFatFormula, LengthUnit, UserSettingsResponse, WeightUnit } from '@lifting-logbook/types';

// Server-side boundary: lib/api.ts is 'server-only', so a client component cannot import
// it directly. Mirrors settings/weight-rounding/actions.ts's saveWeightIncrement.
// The weight unit, and the length unit with it when given, in one write (#1866).
export async function saveUnit(unit: WeightUnit, lengthUnit?: LengthUnit): Promise<UserSettingsResponse> {
  const result = await updateUserSettings(lengthUnit ? { unit, lengthUnit } : { unit });
  revalidatePath('/settings/units');
  return result;
}

// The unit body measurements are shown in (#1866), set here and from History > Measurements.
export async function saveLengthUnit(lengthUnit: LengthUnit): Promise<UserSettingsResponse> {
  const result = await updateUserSettings({ lengthUnit });
  revalidatePath('/settings/units');
  return result;
}

// Where mid-thigh is measured, in cm above the kneecap (#2272). Not logged here or by the caller.
export async function saveMidThighDistance(midThighDistanceCm: number): Promise<UserSettingsResponse> {
  const result = await updateUserSettings({ midThighDistanceCm });
  revalidatePath('/settings/units');
  revalidatePath('/history');
  return result;
}

// Which formula the calculated body-fat methods use (#2072), asked for on History > Measurements
// when a calculated method is first chosen. Health data: never logged here or by the caller.
export async function saveBodyFatFormula(bodyFatFormula: BodyFatFormula): Promise<UserSettingsResponse> {
  return updateUserSettings({ bodyFatFormula });
}
