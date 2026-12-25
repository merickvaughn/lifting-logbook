'use client';

import { useState } from 'react';
import type { WeightUnit } from '@lifting-logbook/types';
import { deleteBodyWeight, recordBodyWeight } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { bodyWeightError } from '@/app/(authed)/history/bodyWeightError';
import rowStyles from './SetRows.module.css';
import styles from './WorkoutLogger.module.css';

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
  weighIn: { date: string; weight: number; unit: WeightUnit };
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
