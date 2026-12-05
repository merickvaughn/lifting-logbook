import type { Lift } from '@lifting-logbook/types';
import { lookupLift, NamedLift } from '../catalog/builtInLift';
import { roundToDisplay } from '../utils/weightUnit';

/** A custom lift with its own bodyweight flag. */
export type BodyweightFlaggedLift = NamedLift & { isBodyweightComponent?: boolean };

/**
 * Whether `liftName` names a bodyweight lift: a custom lift's own flag, else the built-in's, as
 * `lookupLift` resolves the name (ADR-036, #1319).
 */
export function isBodyweightLift(liftName: string, customLifts: readonly BodyweightFlaggedLift[]): boolean {
  const { builtIn, custom } = lookupLift(liftName, customLifts);
  return (custom?.isBodyweightComponent ?? builtIn?.isBodyweightComponent) === true;
}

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
