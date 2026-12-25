'use client';

import { useRef, useState } from 'react';
import type { WeightUnit } from '@lifting-logbook/types';
import { weighInBounds } from '@lifting-logbook/core';
import { logClientError } from '@/lib/log-client-error';
import { weighInError } from './weighInError';
import WorkoutDateRow from './WorkoutDateRow';
import styles from './WorkoutLogger.module.css';

/** A YYYY-MM-DD day as "Mon, Jan 6, 2025", read in UTC: with the year, as a past workout may be in another. */
function dayWithYear(isoDate: string): string {
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** The prompt's weight field, which the logger focuses after the weigh-in offer is answered (#3004). */
export const BODY_WEIGHT_GATE_INPUT_ID = 'bw-input';

/**
 * Asks for the day's body weight before a workout with a bodyweight lift can log (#1608). `date` is
 * the workout's date, which the weigh-in is saved for: a past workout's isn't today's (#2913). The
 * lifter can change it here first, as on the logger's Date row (#2943).
 */
export default function BodyWeightGate({
  date,
  dateError,
  onDateChange,
  onSubmit,
  unit,
  notice,
  held = false,
}: {
  /** Shown under the date: a weigh-in this workout left on another day (#3004). */
  notice?: React.ReactNode;
  /** A weigh-in is being moved to this date, which a save now could race (#3004). */
  held?: boolean;
  date: string;
  /** Why the last date change failed, if it did. */
  dateError: string | null;
  onDateChange: (date: string) => void;
  onSubmit: (weight: number) => Promise<void>;
  unit: WeightUnit;
}) {
  const [input, setInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);

  // The same bounds the note scan reads weigh-ins within, in the preferred unit.
  const { min: minWeight, max: maxWeight } = weighInBounds(unit);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (held) return;
    // Checked here, not by the browser, so the message is the app's and is tied to the field (#2873).
    const invalid = weighInError(input, unit);
    if (invalid) {
      setError(invalid);
      // Back to the field, so the weight can be corrected at once.
      field.current?.focus();
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await onSubmit(Number(input));
    } catch (err) {
      logClientError('recordBodyWeight', err);
      setError('Failed to save body weight. Try again.');
      setSubmitting(false);
    }
  }

  return (
    <div className={styles.gate}>
      <h2 className={styles.gateHeading}>Body Weight</h2>
      <p className={styles.gateHint}>
        This workout includes bodyweight lifts. Enter your weight to
        calculate added load. It’s saved as your weigh-in for {dayWithYear(date)}. Trained on
        another day? Change the date first: the workout moves to it too.
      </p>
      <WorkoutDateRow date={date} error={dateError} onChange={onDateChange} />
      {notice}
      <form className={styles.gateForm} onSubmit={handleSubmit} noValidate>
        <label className={styles.gateLabel} htmlFor={BODY_WEIGHT_GATE_INPUT_ID}>
          Body weight ({unit})
        </label>
        <input
          id={BODY_WEIGHT_GATE_INPUT_ID}
          ref={field}
          className={styles.gateInput}
          type="number"
          inputMode="decimal"
          min={minWeight}
          max={maxWeight}
          // Any precision, as History takes: a step of 0.5 made the browser refuse 177.6 (#2873).
          step="any"
          value={input}
          aria-invalid={error !== null}
          aria-describedby={error ? 'bw-input-error' : undefined}
          onChange={(e) => setInput(e.target.value)}
          autoFocus
        />
        {error && <p id="bw-input-error" role="alert" className={styles.gateError}>{error}</p>}
        <button
          className={styles.gateSubmit}
          type="submit"
          disabled={submitting || held}
        >
          {submitting ? 'Saving…' : 'Continue'}
        </button>
      </form>
    </div>
  );
}
