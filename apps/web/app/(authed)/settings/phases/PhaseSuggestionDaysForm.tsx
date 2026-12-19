'use client';

import { useId, useState } from 'react';
import { DEFAULT_PHASE_SUGGESTION_DAYS, PHASE_SUGGESTION_DAYS_LIMITS } from '@lifting-logbook/types/values';
import buttons from '@/components/button.module.css';
import { logClientError } from '@/lib/log-client-error';
import { savePhaseSuggestionDays } from './actions';
import styles from './Phases.module.css';

const { MIN, MAX } = PHASE_SUGGESTION_DAYS_LIMITS;

/**
 * How far ahead of a training phase the Focus page suggests its focus block (#2478). Saving the
 * phase here still offers the block at once; this sets only when the Focus page does. An empty
 * field saves nothing of the lifter's own, so the default applies.
 */
export default function PhaseSuggestionDaysForm({ initialDays }: { initialDays: number }) {
  const [value, setValue] = useState(String(initialDays));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const errorId = useId();
  const hintId = useId();

  async function handleSave() {
    setError(null);
    setSavedAt(null);
    const empty = value.trim() === '';
    const days = Number(value);
    if (!empty && (!Number.isInteger(days) || days < MIN || days > MAX)) {
      setError(`Enter a whole number of days from ${MIN} to ${MAX}.`);
      return;
    }
    setSaving(true);
    try {
      const result = await savePhaseSuggestionDays(empty ? null : days);
      setValue(String(result.phaseSuggestionDays));
      setSavedAt(new Date().toLocaleTimeString());
    } catch (err) {
      logClientError('savePhaseSuggestionDays', err);
      setError(err instanceof Error ? err.message : 'Failed to save the suggestion lead time.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className={styles.section}>
      <h2>Focus block suggestions</h2>
      <p>
        The Focus page suggests a focus block for a training phase from this many days before it
        starts, and while it runs. Saving a phase above offers the block at once, whatever this says.
      </p>
      <div className={styles.leadTime}>
        <label htmlFor="phase-suggestion-days">
          Suggest a phase’s focus block on the Focus page this many days before it starts
        </label>
        <input
          id="phase-suggestion-days"
          type="number"
          inputMode="numeric"
          step={1}
          min={MIN}
          max={MAX}
          value={value}
          aria-invalid={error !== null}
          aria-describedby={error ? `${hintId} ${errorId}` : hintId}
          onChange={(e) => {
            setValue(e.target.value);
            setSavedAt(null);
          }}
        />
        <p id={hintId} className={styles.hint}>
          {MIN} to {MAX} days; {MIN} waits for the phase to start. Leave it empty to use{' '}
          {DEFAULT_PHASE_SUGGESTION_DAYS}.
        </p>
        <button type="button" className={buttons.primary} onClick={handleSave} disabled={saving}>
          {saving ? 'Saving…' : 'Save lead time'}
        </button>
        {error && (
          <p role="alert" id={errorId} className={styles.error}>
            {error}
          </p>
        )}
        {/* Always present, so a screen reader announces the message when it appears (#1889). */}
        <div role="status">{savedAt && <p>Saved at {savedAt}.</p>}</div>
      </div>
    </section>
  );
}
