'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { convertWeight, displayWeight } from '@lifting-logbook/core';
import type { UpdateLiftRecordRequest, WeightUnit } from '@lifting-logbook/types';
import { ApiClientError } from '@lifting-logbook/api-client';
import { updateLiftRecord } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { writeFailureMessage } from '@/lib/macrocycleUrl';
import type { EnrichedRecord } from './page';
import styles from './history.module.css';

/** Refusals whose own message tells the lifter what happened and what to do (#1995). */
const OWN_MESSAGE_CODES = new Set(['macrocycle-read-only', 'macrocycle-moved']);

/**
 * The form that corrects a logged set's weight, reps and notes from Lift History (#1995), for a set
 * in a `live` or `legacy` macrocycle. The weight is typed in the lifter's unit and stored in lbs; it
 * is sent only when changed, so a set shown in kg isn't rewritten by a rounded round trip.
 */
export default function EditSetForm({
  record,
  liftName,
  macrocycleId,
  unit,
  onDone,
}: {
  record: EnrichedRecord;
  liftName: string;
  macrocycleId: string;
  unit: WeightUnit;
  /** Closes the form, on Cancel or after a save. */
  onDone: () => void;
}) {
  const router = useRouter();
  const shownWeight = String(displayWeight(record.weight, 'lbs', unit));
  const [weight, setWeight] = useState(shownWeight);
  const [reps, setReps] = useState(String(record.reps));
  const [notes, setNotes] = useState(record.notes);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const weightInput = useRef<HTMLInputElement>(null);
  const ids = useId();

  useEffect(() => {
    weightInput.current?.focus();
  }, []);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    const typedWeight = Number(weight);
    const typedReps = Number(reps);
    if (weight.trim() === '' || !Number.isFinite(typedWeight) || typedWeight < 0) {
      setError('Enter a weight of 0 or more.');
      return;
    }
    if (!Number.isInteger(typedReps) || typedReps < 1) {
      setError('Enter reps as a whole number of 1 or more.');
      return;
    }
    const changes: UpdateLiftRecordRequest = {
      ...(weight.trim() !== shownWeight && { weight: convertWeight(typedWeight, unit, 'lbs') }),
      reps: typedReps,
      notes,
    };
    setError(null);
    setBusy(true);
    try {
      await updateLiftRecord(record.program, record.id, changes, macrocycleId);
      onDone();
      // PRs and % of TM are worked out on the server from every set.
      router.refresh();
    } catch (err) {
      logClientError('updateLiftRecord', err, { program: record.program, id: record.id, from: 'history' });
      setError(
        err instanceof ApiClientError && err.code !== undefined && OWN_MESSAGE_CODES.has(err.code) && err.message
          ? err.message
          : writeFailureMessage(err, 'Saving the set failed. Try again in a moment.'),
      );
      setBusy(false);
    }
  }

  return (
    <form
      className={styles.editSetForm}
      aria-label={`Edit ${liftName} set of ${record.date}`}
      // The form's own messages say what's wrong, in the alert below, rather than the browser's.
      noValidate
      onSubmit={(e) => void handleSubmit(e)}
    >
      <label className={styles.editSetField}>
        <span>Weight ({unit})</span>
        <input
          ref={weightInput}
          type="number"
          inputMode="decimal"
          step="any"
          min={0}
          value={weight}
          onChange={(e) => setWeight(e.target.value)}
          aria-describedby={error ? `${ids}-error` : undefined}
          required
        />
      </label>
      <label className={styles.editSetField}>
        <span>Reps</span>
        <input
          type="number"
          inputMode="numeric"
          step={1}
          min={1}
          value={reps}
          onChange={(e) => setReps(e.target.value)}
          aria-describedby={error ? `${ids}-error` : undefined}
          required
        />
      </label>
      <label className={`${styles.editSetField} ${styles.editSetNotes}`}>
        <span>Notes</span>
        <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      <div className={styles.editSetActions}>
        <button type="submit" className={styles.inlineButton} disabled={busy}>
          {busy ? 'Saving…' : 'Save'}
        </button>
        <button type="button" className={styles.inlineButton} onClick={onDone} disabled={busy}>
          Cancel
        </button>
      </div>
      {error && (
        <p id={`${ids}-error`} role="alert" className={styles.undoError}>
          {error}
        </p>
      )}
    </form>
  );
}
