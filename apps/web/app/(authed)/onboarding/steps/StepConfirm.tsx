'use client';

import styles from '../onboarding.module.css';
import { valuesAreTrainingMax, type DiscoveryMethod } from '../lib';
import { isDumbbell } from './StepLifts';

type Max = { lift: string; oneRm: number | null; trainingMax: number };

type Props = {
  maxes: Max[];
  method: DiscoveryMethod;
  onConfirm: () => void;
  isPending: boolean;
  macrocycleError?: string | null;
};

export function StepConfirm({ maxes, method, onConfirm, isPending, macrocycleError }: Props) {
  // For `tm`/`import` the value is already the training max, so there is no 1RM
  // to show and no 90% derivation; the other methods display the 1RM with the
  // derived training max alongside it.
  const tmDirect = valuesAreTrainingMax(method);

  return (
    <>
      <h2 className={styles.stepTitle}>Confirm your training maxes</h2>
      <p className={styles.stepHint}>
        {/* Says where the 1-rep max came from, and spells out the training max (TM) and its
            rounding, which the rows below abbreviate (#1859). */}
        {tmDirect
          ? "Training maxes (TM) as entered — we'll use these as-is."
          : `${
              method === 'manual'
                ? 'The 1-rep maxes you entered, rounded down to the nearest 2.5 lb.'
                : 'Estimated 1-rep maxes from the sets you entered, rounded down to the nearest 2.5 lb.'
            } Each training max (TM) is 90% of the 1RM, rounded down to the nearest 2.5 lb.`}
      </p>
      <div className={styles.maxesGrid}>
        {maxes.map(({ lift, oneRm, trainingMax }) => (
          <div key={lift} className={styles.maxRow}>
            <span className={styles.maxRowLabel}>
              {lift}
              {/* As the entry row said, a dumbbell lift's weight is one dumbbell's (#1859). */}
              {isDumbbell(lift) && <span className={styles.unitLabel}> (one dumbbell)</span>}
            </span>
            <span className={styles.maxRowValue}>
              {tmDirect ? (
                trainingMax > 0 ? `TM ${trainingMax} lb` : '—'
              ) : (
                <>
                  {oneRm != null && oneRm > 0 ? `${oneRm} lb` : '—'}
                  {oneRm != null && oneRm > 0 && (
                    <span
                      className={styles.unitLabel}
                      style={{ marginLeft: 'var(--space-2)' }}
                    >
                      (TM {trainingMax} lb)
                    </span>
                  )}
                </>
              )}
            </span>
          </div>
        ))}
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
