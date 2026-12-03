import { complexLift, MAX_SET_OCCURRENCE, type TimerLiftPlan } from '@lifting-logbook/core';
import type { BarbellComplexResponse, LiftRecordResponse, WeightUnit } from '@lifting-logbook/types';
import { toTimerLiftPlans, type TimerPlanInput } from '@/lib/timerPlan';
import { intervalRounds } from '@/lib/workoutPlan';
import type { ComplexSlot } from '../macrocycle/[macrocycleNum]/workout/[workoutNum]/types';

/** A complex added on the page, and the slot it was given then. */
export interface AddedComplex {
  id: string;
  slot: number;
}

/** A complex with a card on the page, and its slot. */
export interface ComplexOnPage {
  complex: BarbellComplexResponse;
  slot: number;
}

/**
 * Each logged complex's slot, by name: the one its sets' occurrence implies (`complexSetKey`).
 * A complex renamed or deleted since keeps its slot here, so no other complex is given it.
 */
export function loggedComplexSlots(records: readonly LiftRecordResponse[]): Map<string, number> {
  const slots = new Map<string, number>();
  for (const r of records) {
    if (r.complex !== undefined && r.occurrence !== undefined && !slots.has(r.complex)) {
      slots.set(r.complex, MAX_SET_OCCURRENCE - r.occurrence);
    }
  }
  return slots;
}

/** The page's first cards: each complex with sets in the workout it opened with, in slot order. */
export function initialCards(
  complexes: readonly BarbellComplexResponse[],
  records: readonly LiftRecordResponse[],
): AddedComplex[] {
  return [...loggedComplexSlots(records)]
    .sort(([, a], [, b]) => a - b)
    .flatMap(([name, slot]) => complexes.filter((c) => c.name === name).map((c) => ({ id: c.id, slot })));
}

/**
 * The complexes with a card. `cards` holds the page's cards in the order they appeared, each at
 * the slot it had then, so neither a card's slot nor its place moves as rounds are saved or
 * removed: its sets are keyed by its slot, and the timer finds its rounds by its place. A complex
 * with sets but no card, which only a fresh copy of the workout could bring, follows at the slot
 * its sets are in.
 */
export function complexesOnPage(
  complexes: readonly BarbellComplexResponse[],
  records: readonly LiftRecordResponse[],
  cards: readonly AddedComplex[],
): ComplexOnPage[] {
  const shown = cards.flatMap(({ id, slot }) => {
    const complex = complexes.find((c) => c.id === id);
    return complex ? [{ complex, slot }] : [];
  });
  const rest = [...loggedComplexSlots(records)]
    .flatMap(([name, slot]) => complexes.filter((c) => c.name === name).map((complex) => ({ complex, slot })))
    .filter(({ complex }) => !shown.some((s) => s.complex.id === complex.id))
    .sort((a, b) => a.slot - b.slot);
  return [...shown, ...rest];
}

/** The lowest slot no complex in the workout, logged or added, has. */
export function freeComplexSlot(records: readonly LiftRecordResponse[], added: readonly AddedComplex[]): number {
  const taken = new Set([...loggedComplexSlots(records).values(), ...added.map((a) => a.slot)]);
  let slot = 0;
  while (taken.has(slot)) slot++;
  return slot;
}

/**
 * A complex as a non-cycle workout's card shows it (#1571). There is no program row, so nothing is
 * planned from percentages: the card starts at the complex's own training max when it has one,
 * and otherwise at the weight its logged rounds were done at, or empty. `slot` places its sets
 * (`complexSetKey`).
 */
export function nonCycleComplexSlot(
  complex: BarbellComplexResponse,
  slot: number,
  records: readonly LiftRecordResponse[],
): ComplexSlot {
  const ownMax = complex.trainingMax ?? undefined;
  return {
    complex: {
      found: true,
      name: complex.name,
      components: complex.components,
      ...(complex.interval != null && { interval: complex.interval }),
      ...(ownMax !== undefined && { ownMax: true as const }),
      missing: [],
    },
    tm: ownMax ?? 0,
    workWeights: ownMax === undefined ? [] : [ownMax],
    ordinal: slot,
    logged: records.flatMap((r) =>
      r.complex === complex.name && r.complexRound !== undefined
        ? [{ id: r.id, setNum: r.setNum, weight: r.weight, reps: r.reps, lift: r.lift, complexRound: r.complexRound }]
        : [],
    ),
    // A non-cycle workout is being done when it's open, so a timed complex can always be timed.
    timerAvailable: true,
  };
}

/**
 * What the timer counts for a timed complex in a non-cycle workout: its rounds, named and timed by
 * the complex, with its own max as the training max the timer shows. `null` for a complex without
 * timing, which the page doesn't time.
 */
export function nonCycleTimerInput(complex: BarbellComplexResponse): TimerPlanInput | null {
  if (complex.interval == null) return null;
  const weight = complex.trainingMax ?? 0;
  return {
    lift: complexLift(complex.id),
    tm: weight,
    activationMovement: undefined,
    plannedSets: intervalRounds([{ type: 'work', setLabel: 'Set 1', weight, reps: 1 }], complex.interval),
    complex: { name: complex.name, interval: complex.interval },
  };
}

/**
 * The timer's plan for the page's timed complexes. Each round reads as the complex's lifts and
 * reps: the weight is the card's, which the plan doesn't know, so a complex without its own max
 * would otherwise read "1 × 0 lbs".
 */
export function nonCycleTimerPlans(complexes: readonly BarbellComplexResponse[], unit: WeightUnit): TimerLiftPlan[] {
  const timed = complexes.flatMap((c) => {
    const input = nonCycleTimerInput(c);
    return input ? [{ complex: c, input }] : [];
  });
  const plans = toTimerLiftPlans(timed.map((t) => t.input), unit, [], null);
  return plans.map((plan, i) => {
    const components = timed[i]?.complex.components ?? [];
    const spec = components.map((c) => `${c.name} × ${c.reps}`).join(', ');
    return { ...plan, sets: plan.sets.map((set) => ({ ...set, spec })) };
  });
}
