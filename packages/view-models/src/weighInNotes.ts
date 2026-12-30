import { formatWeight } from '@lifting-logbook/core';
import type { BodyWeightNoteCandidate, BodyWeightResponse, WeightUnit } from '@lifting-logbook/types';

// **Find weigh-ins in my notes** (#1630): the weigh-ins written in the notes of the lifter's
// bodyweight-lift sets, listed to tick and saved in one request. Moved from web's
// `WeighInNoteScan.tsx` so the phone's Physique tab (#3211) ticks and words them the same way.
// Only the scan's own words are here: Saving…, Cancel and Close are each app's usual button words.

/** A candidate's identity in the ticked set: its date and weight, since a conflict has two on a date. */
export const noteCandidateKey = (c: BodyWeightNoteCandidate): string => `${c.date}:${c.weight}`;

/** Ticked to start with: a new date with one weight. A conflict or a recorded date waits for the lifter. */
const startsTicked = (c: BodyWeightNoteCandidate): boolean => !c.conflict && c.recorded === undefined;

/** The keys ticked when the candidates are first shown. */
export function initialNoteTicks(candidates: readonly BodyWeightNoteCandidate[]): Set<string> {
  return new Set(candidates.filter(startsTicked).map(noteCandidateKey));
}

/**
 * The ticked set after the lifter presses `candidate`: unticked if it was ticked; otherwise ticked,
 * with any other weight on its date unticked, since a date keeps one weight.
 */
export function toggleNoteTick(
  ticked: ReadonlySet<string>,
  candidates: readonly BodyWeightNoteCandidate[],
  candidate: BodyWeightNoteCandidate,
): Set<string> {
  const next = new Set(ticked);
  if (next.has(noteCandidateKey(candidate))) {
    next.delete(noteCandidateKey(candidate));
  } else {
    for (const other of candidates) if (other.date === candidate.date) next.delete(noteCandidateKey(other));
    next.add(noteCandidateKey(candidate));
  }
  return next;
}

/** What Save sends: the ticked candidates, as weigh-ins. */
export function tickedWeighIns(candidates: readonly BodyWeightNoteCandidate[], ticked: ReadonlySet<string>): BodyWeightResponse[] {
  return candidates.filter((c) => ticked.has(noteCandidateKey(c))).map(({ date, weight, unit }) => ({ date, weight, unit }));
}

const weighIns = (count: number) => `${count} ${count === 1 ? 'weigh-in' : 'weigh-ins'}`;

export const NOTE_SCAN_BUTTON = 'Find weigh-ins in my notes';
export const NOTE_SCAN_READING = 'Reading your notes…';
export const NOTE_SCAN_NONE = 'No weigh-ins found in your notes. Only notes on bodyweight lifts that start with a weight are read.';
export const NOTE_SCAN_READ_FAILED = 'Reading your notes failed. Try again in a moment.';
export const NOTE_SCAN_SAVE_FAILED = 'Saving the weigh-ins failed. Try again in a moment.';

/** The line over the found weigh-ins. */
export function noteScanFoundText(count: number, unit: WeightUnit): string {
  return `Found ${count} in the notes on your bodyweight lifts, read in ${unit}. Tick the ones to save; nothing is saved until you press Save, and your notes stay as they are.`;
}

/**
 * Why a candidate starts unticked, or `''` for a new date with one weight. Shown in `unit`. Given the
 * ticked set and the candidates, a conflict says which of its date's weights is ticked to save.
 */
export function noteCandidateStatus(
  c: BodyWeightNoteCandidate,
  unit: WeightUnit,
  ticked: ReadonlySet<string>,
  candidates: readonly BodyWeightNoteCandidate[],
): string {
  // Says that ticking one unticks the other, and which one is ticked (#3211 usability tests).
  if (c.conflict) {
    if (ticked.has(noteCandidateKey(c))) return 'Conflict: this is the weight saved for this date';
    if (candidates.some((o) => o.date === c.date && o !== c && ticked.has(noteCandidateKey(o)))) {
      return 'Conflict: another weight on this date is ticked to save instead';
    }
    return 'Conflict: another weight on this date; only one can be saved';
  }
  // The batch save replaces a date's weigh-in, so say so (#3211 usability test).
  if (c.recorded) return `Already recorded: ${formatWeight(c.recorded.weight, c.recorded.unit, unit)}; saving replaces it`;
  return '';
}

/** Where a candidate was read from: each lift and its note. */
export const noteCandidateSources = (c: BodyWeightNoteCandidate): string => c.sources.map((s) => `${s.lift}: ${s.note}`).join('; ');

/** The name of a candidate's tick box. */
export const noteCandidateTickLabel = (c: BodyWeightNoteCandidate): string => `Save ${c.weight} ${c.unit} for ${c.date}`;

/** The Save button's words. */
export const noteScanSaveLabel = (count: number): string => `Save ${weighIns(count)}`;

/** Said once the ticked weigh-ins are saved: how many, and each weight and date (#3211 usability test). */
export function noteScanSavedText(entries: readonly BodyWeightResponse[]): string {
  return `Saved ${weighIns(entries.length)}: ${entries.map((e) => `${e.weight} ${e.unit} for ${e.date}`).join('; ')}.`;
}
