// The day's changes to a workout's set list (#1579), whose shape is defined with the logger's other
// data in the view-model package (#1666). They write nothing to the API until a set is logged, so
// they are kept on the device, under the logger's draft-key prefix. The logger and the rest timer
// both read them (#1744), so they live here rather than with the logger's route. The key and the
// stored form's check are view-models', shared with the phone (#3437). Storage failures fail open
// silently, as `workoutDraftStorage.ts` explains.

import { dayEditsKey, parseDayEdits, type WorkoutDayEdits } from '@lifting-logbook/view-models';

function isBrowser(): boolean {
  return typeof window !== 'undefined';
}

/** The web's name for view-models' `dayEditsKey`, kept so its callers and their tests stay as they are. */
export const buildDayEditsKey = dayEditsKey;

/** Where the day's capped zones keep their start times (#2066), beside the day's edits. */
export function buildZoneStartsKey(
  program: string,
  macrocycleNum: number,
  workoutNum: number,
  macrocycleId?: string,
): string {
  return `${buildDayEditsKey(program, macrocycleNum, workoutNum, macrocycleId)}:zones`;
}

/** The day's edits saved at `key`, or none when there are none or they can't be read. */
export function readDayEdits(key: string): WorkoutDayEdits {
  if (!isBrowser()) return { added: {}, dropped: [] };
  try {
    return parseDayEdits(window.localStorage.getItem(key));
  } catch {
    // localStorage itself can throw (a blocked storage); same rationale as workoutDraftStorage.
    return { added: {}, dropped: [] };
  }
}

export function writeDayEdits(key: string, edits: WorkoutDayEdits): void {
  if (!isBrowser()) return;
  try {
    window.localStorage.setItem(key, JSON.stringify(edits));
  } catch {
    // Same rationale as workoutDraftStorage's writeDraft.
  }
}
