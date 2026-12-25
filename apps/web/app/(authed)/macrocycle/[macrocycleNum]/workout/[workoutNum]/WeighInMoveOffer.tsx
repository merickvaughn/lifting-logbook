'use client';

import { useState } from 'react';
import type { WeightUnit } from '@lifting-logbook/types';
import { deleteBodyWeight, recordBodyWeight } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { bodyWeightError } from '@/app/(authed)/history/bodyWeightError';
import rowStyles from './SetRows.module.css';
import styles from './WorkoutLogger.module.css';
import type { DraftWorkout } from './workoutDraftStorage';

/** A weigh-in the workout's prompt saved, by its date. */
export type PromptWeighIn = { date: string; weight: number; unit: WeightUnit };

/** Where a workout keeps the weigh-in its prompt saved, so a reload still offers to move it. */
export function promptWeighInKey({ program, macrocycleNum, macrocycleId, workoutNum }: DraftWorkout): string {
  return `prompt-weigh-in:${program}:${macrocycleId ?? macrocycleNum}:${workoutNum}`;
}

/** The weigh-in stored at `key`, or `null` when there is none or it can't be read. */
export function readPromptWeighIn(key: string): PromptWeighIn | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const { date, weight, unit } = parsed as Record<string, unknown>;
    return typeof date === 'string' && typeof weight === 'number' && (unit === 'lbs' || unit === 'kg')
      ? { date, weight, unit }
      : null;
  } catch {
    return null;
  }
}

/** Stores the weigh-in at `key`, or clears it; best effort, as the drafts are. */
export function writePromptWeighIn(key: string, weighIn: PromptWeighIn | null): void {
  try {
    if (weighIn) window.localStorage.setItem(key, JSON.stringify(weighIn));
    else window.localStorage.removeItem(key);
  } catch {
    // Without storage the offer lasts until the page is left, as before.
  }
}

/**
 * Under the Body weight row, when the workout's date moved away from a day whose weigh-in was saved
 * on this visit (#3004): the weigh-in stays on its day unless the lifter moves it. Weigh-ins are one
 * per date (#1627), so moving saves it for the new date and deletes the old day's.
 */
export default function WeighInMoveOffer({
  weighIn,
  to,
  onMoved,
  onKept,
}: {
  weighIn: PromptWeighIn;
  to: string;
  /** Gets what to tell the lifter: the move, or that the old day's weigh-in couldn't be removed. */
  onMoved: (message: string) => void;
  onKept: () => void;
}) {
  const [moving, setMoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { date: from, weight, unit } = weighIn;

  async function move() {
    setMoving(true);
    setError(null);
    try {
      await recordBodyWeight({ date: to, weight, unit });
    } catch (err) {
      logClientError('recordBodyWeight', err, { date: to });
      setError(bodyWeightError(err, `Couldn’t move your weigh-in to ${to}. Try again.`));
      setMoving(false);
      return;
    }
    try {
      await deleteBodyWeight(from);
    } catch (err) {
      // Saved for the new day, so the offer is done; the message says what's left on the old one.
      logClientError('deleteBodyWeight', err, { date: from });
      onMoved(`Moved your weigh-in of ${weight} ${unit} to ${to}, but couldn’t remove it from ${from}. Delete it in Past weigh-ins.`);
      return;
    }
    onMoved(`Moved your weigh-in of ${weight} ${unit} to ${to}.`);
  }

  return (
    <div className={styles.weighInMove}>
      <p className={styles.weighInMoveText}>
        The workout is now on {to}. Your weigh-in of {weight} {unit} is still on {from}.
      </p>
      <div className={styles.weighInMoveActions}>
        <button type="button" className={`${styles.bodyWeightSave} focus-ring`} disabled={moving} onClick={move}>
          {moving ? 'Moving…' : `Move it to ${to}`}
        </button>
        <button type="button" className={`${styles.bodyWeightSave} focus-ring`} disabled={moving} onClick={onKept}>
          Keep it on {from}
        </button>
      </div>
      {error && (
        <p role="alert" className={rowStyles.setError}>
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * After the offer is answered by keeping the weigh-in on its day (Keep, or a weight saved for the
 * new date): says so, with a way to delete it there, as a lifter who didn't weigh in that day
 * wants without going to Past weigh-ins (#3004).
 */
export function WeighInKeptNote({
  weighIn,
  saved,
  onDeleted,
}: {
  weighIn: PromptWeighIn;
  /** The weigh-in saved for the workout's new date, when that is what answered the offer. */
  saved?: PromptWeighIn;
  /** Gets what to tell the lifter. */
  onDeleted: (message: string) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { date, weight, unit } = weighIn;

  async function remove() {
    setDeleting(true);
    setError(null);
    try {
      await deleteBodyWeight(date);
    } catch (err) {
      logClientError('deleteBodyWeight', err, { date });
      setError(bodyWeightError(err, `Couldn’t delete the weigh-in of ${date}. Try again.`));
      setDeleting(false);
      return;
    }
    onDeleted(`Deleted your weigh-in of ${weight} ${unit} on ${date}.`);
  }

  return (
    <div className={styles.weighInMove}>
      <p className={styles.weighInMoveText}>
        {saved
          ? `You now have two weigh-ins: ${weight} ${unit} on ${date} and ${saved.weight} ${saved.unit} on ${saved.date}.`
          : `Your weigh-in of ${weight} ${unit} stays on ${date}.`}
      </p>
      <div className={styles.weighInMoveActions}>
        {confirming ? (
          <>
            <button type="button" className={`${styles.bodyWeightSave} focus-ring`} disabled={deleting} onClick={remove}>
              {deleting ? 'Deleting…' : `Confirm delete: weigh-in of ${date}`}
            </button>
            <button
              type="button"
              className={`${styles.bodyWeightSave} focus-ring`}
              disabled={deleting}
              onClick={() => setConfirming(false)}
            >
              Cancel
            </button>
          </>
        ) : (
          <button
            type="button"
            className={`${styles.bodyWeightSave} focus-ring`}
            // One press asks; the confirm, as on Past weigh-ins, keeps a stray press from losing a real weigh-in.
            onClick={() => setConfirming(true)}
          >
            Delete the {date} weigh-in
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className={rowStyles.setError}>
          {error}
        </p>
      )}
    </div>
  );
}
