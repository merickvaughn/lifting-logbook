'use client';

import Link from 'next/link';
import { useState } from 'react';
import { convertWeight, weighInBounds } from '@lifting-logbook/core';
import type { WeightUnit } from '@lifting-logbook/types';
import { bodyWeightError } from '@lifting-logbook/view-models/measurements';
import { recordBodyWeight } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { weighInError } from './weighInError';
import rowStyles from './SetRows.module.css';
import styles from './WorkoutLogger.module.css';

/**
 * A weigh-in as the field shows it: as recorded when in the lifter's unit (History takes two
 * decimals, and a recorded weight is never rounded), else converted to a tenth.
 */
function shownWeight(weighIn: { weight: number; unit: WeightUnit } | undefined, unit: WeightUnit): string {
  if (!weighIn) return '';
  if (weighIn.unit === unit) return String(weighIn.weight);
  return String(Math.round(convertWeight(weighIn.weight, weighIn.unit, unit) * 10) / 10);
}

/** The row's weight field, which the logger focuses after the weigh-in offer is answered (#3004). */
export const BODY_WEIGHT_ROW_INPUT_ID = 'workout-body-weight';

/**
 * The workout date's body weight (#2707), under the Date row: a lifter at the gym weighs in where
 * they log. Saving replaces the date's weigh-in (`PUT /body-weight/:date`), so a change edits it.
 * `onSaved` gets the weight as entered, in `unit`. `justSaved` opens the row saying "Saved", for a
 * weigh-in the session-start prompt has just saved (#2913).
 */
export default function BodyWeightRow({
  date,
  weighIn,
  unit,
  justSaved = false,
  held = false,
  onSaved,
}: {
  date: string;
  weighIn?: { weight: number; unit: WeightUnit };
  unit: WeightUnit;
  justSaved?: boolean;
  /** A weigh-in is being moved to this date, which a save now could race (#3004). */
  held?: boolean;
  onSaved: (weight: number, unit: WeightUnit) => void;
}) {
  const recorded = shownWeight(weighIn, unit);
  const [input, setInput] = useState(recorded);
  // A weigh-in read after the row mounted (the page refreshed) is shown, unless one is being typed.
  const [seen, setSeen] = useState(recorded);
  if (recorded !== seen) {
    setSeen(recorded);
    if (input === seen) setInput(recorded);
  }
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(justSaved);
  const [error, setError] = useState<string | null>(null);
  const { min, max } = weighInBounds(unit);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (held) return;
    const weight = Number(input);
    setSaved(false);
    const invalid = weighInError(input, unit);
    if (invalid) {
      setError(invalid);
      return;
    }
    setError(null);
    // Unchanged: it is already the date's weigh-in, and rewriting a converted one would round it.
    if (weighIn && input === recorded) {
      setSaved(true);
      return;
    }
    setSaving(true);
    try {
      await recordBodyWeight({ date, weight, unit });
      setSaved(true);
      onSaved(weight, unit);
    } catch (err) {
      logClientError('recordBodyWeight', err, { date });
      setError(bodyWeightError(err, 'Couldn’t save your body weight. Try again.'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className={`${styles.dateRow} ${styles.bodyWeightRow}`} onSubmit={handleSubmit} noValidate>
      <label className={styles.dateLabel} htmlFor={BODY_WEIGHT_ROW_INPUT_ID}>
        Body weight ({unit})
      </label>
      <input
        id={BODY_WEIGHT_ROW_INPUT_ID}
        className={`${styles.dateInput} ${styles.bodyWeightInput}`}
        type="number"
        inputMode="decimal"
        min={min}
        max={max}
        // Any precision, as History takes, so a two-decimal weigh-in isn't shown as invalid (#2873).
        step="any"
        value={input}
        aria-invalid={error !== null}
        aria-describedby={error ? 'workout-body-weight-error' : undefined}
        onChange={(e) => {
          setInput(e.target.value);
          setSaved(false);
        }}
      />
      {/* Named for the field: the logger has other Save buttons. Starts with its visible word (WCAG 2.5.3). */}
      <button
        type="submit"
        className={`${styles.bodyWeightSave} focus-ring`}
        disabled={saving || held}
        aria-label="Save body weight"
      >
        {saving ? 'Saving…' : 'Save'}
      </button>
      {/* Seen here; the logger's status line says it (#1945: no second, empty live region). */}
      {/* Always laid out, so "Saved" appearing doesn't move the page. */}
      <span className={styles.bodyWeightStatus}>{saved ? 'Saved' : ''}</span>
      <Link href="/history?tab=measurements#weight-heading" className={`${styles.bodyWeightHistory} focus-ring`}>
        Past weigh-ins
      </Link>
      {error && (
        <p id="workout-body-weight-error" role="alert" className={rowStyles.setError}>
          {error}
        </p>
      )}
    </form>
  );
}
