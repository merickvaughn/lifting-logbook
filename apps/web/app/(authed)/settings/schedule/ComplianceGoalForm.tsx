'use client';

import { useId, useState } from 'react';
import { COMPLIANCE_WINDOW_DAYS } from '@lifting-logbook/core';
import { COMPLIANCE_GOAL_LIMITS, DEFAULT_COMPLIANCE_GOAL } from '@lifting-logbook/types/values';
import { parseComplianceGoal } from '@lifting-logbook/view-models';
import buttons from '@/components/button.module.css';
import { logClientError } from '@/lib/log-client-error';
import { saveComplianceGoal } from './actions';
import styles from './ScheduleForm.module.css';

const { MIN, MAX } = COMPLIANCE_GOAL_LIMITS;

/**
 * The share of due workouts the lifter aims to do (#3339, requirement-321), which the dashboard
 * and History measure compliance against. An empty field saves nothing of the lifter's own, so
 * the default applies. `initialGoal` is null when the saved goal couldn't be read: the form then
 * says so instead of showing a goal that may not be the lifter's.
 */
export default function ComplianceGoalForm({ initialGoal }: { initialGoal: number | null }) {
  const [value, setValue] = useState(initialGoal === null ? '' : String(initialGoal));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const errorId = useId();
  const hintId = useId();

  async function handleSave() {
    setError(null);
    setSavedAt(null);
    const typed = parseComplianceGoal(value);
    if ('error' in typed) {
      setError(typed.error);
      return;
    }
    setSaving(true);
    try {
      const result = await saveComplianceGoal(typed.goal);
      setValue(String(result.complianceGoal));
      setSavedAt(new Date().toLocaleTimeString());
    } catch (err) {
      logClientError('saveComplianceGoal', err);
      setError(err instanceof Error ? err.message : 'Failed to save the compliance goal.');
    } finally {
      setSaving(false);
    }
  }

  return (
    // History's "Change your goal" links here, below the training days (#3466).
    <section id="goal" className={styles.goal}>
      <h2>Compliance goal</h2>
      <p>
        The share of your due workouts you aim to do. The dashboard and History measure the last{' '}
        {COMPLIANCE_WINDOW_DAYS} days against it.
      </p>
      {initialGoal === null ? (
        // An empty field here would save the default over the lifter's own goal (#3474 review).
        <p role="alert" className={styles.error}>
          We couldn’t load your saved goal just now. Reload the page to see or change it.
        </p>
      ) : (
        <>
          <label htmlFor="compliance-goal">Goal, in percent of due workouts done</label>
          <input
            id="compliance-goal"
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
              // A refusal is about the value it refused; editing the field moves past it.
              setError(null);
            }}
          />
          <p id={hintId} className={styles.hint}>
            {MIN} to {MAX}. Leave it empty to use {DEFAULT_COMPLIANCE_GOAL}.
          </p>
          {/* Beside the field, above the button: below it, a phone's screen bottom cut it off (#3466). */}
          {error && (
            <p role="alert" id={errorId} className={styles.error}>
              {error}
            </p>
          )}
          <button type="button" className={buttons.primary} onClick={handleSave} disabled={saving}>
            {saving ? 'Saving…' : 'Save goal'}
          </button>
          {/* Always present, so a screen reader announces the message when it appears (#1889). */}
          <div role="status">{savedAt && <p>Saved at {savedAt}.</p>}</div>
        </>
      )}
    </section>
  );
}
