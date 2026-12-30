'use client';

import { useState } from 'react';
import type { RedateMacrocycleResponse, UserWorkoutSchedule } from '@lifting-logbook/types';
import {
  MAX_ROTATING_WEEKS,
  SCHEDULE_DAY_LABELS,
  redateMessage as sharedRedateMessage,
  scheduleDraft as initialState,
  scheduleError as validate,
  schedulePayload,
  toggleScheduleDay as toggleDay,
  type ScheduleMode as Mode,
} from '@lifting-logbook/view-models/scheduleSettings';
import { localToday } from '@/lib/calendarDay';
import { formatDay } from '@/lib/formatSchedule';
import { logClientError } from '@/lib/log-client-error';
import buttons from '@/components/button.module.css';
import { redateMacrocycle, saveSchedule } from './actions';
import styles from './ScheduleForm.module.css';

const DAY_LABELS = SCHEDULE_DAY_LABELS;

/** What re-dating the current macrocycle did (#1032), in the lifter's words. */
export function redateMessage(result: RedateMacrocycleResponse): string {
  return sharedRedateMessage(result, formatDay);
}

export default function ScheduleForm({
  initialSchedule,
  activeProgram,
  headingLevel: Heading = 'h2',
  onSaved,
}: {
  initialSchedule: UserWorkoutSchedule | null;
  /** The program whose current macrocycle saving can re-date; null offers no re-dating. */
  activeProgram: string | null;
  /** Where the form sits in its page's outline; the next-macrocycle form nests it (#2317). */
  headingLevel?: 'h2' | 'h3' | 'h4';
  /** Told the schedule as stored, after each save. */
  onSaved?: (schedule: UserWorkoutSchedule | null) => void;
}) {
  const init = initialState(initialSchedule);
  const [mode, setMode] = useState<Mode>(init.mode);
  const [fixedDays, setFixedDays] = useState<number[]>(init.fixedDays);
  const [rotatingWeeks, setRotatingWeeks] = useState<number[][]>(init.rotatingWeeks);
  const [redate, setRedate] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [redateNote, setRedateNote] = useState<string | null>(null);

  // Switching modes resets the other mode's draft state so buildPayload never silently
  // carries selections the user no longer sees. Without this, fixed → rotating → fixed
  // would restore previously-picked days, which surprises users (and risks a future
  // auto-save sending stale data).
  function switchMode(next: Mode) {
    setMode(next);
    if (next !== 'fixed') setFixedDays([]);
    if (next !== 'rotating') setRotatingWeeks([[]]);
    setError(null);
    setSavedAt(null);
    setRedateNote(null);
  }

  function buildPayload(): UserWorkoutSchedule | null {
    return schedulePayload({ mode, fixedDays, rotatingWeeks });
  }

  async function handleSave() {
    setError(null);
    setSavedAt(null);
    setRedateNote(null);
    const payload = buildPayload();
    const validationError = validate(payload);
    if (validationError) {
      setError(validationError);
      return;
    }
    setSaving(true);
    try {
      try {
        // Re-seed local state from the canonical server response. `useState` initializers
        // only run on mount, so without this the form would keep showing optimistic local
        // state if the server normalized the payload (e.g., re-sorted days, dropped dupes)
        // or if a future code path returns a stored value different from what we sent.
        const result = await saveSchedule({ workoutSchedule: payload });
        const next = initialState(result.workoutSchedule);
        setMode(next.mode);
        setFixedDays(next.fixedDays);
        setRotatingWeeks(next.rotatingWeeks);
        setSavedAt(new Date().toLocaleTimeString());
        onSaved?.(result.workoutSchedule);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to save schedule.');
        return;
      }
      // A schedule otherwise dates a macrocycle only when it starts (#1032).
      if (activeProgram && redate) {
        try {
          // The lifter's own day, which the re-dated workouts start on or after: the server's
          // UTC day is a day ahead in a US evening.
          setRedateNote(redateMessage(await redateMacrocycle(activeProgram, localToday())));
        } catch (err) {
          logClientError('redateMacrocycle', err, { program: activeProgram });
          setError(
            'Your schedule is saved, but re-dating your current macrocycle failed. Save again to retry.',
          );
        }
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className={styles.form}>
      <Heading>Workout Schedule</Heading>
      <p>
        Choose which days of the week you usually train. Lifting Logbook uses this to
        distribute upcoming workouts across the calendar.
      </p>

      <fieldset className={styles.fieldset}>
        <legend className={styles.legend}>Mode</legend>
        <label className={styles.option}>
          <input
            type="radio"
            name="mode"
            checked={mode === 'none'}
            onChange={() => switchMode('none')}
          />
          No schedule (date is set when you log)
        </label>
        <label className={styles.option}>
          <input
            type="radio"
            name="mode"
            checked={mode === 'fixed'}
            onChange={() => switchMode('fixed')}
          />
          Fixed days
        </label>
        <label className={styles.option}>
          <input
            type="radio"
            name="mode"
            checked={mode === 'rotating'}
            onChange={() => switchMode('rotating')}
          />
          Rotating weeks
        </label>
      </fieldset>

      {mode === 'fixed' && (
        <fieldset className={`${styles.fieldset} ${styles.days}`}>
          <legend className={styles.legend}>Training days</legend>
          {DAY_LABELS.map((label, idx) => (
            <label key={idx} className={styles.option}>
              <input
                type="checkbox"
                checked={fixedDays.includes(idx)}
                onChange={() => {
                  setFixedDays((d) => toggleDay(d, idx));
                  setError(null);
                }}
              />
              {label}
            </label>
          ))}
        </fieldset>
      )}

      {mode === 'rotating' && (
        <div className={styles.weeks}>
          {rotatingWeeks.map((week, weekIdx) => (
            <fieldset key={weekIdx} className={`${styles.fieldset} ${styles.days}`}>
              <legend className={styles.legend}>Week {weekIdx + 1}</legend>
              {DAY_LABELS.map((label, dayIdx) => (
                <label key={dayIdx} className={styles.option}>
                  <input
                    type="checkbox"
                    checked={week.includes(dayIdx)}
                    onChange={() => {
                      setRotatingWeeks((weeks) =>
                        weeks.map((w, i) => (i === weekIdx ? toggleDay(w, dayIdx) : w)),
                      );
                      setError(null);
                    }}
                  />
                  {label}
                </label>
              ))}
              {rotatingWeeks.length > 1 && (
                <button
                  type="button"
                  className={buttons.button}
                  aria-label={`Remove week ${weekIdx + 1}`}
                  onClick={() => {
                    setRotatingWeeks((weeks) => weeks.filter((_, i) => i !== weekIdx));
                    setError(null);
                  }}
                >
                  Remove week
                </button>
              )}
            </fieldset>
          ))}
          {rotatingWeeks.length < MAX_ROTATING_WEEKS && (
            <button type="button" className={buttons.button} onClick={() => setRotatingWeeks((w) => [...w, []])}>
              Add week
            </button>
          )}
        </div>
      )}

      {activeProgram && (
        <label className={styles.option}>
          <input type="checkbox" checked={redate} onChange={(e) => setRedate(e.target.checked)} />
          Also re-date the workouts left in my current macrocycle. Logged, skipped and rescheduled
          workouts keep their dates.
        </label>
      )}

      <div>
        <button type="button" className={buttons.primary} onClick={handleSave} disabled={saving}>
          {saving ? 'Saving…' : 'Save schedule'}
        </button>
        {error && <p role="alert">{error}</p>}
        <div role="status">
          {savedAt && <p>Saved at {savedAt}.</p>}
          {redateNote && <p>{redateNote}</p>}
        </div>
      </div>
    </section>
  );
}
