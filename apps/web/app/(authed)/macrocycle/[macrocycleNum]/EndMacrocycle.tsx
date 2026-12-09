'use client';

import { type ReactNode, useEffect, useState } from 'react';
import Link from 'next/link';
import { builtInLiftFor, formatWeight } from '@lifting-logbook/core';
import type { CustomLiftResponse, TrainingMaxResponse, WeightUnit } from '@lifting-logbook/types';
import { createMacrocycle, fetchMacrocycleDashboard, fetchTrainingMaxes } from '@/lib/client-api';
import { localToday } from '@/lib/calendarDay';
import { logClientError } from '@/lib/log-client-error';
import { writeFailureMessage } from '@/lib/macrocycleUrl';
import styles from './EndMacrocycle.module.css';

interface Props {
  program: string;
  macrocycleNum: number;
  completedWorkouts: number;
  totalWorkouts: number;
  unit: WeightUnit;
  customLifts: CustomLiftResponse[];
  /** The dashboard of the macrocycle in progress. */
  children: ReactNode;
}

type Outcome =
  // Another tab or device had already moved on, so nothing was written.
  | { kind: 'alreadyStarted' }
  // `after` is null when the new maxes couldn't be read back; the start itself succeeded.
  | {
      kind: 'started';
      macrocycleNum: number;
      before: TrainingMaxResponse[];
      after: TrainingMaxResponse[] | null;
    };

/**
 * The dashboard's way to the next macrocycle (#1862): a button under the grid, a confirmation
 * that says what it does, and the recalculated training maxes. The result replaces the grid,
 * whose links all point into the macrocycle that just ended.
 */
export default function EndMacrocycle({
  program,
  macrocycleNum,
  completedWorkouts,
  totalWorkouts,
  unit,
  customLifts,
  children,
}: Props) {
  const [open, setOpen] = useState(false);
  const [startDate, setStartDate] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  // The lifter's calendar day comes from the browser's clock, which the server can't see.
  useEffect(() => {
    setStartDate((current) => current || localToday());
  }, []);

  async function handleStart() {
    if (!startDate) return;
    setLoading(true);
    setError(null);
    try {
      // Re-read first: a tab left open could otherwise end the macrocycle after this one.
      const current = await fetchMacrocycleDashboard(program);
      if (current?.macrocycleNum !== macrocycleNum) {
        setOutcome({ kind: 'alreadyStarted' });
        return;
      }
      const before = await fetchTrainingMaxes(program);
      const next = await createMacrocycle(program, { macrocycleDate: startDate });
      // fallback-covered-by: apps/web/app/(authed)/macrocycle/[macrocycleNum]/EndMacrocycle.test.tsx
      const after = await fetchTrainingMaxes(program).catch((err: unknown) => {
        logClientError('fetchTrainingMaxes', err, { program });
        return null;
      });
      setOutcome({ kind: 'started', macrocycleNum: next.macrocycleNum, before, after });
    } catch (err) {
      logClientError('createMacrocycle', err, { program });
      setError(writeFailureMessage(err, 'Failed to start the next macrocycle. Please try again.'));
    } finally {
      setLoading(false);
    }
  }

  if (outcome?.kind === 'alreadyStarted') {
    return (
      <section className={styles.card} aria-labelledby="next-macrocycle-heading">
        <h1 id="next-macrocycle-heading" className={styles.heading}>
          Macrocycle {macrocycleNum} has already ended
        </h1>
        <p className={styles.text} role="status">
          The next one was started somewhere else, so nothing was changed here.
        </p>
        <p className={styles.text}>
          <Link href="/macrocycle">Go to the current macrocycle</Link>
        </p>
      </section>
    );
  }

  if (outcome?.kind === 'started') {
    // Same naming as the Training Maxes page: a custom lift or a built-in stored by id reads by name.
    const nameOf = (lift: string) => {
      const custom = customLifts.find((l) => l.id === lift);
      if (custom) return custom.name;
      const builtIn = builtInLiftFor(lift);
      return builtIn?.id === lift ? builtIn.name : lift;
    };
    const show = (max: TrainingMaxResponse | undefined) =>
      max ? formatWeight(max.weight, max.unit, unit) : '—';

    return (
      <section className={styles.card} aria-labelledby="next-macrocycle-heading">
        <h1 id="next-macrocycle-heading" className={styles.heading}>
          Macrocycle {outcome.macrocycleNum} has started
        </h1>
        {outcome.after ? (
          <table className={styles.table}>
            <caption className={styles.caption}>Training maxes</caption>
            <thead>
              <tr>
                <th scope="col">Lift</th>
                <th scope="col">Before</th>
                <th scope="col">Now</th>
              </tr>
            </thead>
            <tbody>
              {outcome.after.map((max) => {
                const before = outcome.before.find((m) => m.lift === max.lift);
                const changed = show(before) !== show(max);
                return (
                  <tr key={max.lift} className={changed ? styles.changed : undefined}>
                    <th scope="row">{nameOf(max.lift)}</th>
                    <td>{show(before)}</td>
                    <td>{show(max)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <p className={styles.text} role="status">
            Your training maxes were recalculated, but they couldn’t be loaded here.
          </p>
        )}
        <p className={styles.text}>
          <Link href="/settings/training-maxes">Review your training maxes</Link>
        </p>
        <Link className={styles.primary} href={`/macrocycle/${outcome.macrocycleNum}`}>
          Go to Macrocycle {outcome.macrocycleNum}
        </Link>
      </section>
    );
  }

  return (
    <>
      {children}
      <section className={styles.card} aria-labelledby="next-macrocycle-heading">
        <h2 id="next-macrocycle-heading" className={styles.heading}>
          Next macrocycle
        </h2>
        {!open ? (
          <>
            <p className={styles.text}>
              Finished with this one? Starting the next macrocycle recalculates your training maxes
              from the sets you logged.
            </p>
            <button type="button" className={styles.secondary} onClick={() => setOpen(true)}>
              Start next macrocycle…
            </button>
          </>
        ) : (
          <>
            <p className={styles.text}>
              This ends Macrocycle {macrocycleNum}, with {completedWorkouts} of {totalWorkouts}{' '}
              workouts logged, and recalculates your training maxes from the sets you logged in it.
              A max that would go down stays as it is. You can’t undo this in the app.
            </p>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="next-macrocycle-date">
                Start date
              </label>
              <input
                id="next-macrocycle-date"
                type="date"
                className={styles.input}
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </div>
            {error && (
              <p className={styles.error} role="alert">
                {error}
              </p>
            )}
            <div className={styles.actions}>
              <button
                type="button"
                className={styles.primary}
                onClick={handleStart}
                disabled={loading || !startDate}
              >
                {loading ? 'Starting…' : `End Macrocycle ${macrocycleNum} and start the next`}
              </button>
              <button
                type="button"
                className={styles.secondary}
                onClick={() => {
                  setOpen(false);
                  setError(null);
                }}
                disabled={loading}
              >
                Cancel
              </button>
            </div>
          </>
        )}
      </section>
    </>
  );
}
