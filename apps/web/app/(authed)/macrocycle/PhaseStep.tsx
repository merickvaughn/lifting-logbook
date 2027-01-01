'use client';

import { useId, useState } from 'react';
import type { PhaseStretchResponse } from '@lifting-logbook/types';
import { TRAINING_PHASES } from '@lifting-logbook/types/values';
import {
  CHOOSE_START_DATE_FIRST,
  PHASE_STEP_INTRO,
  phaseBeginOutcome,
  phaseEndsHint,
  phaseInTheWayText,
  phaseText,
  trainingPhaseOn,
} from '@lifting-logbook/view-models';
import buttons from '@/components/button.module.css';
import { createPhaseStretch, fetchPhaseStretches } from '@/lib/client-api';
import { formatDay } from '@/lib/formatSchedule';
import { logClientError } from '@/lib/log-client-error';
import { TRAINING_PHASE_LABELS, stretchInTheWay } from '@/lib/phases';
import { useRereadOnReturn, type Loaded } from '@/lib/useLoaded';
import { SettingsLink, StepCard, WhenLoaded } from './StepCard';
import styles from './NextMacrocycleForm.module.css';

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
    setSaving(true);
    setError(null);
    setStatus('');
    // fallback-covered-by: apps/web/app/(authed)/macrocycle/NextMacrocycleForm.steps.test.tsx
    const result = await createPhaseStretch({ setting: 'training', phase, startDate, endDate: null }).catch((err: unknown) => {
      logClientError('createPhaseStretch', err, { setting: 'training' });
      return null;
    });
    // The list is read again whatever the answer: an add can end an open phase, a refusal means
    // this list is out of date, and a lost answer can follow a phase that was stored.
    const fresh = await readBack();
    setSaving(false);
    if (fresh) read.setData(fresh);

    const outcome = phaseBeginOutcome({ stretches, result, fresh, phase, startDate, formatDay });
    if (outcome.kind === 'error') {
      setError(outcome.message);
      return;
    }
    if (!fresh) read.setData(outcome.stretches);
    setChosen('');
    setStatus(outcome.status);
  }

  return (
    <StepCard title="Training phase" headingLevel={headingLevel} onBack={onBack} unsaved={phase !== ''} saving={saving}>
      <p className={styles.text}>{PHASE_STEP_INTRO}</p>
      {startDate === '' ? (
        <p className={styles.text}>{CHOOSE_START_DATE_FIRST}</p>
      ) : (
        <div className={styles.text}>
          <WhenLoaded read={read} what="Your training phases">
            {(stretches) => {
              const current = trainingPhaseOn(stretches, startDate);
              const inTheWay = stretchInTheWay(stretches, 'training', { startDate, endDate: null });
              return (
                <div className={styles.stack}>
                  <p className={styles.current}>
                    On {day}: <strong>{current ? phaseText(current, formatDay) : 'no training phase'}</strong>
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
                      <span className={styles.hint}>{phaseEndsHint(current)}</span>
                    )}
                  </div>
                  {inTheWay && !error && (
                    <p>{phaseInTheWayText(inTheWay, day, formatDay)}</p>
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
