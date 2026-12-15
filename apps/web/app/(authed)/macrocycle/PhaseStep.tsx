'use client';

import { useId, useState } from 'react';
import { planStretch, stretchHolds } from '@lifting-logbook/core';
import type { PhaseStretchResponse } from '@lifting-logbook/types';
import { TRAINING_PHASES } from '@lifting-logbook/types/values';
import buttons from '@/components/button.module.css';
import { createPhaseStretch, fetchPhaseStretches } from '@/lib/client-api';
import { formatDay } from '@/lib/formatSchedule';
import { logClientError } from '@/lib/log-client-error';
import { TRAINING_PHASE_LABELS, endedStretch, stretchInTheWay, stretchLabel } from '@/lib/phases';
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
  const [chosen, setChosen] = useState('');
  // The list can change while a phase is chosen: one that has begun since isn't a choice any more.
  const phase = read.data && trainingPhaseOn(read.data, startDate)?.phase === chosen ? '' : chosen;
  const [saving, setSaving] = useState(false);
  const [failure, setError] = useState<string | null>(null);
  const error = phase === '' ? null : failure;
  const [status, setStatus] = useState('');
  const id = useId();
  const day = startDate ? formatDay(startDate) : '';
  useRereadOnReturn(read, saving);

  /** Every stretch as stored now, or null when they can't be read. */
  async function readBack(): Promise<PhaseStretchResponse[] | null> {
    try {
      return await fetchPhaseStretches();
    } catch (err) {
      // fallback-covered-by: apps/web/app/(authed)/macrocycle/NextMacrocycleForm.steps.test.tsx
      logClientError('fetchPhaseStretches', err, { setting: 'training' });
      return null;
    }
  }

  async function begin(stretches: PhaseStretchResponse[]) {
    const span = { startDate, endDate: null };
    setSaving(true);
    setError(null);
    setStatus('');
    // fallback-covered-by: apps/web/app/(authed)/macrocycle/NextMacrocycleForm.steps.test.tsx
    const result = await createPhaseStretch({ setting: 'training', phase, ...span }).catch((err: unknown) => {
      logClientError('createPhaseStretch', err, { setting: 'training' });
      return null;
    });
    // The list is read again whatever the answer: an add can end an open phase, a refusal means
    // this list is out of date, and a lost answer can follow a phase that was stored.
    const fresh = await readBack();
    setSaving(false);
    if (fresh) read.setData(fresh);

    // The phase on the start date isn't offered, so one like it there now is this one: a lost
    // answer, or a refusal because an earlier try was stored after all.
    const saved = result?.ok
      ? result.data
      : fresh?.find((s) => s.setting === 'training' && s.phase === phase && s.startDate === startDate);
    if (!saved && result && !result.ok) {
      const inTheWay = fresh && stretchInTheWay(fresh, 'training', span);
      const why = inTheWay
        ? `This overlaps ${phaseText(inTheWay)}`
        : result.conflictMessage.replace(/[.!?]$/, '');
      setError(`${why}. Change its dates on Settings → Phases, then come back and press Begin phase again.`);
      return;
    }
    if (!saved) {
      setError(
        fresh
          ? 'Couldn’t save the training phase. Try again.'
          : 'Couldn’t confirm the training phase was saved. Press Begin phase again: it won’t be saved twice.',
      );
      return;
    }
    let ended = fresh ? endedStretch(stretches, fresh, saved) : undefined;
    if (!fresh) {
      // Work out what the API did from the list it was sent from.
      const plan = planStretch(
        stretches.filter((s) => s.setting === 'training'),
        span,
      );
      const ends = plan.kind === 'ok' ? plan.endOpen : undefined;
      const open = stretches.find((s) => s.id === ends?.id);
      if (ends && open) ended = { ...open, endDate: ends.endDate };
      const now = ended;
      read.setData([...stretches.map((s) => (s.id === now?.id ? now : s)), saved]);
    }
    setChosen('');
    setStatus(
      `Saved. ${stretchLabel(saved)} begins ${day}.` +
        (ended ? ` ${stretchLabel(ended)} now ends ${formatDay(ended.endDate)}.` : ''),
    );
  }

  return (
    <StepCard title="Training phase" headingLevel={headingLevel} onBack={onBack} unsaved={phase !== ''} saving={saving}>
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
              const inTheWay = stretchInTheWay(stretches, 'training', { startDate, endDate: null });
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
                        setChosen(e.target.value);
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
