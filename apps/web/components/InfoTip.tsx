'use client';

import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import styles from './InfoTip.module.css';

/** Space kept between a hint and the right edge of the screen, in px. */
const EDGE_GAP = 8;

/**
 * An "i" button whose hint shows while it has focus or the pointer, or after a tap or click, and
 * hides on Escape, blur or the pointer leaving (the WAI-ARIA tooltip pattern,
 * https://www.w3.org/WAI/ARIA/apg/patterns/tooltip/). The hint is the button's description through
 * `aria-describedby`, so a screen reader reads it whether or not it is shown.
 *
 * The hint opens rightward from the button. Where that would run past the screen's right edge, as on
 * a phone beside a long label, it moves left by the overflow (#2303).
 */
export default function InfoTip({
  label,
  hint,
  name = `How to measure ${label}`,
}: {
  label: string;
  hint: string;
  /** The button's name, when the hint isn't about how to measure. */
  name?: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const tipRef = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const tip = tipRef.current;
    if (!open || tip === null) return;
    tip.style.left = '0px';
    const overflow = tip.getBoundingClientRect().right + EDGE_GAP - document.documentElement.clientWidth;
    if (overflow > 0) tip.style.left = `${-overflow}px`;
  }, [open, hint]);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') setOpen(false);
  };
  return (
    <span className={styles.wrap} onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button
        type="button"
        className={styles.button}
        aria-label={name}
        aria-describedby={id}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        // Opens, never toggles: a tap fires mouseenter and focus before click, which already opened it.
        onClick={() => setOpen(true)}
        onKeyDown={onKeyDown}
      >
        i
      </button>
      <span id={id} ref={tipRef} role="tooltip" className={styles.tip} hidden={!open}>
        {hint}
      </span>
    </span>
  );
}
