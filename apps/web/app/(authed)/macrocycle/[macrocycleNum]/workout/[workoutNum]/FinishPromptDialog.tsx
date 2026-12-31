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
 * now when every set is logged, and on Later while sets are left, so a reflex Enter keeps the
 * workout open (usability test).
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
  const laterRef = useRef<HTMLButtonElement>(null);
  // Whatever opened it (End timer has left the page; the bar has moved focus to Start timed
  // workout, which restarts the run), focus goes to the first set left to log on the lift shown,
  // where the lifter carries on, or else to Start timed workout, or, in the overview the last
  // set's Log opens (#3393), to its title.
  useFocusTrap(dialogRef, {
    active: open,
    onEscape: onLater,
    initialFocusRef: setsLeft > 0 ? laterRef : finishRef,
    returnFocus: () =>
      document.querySelector<HTMLElement>('[data-open-set] [data-row-focus="weight"]') ??
      document.querySelector<HTMLElement>('[data-timer-start]') ??
      document.querySelector<HTMLElement>('[data-overview-title]'),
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
          <button ref={laterRef} type="button" className={styles.secondary} onClick={onLater}>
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
