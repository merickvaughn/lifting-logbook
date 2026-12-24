'use client';

import { useEffect } from 'react';
import { createLiftRecord } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { writeFailureMessage } from '@/lib/macrocycleUrl';
import { removeQueued, sendQueued, useOutbox, type QueuedSet } from '@/lib/setOutbox';
import styles from './SetOutboxSender.module.css';

/** How often a queue with sets to send is tried again while the page is open. */
export const RESEND_INTERVAL_MS = 30_000;

function send(queued: QueuedSet) {
  return createLiftRecord(queued.program, queued.request, queued.macrocycleId, queued.id);
}

function refusal(err: unknown): string {
  logClientError('resendLiftRecord', err);
  return writeFailureMessage(err, 'The app couldn’t save this set.');
}

function resend() {
  void sendQueued(send, refusal);
}

function setName(q: QueuedSet): string {
  return `${q.request.lift} set ${q.request.setNum}`;
}

/**
 * Sends the sets whose Log couldn't reach the server (#2878), on every signed-in page: when the page
 * loads, when the connection returns, when the page is shown again, and every
 * {@link RESEND_INTERVAL_MS} while sets wait. Says how many wait, and lists any the server refused,
 * each with Discard.
 */
export default function SetOutboxSender() {
  const queue = useOutbox();
  const waiting = queue.filter((q) => q.refused === undefined).length;

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') resend();
    };
    window.addEventListener('online', resend);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', resend);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  // On load, and every interval while sets wait. A new set queued restarts the interval.
  useEffect(() => {
    if (waiting === 0) return;
    resend();
    const id = window.setInterval(resend, RESEND_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [waiting]);

  const refused = queue.filter((q) => q.refused !== undefined);
  return (
    <>
      <p className={styles.waiting} role="status">
        {waiting > 0 &&
          (waiting === 1 ? '1 set waiting to send. It’s' : `${waiting} sets waiting to send. They’re`) +
            ' kept on this device and sent when the connection returns.'}
      </p>
      {refused.length > 0 && (
        <ul className={styles.refused} aria-label="Sets that couldn’t be saved">
          {refused.map((q) => (
            <li key={q.id} className={styles.refusedItem}>
              <span>
                {`${setName(q)} (${q.request.weight} × ${q.request.reps}) couldn’t be saved: ${q.refused ?? ''}`}
              </span>
              <button
                type="button"
                className={styles.discard}
                onClick={() => {
                  if (window.confirm(`Discard ${setName(q)}? It won’t be saved.`)) removeQueued(q.id);
                }}
              >
                Discard <span className={styles.srOnly}>{setName(q)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
