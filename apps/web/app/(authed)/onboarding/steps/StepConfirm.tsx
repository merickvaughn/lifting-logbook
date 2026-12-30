'use client';

import styles from '../onboarding.module.css';
import {
  confirmHint,
  confirmRowValue,
  isDumbbell,
  type ComputedMax,
  type DiscoveryMethod,
} from '@lifting-logbook/view-models/onboarding';

type Props = {
  maxes: ComputedMax[];
  method: DiscoveryMethod;
  onConfirm: () => void;
  isPending: boolean;
  macrocycleError?: string | null;
};

export function StepConfirm({ maxes, method, onConfirm, isPending, macrocycleError }: Props) {
  return (
    <>
      <h2 className={styles.stepTitle}>Confirm your training maxes</h2>
      <p className={styles.stepHint}>{confirmHint(method)}</p>
      <div className={styles.maxesGrid}>
        {maxes.map((max) => {
          // For `tm`/`import` the value is already the training max; the other methods show the
          // 1RM with the derived training max beside it.
          const { value, tm } = confirmRowValue(max, method);
          return (
            <div key={max.lift} className={styles.maxRow}>
              <span className={styles.maxRowLabel}>
                {max.lift}
                {/* As the entry row said, a dumbbell lift's weight is one dumbbell's (#1859). */}
                {isDumbbell(max.lift) && <span className={styles.unitLabel}> (one dumbbell)</span>}
              </span>
              <span className={styles.maxRowValue}>
                {value}
                {tm && (
                  <span className={styles.unitLabel} style={{ marginLeft: 'var(--space-2)' }}>
                    {tm}
                  </span>
                )}
              </span>
            </div>
          );
        })}
      </div>

      <div className={styles.detailActions}>
        <button
          type="button"
          className={styles.btnSuccess}
          onClick={onConfirm}
          disabled={isPending}
        >
          {isPending ? 'Starting…' : 'Start My Program'}
        </button>
      </div>
      {macrocycleError && (
        <p className={styles.errorNote} role="alert">{macrocycleError}</p>
      )}
    </>
  );
}
