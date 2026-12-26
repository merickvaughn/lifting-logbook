'use client';

import { useEffect, useRef, useState } from 'react';
import { ApiClientError } from '@lifting-logbook/api-client';
import { createLiftRecord, deleteLiftRecord, updateLiftRecord } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { writeFailureMessage } from '@/lib/macrocycleUrl';
import {
  announceOutboxOwner,
  describeSent,
  describeWaiting,
  discardQueued,
  keptOnDevice,
  sendQueued,
  SetGoneError,
  setOutboxOwner,
  useOutbox,
  waitingSets,
  type OutboxReports,
  type OutboxWrites,
  type QueuedSet,
} from '@/lib/setOutbox';
import styles from './SetOutboxSender.module.css';

/** How often a queue with sets to send is tried again while the page is open. */
export const RESEND_INTERVAL_MS = 30_000;

/** How long the notice says the sets that waited are sent (#2891). */
export const SENT_NOTICE_MS = 8_000;

const writes: OutboxWrites = {
  create: (q) => createLiftRecord(q.program, q.request, q.macrocycleId, q.id),
  update: (q, recordId, changes) => updateLiftRecord(q.program, recordId, changes, q.macrocycleId),
  remove: (q, recordId) => deleteLiftRecord(q.program, recordId, q.macrocycleId),
};

const reports: OutboxReports = {
  refusal(err) {
    logClientError('resendLiftRecord', err);
    if (err instanceof SetGoneError) return err.message;
    return writeFailureMessage(err, 'The app couldn’t save this set.');
  },
  // Once a run, and only for the server's answers: a set that can't reach it reports nothing.
  failed(err) {
    if (err instanceof ApiClientError) logClientError('resendLiftRecord', err, { refused: false });
  },
};

function resend() {
  void sendQueued(writes, reports);
}

/** A refused set the lifter discards, which is lost on purpose: said, with ids only (quality-6). */
function discard(q: QueuedSet) {
  // A refused edit of a set already stored leaves that set as first logged.
  const question = q.stored
    ? `Discard your change to ${setName(q)}? It stays as first logged.`
    : `Discard ${setName(q)}? It won’t be saved.`;
  if (!window.confirm(question)) return;
  if (!discardQueued(q.id)) return;
  logClientError('discardQueuedSet', new Error('Discarded a set the server refused'), {
    program: q.program,
    workoutNum: q.request.workoutNum,
    setNum: q.request.setNum,
  });
}

function setName(q: QueuedSet): string {
  return `${q.request.lift} set ${q.request.setNum}`;
}

/**
 * Sends the sets whose Log couldn't reach the server (#2878), on every signed-in page: when the page
 * loads, when the connection returns, when the page is shown again, and every
 * {@link RESEND_INTERVAL_MS} while sets wait. Says how many wait, and lists any the server refused,
 * each with Discard. `owner` is the signed-in user, whose queue alone is read and sent.
 */
export default function SetOutboxSender({ owner }: { owner: string }) {
  // Set while rendering, before the page below reads the queue; said to the page once rendered.
  const ownerChanged = setOutboxOwner(owner);
  useEffect(() => {
    if (ownerChanged) announceOutboxOwner();
  }, [ownerChanged, owner]);
  const queue = useOutbox();
  // A set deleted while it waits is still sent (its delete is), but isn't one the lifter waits on.
  const pending = queue.filter((q) => q.refused === undefined).length;
  const waitingList = waitingSets(queue);
  const waiting = waitingList.length;
  const refused = queue.filter((q) => q.refused !== undefined);

  // Once the sets that waited are sent, the notice says so for a while (#2891): it would otherwise
  // just vanish, leaving the lifter to wonder whether they were sent or lost. Sent means every entry
  // left the queue, and only for sets the lifter kept: a set deleted while its Log waits stops
  // waiting, and its Log and delete going leave nothing to report. Another user's queue never
  // answers for this one's.
  const [sent, setSent] = useState(false);
  const waited = useRef(new Set<string>());
  // Deleted before it was stored: once its Log is stored it reads as a waiting delete, but it's
  // still one the lifter dropped.
  const dropped = useRef(new Set<string>());
  useEffect(() => {
    waited.current = new Set();
    dropped.current = new Set();
    setSent(false);
  }, [owner]);
  useEffect(() => {
    for (const q of queue) if (q.deleted && !q.stored) dropped.current.add(q.id);
    const nowWaiting = waitingSets(queue);
    for (const q of nowWaiting) if (!dropped.current.has(q.id)) waited.current.add(q.id);
    for (const id of dropped.current) waited.current.delete(id);
    if (nowWaiting.length > 0) {
      setSent(false);
      return;
    }
    if (queue.some((q) => q.refused === undefined)) return;
    const kept = waited.current.size > 0;
    waited.current = new Set();
    dropped.current = new Set();
    if (kept && !queue.some((q) => q.refused !== undefined)) setSent(true);
  }, [queue]);
  // Its own effect, so a queue change while the message shows can't cancel the timer that ends it.
  useEffect(() => {
    if (!sent) return;
    const id = window.setTimeout(() => setSent(false), SENT_NOTICE_MS);
    return () => window.clearTimeout(id);
  }, [sent]);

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
    if (pending === 0) return;
    resend();
    const id = window.setInterval(resend, RESEND_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [pending]);

  return (
    <>
      {/* Only while sets wait: an empty status region on every page would be a second one for each
          page's own announcements. The list, outside the status, is read when the lifter reaches
          it, not each time the queue changes. */}
      {waiting > 0 && (
        <div className={styles.waiting}>
          <p className={styles.waitingCount} role="status">
            {`${waiting === 1 ? '1 set' : `${waiting} sets`} waiting to send. ${keptOnDevice(waiting)}`}
          </p>
          <ul className={styles.waitingList} aria-label="Sets waiting to send">
            {waitingList.map((q) => (
              <li key={q.id}>{describeWaiting(q)}</li>
            ))}
          </ul>
        </div>
      )}
      {sent && (
        <p className={styles.waiting} role="status">
          Sets that waited are sent.
        </p>
      )}
      {refused.length > 0 && (
        <ul className={styles.refused} aria-label="Sets that couldn’t be saved">
          {refused.map((q) => (
            <li key={q.id} className={styles.refusedItem}>
              <span>
                {`${setName(q)} (${describeSent(q)}) couldn’t be ${q.deleted ? 'done' : 'saved'}: ${q.refused ?? ''}`}
              </span>
              <button
                type="button"
                className={styles.discard}
                onClick={() => discard(q)}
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
