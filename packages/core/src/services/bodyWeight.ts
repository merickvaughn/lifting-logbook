import type { Lift } from '@lifting-logbook/types';
import { roundToDisplay } from '../utils/weightUnit';

export function calculateAddedWeight(
  targetLoad: number,
  bodyWeight: number,
): number {
  return targetLoad - bodyWeight;
}

/**
 * The added load a bodyweight lift is offered and logged at for a total load: the total less the
 * body weight, never below zero, rounded for display. A body weight entered in kg converts to lbs
 * with float noise, which the rounding drops (#1608).
 */
export function offeredAddedLoad(totalLoad: number, bodyWeight: number): number {
  return roundToDisplay(Math.max(0, totalLoad - bodyWeight));
}

export function getBodyweightComponentLifts(catalog: readonly Lift[]): Lift[] {
  return catalog.filter((l) => l.isBodyweightComponent === true);
}
