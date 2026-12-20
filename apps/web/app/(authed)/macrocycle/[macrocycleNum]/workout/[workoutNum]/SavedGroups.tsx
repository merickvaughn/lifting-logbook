'use client';

import { useEffect, useRef, useState } from 'react';
import { complexLift } from '@lifting-logbook/core';
import type { BarbellComplexResponse, SavedGroupResponse } from '@lifting-logbook/types';
import { pickSavedGroup, type DayLiftChoice, type GroupChoice } from '@lifting-logbook/view-models';
import type { CustomLiftOption } from '@/app/(authed)/settings/groups/LiftSelect';
import { fetchBarbellComplexes, fetchSavedGroups, upsertLiftOverride } from '@/lib/client-api';
import { sendWithIdempotencyKey } from '@/lib/idempotencyKeys';
import { logClientError } from '@/lib/log-client-error';
import { followMovedMacrocycle, writeFailureMessage } from '@/lib/macrocycleUrl';
import { useOnOpenRead } from './DayEditPickers';
import { alreadyGrouped, type GroupMade, type UnplannedWorkout, type WorkoutRef } from './groupMade';
import rowStyles from './SetRows.module.css';
import styles from './WorkoutLogger.module.css';

/** The lifter's saved complexes and saved supersets and circuits, and **New group** (#1744). */
export default function SavedGroups({
  workout,
  lifts,
  customLifts,
  onChanged,
  onNew,
  unplanned,
}: {
  unplanned?: UnplannedWorkout | undefined;
  workout: WorkoutRef;
  lifts: readonly DayLiftChoice[];
  customLifts: readonly CustomLiftOption[];
  onChanged: (made?: GroupMade) => void;
  /** Opens **New group** with `initial` chosen, and `notice` saying what wasn't. */
  onNew: (initial: GroupChoice, notice?: string) => void;
}) {
  // The lifter's complexes and saved groups belong to no program. The program is passed only to
  // log a failed read.
  const complexes = useOnOpenRead(() => fetchBarbellComplexes(), 'fetchBarbellComplexes', workout.program);
  const saved = useOnOpenRead(() => fetchSavedGroups(), 'fetchSavedGroups', workout.program);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  useEffect(() => newButton.current?.focus(), []);

  async function addComplex(complex: BarbellComplexResponse) {
    if (unplanned) return unplanned.onAddComplex(complex);
    const lift = complexLift(complex.id);
    setPending(complex.id);
    setError(null);
    try {
      const { program, macrocycleNum, workoutNum, macrocycleId } = workout;
      const body = { action: 'add' as const, lift };
      // Adding the same complex again after a failed save retries that save (#1662). The
      // macrocycle's id stands for it where the page has one, so the retry matches after a renumber.
      await sendWithIdempotencyKey([program, macrocycleId ?? macrocycleNum, workoutNum, body], (key) =>
        upsertLiftOverride(program, macrocycleNum, workoutNum, body, macrocycleId, key),
      );
      onChanged({ message: `Added ${complex.name} as a complex.`, focus: { kind: 'complex', name: complex.name } });
    } catch (err) {
      logClientError('upsertLiftOverride', err, {
        action: 'add',
        program: workout.program,
        macrocycleNum: workout.macrocycleNum,
        workoutNum: workout.workoutNum,
        lift,
      });
      if (!followMovedMacrocycle(err)) setError(writeFailureMessage(err, `Failed to add ${complex.name}. Try again.`));
      setPending(null);
    }
  }

  /** A saved superset or circuit: its lifts the day has are chosen, and the rest added for the day. */
  function pickSaved(group: SavedGroupResponse) {
    const { choice, refused } = pickSavedGroup(group.lifts, lifts, customLifts);
    const notice = refused.map((r) => alreadyGrouped(r.lift.name, r.groupedIn)).join(' ');
    onNew(choice, notice || undefined);
  }

  return (
    <>
      <button
        ref={newButton}
        className={rowStyles.modAdd}
        type="button"
        disabled={pending !== null}
        onClick={() => onNew({ chosen: [], extras: [] })}
      >
        New group
      </button>
      {error && (
        <p className={rowStyles.setError} role="alert">
          {error}
        </p>
      )}
      <h4 className={styles.dayPickerTitle}>Saved complexes</h4>
      {complexes === undefined && <p role="status">Loading complexes…</p>}
      {complexes === null && <p className={rowStyles.setError}>Your complexes didn&apos;t load. Try again.</p>}
      {complexes?.length === 0 && <p>You have no complexes yet. Add one in Settings → Complexes & Groups.</p>}
      {complexes && complexes.length > 0 && (
        <ul className={styles.dayPickerList} aria-label="Saved complexes">
          {complexes.map((c) => (
            <li key={c.id}>
              <button
                className={styles.dayPickerItem}
                type="button"
                disabled={pending !== null}
                onClick={() => void addComplex(c)}
              >
                {c.name}
                {pending === c.id && ' …'}
              </button>
            </li>
          ))}
        </ul>
      )}
      <h4 className={styles.dayPickerTitle}>Saved supersets and circuits</h4>
      {saved === undefined && <p role="status">Loading supersets and circuits…</p>}
      {saved === null && <p className={rowStyles.setError}>Your supersets and circuits didn&apos;t load. Try again.</p>}
      {saved?.length === 0 && <p>You have no supersets or circuits saved. Save one in Settings → Complexes & Groups.</p>}
      {saved && saved.length > 0 && (
        <ul className={styles.dayPickerList} aria-label="Saved supersets and circuits">
          {saved.map((g) => (
            <li key={g.id}>
              <button
                className={styles.dayPickerItem}
                type="button"
                disabled={pending !== null}
                onClick={() => pickSaved(g)}
              >
                {g.name}: {g.lifts.map((l) => l.name).join(', ')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
