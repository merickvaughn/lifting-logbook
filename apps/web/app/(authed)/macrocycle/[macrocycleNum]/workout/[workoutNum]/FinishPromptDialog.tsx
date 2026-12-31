'use client';

import { useId, useRef } from 'react';
import { useFocusTrap } from '@/lib/useFocusTrap';
import styles from './FinishDialog.module.css';

/**
 * When the timed run ends (#3394): finish the workout now, or later. Finish now goes the way the
 * page's own Finish or End workout does; Later and Esc leave the workout open, with only the timer
 * ended.
 *
 * A hand-written modal with `useFocusTrap`, like the app's other dialogs. Focus starts on Finish
 * now, the answer the question is there for.
 */
export default function FinishPromptDialog({
  open,
  setsLeft,
  onFinish,
  onLater,
}: {
  /**
   * Whether it shows. It stays mounted while closed, so closing it hands focus back: the trap
   * returns focus on a close, not on an unmount.
   */
  open: boolean;
  /** Sets still unlogged: Finish now then asks first, as End workout does. */
  setsLeft: number;
  onFinish: () => void;
  onLater: () => void;
}) {
  const id = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const finishRef = useRef<HTMLButtonElement>(null);
  // End timer, which opened the question, has left the page by the time it closes, so focus goes
  // where the bar's own End timer sends it: Start timed workout.
  useFocusTrap(dialogRef, {
    active: open,
    onEscape: onLater,
    initialFocusRef: finishRef,
    returnFocus: (opener) =>
      opener?.isConnected ? opener : document.querySelector<HTMLElement>('[data-timer-start]'),
  });
  if (!open) return null;
  const left = setsLeft === 1 ? '1 set is' : `${setsLeft} sets are`;
  return (
    <div className={styles.overlay}>
      <div
        ref={dialogRef}
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-intro`}
      >
        <h2 id={`${id}-title`} className={styles.title}>
          Finish the workout now, or later?
        </h2>
        <p id={`${id}-intro`} className={styles.intro}>
          The timer has ended.{' '}
          {setsLeft > 0 ?
            `${left} still unlogged. Later keeps the workout open to log them.`
          : 'Every set is logged. Later keeps the workout open.'}
        </p>
        <div className={styles.footer}>
          <button type="button" className={styles.secondary} onClick={onLater}>
            Later
          </button>
          <button ref={finishRef} type="button" className={styles.primary} onClick={onFinish}>
            Finish now
          </button>
        </div>
      </div>
    </div>
  );
}
