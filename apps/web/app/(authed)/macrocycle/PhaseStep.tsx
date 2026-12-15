'use client';

import { useId, useState } from 'react';
import { planStretch, stretchHolds } from '@lifting-logbook/core';
import type { PhaseStretchResponse } from '@lifting-logbook/types';
import { TRAINING_PHASES } from '@lifting-logbook/types/values';
import buttons from '@/components/button.module.css';
import { createPhaseStretch, fetchPhaseStretches } from '@/lib/client-api';
import { formatDay } from '@/lib/formatSchedule';
import { logClientError } from '@/lib/log-client-error';
import { TRAINING_PHASE_LABELS, stretchLabel } from '@/lib/phases';
import { useRereadOnReturn, type Loaded } from '@/lib/useLoaded';
import { SettingsLink, StepCard, WhenLoaded } from './StepCard';
import styles from './NextMacrocycleForm.module.css';

/** The training phase stretch that holds `date`, if any. */
export function trainingPhaseOn(
  stretches: readonly PhaseStretchResponse[],
  date: string,
): PhaseStretchResponse | undefined {
  return stretches.find((s) => s.setting === 'training' && stretchHolds(s, date));
}

/** "Hypertrophy, since Mon, Nov 2", with its end when it has one. */
export function phaseText(stretch: PhaseStretchResponse): string {
  const since = `${stretchLabel(stretch)}, since ${formatDay(stretch.startDate)}`;
  return stretch.endDate === null ? since : `${since}, until ${formatDay(stretch.endDate)}`;
}

/**
 * Begins a training phase on the macrocycle's start date (#2318). The API ends an open phase the
 * day before, as it does for Settings → Phases, where dates are edited and phases deleted.
 */
export default function PhaseStep({
  read,
  startDate,
  headingLevel,
  onBack,
}: {
  /** Every stretch, of both settings. */
  read: Loaded<PhaseStretchResponse[]>;
  /** The macrocycle's start date, or '' while the date field is empty. */
  startDate: string;
  headingLevel: 'h2' | 'h3';
  onBack: () => void;
}) {
  const [phase, setPhase] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const id = useId();
  const day = startDate ? formatDay(startDate) : '';
  useRereadOnReturn(read, saving);

  async function begin(stretches: PhaseStretchResponse[]) {
    const span = { startDate, endDate: null };
    setSaving(true);
    setError(null);
    setStatus('');
    try {
      const result = await createPhaseStretch({ setting: 'training', phase, ...span });
      // An add can end an open phase, and a refusal means this list is out of date, so either way
      // the list is read again.
      // fallback-covered-by: apps/web/app/(authed)/macrocycle/NextMacrocycleForm.steps.test.tsx
      const fresh = await fetchPhaseStretches().catch((err: unknown) => {
        logClientError('fetchPhaseStretches', err, { setting: 'training' });
        return null;
      });
      if (!result.ok) {
        if (fresh) read.setData(fresh);
        setError(`${result.conflictMessage.replace(/[.!?]$/, '')}. Change its dates on Settings → Phases, then come back and press Begin phase again.`);
        return;
      }
      const plan = planStretch(
        stretches.filter((s) => s.setting === 'training'),
        span,
      );
      const ends = plan.kind === 'ok' ? plan.endOpen : undefined;
      const ended = stretches.find((s) => s.id === ends?.id);
      read.setData(
        fresh ?? [
          ...stretches.map((s) => (ends && s.id === ends.id ? { ...s, endDate: ends.endDate } : s)),
          result.data,
        ],
      );
      setPhase('');
      setStatus(
        `Saved. ${stretchLabel(result.data)} begins ${day}.` +
          (ended && ends ? ` ${stretchLabel(ended)} now ends ${formatDay(ends.endDate)}.` : ''),
      );
    } catch (err) {
      logClientError('createPhaseStretch', err, { setting: 'training' });
      setError('Couldn’t save the training phase. Try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <StepCard title="Training phase" headingLevel={headingLevel} onBack={onBack} unsaved={phase !== ''}>
      <p className={styles.text}>
        A training phase says what your training is for over a stretch of weeks, whichever program
        you’re on. It is saved as soon as you begin it here, not when you start the macrocycle.
      </p>
      {startDate === '' ? (
        <p className={styles.text}>Choose a start date for the macrocycle first.</p>
      ) : (
        <div className={styles.text}>
          <WhenLoaded read={read} what="Your training phases">
            {(stretches) => {
              const current = trainingPhaseOn(stretches, startDate);
              const plan = planStretch(
                stretches.filter((s) => s.setting === 'training'),
                { startDate, endDate: null },
              );
              const inTheWay = plan.kind === 'overlap' ? plan.with : null;
              return (
                <div className={styles.stack}>
                  <p className={styles.current}>
                    On {day}: <strong>{current ? phaseText(current) : 'no training phase'}</strong>
                  </p>
                  <div className={styles.field}>
                    <label className={styles.label} htmlFor={`${id}-phase`}>
                      Begin a training phase on {day}
                    </label>
                    <select
                      id={`${id}-phase`}
                      className={styles.input}
                      value={phase}
                      disabled={saving}
                      aria-describedby={error ? `${id}-error` : undefined}
                      onChange={(e) => {
                        setPhase(e.target.value);
                        setError(null);
                        setStatus('');
                      }}
                    >
                      <option value="">Choose a phase</option>
                      {TRAINING_PHASES.filter((p) => p !== current?.phase).map((p) => (
                        <option key={p} value={p}>
                          {TRAINING_PHASE_LABELS[p]}
                        </option>
                      ))}
                    </select>
                    {current && current.endDate === null && phase !== '' && (
                      <span className={styles.hint}>{stretchLabel(current)} ends the day before.</span>
                    )}
                  </div>
                  {inTheWay && !error && (
                    <p>
                      To begin another phase on {day}, first change the dates of {stretchLabel(inTheWay)} (from{' '}
                      {formatDay(inTheWay.startDate)}
                      {inTheWay.endDate !== null && `, until ${formatDay(inTheWay.endDate)}`}) on Settings → Phases.
                    </p>
                  )}
                  {error && (
                    <p id={`${id}-error`} className={styles.error} role="alert">
                      {error}
                    </p>
                  )}
                  <div className={styles.actions}>
                    <button
                      type="button"
                      className={buttons.primary}
                      disabled={saving || phase === ''}
                      onClick={() => void begin(stretches)}
                    >
                      {saving ? 'Saving…' : 'Begin phase'}
                    </button>
                  </div>
                </div>
              );
            }}
          </WhenLoaded>
        </div>
      )}
      <p role="status" className={styles.text}>
        {status}
      </p>
      <p className={styles.text}>
        Change a phase’s dates or delete one on{' '}
        <SettingsLink href="/settings/phases">Settings → Phases</SettingsLink>.
      </p>
    </StepCard>
  );
}
