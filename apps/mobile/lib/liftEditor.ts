import type { ApiClient } from '@lifting-logbook/api-client';
import { complexIdOf, isSameLift } from '@lifting-logbook/core';
import { liftEditorForm, plannedLiftName, toCustomLiftName, type LiftEditorForm } from '@lifting-logbook/view-models';

import { readProgram } from './program';
import { soft } from './macrocycleViews';

/** The web's lift editor under Manage Lifts, on the phone (#3523). */
export interface LiftEditorView extends LiftEditorForm {
  /** The active program, whose own maxes the modifications section edits (#1153). */
  program: string;
  /** The lift as Manage Lifts names it: a custom lift's name, never its id (#1807). */
  name: string;
}

/**
 * Reads what the editor for `lift` in workout `workoutNum` starts from, as the web's edit page
 * does: the active program's workout, every stored metadata row (not the single-lift read, #1017)
 * and the custom lifts. `null` when the lift isn't editable there, which the web shows as not
 * found: a complex, a workout the program doesn't have, or one that doesn't plan the lift. The
 * custom lifts fail soft with a `[lift editor]` warning, and then no other name's link is cleared,
 * as on the web. A failed read of the settings, the workout or the metadata rejects (Retry).
 */
export function liftEditorLoader(workoutNum: number, lift: string): (client: ApiClient) => Promise<LiftEditorView | null> {
  return async (client) => {
    // Deleted ones too: these only name lifts stored by id (#1293).
    const customLiftsRead = soft(
      client.fetchCustomLifts({ includeArchived: true }).then((all) => all.map(toCustomLiftName)),
      null,
      'custom lifts show by their id, and no other name’s link is cleared',
      'lift editor',
    );
    // A workout number the web's page would refuse, from a bad deep link: nothing to read.
    if (!Number.isInteger(workoutNum) || workoutNum < 1) return null;
    const rowsRead = client.fetchAllLiftMetadata();
    // Started alongside the workout. When the lift isn't editable it is never awaited, so a failure
    // then is caught here rather than left as an unhandled rejection; an editable lift's failure
    // still rejects the read below.
    rowsRead.catch(() => undefined);
    const program = await readProgram(client);
    const workout = await client.fetchWorkout(program, workoutNum);
    if (complexIdOf(lift) !== undefined || !workout || !workout.lifts.some((planned) => isSameLift(planned.lift, lift))) {
      return null;
    }
    const [rows, customLifts] = await Promise.all([rowsRead, customLiftsRead]);
    return {
      ...liftEditorForm(rows, customLifts, lift),
      program,
      name: plannedLiftName(workout.lifts, customLifts ?? [])(lift),
    };
  };
}
