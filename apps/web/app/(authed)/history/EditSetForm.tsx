'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { convertWeight, displayWeight, formatWeight, roundToDisplay } from '@lifting-logbook/core';
import { loggedTotalLoad } from '@lifting-logbook/view-models';
import type { UpdateLiftRecordRequest, WeightUnit } from '@lifting-logbook/types';
import { ApiClientError } from '@lifting-logbook/api-client';
import { deleteLiftRecord, updateLiftRecord } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { writeFailureMessage } from '@/lib/macrocycleUrl';
import { selectOnFocus } from '@/lib/selectOnFocus';
import type { EnrichedRecord } from './page';
import styles from './history.module.css';

/** Refusals whose own message tells the lifter what happened and what to do (#1995). */
const OWN_MESSAGE_CODES = new Set(['macrocycle-read-only', 'macrocycle-moved']);

/** The API's longest set note (`MAX_NOTES_LENGTH` in apps/api/src/programs/lift-record.limits.ts). */
const MAX_NOTES_LENGTH = 500;

/** The message for a refused save: the API's own words where they tell the lifter what to fix. */
function saveFailureMessage(err: unknown): string {
  if (err instanceof ApiClientError && err.message) {
    // A 400 says what's wrong with the set, such as a weight over the API's ceiling.
    if (err.status === 400) return err.message;
    if (err.code !== undefined && OWN_MESSAGE_CODES.has(err.code)) return err.message;
  }
  return writeFailureMessage(err, 'Saving the set failed. Try again in a moment.');
}

/** The message for a refused delete (#2158), such as a set in imported history. */
function deleteFailureMessage(err: unknown): string {
  if (err instanceof ApiClientError && err.message && err.code !== undefined && OWN_MESSAGE_CODES.has(err.code)) {
    return err.message;
  }
  return writeFailureMessage(err, 'Deleting the set failed. Try again in a moment.');
}

/**
 * The form that corrects a logged set's weight, reps and notes from Lift History (#1995), for a set
 * in a `live` or `legacy` macrocycle. The weight is typed in the lifter's unit and stored in lbs; it
 * is sent only when changed, so a set shown in kg isn't rewritten by a rounded round trip.
 *
 * The weight of a complex round or of a drop or rest-pause set is shown but not editable: a round
 * is one weight for every lift, and a set's stages are weighed against it, so changing it alone
 * would split the round or be refused.
 *
 * Delete removes the set (#2158), once the lifter confirms: a finished workout is read-only in the
 * logger, so this is where a mistaken set in one is removed.
 */
