'use client';

import { useState } from 'react';
import { formatWeight, lookupByStoredId } from '@lifting-logbook/core';
import type { BodyWeightResponse, StrengthGoalResponse, WeightUnit } from '@lifting-logbook/types';
import StrengthGoalsForm, { goalText } from '@/app/(authed)/settings/strength-goals/StrengthGoalsForm';
import { useRereadOnReturn, type Loaded } from '@/lib/useLoaded';
import { SettingsLink, StepCard, WhenLoaded } from './StepCard';
import styles from './NextMacrocycleForm.module.css';

/** A lift of the chosen program and the training max it would start from, in lbs. */
export interface StartingMax {
  lift: string;
  name: string;
  weight: number | null;
}

/** The chosen program's goals, and the weigh-in that turns a body-weight goal into a weight. */
export interface GoalsRead {
  goals: StrengthGoalResponse[];
  bodyWeight: BodyWeightResponse | null;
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
  const goalFor = lookupByStoredId(goals.map((goal) => [goal.lift, goal] as const));
  const rows = maxes.flatMap((max) => {
    const goal = goalFor(max.lift);
    return goal ? [{ max, goal }] : [];
  });
  if (rows.length === 0) return <>No goals set for this program’s lifts</>;
  return (
    <ul className={styles.maxList}>
      {rows.map(({ max, goal }) => (
        <li key={max.lift}>
          {max.name}: {goalText(goal, unit)}
          <span className={styles.muted}>
            {' '}
            ({max.weight === null ? 'no max yet' : `starting from ${formatWeight(max.weight, 'lbs', unit)}`})
          </span>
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
  maxes,
  unit,
  headingLevel,
  onBack,
}: {
  program: string;
  programName: string;
  read: Loaded<GoalsRead>;
  /** Null until the training maxes have loaded. */
  maxes: StartingMax[] | null;
  unit: WeightUnit;
  headingLevel: 'h2' | 'h3';
  onBack: () => void;
}) {
  const [unsaved, setUnsaved] = useState(false);
  const [status, setStatus] = useState('');
  useRereadOnReturn(read, unsaved);
  const { data, setData } = read;
  return (
    <StepCard
      title={`Strength goals for ${programName}`}
      headingLevel={headingLevel}
      onBack={onBack}
      unsaved={unsaved}
    >
      <p className={styles.text}>
        Goals are kept per program. Each one is saved when you press its Save, not when you start the
        macrocycle.
      </p>
      {maxes === null ? (
        <p className={styles.text}>Your goals show here once your training maxes have loaded.</p>
      ) : maxes.length === 0 ? (
        <p className={styles.text}>This program plans no lifts yet, so there’s nothing to set a goal for.</p>
      ) : (
        <WhenLoaded read={read} what="Your strength goals">
          {({ goals, bodyWeight }) => (
            <StrengthGoalsForm
              // Its cards hold their own copy of the goals, so a reread starts them over.
              key={read.rereads}
              program={program}
              trainingMaxes={maxes.map(({ lift, weight }) => ({ lift, weight, unit: 'lbs' as const }))}
              goals={goals}
              bodyWeight={bodyWeight}
              preferredUnit={unit}
              customLifts={maxes.map(({ lift, name }) => ({ id: lift, name }))}
              embedded={{
                onGoalsChange: (next) => {
                  setStatus(next.length < goals.length ? 'Goal removed.' : 'Goal saved.');
                  setData({ goals: next, bodyWeight: data?.bodyWeight ?? null });
                },
                onUnsavedChange: (next) => {
                  setUnsaved(next);
                  if (next) setStatus('');
                },
              }}
            />
          )}
        </WhenLoaded>
      )}
      <p role="status" className={styles.text}>
        {status}
      </p>
      <p className={styles.text}>
        Record your body weight, or see goals for other lifts, on{' '}
        <SettingsLink href="/settings/strength-goals">Settings → Strength Goals</SettingsLink>.
      </p>
    </StepCard>
  );
}
