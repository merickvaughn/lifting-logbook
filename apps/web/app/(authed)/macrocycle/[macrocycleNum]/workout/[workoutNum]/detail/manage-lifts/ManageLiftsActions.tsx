'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { complexIdOf, liftOccurrenceKey } from '@lifting-logbook/core';
import { upsertLiftOverride } from '@/lib/client-api';
import { NO_CUSTOM_LIFTS, plannedLiftName, type CustomLiftName } from '@/lib/liftNames';
import { logClientError } from '@/lib/log-client-error';
import { followMovedMacrocycle, withMacrocycleId, writeFailureMessage } from '@/lib/macrocycleUrl';
import { liftDisplayName } from '@lifting-logbook/view-models';
import type { BarbellComplexResponse, WorkoutLiftResponse } from '@lifting-logbook/types';
import styles from './ManageLiftsActions.module.css';

interface Props {
  program: string;
  macrocycleNum: number;
  /** The macrocycle's stable id, sent with the write (#1198). */
  macrocycleId?: string | undefined;
  workoutNum: number;
  lifts: WorkoutLiftResponse[];
  /** The lifter's complexes, which name a complex slot (#1495). */
  complexes?: readonly Pick<BarbellComplexResponse, 'id' | 'name'>[];
  /** The lifter's custom lifts, which name a lift stored under a custom lift's id (#1807). */
  customLifts?: readonly CustomLiftName[];
}

export default function ManageLiftsActions({
  program,
  macrocycleNum,
  macrocycleId,
  workoutNum,
  lifts,
  complexes = [],
  customLifts = NO_CUSTOM_LIFTS,
}: Props) {
  const router = useRouter();
  // A row can store a custom lift's id or a catalog id (#1807); the row's writes and links keep
  // the stored `lift`.
  const liftName = plannedLiftName(lifts, customLifts);
  const nameOf = (lift: string) =>
    complexIdOf(lift) === undefined ? liftName(lift) : liftDisplayName(lift, complexes);
  // The row being removed, by its occurrence key: a day can plan one lift twice (#1027).
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleRemove(lift: string, occurrence: number | undefined, rowKey: string) {
    setPending(rowKey);
    setError(null);
    try {
      // The row's occurrence, so a lift the day lists twice loses only this one (#1637).
      await upsertLiftOverride(
        program,
        macrocycleNum,
        workoutNum,
        { action: 'remove', lift, ...(occurrence ? { occurrence } : {}) },
        macrocycleId,
      );
      router.refresh();
    } catch (err) {
      logClientError('upsertLiftOverride', err, { action: 'remove', program, macrocycleNum, workoutNum, lift, occurrence });
      if (followMovedMacrocycle(err)) return;
      setError(writeFailureMessage(err, `Failed to remove ${nameOf(lift)}. Please try again.`));
    } finally {
      setPending(null);
    }
  }

  const replaceUrl = (lift: string, occurrence: number | undefined) =>
    withMacrocycleId(
      `/macrocycle/${macrocycleNum}/workout/${workoutNum}/detail/manage-lifts/pick?action=replace&replacing=${encodeURIComponent(lift)}${occurrence ? `&occurrence=${occurrence}` : ''}`,
      macrocycleId,
    );

  const editUrl = (lift: string) =>
    `/macrocycle/${macrocycleNum}/workout/${workoutNum}/detail/manage-lifts/edit/${encodeURIComponent(lift)}`;

  if (lifts.length === 0) {
    return <p className={styles.empty}>No lifts planned for this workout.</p>;
  }

  return (
    <>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      <p className={styles.hint}>
        Remove takes a lift out of this workout only. To bring it back, add it again with Add Lift.
      </p>
      <ul className={styles.liftList}>
        {lifts.map(({ lift, planned, occurrence }, index) => {
          const rowKey = liftOccurrenceKey(lift, occurrence);
          // A lift planned twice gets its place in the buttons' names, so each row's Replace and
          // Remove name a different thing (#1868).
          const count = lifts.filter((l) => l.lift === lift).length;
          const place = lifts.slice(0, index + 1).filter((l) => l.lift === lift).length;
          const rowName = count > 1 ? `${nameOf(lift)} (${place} of ${count})` : nameOf(lift);
          return (
            <li key={rowKey} className={styles.liftItem}>
              <span className={styles.liftName}>
                {nameOf(lift)}
                {planned && <span className={styles.plannedBadge}>planned</span>}
              </span>
              <span className={styles.actions}>
                {/* A complex has no lift metadata to edit; its lifts are edited in Settings. */}
                {complexIdOf(lift) === undefined && (
                  <Link href={editUrl(lift)} className={styles.btnSecondary} aria-label={`Edit ${nameOf(lift)}`}>
                    Edit
                  </Link>
                )}
                <Link
                  href={replaceUrl(lift, occurrence)}
                  className={styles.btnSecondary}
                  aria-label={`Replace ${rowName}`}
                >
                  Replace
                </Link>
                <button
                  type="button"
                  className={styles.btnDanger}
                  disabled={pending !== null}
                  aria-label={`Remove ${rowName} from this workout`}
                  aria-busy={pending === rowKey}
                  onClick={() => void handleRemove(lift, occurrence, rowKey)}
                >
                  {pending === rowKey ? '…' : 'Remove'}
                </button>
              </span>
            </li>
          );
        })}
      </ul>
    </>
  );
}
