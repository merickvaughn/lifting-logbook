import type { DataSnapshotSummary, LiftRecordExportPartsResponse, TrainingDataCounts } from '@lifting-logbook/types';
import {
  TRAINING_DATA_TEXT,
  backupDescription,
  backupMadeAt,
  clearedMessage,
  clearRowsLabel,
  countsChangedCounts,
  deleteBackupQuestion,
  failureMessage,
  restoredMessage,
  trainingDataCountLines,
  trainingDataTotal,
  trainingDataWriteFailure,
} from '@lifting-logbook/view-models/dataExport';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, View } from 'react-native';

import { useApiClient } from '../../api';
import { Button } from '../Button';
import { Card } from '../Card';
import { SetsPartsList } from './SetsPartsList';
import { Body, Heading, Message } from './text';

type Said = { alert: boolean; text: string };

/**
 * Clear training data and the backups it leaves (#3234), as the web's Settings > Data: Clear reads
 * the counts and shows them before asking, and each backup can be restored, have its sets shared,
 * or be deleted after a question.
 */
export function TrainingDataCards() {
  const client = useApiClient();
  const router = useRouter();
  const [snapshots, setSnapshots] = useState<DataSnapshotSummary[] | null>(null);
  const [listFailed, setListFailed] = useState(false);
  // What's stored now, read on load so an empty logbook says so before Clear is pressed: null while
  // it loads or if it can't be read, when Clear shows as usual.
  const [stored, setStored] = useState<TrainingDataCounts | null>(null);
  const [confirming, setConfirming] = useState<TrainingDataCounts | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [clearMessage, setClearMessage] = useState<Said | null>(null);
  // A backup action's message: in that backup's row while it's listed, else under the heading.
  const [backupMessage, setBackupMessage] = useState<(Said & { id: string; restored?: boolean }) | null>(null);
  // Each listing gets its own number, so listing again starts a fresh parts list.
  const [downloads, setDownloads] = useState<Record<string, { key: number; listing: LiftRecordExportPartsResponse }>>({});
  const listings = useRef(0);

  const loadSnapshots = useCallback(async () => {
    try {
      setSnapshots(await client.fetchSnapshots());
      setListFailed(false);
    } catch (err) {
      console.warn('[data] fetchSnapshots failed', err);
      setListFailed(true);
    }
  }, [client]);

  const loadStored = useCallback(async () => {
    try {
      setStored(await client.fetchTrainingDataCounts());
    } catch (err) {
      console.warn('[data] fetchTrainingDataCounts failed', err);
      setStored(null);
    }
  }, [client]);

  useEffect(() => {
    void loadSnapshots();
    void loadStored();
  }, [loadSnapshots, loadStored]);

  // Read synchronously, so a double tap can't start a write twice before the buttons disable.
  const running = useRef(false);
  // A backup's part being shared: Restore and Delete wait for it, so a backup can't go mid-download.
  const [partBusy, setPartBusy] = useState(false);

  async function run(action: string, fn: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setClearMessage(null);
    setBackupMessage(null);
    setBusy(action);
    try {
      await fn();
    } finally {
      running.current = false;
      setBusy(null);
    }
  }

  /** Forgets a backup's listed parts once it has left the list. */
  const forgetParts = (id: string) =>
    setDownloads((d) => {
      const rest = { ...d };
      delete rest[id];
      return rest;
    });

  const openClear = () =>
    run('counts', async () => {
      try {
        const counts = await client.fetchTrainingDataCounts();
        setStored(counts);
        // Nothing stored: the card says so in Clear's place, with no confirmation to dead-end in.
        if (trainingDataTotal(counts) > 0) setConfirming(counts);
      } catch (err) {
        console.warn('[data] fetchTrainingDataCounts failed', err);
        setClearMessage({ alert: true, text: failureMessage(err, TRAINING_DATA_TEXT.countTimedOut, TRAINING_DATA_TEXT.countFailed) });
      }
    });

  const confirmClear = (counts: TrainingDataCounts) =>
    run('clear', async () => {
      try {
        const { snapshot } = await client.clearTrainingData(counts);
        setConfirming(null);
        setClearMessage({ alert: false, text: clearedMessage(snapshot) });
        await Promise.all([loadSnapshots(), loadStored()]);
      } catch (err) {
        console.warn('[data] clearTrainingData failed', err);
        // Something was stored or removed since the counts were read: show the current ones.
        const current = countsChangedCounts(err);
        if (current) {
          setStored(current);
          // Everything went meanwhile: the card says there's nothing to clear, as the web does.
          setConfirming(trainingDataTotal(current) > 0 ? current : null);
        }
        setClearMessage({ alert: true, text: trainingDataWriteFailure(err, TRAINING_DATA_TEXT.clearFailed) });
        // A clear the phone gave up on may still have saved a backup.
        await loadSnapshots();
      }
    });

  const restore = (snapshot: DataSnapshotSummary) =>
    run(`restore:${snapshot.id}`, async () => {
      try {
        const { restored } = await client.restoreSnapshot(snapshot.id);
        const { before, place, after } = restoredMessage(restored);
        setBackupMessage({ id: snapshot.id, alert: false, restored: true, text: `${before}${place}${after}` });
        forgetParts(snapshot.id);
      } catch (err) {
        console.warn('[data] restoreSnapshot failed', err);
        setBackupMessage({ id: snapshot.id, alert: true, text: trainingDataWriteFailure(err, TRAINING_DATA_TEXT.restoreFailed) });
      }
      await Promise.all([loadSnapshots(), loadStored()]);
    });

  const remove = (snapshot: DataSnapshotSummary) =>
    run(`delete:${snapshot.id}`, async () => {
      try {
        await client.deleteSnapshot(snapshot.id);
        setBackupMessage({ id: snapshot.id, alert: false, text: TRAINING_DATA_TEXT.backupDeleted });
        forgetParts(snapshot.id);
      } catch (err) {
        console.warn('[data] deleteSnapshot failed', err);
        setBackupMessage({ id: snapshot.id, alert: true, text: trainingDataWriteFailure(err, TRAINING_DATA_TEXT.deleteFailed) });
      }
      await loadSnapshots();
    });

  /** Asks first, since a tap lands on the wrong button more easily than a click. */
  function confirmDelete(snapshot: DataSnapshotSummary) {
    Alert.alert('Delete this backup?', deleteBackupQuestion(snapshot), [
      { text: 'Keep it', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void remove(snapshot) },
    ]);
  }

  const listParts = (snapshot: DataSnapshotSummary) =>
    run(`parts:${snapshot.id}`, async () => {
      try {
        const listing = await client.fetchSnapshotLiftRecordParts(snapshot.id);
        const key = (listings.current += 1);
        setDownloads((d) => ({ ...d, [snapshot.id]: { key, listing } }));
      } catch (err) {
        console.warn('[data] fetchSnapshotLiftRecordParts failed', err);
        setBackupMessage({
          id: snapshot.id,
          alert: true,
          text: failureMessage(err, TRAINING_DATA_TEXT.partsTimedOut, TRAINING_DATA_TEXT.partsFailed),
        });
      }
    });

  const nothingStored = !confirming && stored !== null && trainingDataTotal(stored) === 0;
  const message = (said: Said & { restored?: boolean }) => (
    <View style={{ gap: 8 }}>
      <Message alert={said.alert}>{said.text}</Message>
      {said.restored ? <Button label="Open History" variant="secondary" onPress={() => router.navigate('/history')} /> : null}
    </View>
  );

  return (
    <>
      <Card testID="clear-training-data">
        <Heading>Clear training data</Heading>
        <Body>{TRAINING_DATA_TEXT.intro}</Body>
        {nothingStored ? <Message alert={false}>{TRAINING_DATA_TEXT.nothingToClear}</Message> : null}
        {!confirming && !nothingStored ? (
          <Button label={busy === 'counts' ? 'Counting…' : 'Clear training data…'} onPress={openClear} disabled={busy !== null} />
        ) : null}
        {confirming ? (
          <View testID="clear-confirm" style={{ gap: 12 }}>
            <Heading>{`${clearRowsLabel(confirming)}?`}</Heading>
            <Body>This clears:</Body>
            <View style={{ gap: 4 }}>
              {trainingDataCountLines(confirming).map((line) => (
                <Body key={line}>{`• ${line}`}</Body>
              ))}
            </View>
            <Body>{TRAINING_DATA_TEXT.backupKept}</Body>
            <Button
              label={busy === 'clear' ? 'Clearing…' : clearRowsLabel(confirming)}
              onPress={() => void confirmClear(confirming)}
              disabled={busy !== null}
            />
            <Button label="Cancel" variant="secondary" onPress={() => setConfirming(null)} disabled={busy === 'clear'} />
          </View>
        ) : null}
        {clearMessage ? message(clearMessage) : null}
      </Card>

      <Card testID="backups">
        <Heading>Backups</Heading>
        {listFailed ? (
          <>
            <Message alert>Couldn’t load your backups.</Message>
            <Button label="Try again" variant="secondary" onPress={() => void loadSnapshots()} />
          </>
        ) : null}
        {/* A backup that's left the list (restored or deleted) has its message here. */}
        {backupMessage && !snapshots?.some((s) => s.id === backupMessage.id) ? message(backupMessage) : null}
        {snapshots?.length === 0 ? <Body>{TRAINING_DATA_TEXT.noBackups}</Body> : null}
        {snapshots?.some((s) => s.kind !== 'overwrite') ? <Body muted>{TRAINING_DATA_TEXT.restoreAdds}</Body> : null}
        {snapshots?.map((s) => {
          const download = downloads[s.id];
          const name = `backup from ${backupMadeAt(s, snapshots)}`;
          return (
            <View key={s.id} testID={`backup-${s.id}`} style={{ gap: 8 }}>
              <Body>{backupDescription(s, snapshots)}</Body>
              {s.kind !== 'overwrite' ? (
                <Button
                  label={busy === `restore:${s.id}` ? 'Restoring…' : 'Restore'}
                  accessibilityLabel={`Restore, ${name}`}
                  variant="secondary"
                  onPress={() => void restore(s)}
                  disabled={busy !== null || partBusy}
                />
              ) : null}
              <Button
                label={busy === `parts:${s.id}` ? 'Reading sets…' : 'Download sets'}
                accessibilityLabel={`Download sets, ${name}`}
                variant="secondary"
                onPress={() => void listParts(s)}
                disabled={busy !== null || partBusy}
              />
              <Button
                label={busy === `delete:${s.id}` ? 'Deleting…' : 'Delete'}
                accessibilityLabel={`Delete, ${name}`}
                variant="secondary"
                onPress={() => confirmDelete(s)}
                disabled={busy !== null || partBusy}
              />
              {download ? (
                <SetsPartsList
                  key={download.key}
                  listing={download.listing}
                  download={(part) => client.downloadSnapshotLiftRecords(s.id, part, download.listing.split)}
                  fileNamePrefix="backup-"
                  op="downloadSnapshotLiftRecords"
                  onBusyChange={setPartBusy}
                />
              ) : null}
              {backupMessage?.id === s.id ? message(backupMessage) : null}
            </View>
          );
        })}
      </Card>
    </>
  );
}
