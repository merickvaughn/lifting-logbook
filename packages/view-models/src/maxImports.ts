import type { TrainingMaxImportBatchSummary } from '@lifting-logbook/types';
import { liftListing, type CustomLiftName } from './liftNames';
import { localDateTime } from './localDateTime';

/** How many lifts an import's label names before it counts the rest. */
const LIFTS_NAMED = 3;

/** A training-max import as Settings → Training Maxes lists it for undo, on web and the phone. */
export type TrainingMaxImportLabel = {
  /** What it holds: "Squat, Bench Press and Deadlift into 5/3/1 Boring But Big". */
  what: string;
  /** When it was committed, in the lifter's local time: "2026-12-29 17:27". */
  when: string;
  /** The Undo button's accessible name, naming the import it undoes. */
  undoLabel: string;
  /** The same without the time, for the web's first render, before the browser's time zone is known. */
  undoLabelUntimed: string;
};

/**
 * The link or button near the top of Training Maxes that goes to the imports, which sit below
 * every max (#3302). Shown only when there is an import to undo.
 */
export function trainingMaxImportsJumpLabel(count: number): string {
  return count === 1 ? 'Undo your training-max import' : `Undo one of your ${count} training-max imports`;
}

/** "A", "A and B", "A, B and C", "A, B, C and 2 more". */
function listLifts(names: readonly string[]): string {
  const shown = names.slice(0, LIFTS_NAMED);
  const rest = names.length - shown.length;
  const parts = rest > 0 ? [...shown, `${rest} more`] : shown;
  const last = parts.pop();
  return parts.length === 0 ? (last ?? '') : `${parts.join(', ')} and ${last}`;
}

/**
 * Names a training-max import by its program and the lifts it changed, with its time in local
 * time (#3302, #3461), where the list once said only "Import of 2026-12-30 01:27 UTC". A custom
 * lift, stored by id, is named from `customLifts`.
 */
export function trainingMaxImportLabel(
  batch: TrainingMaxImportBatchSummary,
  programName: string,
  customLifts: readonly CustomLiftName[],
): TrainingMaxImportLabel {
  // An API from before #3302 sends no lifts: the label then names the program alone.
  const stored = batch.lifts ?? [];
  const name = liftListing(stored, customLifts);
  const lifts = stored.map(name).sort((a, b) => a.localeCompare(b, 'en'));
  const what = lifts.length > 0 ? `${listLifts(lifts)} into ${programName}` : `Training maxes into ${programName}`;
  const when = localDateTime(batch.createdAt);
  const undoLabelUntimed = `Undo the import of ${what}`;
  return { what, when, undoLabel: `${undoLabelUntimed}, ${when}`, undoLabelUntimed };
}
