'use client';

import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import type { DataSnapshotSummary, LiftRecordExportPartsResponse, TrainingDataCounts } from '@lifting-logbook/types';
import { ApiClientError } from '@lifting-logbook/api-client';
import {
  clearTrainingData,
  deleteSnapshot,
  downloadSnapshotLiftRecords,
  fetchSnapshotLiftRecordParts,
  fetchSnapshots,
  fetchTrainingDataCounts,
  restoreSnapshot,
} from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import buttons from '@/components/button.module.css';
import BusyButton from './BusyButton';
import PartsList from './PartsList';
import { failureMessage } from '@lifting-logbook/view-models/dataExport';

/** What each count is, in the order the lifter reads them. */
const COUNT_LABELS: Record<keyof TrainingDataCounts, [one: string, many: string]> = {
  liftRecords: ['logged set', 'logged sets'],
  macrocycles: ['macrocycle', 'macrocycles'],
  macrocycleDashboards: ['program dashboard', 'program dashboards'],
  macrocycleScheduledWorkouts: ['scheduled workout', 'scheduled workouts'],
  trainingMaxes: ['training max', 'training maxes'],
  trainingMaxHistory: ['training max change', 'training max changes'],
  liftModificationMaxes: ['modification max', 'modification maxes'],
  workoutDateOverrides: ['moved workout', 'moved workouts'],
  workoutSkipOverrides: ['skipped workout', 'skipped workouts'],
  workoutLiftOverrides: ['lift change in a workout', 'lift changes in workouts'],
  workoutEndMarks: ['finished or ended workout', 'finished or ended workouts'],
  focusDayStates: ['focus day in progress', 'focus days in progress'],
  importBatches: ['import you could undo', 'imports you could undo'],
};

const COUNT_KEYS = Object.keys(COUNT_LABELS) as (keyof TrainingDataCounts)[];

function total(counts: TrainingDataCounts): number {
  return COUNT_KEYS.reduce((n, key) => n + counts[key], 0);
}

function rows(n: number): string {
  return `${n.toLocaleString()} ${n === 1 ? 'row' : 'rows'}`;
}

function day(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
}

/**
 * When a backup was made: the day, plus the time when another listed backup was made the same
 * day, so two backups read differently on screen and in their buttons' names (#2409, #2742).
 */
