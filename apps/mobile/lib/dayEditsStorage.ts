// The day's edits to a workout on the phone (#3437): the sets added past the plan and the answers
// Finish's resets saved (#1608), which the API doesn't hold until a set is logged. They're kept in a
// file per workout in the app's document folder, as `timerStorage.ts` keeps the timer, under the
// web's key and in the web's form (`dayEditsKey`, `parseDayEdits` in view-models), so they outlast
// leaving the tab and Android ending the app. A read or write that fails reads as no edits, as on the
// web: at worst an added set not yet logged is gone again.
import { hasNoDayEdits, parseDayEdits, type WorkoutDayEdits } from '@lifting-logbook/view-models/logger';
import { File, Paths } from 'expo-file-system';

/** The folder the files are kept in, apart from the timer's. */
const FOLDER = 'day-edits';

/** The file for a key, whose `:` and `/` no file name takes as they are. */
function fileFor(key: string): File {
  return new File(Paths.document, FOLDER, `${encodeURIComponent(key)}.json`);
}

/** The day's edits kept for `key`, or none. */
export async function loadDayEdits(key: string): Promise<WorkoutDayEdits> {
  try {
    const file = fileFor(key);
    return parseDayEdits(file.exists ? await file.text() : null);
  } catch {
    return parseDayEdits(null);
  }
}

/** Keeps `edits` for `key`, or removes its file when there is nothing to keep. */
export function saveDayEdits(key: string, edits: WorkoutDayEdits | null): void {
  try {
    const file = fileFor(key);
    if (edits === null || hasNoDayEdits(edits)) {
      if (file.exists) file.delete();
      return;
    }
    if (!file.exists) file.create({ intermediates: true });
    file.write(JSON.stringify(edits));
  } catch {
    // Fails open, as above.
  }
}
