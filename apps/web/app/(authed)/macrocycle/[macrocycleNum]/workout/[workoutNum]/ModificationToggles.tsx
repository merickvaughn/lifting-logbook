'use client';

import { useState } from 'react';
import type { LiftModificationResponse } from '@lifting-logbook/types';
import { createLiftModification } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { writeFailureMessage } from '@/lib/macrocycleUrl';
import { selectOnFocus } from '@/lib/selectOnFocus';
import styles from './SetRows.module.css';

/**
 * A row of toggle buttons, one per modification, each `aria-pressed`. The description of each one
 * that is on shows under the row (#1152).
 */
export function ModificationToggles({
  label,
  modifications,
  active,
  disabled,
  onToggle,
  amounts,
  onAmountChange,
  children,
}: {
  label: string;
  modifications: readonly (Pick<LiftModificationResponse, 'id' | 'name' | 'description'> & { takesAmount?: boolean })[];
  active: readonly string[];
  disabled?: boolean;
  onToggle: (id: string) => void;
  /** The amount field's text by id; with `onAmountChange`, shows a field under each toggle on that takes one (#2157). */
  amounts?: Readonly<Record<string, string>>;
  onAmountChange?: (id: string, value: string) => void;
  children?: React.ReactNode;
}) {
  return (
    <div className={styles.modRow} role="group" aria-label={label}>
      {modifications.map((m) => (
        <button
          key={m.id}
          className={styles.modToggle}
          type="button"
          aria-pressed={active.includes(m.id)}
          disabled={disabled}
          onClick={() => onToggle(m.id)}
        >
          {m.name}
        </button>
      ))}
      {amounts &&
        onAmountChange &&
        modifications
          .filter((m) => m.takesAmount && active.includes(m.id))
          .map((m) => (
            <label key={m.id} className={styles.modAmount}>
              {m.name} amount (lb)
              <input
                className={styles.modInput}
                type="number"
                inputMode="decimal"
                min={0}
                step="any"
                value={amounts[m.id] ?? ''}
                disabled={disabled}
                onFocus={selectOnFocus}
                onChange={(e) => onAmountChange(m.id, e.target.value)}
              />
            </label>
          ))}
      {children}
      {modifications
        .filter((m) => m.description && active.includes(m.id))
        .map((m) => (
          <p key={m.id} className={styles.modDescription}>
            {m.description}
          </p>
        ))}
    </div>
  );
}

/** The inline **Add**: a name, created as a modification of `lift` that moves no max (#1152). */
export function AddModification({
  program,
  lift,
  onAdded,
}: {
  program: string;
  lift: string;
  onAdded: (modification: LiftModificationResponse) => void;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) {
    return (
      // Says what it adds: "+ Add" read as ambiguous beside + Set, + Lift and + Group (#3067).
      <button className={styles.modAdd} type="button" aria-label="Add modification" onClick={() => setOpen(true)}>
        + Modification
      </button>
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Enter a name.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const result = await createLiftModification({ lift, name: trimmed });
      setSubmitting(false);
      if (!result.ok) {
        setError(result.conflictMessage);
        return;
      }
      setName('');
      setOpen(false);
      onAdded(result.data);
    } catch (err) {
      logClientError('createLiftModification', err, { program, lift });
      setError(writeFailureMessage(err, 'Failed to add the modification. Try again.'));
      setSubmitting(false);
    }
  }

  return (
    <form className={styles.modForm} onSubmit={handleSubmit}>
      <input
        className={styles.modInput}
        type="text"
        aria-label="Modification name"
        placeholder="e.g. Paused"
        maxLength={100}
        value={name}
        onChange={(e) => setName(e.target.value)}
        disabled={submitting}
        autoFocus
      />
      <button className={styles.modAdd} type="submit" aria-label="Save modification" disabled={submitting}>
        {submitting ? '…' : 'Save'}
      </button>
      <button className={styles.modAdd} type="button" onClick={() => setOpen(false)} disabled={submitting}>
        Cancel
      </button>
      {error && <p role="alert" className={styles.setError}>{error}</p>}
    </form>
  );
}
