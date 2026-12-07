'use client';

import { occurrenceKey, type LiftData } from '@lifting-logbook/view-models';
import { CatalogPicker, ComplexPicker } from './DayEditPickers';
import rowStyles from './SetRows.module.css';
import type { DayPicker } from './useDayLiftChanges';
import type { DraftWorkout } from './workoutDraftStorage';
import styles from './WorkoutLogger.module.css';

/** The parts of `useDayLiftChanges` the pickers read. */
interface DayChangeControls {
  picker: DayPicker | null;
  refreshing: boolean;
  open: (picker: DayPicker) => void;
  close: () => void;
  changed: () => void;
  swapped: (lift: LiftData) => void;
}

/**
 * + Lift and + Complex for the day (#1579), shown on a workout still being logged, and the picker
 * open for them or for a lift's Swap.
 */
export default function DayChanges({
  workout,
  changes,
  isReadOnly,
  liftName,
}: {
  workout: DraftWorkout;
  changes: DayChangeControls;
  isReadOnly: boolean;
  /** What to show a stored `lift` as, which can be an id (#1760). */
  liftName: (lift: string) => string;
}) {
  const { picker, refreshing } = changes;
  const swapping = picker?.kind === 'swap' ? picker.lift : null;
  return (
    <>
      {!isReadOnly && (
        <div className={styles.dayActions} role="group" aria-label="Change today's workout">
          <button
            className={rowStyles.modAdd}
            type="button"
            disabled={refreshing}
            onClick={() => changes.open({ kind: 'lift' })}
          >
            + Lift
          </button>
          <button
            className={rowStyles.modAdd}
            type="button"
            disabled={refreshing}
            onClick={() => changes.open({ kind: 'complex' })}
          >
            + Complex
          </button>
        </div>
      )}
      {refreshing && <p role="status">Updating today&apos;s workout…</p>}
      {swapping && (
        <CatalogPicker
          key={occurrenceKey(swapping)}
          workout={workout}
          replacing={swapping.lift}
          replacingName={liftName(swapping.lift)}
          replacingOccurrence={swapping.occurrence}
          onChanged={() => changes.swapped(swapping)}
          onClose={changes.close}
        />
      )}
      {picker?.kind === 'lift' && (
        <CatalogPicker workout={workout} onChanged={changes.changed} onClose={changes.close} />
      )}
      {picker?.kind === 'complex' && (
        <ComplexPicker workout={workout} onChanged={changes.changed} onClose={changes.close} />
      )}
    </>
  );
}
