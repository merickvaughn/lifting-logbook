import { weighInBounds } from '@lifting-logbook/core';
import type { WeightUnit } from '@lifting-logbook/types';

/**
 * Why a typed weigh-in can't be saved, or null when it can: the workout's start prompt and its
 * Body weight row check it the same way (#2873). Any precision is taken; the weight must be within
 * {@link weighInBounds}.
 */
export function weighInError(input: string, unit: WeightUnit): string | null {
  const { min, max } = weighInBounds(unit);
  const weight = Number(input);
  if (input.trim() !== '' && Number.isFinite(weight) && weight >= min && weight <= max) return null;
  // A missed decimal point (1832 for 183.2) is the likely slip at the gym: offer the tenth.
  const tenth = weight / 10;
  const hint = weight > max && tenth >= min && tenth <= max ? ` Did you mean ${tenth}?` : '';
  return `Enter a body weight from ${min} to ${max} ${unit}.${hint}`;
}
