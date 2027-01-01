'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { liftMatchesQuery } from '@/lib/liftNames';
import styles from '../onboarding.module.css';
import {
  implausibleEntryNote,
  isDumbbell,
  isWeightOnly,
  liftsStepHint,
  type DiscoveryMethod,
  type LiftRow,
} from '@lifting-logbook/view-models/onboarding';

type Props = {
  method: DiscoveryMethod;
  lifts: LiftRow[];
  catalog: string[];
  onChange: (index: number, field: keyof Omit<LiftRow, 'lift'>, value: string) => void;
  onAdd: (lift: string) => void;
  onRemove: (index: number) => void;
  /** The lift last removed, which Undo puts back, or null once anything else changes (#3322). */
  removed: string | null;
  onUndo: () => void;
};

export function StepLifts({ method, lifts, catalog, onChange, onAdd, onRemove, removed, onUndo }: Props) {
  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState(false);
  const listboxId = useId();
  const noteId = useId();
  // The removed row's button is gone, so focus goes to Undo rather than to the page (#3322).
  const undoRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (removed) undoRef.current?.focus();
  }, [removed]);
  // Undo goes too, so focus moves to the restored lift's weight once it is back.
  const weightInputs = useRef(new Map<string, HTMLInputElement>());
  const [restoring, setRestoring] = useState<string | null>(null);
  useEffect(() => {
    const input = restoring ? weightInputs.current.get(restoring) : undefined;
    if (!input) return;
    input.focus();
    setRestoring(null);
  }, [restoring, lifts]);

  const selected = new Set(lifts.map((row) => row.lift));
  // Any spelling matches, so an alias finds its catalog lift rather than offering a custom one (#2117).
  const available = catalog.filter((lift) => !selected.has(lift) && liftMatchesQuery(lift, query));

  // Free-text custom lift: when the typed name matches no catalog entry and is
  // not already added, offer it as a custom lift. The training-maxes PATCH
  // appends unknown lift names, so a custom name persists like any catalog lift.
  const trimmed = query.trim();
  const normalized = trimmed.toLowerCase();
  const alreadySelected = lifts.some((row) => row.lift.toLowerCase() === normalized);
  const matchesCatalog = catalog.some((lift) => lift.toLowerCase() === normalized);
  const canAddCustom = trimmed.length > 0 && !alreadySelected && !matchesCatalog && available.length === 0;

  function handleAdd(lift: string) {
    onAdd(lift);
    setQuery('');
  }

  const weightOnly = isWeightOnly(method);
  const hint = liftsStepHint(method);
  const notes = lifts.map((row) => implausibleEntryNote(row, method));

  return (
    <>
      <h2 className={styles.stepTitle}>Enter your lifts</h2>
      <p className={styles.stepHint}>{hint}</p>
      <div className={styles.dataRows}>
        {lifts.map((row, index) => {
          const note = notes[index];
          const describedBy = note ? `${noteId}-${index}` : undefined;
          return (
          <div key={row.lift} className={styles.dataRow}>
            <span className={styles.dataRowLabel}>{row.lift}</span>
            <input
              ref={(el) => {
                if (el) weightInputs.current.set(row.lift, el);
                else weightInputs.current.delete(row.lift);
              }}
              aria-describedby={describedBy}
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              placeholder="Weight"
              className={styles.numberInput}
              value={row.weight}
              onChange={(e) => onChange(index, 'weight', e.target.value)}
              aria-label={`${row.lift} weight${isDumbbell(row.lift) ? ', one dumbbell' : ''}`}
            />
            <span className={styles.unitLabel}>{isDumbbell(row.lift) ? 'lb, one dumbbell' : 'lb'}</span>
            {!weightOnly && (
              <>
                <span className={styles.unitLabel}>×</span>
                <input
                  aria-describedby={describedBy}
                  type="number"
                  inputMode="numeric"
                  min="1"
                  max="20"
                  placeholder="Reps"
                  className={styles.numberInput}
                  value={row.reps}
                  onChange={(e) => onChange(index, 'reps', e.target.value)}
                  aria-label={`${row.lift} reps`}
                />
                <span className={styles.unitLabel}>reps</span>
              </>
            )}
            <button
              type="button"
              className={styles.removeLiftBtn}
              onClick={() => onRemove(index)}
              aria-label={`Remove ${row.lift}`}
            >
              ×
            </button>
            {note && (
              <p id={describedBy} className={styles.entryNote}>
                {note}
              </p>
            )}
          </div>
          );
        })}
      </div>
      {/* Live regions stay mounted so a screen reader hears text added to them; one added together
          with its text can go unannounced. The notes are also each input's description. */}
      <p className={styles.srOnly} aria-live="polite">
        {notes.filter((note) => note !== null).join(' ')}
      </p>
      <div role="status">
        {removed && (
          <p className={styles.undoNote}>
            Removed {removed}.{' '}
            <button ref={undoRef} type="button" className={styles.undoBtn} onClick={() => {
                setRestoring(removed);
                onUndo();
              }}>
              Undo
            </button>
          </p>
        )}
      </div>

      <div className={styles.liftPicker}>
        <input
          role="combobox"
          aria-expanded={focused && (available.length > 0 || canAddCustom || query.length > 0)}
          aria-haspopup="listbox"
          aria-controls={listboxId}
          aria-autocomplete="list"
          type="search"
          placeholder="Add a lift…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          className={styles.liftSearchInput}
          aria-label="Add a lift"
        />
        {focused && (available.length > 0 || canAddCustom || query.length > 0) && (
          <>
            <ul id={listboxId} role="listbox" aria-label="Available lifts" className={styles.liftPickerList}>
              {available.map((lift) => (
                <li
                  key={lift}
                  role="option"
                  aria-selected={false}
                  className={styles.liftPickerItem}
                  onMouseDown={(e) => { e.preventDefault(); handleAdd(lift); }}
                >
                  {lift}
                </li>
              ))}
              {canAddCustom && (
                <li
                  role="option"
                  aria-selected={false}
                  className={styles.liftPickerItem}
                  onMouseDown={(e) => { e.preventDefault(); handleAdd(trimmed); }}
                >
                  Add &ldquo;{trimmed}&rdquo; as a custom lift
                </li>
              )}
            </ul>
            {available.length === 0 && !canAddCustom && (
              <p className={styles.liftPickerEmpty}>No lifts match &ldquo;{query}&rdquo;</p>
            )}
          </>
        )}
      </div>

      {!weightOnly && (
        <p className={styles.infoBox}>
          We use the Brzycki formula:{' '}
          <strong>1RM = weight × 36 ÷ (37 − reps)</strong>. Stay under 10 reps for accuracy.
        </p>
      )}
    </>
  );
}
