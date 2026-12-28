'use client';

import styles from '../onboarding.module.css';
import { METHOD_OPTIONS, type DiscoveryMethod } from '@lifting-logbook/view-models/onboarding';

type Props = {
  method: DiscoveryMethod;
  onSelect: (method: DiscoveryMethod) => void;
};

export function StepMethod({ method, onSelect }: Props) {
  return (
    <>
      <h2 className={styles.stepTitle}>How do you want to find your maxes?</h2>
      <p className={styles.stepHint}>
        Pick the option that matches your training history.
      </p>
      <div className={styles.optionList}>
        {METHOD_OPTIONS.map((opt) => {
          const cls = [
            styles.option,
            method === opt.id ? styles.optionSelected : '',
          ]
            .filter(Boolean)
            .join(' ');
          return (
            <button
              type="button"
              key={opt.id}
              className={cls}
              onClick={() => onSelect(opt.id)}
              aria-pressed={method === opt.id}
            >
              <span className={styles.optionTitle}>
                {opt.title}
                {/* The selection shown by more than tint (#1860); aria-pressed already says it. */}
                {method === opt.id && (
                  <span className={styles.optionCheck} aria-hidden="true">
                    ✓ Selected
                  </span>
                )}
              </span>
              <span className={styles.optionDescription}>{opt.description}</span>
            </button>
          );
        })}
      </div>
    </>
  );
}