export default function EditSetForm({
  record,
  liftName,
  macrocycleId,
  unit,
  onDone,
  onDeleted,
  onSaving,
}: {
  record: EnrichedRecord;
  liftName: string;
  macrocycleId: string;
  unit: WeightUnit;
  /** Closes the form: `saved` is true after a save, false on Cancel. */
  onDone: (saved: boolean) => void;
  /** The set was deleted (#2158): its row leaves the list. */
  onDeleted: () => void;
  /** Told when a save or delete starts and when it fails, so other rows can't open a form meanwhile. */
  onSaving: (saving: boolean) => void;
}) {
  const router = useRouter();
  const weightLocked = Boolean(record.complex) || (record.stages?.length ?? 0) > 0;
  // A bodyweight lift's set the logger stored as added load is edited as its total, body weight
  // included, as Lift History shows it (#2976); the added load is what's saved.
  const loggedBodyWeight = record.loggedBodyWeight;
  const shownWeight = String(displayWeight(loggedTotalLoad(record), 'lbs', unit));
  const [weight, setWeight] = useState(shownWeight);
  const [reps, setReps] = useState(String(record.reps));
  const [notes, setNotes] = useState(record.notes);
  /** The write in flight, if any: every button waits for it. */
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The field the error is about, marked invalid and given focus. */
  const [invalid, setInvalid] = useState<'weight' | 'reps' | null>(null);
  const weightInput = useRef<HTMLInputElement>(null);
  const repsInput = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const ids = useId();

  useEffect(() => {
    (weightLocked ? repsInput : weightInput).current?.focus();
    // Focus scrolls only the field into view: bring the buttons below it on screen too, which on a
    // phone can sit at the screen's bottom edge (#2158).
    form.current?.scrollIntoView?.({ block: 'nearest' });
  }, [weightLocked]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    const typedWeight = Number(weight);
    const typedReps = Number(reps);
    if (weight.trim() === '' || !Number.isFinite(typedWeight) || typedWeight < 0) {
      setError('Enter a weight of 0 or more.');
      setInvalid('weight');
      weightInput.current?.focus();
      return;
    }
    if (!Number.isInteger(typedReps) || typedReps < 1) {
      setError('Enter reps as a whole number of 1 or more.');
      setInvalid('reps');
      repsInput.current?.focus();
      return;
    }
    const weightChanged = !weightLocked && weight.trim() !== shownWeight;
    const typedLbs = convertWeight(typedWeight, unit, 'lbs');
    // Rounded, so a kg total at exactly the body weight isn't read as a hair under it.
    const addedLbs = loggedBodyWeight === undefined ? typedLbs : roundToDisplay(typedLbs - loggedBodyWeight);
    if (weightChanged && loggedBodyWeight !== undefined && addedLbs < 0) {
      setError(
        `Enter the total weight, at least the ${formatWeight(loggedBodyWeight, 'lbs', unit)} body weight this set was logged with.`,
      );
      setInvalid('weight');
      weightInput.current?.focus();
      return;
    }
    setInvalid(null);
    const changes: UpdateLiftRecordRequest = {
      ...(weightChanged && { weight: addedLbs }),
      reps: typedReps,
      notes,
    };
    setError(null);
    setBusy('save');
    onSaving(true);
    try {
      await updateLiftRecord(record.program, record.id, changes, macrocycleId);
      onDone(true);
      // PRs and % of TM are worked out on the server from every set.
      router.refresh();
    } catch (err) {
      logClientError('updateLiftRecord', err, { program: record.program, id: record.id, from: 'history' });
      setError(saveFailureMessage(err));
      setBusy(null);
      onSaving(false);
    }
  }

  /** Deletes the set once the lifter confirms (#2158); Cancel on the prompt sends nothing. */
  async function handleDelete() {
    // The weight and reps tell apart two sets of one lift on one day.
    const set = `${liftName} set of ${record.date} (${shownWeight} ${unit} × ${record.reps})`;
    if (!window.confirm(`Delete ${set}? This can’t be undone.`)) return;
    setInvalid(null);
    setError(null);
    setBusy('delete');
    onSaving(true);
    try {
      await deleteLiftRecord(record.program, record.id, macrocycleId);
      onDeleted();
      // PRs and % of TM are worked out on the server from every set.
      router.refresh();
    } catch (err) {
      logClientError('deleteLiftRecord', err, { program: record.program, id: record.id, from: 'history' });
      setError(deleteFailureMessage(err));
      setBusy(null);
      onSaving(false);
    }
  }

  return (
    <form
      ref={form}
      className={styles.editSetForm}
      aria-label={`Edit ${liftName} set of ${record.date}`}
      // The form's own messages say what's wrong, in the alert below, rather than the browser's.
      noValidate
      onSubmit={(e) => void handleSubmit(e)}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && busy === null) onDone(false);
      }}
    >
      {/* The error and the body-weight hint sit above the fields, next to the box that gets
          focus: below the buttons a phone showed only the box's red outline (#2976). */}
      {error && (
        <p id={`${ids}-error`} role="alert" className={styles.undoError}>
          {error}
        </p>
      )}
      {loggedBodyWeight !== undefined && (
        <p id={`${ids}-total`} className={styles.editSetHint}>
          {`Includes the ${formatWeight(loggedBodyWeight, 'lbs', unit)} body weight this set was logged with.`}
        </p>
      )}
      <label className={styles.editSetField}>
        <span>{loggedBodyWeight !== undefined ? `Total weight (${unit})` : `Weight (${unit})`}</span>
        <input
          ref={weightInput}
          type="number"
          inputMode="decimal"
          step="any"
          min={0}
          value={weight}
          onFocus={selectOnFocus}
          onChange={(e) => setWeight(e.target.value)}
          readOnly={weightLocked}
          aria-invalid={invalid === 'weight' || undefined}
          aria-describedby={
            [
              loggedBodyWeight !== undefined && `${ids}-total`,
              weightLocked && `${ids}-locked`,
              error && `${ids}-error`,
            ]
              .filter(Boolean)
              .join(' ') || undefined
          }
          required
        />
      </label>
      <label className={styles.editSetField}>
        <span>Reps</span>
        <input
          ref={repsInput}
          type="number"
          inputMode="numeric"
          step={1}
          min={1}
          value={reps}
          onFocus={selectOnFocus}
          onChange={(e) => setReps(e.target.value)}
          aria-invalid={invalid === 'reps' || undefined}
          aria-describedby={error ? `${ids}-error` : undefined}
          required
        />
      </label>
      <label className={`${styles.editSetField} ${styles.editSetNotes}`}>
        <span>Notes</span>
        <input type="text" value={notes} maxLength={MAX_NOTES_LENGTH} onChange={(e) => setNotes(e.target.value)} />
      </label>
      <div className={styles.editSetActions}>
        <button type="submit" className={styles.inlineButton} disabled={busy !== null}>
          {busy === 'save' ? 'Saving…' : 'Save'}
        </button>
        <button type="button" className={styles.inlineButton} onClick={() => onDone(false)} disabled={busy !== null}>
          Cancel
        </button>
        <button
          type="button"
          className={styles.deleteButton}
          onClick={() => void handleDelete()}
          disabled={busy !== null}
          aria-label={`Delete ${liftName} set of ${record.date}`}
        >
          {busy === 'delete' ? 'Deleting…' : 'Delete'}
        </button>
      </div>
      {weightLocked && (
        <p id={`${ids}-locked`} className={styles.editSetHint}>
          {record.complex
            ? 'A complex round has one weight for every lift, so its weight can’t be changed here.'
            : 'This set’s stages are weighed against its weight, so its weight can’t be changed here.'}
        </p>
      )}
    </form>
  );
}
