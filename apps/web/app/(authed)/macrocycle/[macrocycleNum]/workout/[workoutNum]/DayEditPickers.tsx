'use client';

import { useEffect, useRef, useState } from 'react';
import { fetchEquipment, fetchLiftCatalog } from '@/lib/client-api';
import { EQUIPMENT_TIMEOUT_MS } from '@/lib/equipment-timeout';
import { logClientError } from '@/lib/log-client-error';
import { withTimeout } from '@/lib/with-timeout';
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
export function useOnOpenRead<T>(read: () => Promise<T>, op: string, program: string): T | null | undefined {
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
  // Orders the list by what the lifter can do (#2289). A failed or slow read lists every lift as it
  // comes, after at most the server pages' wait.
  // fallback-covered-by: apps/web/app/(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/WorkoutLogger.dayEdits.test.tsx
  const equipment = useOnOpenRead(
    () => {
      // Logged here, since the timeout below turns a failure into its fallback without a trace.
      const read = fetchEquipment().catch((err: unknown) => {
        logClientError('fetchEquipment', err, { program: workout.program });
        return { equipment: null };
      });
      return withTimeout(read, EQUIPMENT_TIMEOUT_MS, { equipment: null }, () =>
        console.warn('[CatalogPicker] equipment read slow, listing every lift'),
      );
    },
    'fetchEquipment',
    workout.program,
  );
  const title = replacing ? `Swap ${replacingName}` : 'Add a lift';
  return (
    <section className={styles.dayPicker} aria-label={title}>
      <header className={styles.dayPickerHeader}>
        <h3 className={styles.dayPickerTitle}>{title}</h3>
        <button className={rowStyles.cancelBtn} type="button" onClick={onClose}>
          Cancel
        </button>
      </header>
      {catalog !== null && (catalog === undefined || equipment === undefined) && <p role="status">Loading lifts…</p>}
      {catalog === null && <p className={rowStyles.setError}>The lift list didn&apos;t load. Try again.</p>}
      {catalog && equipment !== undefined && (
        <LiftPicker
          program={workout.program}
          macrocycleNum={workout.macrocycleNum}
          macrocycleId={workout.macrocycleId}
          workoutNum={workout.workoutNum}
          action={replacing ? 'replace' : 'add'}
          replacing={replacing}
          replacingOccurrence={replacingOccurrence}
          catalog={catalog}
          owned={equipment?.equipment ?? undefined}
          onSaved={onChanged}
        />
      )}
    </section>
  );
}
