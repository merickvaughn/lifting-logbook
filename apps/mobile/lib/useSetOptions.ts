import type { ApiClient } from '@lifting-logbook/api-client';
import type { LiftModificationResponse } from '@lifting-logbook/types';
import {
  activeModifications,
  amountsToSend,
  editChoices,
  editedModifications,
  initialStageEntries,
  modificationIds,
  occurrenceKey,
  ownMaxFor,
  ownMaxNote,
  ownModification,
  replanLift,
  startingAmount,
  startingModifications,
  toggleModification,
  withModificationAdded,
  type EditChoice,
  type LiftData,
  type LoggedSet,
  type StageEntries,
  type WorkingSetData,
} from '@lifting-logbook/view-models/logger';
import { useCallback, useState } from 'react';

import type { CurrentWorkoutView, LoggableLift } from '../workout';
import type { EditOptions, SetOptions } from './useSetLogger';

/** What a lift's card offers besides its sets (#3107): its modification toggles, as the web's. */
export interface LiftOptions {
  /** The lift's modifications, with any added here; `null` when their read failed. */
  listed: LiftModificationResponse[] | null;
  /** The ids on for the lift's next set. */
  active: string[];
  /** The amount field's text by id, for each listed modification that takes one (#2157). */
  amounts: Record<string, string>;
  /** The lift as it plans now: from an own-max toggle's max when one is on (#1153). */
  planned: LiftData;
  /** Which max the lift planned from while an own-max toggle is on, or null. */
  note: string | null;
  toggle: (id: string) => void;
  setAmount: (id: string, value: string) => void;
  /** Adds a modification of the lift and turns it on; resolves with why it wasn't, or null. */
  add: (name: string) => Promise<string | null>;
  /** What the lift's next set logs besides its weight, reps and stages. */
  setOptions: () => Pick<SetOptions, 'modifications' | 'modificationAmounts'>;
}

/**
 * The phone's modification toggles and drop or rest-pause stages (#3107), held while the Workout
 * screen is open, as the web logger holds them (`useLiftModifications`, `StageRows`), with the rules
 * from `packages/view-models`. Toggles are kept by lift occurrence; stage rows by set key, and an
 * edit's stages and modifications by the record's id. Unlike the web's, nothing is kept on the
 * device: a toggle starts again from the lift's last logged set, then the slot's start-on list.
 * {@link reset} clears it all for another workout.
 */
export function useSetOptions(client: ApiClient) {
  const [toggled, setToggled] = useState<Record<string, string[]>>({});
  const [typed, setTyped] = useState<Record<string, Record<string, string>>>({});
  const [added, setAdded] = useState<Record<string, LiftModificationResponse[]>>({});
  const [stageDrafts, setStageDrafts] = useState<Record<string, StageEntries>>({});
  const [editStages, setEditStages] = useState<Record<string, StageEntries>>({});
  const [editMods, setEditMods] = useState<Record<string, string[]>>({});

  const reset = useCallback(() => {
    setToggled({});
    setTyped({});
    setAdded({});
    setStageDrafts({});
    setEditStages({});
    setEditMods({});
  }, []);

  /** The lift's modifications as its card offers them, and what turning them on plans. */
  function forLift(workout: CurrentWorkoutView, lift: LoggableLift, data: LiftData, loggedSets: ReadonlyMap<string, LoggedSet>): LiftOptions {
    const read = workout.modifications;
    const listed =
      read === null ? null : (added[lift.lift] ?? []).reduce((list, m) => withModificationAdded(list, m), read[lift.lift] ?? []);
    const occ = occurrenceKey(data);
    const active = activeModifications(listed, toggled[occ] ?? startingModifications(data, null, loggedSets));
    const amounts: Record<string, string> = {};
    for (const m of listed ?? []) if (m.takesAmount) amounts[m.id] = typed[occ]?.[m.id] ?? startingAmount(data, m, loggedSets);
    const ownMax = ownMaxFor(listed, active, workout.ownMaxes, true);
    return {
      listed,
      active,
      amounts,
      planned: ownMax === undefined ? data : replanLift(data, ownMax),
      note: ownMaxNote(data, ownModification(listed, active), workout.ownMaxes, lift.name),
      toggle: (id) => setToggled((t) => ({ ...t, [occ]: toggleModification(active, id, listed ?? []) })),
      setAmount: (id, value) => setTyped((t) => ({ ...t, [occ]: { ...amounts, ...t[occ], [id]: value } })),
      add: async (name) => {
        try {
          const result = await client.createLiftModification({ lift: lift.lift, name });
          if (!result.ok) return result.conflictMessage;
          const modification = result.data;
          setAdded((a) => ({ ...a, [lift.lift]: [...(a[lift.lift] ?? []), modification] }));
          // Turned on for this occurrence, as the web's + Modification does.
          setToggled((t) => ({
            ...t,
            [occ]: toggleModification(
              active.filter((id) => id !== modification.id),
              modification.id,
              [...(listed ?? []), modification],
            ),
          }));
          return null;
        } catch {
          return 'Couldn’t add the modification. Check your connection and try again.';
        }
      },
      setOptions: () => ({ modifications: active, modificationAmounts: amountsToSend(listed, active, amounts) }),
    };
  }

  /**
   * A set's stage rows still to log: as typed, else the plan's (`stagePlan`), with `toInput` turning
   * a planned stage's total load into what the weight field takes.
   */
  const stagesOf = (key: string, stagePlan: WorkingSetData['stagePlan'], toInput: (totalLoad: number) => number): StageEntries =>
    stageDrafts[key] ?? initialStageEntries(undefined, stagePlan, toInput);
  const setStages = useCallback((key: string, entries: StageEntries) => setStageDrafts((d) => ({ ...d, [key]: entries })), []);
  /** Once a set is logged its rows go, so one removed and logged again starts from the plan. */
  const logged = useCallback((key: string) => setStageDrafts(({ [key]: _logged, ...rest }) => rest), []);

  /** Opens a logged set's stages and modifications to change, as logged. */
  const openEdit = useCallback((record: LoggedSet) => {
    setEditStages((e) => ({ ...e, [record.id]: initialStageEntries(record, undefined, (w) => w) }));
    setEditMods((e) => ({ ...e, [record.id]: modificationIds(record) }));
  }, []);
  const closeEdit = useCallback((record: LoggedSet) => {
    setEditStages(({ [record.id]: _closed, ...rest }) => rest);
    setEditMods(({ [record.id]: _closed, ...rest }) => rest);
  }, []);

  /** An open edit's stages, its toggles and what they are on, and what its save sends. */
  function editOf(record: LoggedSet, listed: LiftModificationResponse[] | null) {
    const choices: EditChoice[] = editChoices(listed, record);
    const chosen = editMods[record.id] ?? modificationIds(record);
    const stages = editStages[record.id] ?? initialStageEntries(record, undefined, (w) => w);
    return {
      stages,
      setStages: (entries: StageEntries) => setEditStages((e) => ({ ...e, [record.id]: entries })),
      choices,
      chosen,
      toggle: (id: string) => setEditMods((e) => ({ ...e, [record.id]: toggleModification(chosen, id, listed ?? []) })),
      options: (): EditOptions => {
        const { changed, sent } = editedModifications(listed, chosen, choices, record);
        return { ...(changed && { modifications: sent }), stages };
      },
    };
  }

  return { reset, forLift, stagesOf, setStages, logged, openEdit, closeEdit, editOf };
}
