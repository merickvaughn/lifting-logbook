'use client';

import { useState } from 'react';
import type { BodyWeightResponse, StrengthGoalResponse, WeightUnit } from '@lifting-logbook/types';
import { GOALS_STEP_INTRO, NO_GOALS, goalLines, type StartingMax } from '@lifting-logbook/view-models';
import StrengthGoalsForm from '@/app/(authed)/settings/strength-goals/StrengthGoalsForm';
import { deleteStrengthGoal, upsertStrengthGoal } from '@/lib/client-api';
import { useRereadOnReturn, type Loaded } from '@/lib/useLoaded';
import { SettingsLink, StepCard, WhenLoaded } from './StepCard';
import styles from './NextMacrocycleForm.module.css';

export type { StartingMax };

/** The latest weigh-in, if any. It only adds hints to the cards, so they don't wait for it. */
export interface WeighIn {
  latest: BodyWeightResponse | null;
}

/** Each lift's goal beside the max it starts from; lifts with no goal are left out. */
export function GoalList({
  goals,
  maxes,
  unit,
}: {
  goals: StrengthGoalResponse[];
  maxes: StartingMax[];
  unit: WeightUnit;
}) {
  const rows = goalLines(goals, maxes, unit);
  if (rows.length === 0) return <>{NO_GOALS}</>;
  return (
    <ul className={styles.maxList}>
      {rows.map((row) => (
        <li key={row.lift}>
          {row.name}: {row.goal}
          <span className={styles.muted}> ({row.from})</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * The chosen program's strength goals beside the maxes it starts from (#2318): the cards of
 * Settings → Strength Goals, which save each goal on its own.
 */
export default function GoalsStep({
  program,
  programName,
  read,
  weighIn,
  maxes,
  unit,
  headingLevel,
  onBack,
}: {
  program: string;
  programName: string;
  read: Loaded<StrengthGoalResponse[]>;
  weighIn: Loaded<WeighIn>;
  /** Null until the training maxes have loaded. */
  maxes: StartingMax[] | null;
  unit: WeightUnit;
  headingLevel: 'h2' | 'h3';
  onBack: () => void;
}) {
  const [unsaved, setUnsaved] = useState(false);
  const [saving, setSaving] = useState(false);
  useRereadOnReturn(read, unsaved || saving);
  useRereadOnReturn(weighIn, false);
  return (
    <StepCard
      title={`Strength goals for ${programName}`}
      headingLevel={headingLevel}
      onBack={onBack}
      unsaved={unsaved}
      saving={saving}
    >
      <p className={styles.text}>{GOALS_STEP_INTRO}</p>
      {maxes === null ? (
        <p className={styles.text}>Your goals show here once your training maxes have loaded.</p>
      ) : maxes.length === 0 ? (
        <p className={styles.text}>This program plans no lifts yet, so there’s nothing to set a goal for.</p>
      ) : (
        <WhenLoaded read={read} what="Your strength goals">
          {(goals) => (
            <StrengthGoalsForm
              program={program}
              trainingMaxes={maxes.map(({ lift, weight }) => ({ lift, weight, unit: 'lbs' as const }))}
              goals={goals}
              bodyWeight={weighIn.data?.latest ?? null}
              preferredUnit={unit}
              customLifts={maxes.map(({ lift, name }) => ({ id: lift, name }))}
              embedded={{
                save: upsertStrengthGoal,
                remove: deleteStrengthGoal,
                rereads: read.rereads,
                onGoalsChange: read.setData,
                onUnsavedChange: setUnsaved,
                onSavingChange: setSaving,
              }}
            />
          )}
        </WhenLoaded>
      )}
      <p className={styles.text}>
        Record your body weight, or see goals for other lifts, on{' '}
        <SettingsLink href="/settings/strength-goals">Settings → Strength Goals</SettingsLink>.
      </p>
    </StepCard>
  );
}
