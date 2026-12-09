'use client';

import { useId, useState, type KeyboardEvent } from 'react';
import styles from './InfoTip.module.css';

/**
 * An "i" button whose hint shows while it has focus or the pointer, or after a tap, and hides on
 * Escape (the WAI-ARIA tooltip pattern, https://www.w3.org/WAI/ARIA/apg/patterns/tooltip/). The
 * hint is the button's description through `aria-describedby`, so a screen reader reads it whether
 * or not it is shown.
 */
export default function InfoTip({ label, hint }: { label: string; hint: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') setOpen(false);
  };
  return (
    <span className={styles.wrap} onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button
        type="button"
        className={styles.button}
        aria-label={`How to measure ${label}`}
        aria-describedby={id}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onKeyDown}
      >
        i
      </button>
      <span id={id} role="tooltip" className={styles.tip} hidden={!open}>
        {hint}
      </span>
    </span>
  );
}
