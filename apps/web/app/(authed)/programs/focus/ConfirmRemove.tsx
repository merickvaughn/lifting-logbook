'use client';

import { useEffect, useRef, useState } from 'react';
import styles from './focus.module.css';

/**
 * A button that removes a focus block only once confirmed, as deleting a weigh-in or a measurement
 * does: it turns into "Confirm remove" and "Keep", and Escape keeps the block too (#2337). Focus
 * follows the buttons; where it goes after a removal is the parent's to say, since this goes too.
 */
export default function ConfirmRemove({
  label,
  name,
  buttonName,
  danger = false,
  busy = false,
  onConfirm,
}: {
  label: string;
  /** The block, as the two buttons name it for a screen reader. */
  name: string;
  /** The first button's accessible name, when `label` alone doesn't say which block. */
  buttonName?: string;
  danger?: boolean;
  /** The removal is being saved: the buttons do nothing, and focus stays on "Confirm remove". */
  busy?: boolean;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const first = useRef<HTMLButtonElement>(null);
  const moveFocus = useRef(false);
  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    first.current?.focus();
  }, [asking]);

  function ask(next: boolean) {
    moveFocus.current = true;
    setAsking(next);
  }

  const removeStyle = `${styles.linkBtn} ${styles.askRemove} ${danger ? styles.danger : ''} focus-ring`;
  if (!asking) {
    return (
      <button key="ask" ref={first} type="button" className={removeStyle} aria-label={buttonName} onClick={() => ask(true)}>
        {label}
      </button>
    );
  }
  return (
    <span
      className={styles.confirmRemove}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !busy) ask(false);
      }}
    >
      <button
        ref={first}
        type="button"
        className={`${styles.btn} ${styles.danger} focus-ring`}
        aria-label={`Confirm remove: ${name}`}
        aria-disabled={busy || undefined}
        onClick={busy ? undefined : onConfirm}
      >
        Confirm remove
      </button>
      <button type="button" className={`${styles.btn} focus-ring`} aria-label={`Keep ${name}`} disabled={busy} onClick={() => ask(false)}>
        Keep
      </button>
    </span>
  );
}
