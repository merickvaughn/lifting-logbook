'use client';

import { rovingKeyDown } from '@/lib/rovingKeys';
import styles from './form.module.css';

/**
 * A segmented single choice: a radiogroup of buttons, one checked. `label` is the group's
 * accessible name. It is one Tab stop, and the arrow keys move the choice (#2631).
 */
export function Seg<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  /** `[value, visible label]` pairs, in display order. */
  options: readonly (readonly [T, string])[];
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    <div className={styles.seg} role="radiogroup" aria-label={label} onKeyDown={(e) => rovingKeyDown(e, 'radio')}>
      {options.map(([option, text], index) => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={value === option}
          tabIndex={value === option || (index === 0 && !options.some(([o]) => o === value)) ? 0 : -1}
          className={`${styles.segBtn} ${value === option ? styles.segBtnOn : ''} focus-ring`}
          onClick={() => onChange(option)}
        >
          {text}
        </button>
      ))}
    </div>
  );
}
