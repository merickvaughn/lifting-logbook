import type { BodyWeightNoteCandidate, BodyWeightResponse, WeightUnit } from '@lifting-logbook/types';
import { lookupLift, type NamedLift } from '../catalog/builtInLift';
import { toIsoDate } from '../utils/dates';
import { convertWeight } from '../utils/weightUnit';

/**
 * The weights a weigh-in may have in `unit`: 50 to 500 lbs, rounded to whole kg in kg. The note
 * scan and the workout's session-start prompt (`BodyWeightGate`) both use them.
 */
export function weighInBounds(unit: WeightUnit): { min: number; max: number } {
  return {
    min: Math.round(convertWeight(50, 'lbs', unit)),
    max: Math.round(convertWeight(500, 'lbs', unit)),
  };
}

/** A number, with at most one decimal place, that the note starts with and ends at a comma or space. */
const LEADING_WEIGHT = /^(\d+(?:\.\d)?)(?:$|[, ])/;

/**
 * The body weight a set note records, read in `unit`: the number the note starts with, when it
 * ends the note or is followed by a comma or a space and falls within {@link weighInBounds}. So
 * `178.6` and `176.6, new pre-workout` record one; `a grinder`, `1500` and `30` don't (#1630).
 */
export function weightFromNote(note: string, unit: WeightUnit): number | undefined {
  const match = LEADING_WEIGHT.exec(note.trim());
  if (!match) return undefined;
  const weight = Number(match[1]);
  const { min, max } = weighInBounds(unit);
  return weight >= min && weight <= max ? weight : undefined;
}

/** A custom lift as the scan reads it: whether it is marked bodyweight. */
export interface ScannedCustomLift extends NamedLift {
  isBodyweightComponent?: boolean;
}

/** The slice of a lift record the scan reads. */
export interface NotedSet {
  date: Date;
  lift: string;
  notes: string;
}

/**
 * The weigh-ins the notes on bodyweight lifts' sets record (#1630). Only a lift marked bodyweight,
 * in the catalog or as a custom lift, is read, so "1500 calories" on a squat is never a weigh-in.
 *
 * One candidate per date and weight, with every note it came from. A date with two different
 * weights lists both as a `conflict`. A date that already has a weigh-in carries it as `recorded`.
 * Sorted by date, then weight.
 */
export function findWeighInsInNotes(
  sets: readonly NotedSet[],
  options: {
    unit: WeightUnit;
    customLifts: readonly ScannedCustomLift[];
    recorded: readonly BodyWeightResponse[];
  },
): BodyWeightNoteCandidate[] {
  const bodyweight = new Map<string, boolean>();
  const isBodyweight = (lift: string): boolean => {
    let known = bodyweight.get(lift);
    if (known === undefined) {
      const { builtIn, custom } = lookupLift(lift, options.customLifts);
      known = (custom?.isBodyweightComponent ?? builtIn?.isBodyweightComponent) === true;
      bodyweight.set(lift, known);
    }
    return known;
  };

  // date -> weight -> sources
  const byDate = new Map<string, Map<number, { lift: string; note: string }[]>>();
  for (const set of sets) {
    if (!set.notes || !isBodyweight(set.lift)) continue;
    const weight = weightFromNote(set.notes, options.unit);
    if (weight === undefined) continue;
    const date = toIsoDate(set.date);
    const weights = byDate.get(date) ?? new Map<number, { lift: string; note: string }[]>();
    byDate.set(date, weights);
    const sources = weights.get(weight) ?? [];
    weights.set(weight, sources);
    sources.push({ lift: set.lift, note: set.notes });
  }

  const recorded = new Map(options.recorded.map((entry) => [entry.date, entry]));
  const candidates: BodyWeightNoteCandidate[] = [];
  for (const [date, weights] of byDate) {
    for (const [weight, sources] of weights) {
      const existing = recorded.get(date);
      candidates.push({
        date,
        weight,
        unit: options.unit,
        // Sorted here: the repository returns records in no set order.
        sources: sources.sort((a, b) => a.lift.localeCompare(b.lift) || a.note.localeCompare(b.note)),
        conflict: weights.size > 1,
        ...(existing && { recorded: existing }),
      });
    }
  }
  return candidates.sort((a, b) => a.date.localeCompare(b.date) || a.weight - b.weight);
}
