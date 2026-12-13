'use client';

import { useEffect, useRef } from 'react';
import { FINISHED_PARAM } from '@/lib/finishedFlag';
import styles from './FinishedNotice.module.css';

/**
 * Says, on the page Finish workout went to, that the workout finished, and takes focus so a keyboard
 * or screen-reader user starts from the message rather than the top of the page (#2198). The flag
 * is then taken off the URL, so a reload or Back doesn't say it again.
 */
export default function FinishedNotice({ message }: { message: string | null }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!message) return;
    ref.current?.focus();
    const url = new URL(window.location.href);
    url.searchParams.delete(FINISHED_PARAM);
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  }, [message]);
  if (!message) return null;
  return (
    <p ref={ref} role="status" tabIndex={-1} className={styles.notice}>
      {message}
    </p>
  );
}
