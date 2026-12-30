'use client';

import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import type { DataSnapshotSummary, LiftRecordExportPartsResponse, TrainingDataCounts } from '@lifting-logbook/types';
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
import {
  TRAINING_DATA_TEXT,
  backupDescription,
  backupMadeAt as madeAt,
  clearRowsLabel,
  clearedMessage,
  countsChangedCounts,
  deleteBackupQuestion,
  failureMessage,
  restoredMessage,
  trainingDataCountLines,
  trainingDataTotal as total,
  trainingDataWriteFailure as writeFailure,
} from '@lifting-logbook/view-models/dataExport';

function CountList({ counts }: { counts: TrainingDataCounts }) {
  return (
    <ul>
      {trainingDataCountLines(counts).map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

/** A result, announced: an error as an alert, anything else as a status. */
function Message({ alert, text }: { alert: boolean; text: ReactNode }) {
  return <p role={alert ? 'alert' : 'status'}>{text}</p>;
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
        setError(failureMessage(err, TRAINING_DATA_TEXT.countTimedOut, TRAINING_DATA_TEXT.countFailed));
      }
    });

  const confirmClear = (counts: TrainingDataCounts) =>
    run('clear', async () => {
      try {
        const { snapshot } = await clearTrainingData(counts);
        sentenceTakesFocus.current = true;
        setConfirming(null);
        setDone(clearedMessage(snapshot));
        await Promise.all([loadSnapshots(), loadStored()]);
      } catch (err) {
        logClientError('clearTrainingData', err);
        // Something was stored or removed since the counts were read: show the current ones.
        const current = countsChangedCounts(err);
        if (current) setConfirming(current);
        setError(writeFailure(err, TRAINING_DATA_TEXT.clearFailed));
        // A clear the browser gave up on may still have saved a backup.
        await loadSnapshots();
      }
    });

  const restore = (snapshot: DataSnapshotSummary) =>
    run(`restore:${snapshot.id}`, async () => {
      try {
        const { restored } = await restoreSnapshot(snapshot.id);
        // The backup leaves the list once restored, so say why and where the training went (#2409).
        const said = restoredMessage(restored);
        setBackupMessage({
          id: snapshot.id,
          alert: false,
          text: (
            <>
              {said.before}
              <Link href="/history">{said.place}</Link>
              {said.after}
            </>
          ),
        });
      } catch (err) {
        logClientError('restoreSnapshot', err, { snapshot: snapshot.id });
        setBackupMessage({ id: snapshot.id, alert: true, text: writeFailure(err, TRAINING_DATA_TEXT.restoreFailed) });
      }
      await Promise.all([reloadAfter(snapshot), loadStored()]);
    });

  const remove = (snapshot: DataSnapshotSummary) => {
    if (!window.confirm(deleteBackupQuestion(snapshot))) return;
    return run(`delete:${snapshot.id}`, async () => {
      try {
        await deleteSnapshot(snapshot.id);
        setBackupMessage({ id: snapshot.id, alert: false, text: TRAINING_DATA_TEXT.backupDeleted });
      } catch (err) {
        logClientError('deleteSnapshot', err, { snapshot: snapshot.id });
        setBackupMessage({ id: snapshot.id, alert: true, text: writeFailure(err, TRAINING_DATA_TEXT.deleteFailed) });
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
          text: failureMessage(err, TRAINING_DATA_TEXT.partsTimedOut, TRAINING_DATA_TEXT.partsFailed),
        });
      }
    });

  return (
    <>
      <section aria-labelledby="clear-heading">
        <h2 id="clear-heading">Clear training data</h2>
        <p>{TRAINING_DATA_TEXT.intro}</p>
        {!confirming && stored && total(stored) === 0 && (
          <p ref={nothingToClear} tabIndex={-1} role="status">{TRAINING_DATA_TEXT.nothingToClear}</p>
        )}
        {!confirming && !(stored && total(stored) === 0) && (
          <BusyButton ref={clearButton} onClick={openClear} busy={busy !== null}>
            {busy === 'counts' ? 'Counting…' : 'Clear training data…'}
          </BusyButton>
        )}
        {confirming && (
          <div role="group" aria-labelledby="clear-confirm-heading">
            <h3 id="clear-confirm-heading" ref={confirmHeading} tabIndex={-1}>
              {total(confirming) > 0 ? `${clearRowsLabel(confirming)}?` : 'There’s nothing to clear'}
            </h3>
            {total(confirming) > 0 && (
              <>
                <p>This clears:</p>
                <CountList counts={confirming} />
                <p>{TRAINING_DATA_TEXT.backupKept}</p>
                <BusyButton onClick={() => confirmClear(confirming)} busy={busy !== null}>
                  {busy === 'clear' ? 'Clearing…' : clearRowsLabel(confirming)}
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
        {snapshots?.length === 0 && <p>{TRAINING_DATA_TEXT.noBackups}</p>}
        {snapshots?.some((s) => s.kind !== 'overwrite') && <p>{TRAINING_DATA_TEXT.restoreAdds}</p>}
        {snapshots && snapshots.length > 0 && (
          <ul>
            {snapshots.map((s) => {
              const download = downloads[s.id];
              const when = madeAt(s, snapshots);
              const name = `backup from ${when}`;
              return (
              <li key={s.id} data-snapshot={s.id}>
                <p>{backupDescription(s, snapshots)}</p>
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
