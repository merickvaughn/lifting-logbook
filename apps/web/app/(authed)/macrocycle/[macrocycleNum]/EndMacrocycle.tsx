'use client';

import { type ReactNode, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { formatWeight } from '@lifting-logbook/core';
import type {
  CustomLiftResponse,
  MacrocycleStatus,
  NextMacrocycleResponse,
  StartNextMacrocycleResponse,
  UserWorkoutSchedule,
  WeightUnit,
} from '@lifting-logbook/types';
import { fetchTrainingMaxes } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import { STATUS_LABEL } from '@/lib/macrocycleStatus';
import type { ProgramChoice } from '@/lib/programChoices';
import { trainingMaxLiftName } from '@lifting-logbook/view-models/trainingMaxes';
import NextMacrocycleForm from '../NextMacrocycleForm';
import styles from './EndMacrocycle.module.css';

interface Props {
  program: string;
  macrocycleNum: number;
  completedWorkouts: number;
  totalWorkouts: number;
  /** The days this macrocycle's workouts were logged on, for the next macrocycle's form (#2807). */
  loggedDates: string[];
  unit: WeightUnit;
  customLifts: CustomLiftResponse[];
  /** The programs the next macrocycle can be on (#2317). Custom programs can be missing, and the form adds them (#2368). */
  programs: ProgramChoice[];
  schedule: UserWorkoutSchedule | null;
  /** The dashboard of the macrocycle in progress. */
  children: ReactNode;
  /** Change length (#2726), shown beside the way to the next macrocycle while this one runs. */
  lengthControl?: ReactNode;
}

interface Max {
  lift: string;
  weight: number;
  unit: WeightUnit;
}

type Outcome =
  // Another tab or device had already moved on, so nothing was written.
  | { kind: 'alreadyStarted' }
  // `before` or `after` is null when those maxes couldn't be read; the start itself succeeded.
  | {
      kind: 'started';
      macrocycleNum: number;
      /** The program's name when the lifter moved to another program, else null. */
      switchedTo: string | null;
      /** How the macrocycle this ended closed; null when the API didn't say. */
      endedStatus: MacrocycleStatus | null;
      before: Max[] | null;
      after: Max[] | null;
    };

/**
 * The dashboard's way to the next macrocycle (#1862): a button under the grid that opens the
 * next-macrocycle form (#2317), and then the training maxes before and after. The result replaces
 * the grid, whose links all point into the macrocycle that just ended.
 */
export default function EndMacrocycle({
  program,
  macrocycleNum,
  completedWorkouts,
  totalWorkouts,
  loggedDates,
  unit,
  customLifts,
  programs,
  schedule,
  children,
  lengthControl,
}: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  // The result replaces the page, so move focus to its heading: that also announces it.
  const resultHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (outcome) resultHeading.current?.focus();
  }, [outcome]);

  // Cancel puts the button back in place of the form, so focus goes back to it.
  const openButton = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (!open && wasOpen.current) openButton.current?.focus();
    wasOpen.current = open;
  }, [open]);

  async function handleStarted(
    result: StartNextMacrocycleResponse,
    preview: NextMacrocycleResponse | null,
    programName: string,
  ) {
    // The maxes the target program had before the start; null when the preview never loaded.
    const before =
      preview?.maxes.flatMap((m) => (m.stored === null ? [] : [{ lift: m.lift, weight: m.stored, unit: m.unit }])) ??
      null;
    // fallback-covered-by: apps/web/app/(authed)/macrocycle/[macrocycleNum]/EndMacrocycle.test.tsx
    const after = await fetchTrainingMaxes(result.activeProgram).catch((err: unknown) => {
      logClientError('fetchTrainingMaxes', err, { program: result.activeProgram });
      return null;
    });
    setOutcome({
      kind: 'started',
      macrocycleNum: result.dashboard.macrocycleNum,
      switchedTo: result.activeProgram === program ? null : programName,
      endedStatus: result.endedStatus,
      before,
      after,
    });
  }

  if (outcome?.kind === 'alreadyStarted') {
    return (
      <section className={styles.card} aria-labelledby="next-macrocycle-heading">
        <h1 id="next-macrocycle-heading" className={styles.heading} ref={resultHeading} tabIndex={-1}>
          Macrocycle {macrocycleNum} has already ended
        </h1>
        <p className={styles.text} role="status">
          The next one was started somewhere else, so nothing was changed here.
        </p>
        <p className={styles.text}>
          <Link className={styles.link} href="/macrocycle">
            Go to the current macrocycle
          </Link>
        </p>
      </section>
    );
  }

  if (outcome?.kind === 'started') {
    const show = (max: Max | undefined) => (max ? formatWeight(max.weight, max.unit, unit) : '—');

    return (
      <section className={styles.card} aria-labelledby="next-macrocycle-heading">
        <h1 id="next-macrocycle-heading" className={styles.heading} ref={resultHeading} tabIndex={-1}>
          {outcome.switchedTo
            ? `${outcome.switchedTo} Macrocycle ${outcome.macrocycleNum} has started`
            : `Macrocycle ${outcome.macrocycleNum} has started`}
        </h1>
        {outcome.switchedTo && (
          <p className={styles.text}>{outcome.switchedTo} is now your active program.</p>
        )}
        {outcome.endedStatus && (
          <p className={styles.text}>
            The macrocycle you ended is listed in History as “{STATUS_LABEL[outcome.endedStatus]}”.
          </p>
        )}
        {outcome.after && !outcome.before && (
          <p className={styles.text}>
            Your earlier training maxes couldn’t be loaded, so only the new ones are shown.
          </p>
        )}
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
                const before = outcome.before?.find((m) => m.lift === max.lift);
                const changed = outcome.before !== null && show(before) !== show(max);
                return (
                  <tr key={max.lift} className={changed ? styles.changed : undefined}>
                    <th scope="row">{trainingMaxLiftName(max.lift, customLifts)}</th>
                    <td>{show(before)}</td>
                    <td>{show(max)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <p className={styles.text} role="status">
            Your training maxes were saved, but they couldn’t be loaded here.
          </p>
        )}
        <p className={styles.text}>
          <Link className={styles.link} href="/settings/training-maxes">
            Review your training maxes
          </Link>
        </p>
        <Link
          className={styles.primary}
          href={`/macrocycle/${outcome.macrocycleNum}`}
          onClick={(e) => {
            // Switching program can start a Macrocycle with this page's number. Following a link
            // to the URL already shown keeps the old page, so reload its data instead.
            if (outcome.macrocycleNum !== macrocycleNum) return;
            e.preventDefault();
            router.refresh();
          }}
        >
          Go to Macrocycle {outcome.macrocycleNum}
        </Link>
      </section>
    );
  }

  return (
    <>
      {children}
      {/* Hidden while the next macrocycle's form is open, which may end this one. */}
      {!open && lengthControl}
      {open ? (
        <NextMacrocycleForm
          fromProgram={program}
          endingMacrocycleNum={macrocycleNum}
          progress={{ completed: completedWorkouts, total: totalWorkouts }}
          loggedDates={loggedDates}
          programs={programs}
          schedule={schedule}
          unit={unit}
          heading={{ text: 'Next macrocycle', level: 'h2' }}
          onStarted={(result, preview, programName) => void handleStarted(result, preview, programName)}
          onNotCurrent={() => setOutcome({ kind: 'alreadyStarted' })}
          onCancel={() => setOpen(false)}
          focusOnOpen
        />
      ) : (
        <section className={styles.card} aria-labelledby="next-macrocycle-heading">
          <h2 id="next-macrocycle-heading" className={styles.heading}>
            Next macrocycle
          </h2>
          <p className={styles.text}>
            Finished with this one? Review what the next macrocycle starts with, change the program,
            your training maxes or the start date, then start it.
          </p>
          <button ref={openButton} type="button" className={styles.secondary} onClick={() => setOpen(true)}>
            Start next macrocycle…
          </button>
        </section>
      )}
    </>
  );
}