function madeAt(snapshot: DataSnapshotSummary, all: DataSnapshotSummary[]): string {
  const when = day(snapshot.createdAt);
  const sameDay = all.some((s) => s.id !== snapshot.id && day(s.createdAt) === when);
  if (!sameDay) return when;
  const time = new Date(snapshot.createdAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return `${when} at ${time}`;
}

/**
 * The kinds a lifter knows a backup by; the rest are counted together (#2742). Finished workouts
 * are named too, so a restore says they came back in the words Clear data used (#2931).
 */
const NAMED_KEYS: (keyof TrainingDataCounts)[] = ['liftRecords', 'macrocycles', 'trainingMaxes', 'workoutEndMarks'];

/** What a backup holds: its sets, macrocycles, training maxes and finished workouts, then the other rows' total. */
function holds(counts: TrainingDataCounts): string {
  const parts = NAMED_KEYS.filter((key) => counts[key] > 0).map(
    (key) => `${counts[key].toLocaleString()} ${COUNT_LABELS[key][counts[key] === 1 ? 0 : 1]}`,
  );
  const rest = total(counts) - NAMED_KEYS.reduce((n, key) => n + counts[key], 0);
  if (rest > 0) parts.push(parts.length > 0 ? `${rest.toLocaleString()} other ${rest === 1 ? 'row' : 'rows'}` : rows(rest));
  if (parts.length === 0) return rows(0);
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

function CountList({ counts }: { counts: TrainingDataCounts }) {
  return (
    <ul>
      {COUNT_KEYS.filter((key) => counts[key] > 0).map((key) => (
        <li key={key}>
          {counts[key].toLocaleString()} {COUNT_LABELS[key][counts[key] === 1 ? 0 : 1]}
        </li>
      ))}
    </ul>
  );
}

/** A result, announced: an error as an alert, anything else as a status. */
function Message({ alert, text }: { alert: boolean; text: ReactNode }) {
  return <p role={alert ? 'alert' : 'status'}>{text}</p>;
}

/**
 * What a failed change shows. The server's own failures say whether anything changed. When the
 * browser stops waiting, the server may still finish, so the lifter is told to check first.
 */
function writeFailure(err: unknown, fallback: string): string {
  return failureMessage(
    err,
    'No answer came back in time, so this may or may not have finished. Check your backups below before trying again.',
    fallback,
  );
}

/** Clear data and the backups it leaves (#1309, decisions 20 and 21). */
export default function TrainingData() {
  const [snapshots, setSnapshots] = useState<DataSnapshotSummary[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<TrainingDataCounts | null>(null);
  // What's stored now, read on load so an empty logbook says so before Clear is pressed (#2742):
  // null while it loads or if it can't be read, when Clear shows as before.
  const [stored, setStored] = useState<TrainingDataCounts | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // Clear's messages, in its section.
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<ReactNode>(null);
  // A backup action's message, shown in that backup's row while it's listed, else under the
  // Backups heading, where focus goes when the backup leaves the list (#2742).
  const [backupMessage, setBackupMessage] = useState<{ id: string; alert: boolean; text: ReactNode } | null>(null);
  // Each listing gets its own number, so listing again starts a fresh PartsList.
  const [downloads, setDownloads] = useState<Record<string, { key: number; listing: LiftRecordExportPartsResponse }>>({});
  const listings = useRef(0);
  const confirmHeading = useRef<HTMLHeadingElement>(null);
  const clearButton = useRef<HTMLButtonElement>(null);
  const nothingToClear = useRef<HTMLParagraphElement>(null);
  const backupsHeading = useRef<HTMLHeadingElement>(null);
  const confirmOpen = useRef(false);
  // Set when a Clear press (or a clear) is about to replace the button with the sentence, so the
  // sentence takes focus then and not when the page loads with nothing stored.
  const sentenceTakesFocus = useRef(false);

  /** Re-reads the backups. Returns them, or null if the read failed. */
  const loadSnapshots = useCallback(async (): Promise<DataSnapshotSummary[] | null> => {
    try {
      const list = await fetchSnapshots();
      setSnapshots(list);
      setListError(null);
      return list;
    } catch (err) {
      logClientError('fetchSnapshots', err);
      setListError('Couldn’t load your backups. Reload the page to try again.');
      return null;
    }
  }, []);

  // A restored, deleted or expired backup leaves the list, taking its focused button with it, so
  // focus moves to the Backups heading rather than the page's body. Focus the lifter has moved
  // elsewhere while it ran stays where it is.
  async function reloadAfter(snapshot: DataSnapshotSummary) {
    const focusInRow =
      document.activeElement?.closest('[data-snapshot]')?.getAttribute('data-snapshot') === snapshot.id;
    const list = await loadSnapshots();
    if (focusInRow && list && !list.some((s) => s.id === snapshot.id)) backupsHeading.current?.focus();
  }

  /** Re-reads what's stored; a failed read leaves Clear as it was. */
  const loadStored = useCallback(async () => {
    try {
      setStored(await fetchTrainingDataCounts());
    } catch (err) {
      logClientError('fetchTrainingDataCounts', err);
      setStored(null);
    }
  }, []);

  useEffect(() => {
    void loadSnapshots();
    void loadStored();
  }, [loadSnapshots, loadStored]);

  // Focus follows the confirmation: onto its heading when it opens or its counts change, and back
  // to the button that opened it as soon as it closes (a busy button can still take focus), if
  // closing it left focus on the page's body rather than somewhere the lifter moved it.
  useEffect(() => {
    if (confirming) {
      confirmOpen.current = true;
      confirmHeading.current?.focus();
    } else if (confirmOpen.current) {
      confirmOpen.current = false;
      if (document.activeElement === null || document.activeElement === document.body) {
        clearButton.current?.focus();
      }
    }
  }, [confirming]);

  // When the sentence replaces a focused Clear button (after a clear, or when pressing it found
  // nothing), focus moves to the sentence rather than the page's body (#2742). Not on load: the
  // sentence is lower on the page, and focusing it would scroll the page there.
  useEffect(() => {
    if (!sentenceTakesFocus.current || !stored || total(stored) > 0 || confirming) return;
    sentenceTakesFocus.current = false;
    if (document.activeElement === null || document.activeElement === document.body) {
      nothingToClear.current?.focus();
    }
  }, [stored, confirming]);

  async function run(action: string, fn: () => Promise<void>) {
    setError(null);
    setDone(null);
    setBackupMessage(null);
    setBusy(action);
    try {
      await fn();
    } finally {
      setBusy(null);
    }
  }

  const openClear = () =>
    run('counts', async () => {
      try {
        const counts = await fetchTrainingDataCounts();
        sentenceTakesFocus.current = total(counts) === 0;
        setStored(counts);
        // Nothing stored: the section says so in Clear's place, with no confirmation to dead-end in.
        if (total(counts) > 0) setConfirming(counts);
      } catch (err) {
        logClientError('fetchTrainingDataCounts', err);
        setError(
          failureMessage(
            err,
            'Counting your training data took too long, so nothing was cleared. Please try again in a moment.',
            'Couldn’t count your training data. Please try again.',
          ),
        );
      }
    });

  const confirmClear = (counts: TrainingDataCounts) =>
    run('clear', async () => {
      try {
        const { snapshot } = await clearTrainingData(counts);
        sentenceTakesFocus.current = true;
        setConfirming(null);
        setDone(`Cleared ${rows(total(snapshot.counts))}. The backup is kept until ${day(snapshot.expiresAt)}.`);
        await Promise.all([loadSnapshots(), loadStored()]);
      } catch (err) {
        logClientError('clearTrainingData', err);
        // Something was stored or removed since the counts were read: show the current ones.
        const current = err instanceof ApiClientError && err.code === 'counts-changed' ? err.body?.['counts'] : undefined;
        if (current) setConfirming(current as TrainingDataCounts);
        setError(writeFailure(err, 'Couldn’t clear your training data. Please try again.'));
        // A clear the browser gave up on may still have saved a backup.
        await loadSnapshots();
      }
    });

  const restore = (snapshot: DataSnapshotSummary) =>
    run(`restore:${snapshot.id}`, async () => {
      try {
        const { restored } = await restoreSnapshot(snapshot.id);
        // The backup leaves the list once restored, so say why and where the training went (#2409).
        setBackupMessage({
          id: snapshot.id,
          alert: false,
          text: (
            <>
              Restored {holds(restored)}. A backup can be restored once, so it’s no longer listed
              below. Your training is back in <Link href="/history">History</Link>.
            </>
          ),
        });
      } catch (err) {
        logClientError('restoreSnapshot', err, { snapshot: snapshot.id });
        setBackupMessage({ id: snapshot.id, alert: true, text: writeFailure(err, 'Couldn’t restore this backup. Please try again.') });
      }
      await Promise.all([reloadAfter(snapshot), loadStored()]);
    });

  const remove = (snapshot: DataSnapshotSummary) => {
    const ask =
      snapshot.kind === 'overwrite'
        ? `Delete the backup from ${day(snapshot.createdAt)}? The import that replaced this history can’t be undone after that, and this can’t be undone.`
        : `Delete the backup from ${day(snapshot.createdAt)}? This can’t be undone.`;
    if (!window.confirm(ask)) return;
    return run(`delete:${snapshot.id}`, async () => {
      try {
        await deleteSnapshot(snapshot.id);
        setBackupMessage({ id: snapshot.id, alert: false, text: 'Backup deleted.' });
      } catch (err) {
        logClientError('deleteSnapshot', err, { snapshot: snapshot.id });
        setBackupMessage({ id: snapshot.id, alert: true, text: writeFailure(err, 'Couldn’t delete this backup. Please try again.') });
      }
      await reloadAfter(snapshot);
    });
  };

  const listParts = (snapshot: DataSnapshotSummary) =>
    run(`parts:${snapshot.id}`, async () => {
      try {
        const listing = await fetchSnapshotLiftRecordParts(snapshot.id);
        const key = (listings.current += 1);
        setDownloads((d) => ({ ...d, [snapshot.id]: { key, listing } }));
      } catch (err) {
        logClientError('fetchSnapshotLiftRecordParts', err, { snapshot: snapshot.id });
        setBackupMessage({
          id: snapshot.id,
          alert: true,
          text: failureMessage(
            err,
            'Reading this backup’s sets took too long. Please try again in a moment.',
            'Couldn’t read this backup’s sets. Please try again.',
          ),
        });
      }
    });

  return (
    <>
      <section aria-labelledby="clear-heading">
        <h2 id="clear-heading">Clear training data</h2>
        <p>
          Removes your logged sets, macrocycles, training maxes, the record of the workouts you
          finished or ended, and workout changes, so you can start again or import a clean
          history. Your setup stays: custom programs and lifts, lift settings and modifications,
          body weight, strength goals, focus blocks and settings.
        </p>
        {!confirming && stored && total(stored) === 0 && (
          <p ref={nothingToClear} tabIndex={-1} role="status">There’s nothing to clear: no sets, macrocycles or training maxes are stored.</p>
        )}
        {!confirming && !(stored && total(stored) === 0) && (
          <BusyButton ref={clearButton} onClick={openClear} busy={busy !== null}>
            {busy === 'counts' ? 'Counting…' : 'Clear training data…'}
          </BusyButton>
        )}
        {confirming && (
          <div role="group" aria-labelledby="clear-confirm-heading">
            <h3 id="clear-confirm-heading" ref={confirmHeading} tabIndex={-1}>
              {total(confirming) > 0 ? `Clear ${rows(total(confirming))}?` : 'There’s nothing to clear'}
            </h3>
            {total(confirming) > 0 && (
              <>
                <p>This clears:</p>
                <CountList counts={confirming} />
                <p>
                  A backup is saved first and kept for 30 days. Until then you can restore it or
                  download its sets under Backups below. After 30 days it&apos;s deleted for good.
                </p>
                <BusyButton onClick={() => confirmClear(confirming)} busy={busy !== null}>
                  {busy === 'clear' ? 'Clearing…' : `Clear ${rows(total(confirming))}`}
                </BusyButton>{' '}
              </>
            )}
            <button type="button" className={buttons.button} onClick={() => setConfirming(null)} disabled={busy === 'clear'}>
              Cancel
            </button>
          </div>
        )}
        {error && <p role="alert">{error}</p>}
        {done && <p role="status">{done}</p>}
      </section>

      <section aria-labelledby="backups-heading">
        <h2 id="backups-heading" ref={backupsHeading} tabIndex={-1}>
          Backups
        </h2>
        {listError && <p role="alert">{listError}</p>}
        {/* A backup that's left the list (restored or deleted) has its message here, by the heading
            focus moves to (#2742). */}
        {backupMessage && !snapshots?.some((s) => s.id === backupMessage.id) && <Message {...backupMessage} />}
        {snapshots?.length === 0 && <p>No backups. Clearing your training data saves one here for 30 days.</p>}
        {snapshots?.some((s) => s.kind !== 'overwrite') && (
          // What the API's restoreSnapshot does: insertMissing only, so nothing logged since is replaced (#2742).
          <p>
            Restoring a backup adds its training back alongside anything you’ve logged since, and
            replaces none of it.
          </p>
        )}
        {snapshots && snapshots.length > 0 && (
          <ul>
            {snapshots.map((s) => {
              const download = downloads[s.id];
              const when = madeAt(s, snapshots);
              const name = `backup from ${when}`;
              return (
              <li key={s.id} data-snapshot={s.id}>
                {s.kind === 'overwrite' ? (
                  // Restoring it here would put the history back beside the import that replaced it,
                  // so undoing that import is how it comes back (#1182).
                  <p>
                    From an import that replaced stored history on {when}: {holds(s.counts)}.
                    Undo that import from History’s Macrocycles tab to put it back. Kept until {day(s.expiresAt)}.
                  </p>
                ) : (
                  <p>
                    From clearing your data on {when}: {holds(s.counts)}. Kept until {day(s.expiresAt)}.
                  </p>
                )}
                {s.kind !== 'overwrite' && (
                  <>
                    <BusyButton
                      onClick={() => restore(s)}
                      busy={busy !== null}
                      label={`${busy === `restore:${s.id}` ? 'Restoring' : 'Restore'}, ${name}`}
                    >
                      {busy === `restore:${s.id}` ? 'Restoring…' : 'Restore'}
                    </BusyButton>{' '}
                  </>
                )}
                <BusyButton
                  onClick={() => listParts(s)}
                  busy={busy !== null}
                  label={`${busy === `parts:${s.id}` ? 'Reading sets' : 'Download sets'}, ${name}`}
                >
                  {busy === `parts:${s.id}` ? 'Reading sets…' : 'Download sets'}
                </BusyButton>{' '}
                <BusyButton
                  onClick={() => remove(s)}
                  busy={busy !== null}
                  label={`${busy === `delete:${s.id}` ? 'Deleting' : 'Delete'}, ${name}`}
                >
                  {busy === `delete:${s.id}` ? 'Deleting…' : 'Delete'}
                </BusyButton>
                {download && (
                  <PartsList
                    key={download.key}
                    listing={download.listing}
                    download={(part) => downloadSnapshotLiftRecords(s.id, part, download.listing.split)}
                    fileNamePrefix="backup-"
                    op="downloadSnapshotLiftRecords"
                    context={{ snapshot: s.id }}
                  />
                )}
                {backupMessage?.id === s.id && <Message {...backupMessage} />}
              </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}
