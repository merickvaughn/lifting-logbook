'use client';

import { useEffect, useRef, useState } from 'react';
import { formatWeight } from '@lifting-logbook/core';
import type { BodyWeightNoteCandidate, BodyWeightResponse, WeightUnit } from '@lifting-logbook/types';
import { bodyWeightError } from '@lifting-logbook/view-models/measurements';
import { fetchBodyWeightNoteCandidates, recordBodyWeights } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import styles from './history.module.css';

const keyOf = (c: BodyWeightNoteCandidate) => `${c.date}:${c.weight}`;

/** Ticked to start with: a new date with one weight. A conflict or a recorded date waits for the lifter. */
const startsTicked = (c: BodyWeightNoteCandidate) => !c.conflict && c.recorded === undefined;

type Scan =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'found'; candidates: BodyWeightNoteCandidate[] }
  | { state: 'saved'; count: number };

/**
 * **Find weigh-ins in my notes** (#1630): reads the weigh-ins written in the notes of the lifter's
 * bodyweight-lift sets and lists them to tick. Nothing is saved until the lifter presses Save, which
 * records the ticked ones in one request. The notes are left as they are.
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
      setTicked(new Set(candidates.filter(startsTicked).map(keyOf)));
      setScan({ state: 'found', candidates });
    } catch (e) {
      logClientError('fetchBodyWeightNoteCandidates', e);
      setError('Reading your notes failed. Try again in a moment.');
      setScan({ state: 'idle' });
    }
  }

  function toggle(candidates: BodyWeightNoteCandidate[], candidate: BodyWeightNoteCandidate) {
    setTicked((current) => {
      const next = new Set(current);
      if (next.has(keyOf(candidate))) {
        next.delete(keyOf(candidate));
      } else {
        // One weight per date: ticking one of a conflict unticks the other.
        for (const other of candidates) if (other.date === candidate.date) next.delete(keyOf(other));
        next.add(keyOf(candidate));
      }
      return next;
    });
  }

  async function save(candidates: BodyWeightNoteCandidate[]) {
    const entries = candidates
      .filter((c) => ticked.has(keyOf(c)))
      .map(({ date, weight, unit: candidateUnit }) => ({ date, weight, unit: candidateUnit }));
    setSaving(true);
    setError(null);
    try {
      await recordBodyWeights(entries);
      onSaved(entries);
      setScan({ state: 'saved', count: entries.length });
    } catch (e) {
      logClientError('recordBodyWeights', e, { count: entries.length });
      setError(bodyWeightError(e, 'Saving the weigh-ins failed. Try again in a moment.'));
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
          {scan.state === 'loading' ? 'Reading your notes…' : 'Find weigh-ins in my notes'}
        </button>
        {scan.state === 'saved' && (
          <p ref={results} tabIndex={-1} role="status" className={styles.noteScanResult}>
            Saved {scan.count} {scan.count === 1 ? 'weigh-in' : 'weigh-ins'}.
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
          <p role="status">No weigh-ins found in your notes. Only notes on bodyweight lifts that start with a weight are read.</p>
        ) : (
          <p role="status">
            Found {candidates.length} in the notes on your bodyweight lifts, read in {unit}. Tick the ones to save;
            nothing is saved until you press Save, and your notes stay as they are.
          </p>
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
                      aria-label={`Save ${c.weight} ${c.unit} for ${c.date}`}
                    />
                  </td>
                  <td>{c.date}</td>
                  <td>
                    {c.weight} {c.unit}
                  </td>
                  <td>{c.sources.map((s) => `${s.lift}: ${s.note}`).join('; ')}</td>
                  <td>
                    {c.conflict
                      ? 'Conflict: another weight on this date'
                      : c.recorded
                        ? `Already recorded: ${formatWeight(c.recorded.weight, c.recorded.unit, unit)}`
                        : ''}
                  </td>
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
            {saving ? 'Saving…' : `Save ${count} ${count === 1 ? 'weigh-in' : 'weigh-ins'}`}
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
