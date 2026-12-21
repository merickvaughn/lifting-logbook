import 'server-only';

import {
  DEFAULT_WEIGHT_INCREMENT,
  DEFAULT_WEIGHT_UNIT,
  resolveLengthUnit,
  resolveMidThighDistanceCm,
  resolvePhaseSuggestionDays,
} from '@lifting-logbook/types/values';
import type { LengthUnit, WeightUnit } from '@lifting-logbook/types';
import { getUserSettings } from './active-program';

/**
 * The user's preferred weight-display unit, falling back to 'lbs' when unset
 * or when the API is unreachable — never throws. Display preference only;
 * every weight stays stored/compared in its original unit at full precision
 * (see docs/standards/training-max-precision.md).
 *
 * Reads through the React-`cache()`-wrapped `getUserSettings` (not a raw
 * `fetchUserSettings`) so a page that also calls `getActiveProgram()` — nearly
 * all of them do — shares a single `/users/me/settings` round-trip per render
 * instead of issuing a duplicate GET.
 */
export async function getPreferredUnit(): Promise<WeightUnit> {
  // fallback-covered-by: apps/web/lib/__tests__/preferences.test.ts
  const settings = await getUserSettings().catch(() => null);
  return settings?.unit ?? DEFAULT_WEIGHT_UNIT;
}

/**
 * The user's default weight increment, which the Focus page rounds a wave's weights to when the
 * program sets none, as the API reads it; the default when unset or when the API is unreachable, and never throws.
 */
export async function getDefaultWeightIncrement(): Promise<number> {
  // fallback-covered-by: apps/web/lib/__tests__/preferences.test.ts
  const settings = await getUserSettings().catch(() => null);
  return settings?.defaultWeightIncrement ?? DEFAULT_WEIGHT_INCREMENT;
}

/**
 * The unit body measurements are shown in (#1866): the lifter's choice, which the API already
 * defaults from the weight unit. Falls back to inches, the default for lbs, when the API is
 * unreachable, and never throws.
 */
export async function getPreferredLengthUnit(): Promise<LengthUnit> {
  // fallback-covered-by: apps/web/lib/__tests__/preferences.test.ts
  const settings = await getUserSettings().catch(() => null);
  return settings?.lengthUnit ?? resolveLengthUnit(null, settings?.unit);
}

/**
 * How far above the kneecap mid-thigh is measured, in cm (#2272): the lifter's setting, which the
 * API already defaults. Falls back to the default for the length unit when the API is unreachable,
 * and never throws.
 */
export async function getMidThighDistanceCm(): Promise<number> {
  // fallback-covered-by: apps/web/lib/__tests__/preferences.test.ts
  const settings = await getUserSettings().catch(() => null);
  return settings?.midThighDistanceCm ?? resolveMidThighDistanceCm(null, settings?.lengthUnit ?? resolveLengthUnit(null, settings?.unit));
}

/**
 * How many days before a training phase starts the Focus page suggests its focus block (#2478): the
 * lifter's choice, else the default. Falls back to the default when the API is unreachable, and
 * never throws.
 */
export async function getPhaseSuggestionDays(): Promise<number> {
  // fallback-covered-by: apps/web/lib/__tests__/preferences.test.ts
  const settings = await getUserSettings().catch(() => null);
  return resolvePhaseSuggestionDays(settings?.phaseSuggestionDays);
}
