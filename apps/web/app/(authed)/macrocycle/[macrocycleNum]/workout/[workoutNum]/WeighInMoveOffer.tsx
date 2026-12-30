'use client';

import { useState } from 'react';
import type { WeightUnit } from '@lifting-logbook/types';
import { bodyWeightError } from '@lifting-logbook/view-models/measurements';
import { deleteBodyWeight, fetchBodyWeights, recordBodyWeight } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import rowStyles from './SetRows.module.css';
import styles from './WorkoutLogger.module.css';
import { ISO_DATE } from './useWorkoutDate';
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
    return typeof date === 'string' && ISO_DATE.test(date) && typeof weight === 'number' && (unit === 'lbs' || unit === 'kg')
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

/** The server's weigh-in for `date`, if it has one. */
async function weighInOn(date: string): Promise<PromptWeighIn | undefined> {
  const rows = await fetchBodyWeights({ from: date, to: date });
  return rows.find((row) => row.date === date);
}

/**
 * Whether the server still has `weighIn` as it was saved: one edited or deleted since, in Past
 * weigh-ins or on another device, isn't offered for moving. `null` when it couldn't be checked.
 */
export async function stillRecorded(weighIn: PromptWeighIn): Promise<boolean | null> {
  try {
    const current = await weighInOn(weighIn.date);
    return current !== undefined && current.weight === weighIn.weight && current.unit === weighIn.unit;
  } catch (err) {
    logClientError('fetchBodyWeights', err, { date: weighIn.date });
    return null;
  }
}

export type MoveOutcome =
  /** Moved; the message says so, or that the old day's couldn't be removed. */
  | { kind: 'moved'; message: string }
  /** The new date has a weigh-in of its own, which a move would replace, so nothing was written. */
  | { kind: 'occupied'; existing: PromptWeighIn }
  /** The workout's own move to the new date failed, which its date row says; nothing was written. */
  | { kind: 'not-rescheduled' }
  /** The old day's weigh-in was edited or deleted since it was saved, so nothing was written. */
  | { kind: 'changed'; current: PromptWeighIn | null }
  | { kind: 'failed'; message: string };

/**
 * Moves `weighIn` to `to` (#3004). Weigh-ins are one per date (#1627), so it is saved for the new
 * date and then the old day's is deleted, and never over a weigh-in the new date already has. The
 * workout's own move goes first (`settleDate`), so a weigh-in never follows a workout that didn't move.
 */
export async function moveWeighIn(
  weighIn: PromptWeighIn,
  to: string,
  settleDate: () => Promise<boolean>,
): Promise<MoveOutcome> {
  const { date: from, weight, unit } = weighIn;
  if (!(await settleDate())) return { kind: 'not-rescheduled' };
  try {
    // Both days in one read: the old day's as the server has it now (it may have been edited or
    // deleted elsewhere since), and any the new date has.
    const [first, last] = from < to ? [from, to] : [to, from];
    const rows = await fetchBodyWeights({ from: first, to: last });
    const current = rows.find((row) => row.date === from);
    if (!current) return { kind: 'changed', current: null };
    if (current.weight !== weight || current.unit !== unit) return { kind: 'changed', current };
    const existing = rows.find((row) => row.date === to);
    if (existing) return { kind: 'occupied', existing };
    await recordBodyWeight({ date: to, weight, unit });
  } catch (err) {
    logClientError('recordBodyWeight', err, { date: to });
    return { kind: 'failed', message: bodyWeightError(err, `Couldn’t move your weigh-in to ${to}. Try again.`) };
  }
  try {
    await deleteBodyWeight(from);
  } catch (err) {
    // Saved for the new day, so the offer is done; the message says what's left on the old one.
    logClientError('deleteBodyWeight', err, { date: from });
    return {
      kind: 'moved',
      message: `Moved your weigh-in of ${weight} ${unit} to ${to}, but couldn’t remove it from ${from}. Delete it in Past weigh-ins.`,
    };
  }
  return { kind: 'moved', message: `Moved your weigh-in of ${weight} ${unit} to ${to}.` };
}

/**
 * Before the Body weight field, when the workout's date moved away from the day of the weigh-in its
 * prompt saved (#3004): the weigh-in stays on its day unless the lifter moves it. The move itself
 * is the logger's (`moveLeftBehind`, through `moveWeighIn`), which holds it while it runs.
 */
export default function WeighInMoveOffer({
  weighIn,
  to,
  moving,
  error,
  onMove,
  onKept,
}: {
  weighIn: PromptWeighIn;
  to: string;
  moving: boolean;
  /** Why the last move failed, if it did. */
  error: string | null;
  onMove: () => void;
  onKept: () => void;
}) {
  const { date: from, weight, unit } = weighIn;
  return (
    <div className={styles.weighInMove}>
      <p className={styles.weighInMoveText}>
        The workout is now on {to}. Your weigh-in of {weight} {unit} is still on {from}.
      </p>
      <div className={styles.weighInMoveActions}>
        <button type="button" className={`${styles.bodyWeightSave} focus-ring`} disabled={moving} onClick={onMove}>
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
 * After the offer is answered by keeping the weigh-in on its day (Keep, a weight saved for the new
 * date, or a new date that already had one): says so, with a way to delete it there, as a lifter
 * who didn't weigh in that day wants without going to Past weigh-ins (#3004).
 */
export function WeighInKeptNote({
  weighIn,
  saved,
  onDeleted,
}: {
  weighIn: PromptWeighIn;
  /** The weigh-in the workout's new date holds, when that is what answered the offer. */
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
