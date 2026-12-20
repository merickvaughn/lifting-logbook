'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { FINISHED_PARAM } from '@/lib/finishedFlag';
import styles from './FinishedNotice.module.css';

/**
 * Says, on the page Finish workout went to, that the workout finished, and takes focus so a keyboard
 * or screen-reader user starts from the message rather than the top of the page (#2198). The flag
 * is then taken off the URL, so a reload doesn't say it again. Back to the page restores it from
 * the router's cache with the message, but at a URL without the flag, so the message hides before
 * it is painted.
 *
 * Saving a lift's settings says so the same way, with its own `flag` (#2416). The message stays as
 * it arrived: logging a set refreshes the page, now without the flag, and a message that left then
 * would move the sets under the lifter's finger.
 */
export default function FinishedNotice({
  message: arrivedWith,
  flag = FINISHED_PARAM,
}: {
  message: string | null;
  /** The query flag the message came from. */
  flag?: string;
}) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [message, setMessage] = useState(arrivedWith);
  // Strict Mode runs the effect twice; the second run would find the flag already gone.
  const handled = useRef(false);
  useLayoutEffect(() => {
    if (!message || handled.current) return;
    handled.current = true;
    const url = new URL(window.location.href);
    if (!url.searchParams.has(flag)) {
      setMessage(null);
      return;
    }
    ref.current?.focus();
    url.searchParams.delete(flag);
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  }, [message, flag]);
  if (!message) return null;
  return (
    <p ref={ref} role="status" tabIndex={-1} className={styles.notice}>
      {message}
    </p>
  );
}
