'use client';

import { useEffect, useRef, useState } from 'react';
import type { BodyWeightNoteCandidate, BodyWeightResponse, WeightUnit } from '@lifting-logbook/types';
import { bodyWeightError } from '@lifting-logbook/view-models/measurements';
import {
  initialNoteTicks,
  NOTE_SCAN_BUTTON,
  NOTE_SCAN_NONE,
  NOTE_SCAN_READ_FAILED,
  NOTE_SCAN_READING,
  NOTE_SCAN_SAVE_FAILED,
  noteCandidateKey as keyOf,
  noteCandidateSources,
  noteCandidateStatus,
  noteCandidateTickLabel,
  noteScanFoundText,
  noteScanSaveLabel,
  noteScanSavedText,
  tickedWeighIns,
  toggleNoteTick,
} from '@lifting-logbook/view-models/weighInNotes';
import { fetchBodyWeightNoteCandidates, recordBodyWeights } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import styles from './history.module.css';

type Scan =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'found'; candidates: BodyWeightNoteCandidate[] }
  | { state: 'saved'; entries: BodyWeightResponse[] };

/**
 * **Find weigh-ins in my notes** (#1630): reads the weigh-ins written in the notes of the lifter's
 * bodyweight-lift sets and lists them to tick. Nothing is saved until the lifter presses Save, which
 * records the ticked ones in one request. The notes are left as they are. Which start ticked, and the
 * words, are in `@lifting-logbook/view-models/weighInNotes`, shared with the phone (#3211).
 */
export default function WeighInNoteScan({
  unit,
  onSaved,
}: {
  unit: WeightUnit;
  /** The weigh-ins just saved, for the list to show. */
  onSaved: (entries: BodyWeightResponse[]) => void;
}) {
  const [scan, setScan] = useState<Scan>({ state: 'idle' });
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const results = useRef<HTMLDivElement>(null);

  // The button that started it is disabled, then gone, so focus moves to what it found.
  useEffect(() => {
    if (scan.state === 'found' || scan.state === 'saved') results.current?.focus();
  }, [scan.state]);

  async function find() {
    setScan({ state: 'loading' });
    setError(null);
    try {
      const candidates = await fetchBodyWeightNoteCandidates();
      setTicked(initialNoteTicks(candidates));
      setScan({ state: 'found', candidates });
    } catch (e) {
      logClientError('fetchBodyWeightNoteCandidates', e);
      setError(NOTE_SCAN_READ_FAILED);
      setScan({ state: 'idle' });
    }
  }

  function toggle(candidates: BodyWeightNoteCandidate[], candidate: BodyWeightNoteCandidate) {
    // One weight per date: ticking one of a conflict unticks the other.
    setTicked((current) => toggleNoteTick(current, candidates, candidate));
  }

  async function save(candidates: BodyWeightNoteCandidate[]) {
    const entries = tickedWeighIns(candidates, ticked);
    setSaving(true);
    setError(null);
    try {
      await recordBodyWeights(entries);
      onSaved(entries);
      setScan({ state: 'saved', entries });
    } catch (e) {
      logClientError('recordBodyWeights', e, { count: entries.length });
      setError(bodyWeightError(e, NOTE_SCAN_SAVE_FAILED));
    } finally {
      setSaving(false);
    }
  }

  const errorLine = error && (
    <p role="alert" className={styles.bodyWeightError}>
      {error}
    </p>
  );

  if (scan.state !== 'found') {
    return (
      <div className={styles.noteScan}>
        <button type="button" className={styles.inlineButton} onClick={find} disabled={scan.state === 'loading'}>
          {scan.state === 'loading' ? NOTE_SCAN_READING : NOTE_SCAN_BUTTON}
        </button>
        {scan.state === 'saved' && (
          <p ref={results} tabIndex={-1} role="status" className={styles.noteScanResult}>
            {noteScanSavedText(scan.entries)}
          </p>
        )}
        {errorLine}
      </div>
    );
  }

  const { candidates } = scan;
  const count = candidates.filter((c) => ticked.has(keyOf(c))).length;
  return (
    <div className={styles.noteScan}>
      <div ref={results} tabIndex={-1} className={styles.noteScanResult}>
        {candidates.length === 0 ? (
          <p role="status">{NOTE_SCAN_NONE}</p>
        ) : (
          <p role="status">{noteScanFoundText(candidates.length, unit)}</p>
        )}
      </div>
      {candidates.length > 0 && (
        <div className={styles.tableWrapper}>
          <table className={styles.table} aria-label="Weigh-ins found in your notes">
            <thead>
              <tr>
                <th>Save</th>
                <th>Date</th>
                <th>Weight</th>
                <th>Found in</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {candidates.map((c) => (
                <tr key={keyOf(c)}>
                  <td>
                    <input
                      type="checkbox"
                      checked={ticked.has(keyOf(c))}
                      onChange={() => toggle(candidates, c)}
                      disabled={saving}
                      aria-label={noteCandidateTickLabel(c)}
                    />
                  </td>
                  <td>{c.date}</td>
                  <td>
                    {c.weight} {c.unit}
                  </td>
                  <td>{noteCandidateSources(c)}</td>
                  <td>{noteCandidateStatus(c, unit, ticked, candidates)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className={styles.noteScanActions}>
        {candidates.length > 0 && (
          <button
            type="button"
            className={styles.inlineButton}
            onClick={() => save(candidates)}
            disabled={saving || count === 0}
          >
            {saving ? 'Saving…' : noteScanSaveLabel(count)}
          </button>
        )}
        <button
          type="button"
          className={styles.inlineButton}
          onClick={() => {
            setScan({ state: 'idle' });
            setError(null);
          }}
          disabled={saving}
        >
          {candidates.length > 0 ? 'Cancel' : 'Close'}
        </button>
      </div>
      {errorLine}
    </div>
  );
}
