'use client';

import { useState } from 'react';
import type { LiftClassification } from '@lifting-logbook/types';
import { LIFT_CLASSIFICATIONS, collisionMessage, type CollisionKind, type CollisionRow } from '@lifting-logbook/view-models/import';
import styles from './import.module.css';

function KeepRowForm({
  row,
  onKeep,
}: {
  row: CollisionRow;
  onKeep: (name: string, classification: LiftClassification) => Promise<string | null>;
}) {
  // The spelling itself is taken: a row collides because the app already knows that name.
  const [name, setName] = useState(`${row.spelling} (custom)`);
  const [classification, setClassification] = useState<LiftClassification | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function keep() {
    if (!classification || name.trim() === '') return;
    setCreating(true);
    setError(null);
    setError(await onKeep(name.trim(), classification));
    setCreating(false);
  }

  return (
    <div className={styles.createLiftAffordance}>
      <span className={styles.createLiftPrompt}>
        Keep {row.spelling} ({row.value}{row.date ? `, ${row.date}` : ''}) as a custom lift
      </span>
      <input
        type="text"
        className={styles.ambiguousInput}
        value={name}
        aria-label={`Custom lift name for ${row.spelling}`}
        onChange={(e) => setName(e.target.value)}
      />
      <div className={styles.chipRow}>
        {LIFT_CLASSIFICATIONS.map((c) => (
          <button
            key={c.value}
            type="button"
            className={`${styles.chip} ${classification === c.value ? styles.chipActive : ''}`}
            aria-pressed={classification === c.value}
            onClick={() => setClassification(c.value)}
          >
            {c.label}
          </button>
        ))}
        <button
          type="button"
          className={styles.createLiftConfirm}
          disabled={!classification || name.trim() === ''}
          aria-label={`Keep ${row.spelling} as a custom lift`}
          onClick={keep}
        >
          {creating ? 'Creating…' : 'Keep'}
        </button>
      </div>
      {error && <span role="alert" className={styles.createLiftError}>{error}</span>}
    </div>
  );
}

/**
 * Warns that rows of a training-max or strength-goal file spell one lift differently, and lets
 * the user keep any of them as a custom lift instead (#1135, #1169).
 *
 * `rows` leaves out the ones already kept, and with one left there is nothing to warn about.
 * The wizard's fieldset disables these controls while `onKeep` runs.
 */
export default function SpellingCollisionNotice<R extends CollisionRow>({
  kind,
  label,
  rows,
  onKeep,
}: {
  kind: CollisionKind;
  label: string;
  rows: readonly R[];
  onKeep: (row: R, name: string, classification: LiftClassification) => Promise<string | null>;
}) {
  if (rows.length < 2) return null;
  return (
    <div className={styles.infoBox} role="status">
      <p>{collisionMessage(kind, label, rows)}</p>
      {rows.map((row) => (
        <KeepRowForm
          key={row.spelling}
          row={row}
          onKeep={(name, classification) => onKeep(row, name, classification)}
        />
      ))}
    </div>
  );
}
