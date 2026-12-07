'use client';

import { useEffect, useRef, useState } from 'react';
import { complexLift } from '@lifting-logbook/core';
import type { BarbellComplexResponse } from '@lifting-logbook/types';
import { fetchBarbellComplexes, fetchLiftCatalog, upsertLiftOverride } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { sendWithIdempotencyKey } from '@/lib/idempotencyKeys';
import { followMovedMacrocycle, writeFailureMessage } from '@/lib/macrocycleUrl';
import LiftPicker from './detail/manage-lifts/pick/LiftPicker';
import rowStyles from './SetRows.module.css';
import styles from './WorkoutLogger.module.css';

interface WorkoutRef {
  program: string;
  macrocycleNum: number;
  macrocycleId: string | undefined;
  workoutNum: number;
}

/**
 * A list read once, when its picker opens and mounts: `undefined` while it loads, `null` if it
 * failed. A failure is logged as `op`.
 */
function useOnOpenRead<T>(read: () => Promise<T>, op: string, program: string): T | null | undefined {
  const [value, setValue] = useState<T | null | undefined>(undefined);
  // The read the picker opened with: a later render's function is the same read.
  const opened = useRef({ read, op, program });
  useEffect(() => {
    let cancelled = false;
    const { read: readOnOpen, op: opOnOpen, program: programOnOpen } = opened.current;
    readOnOpen().then(
      (v) => {
        if (!cancelled) setValue(v);
      },
      (err: unknown) => {
        logClientError(opOnOpen, err, { program: programOnOpen });
        if (!cancelled) setValue(null);
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);
  return value;
}

/**
 * Swap a lift, or add one, for this workout only (#1579): Manage Lifts' picker, in the logger.
 * Once the day's override is written, `onChanged` refreshes the page with it.
 */
export function CatalogPicker({
  workout,
  replacing,
  replacingName = replacing,
  replacingOccurrence,
  onChanged,
  onClose,
}: {
  workout: WorkoutRef;
  /** The lift being swapped, as stored; absent to add one. */
  replacing?: string;
  /** What to show the swapped lift as, when `replacing` is an id (#1760). */
  replacingName?: string;
  /** Which occurrence of `replacing` is swapped, where the day lists it twice (#1637). */
  replacingOccurrence?: number | undefined;
  onChanged: () => void;
  onClose: () => void;
}) {
  const catalog = useOnOpenRead(() => fetchLiftCatalog(workout.program), 'fetchLiftCatalog', workout.program);
  const title = replacing ? `Swap ${replacingName}` : 'Add a lift';
  return (
    <section className={styles.dayPicker} aria-label={title}>
      <header className={styles.dayPickerHeader}>
        <h3 className={styles.dayPickerTitle}>{title}</h3>
        <button className={rowStyles.cancelBtn} type="button" onClick={onClose}>
          Cancel
        </button>
      </header>
      {catalog === undefined && <p role="status">Loading lifts…</p>}
      {catalog === null && <p className={rowStyles.setError}>The lift list didn&apos;t load. Try again.</p>}
      {catalog && (
        <LiftPicker
          program={workout.program}
          macrocycleNum={workout.macrocycleNum}
          macrocycleId={workout.macrocycleId}
          workoutNum={workout.workoutNum}
          action={replacing ? 'replace' : 'add'}
          replacing={replacing}
          replacingOccurrence={replacingOccurrence}
          catalog={catalog}
          onSaved={onChanged}
        />
      )}
    </section>
  );
}

/**
 * Add one of the lifter's complexes for this workout only (#1579), logged on its complex card.
 * Once the day's override is written, `onChanged` refreshes the page with it.
 */
export function ComplexPicker({
  workout,
  onChanged,
  onClose,
}: {
  workout: WorkoutRef;
  onChanged: () => void;
  onClose: () => void;
}) {
  // The lifter's complexes belong to no program. The program is passed only to log a failed read.
  const complexes = useOnOpenRead(() => fetchBarbellComplexes(), 'fetchBarbellComplexes', workout.program);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleAdd(complex: BarbellComplexResponse) {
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
      onChanged();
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

  return (
    <section className={styles.dayPicker} aria-label="Add a complex">
      <header className={styles.dayPickerHeader}>
        <h3 className={styles.dayPickerTitle}>Add a complex</h3>
        <button className={rowStyles.cancelBtn} type="button" onClick={onClose}>
          Cancel
        </button>
      </header>
      {complexes === undefined && <p role="status">Loading complexes…</p>}
      {complexes === null && <p className={rowStyles.setError}>Your complexes didn&apos;t load. Try again.</p>}
      {complexes?.length === 0 && <p>You have no complexes yet. Add one in Settings → Complexes.</p>}
      {error && (
        <p className={rowStyles.setError} role="alert">
          {error}
        </p>
      )}
      {complexes && complexes.length > 0 && (
        <ul className={styles.dayPickerList}>
          {complexes.map((c) => (
            <li key={c.id}>
              <button
                className={styles.dayPickerItem}
                type="button"
                disabled={pending !== null}
                onClick={() => void handleAdd(c)}
              >
                {c.name}
                {pending === c.id && ' …'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
