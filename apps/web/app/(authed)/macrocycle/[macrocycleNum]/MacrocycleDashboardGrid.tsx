'use client';

import Link from 'next/link';
import { useState } from 'react';
import { formatWeight } from '@lifting-logbook/core';
import type { WeightUnit } from '@lifting-logbook/types';
import FinishedNotice from '@/components/FinishedNotice';
import GlossaryLink from '@/components/GlossaryLink';
import VolumeSummary from '@/components/VolumeSummary';
import { isTimeable } from '@/lib/workoutStatus';
import { BODY_WEIGHT_ONLY, computeMacrocycleProgress, type WeekRow, type WorkoutCell } from '@lifting-logbook/view-models';
import styles from './MacrocycleDashboardGrid.module.css';

/**
 * A planned set's weight on a Day card (#2935). A bodyweight lift's is its total, body weight
 * included, which the card can't split, having no day's weigh-in: "total" says so, as the
 * logger's "lbs total" does, so it doesn't read as weight to add. One with no load is body weight.
 */
function cardWeight(weight: number, bodyweight: boolean, unit: WeightUnit): string {
  if (!bodyweight) return formatWeight(weight, 'lbs', unit);
  return weight === 0 ? BODY_WEIGHT_ONLY : `${formatWeight(weight, 'lbs', unit)} total`;
}

/**
 * Groups week rows into mesocycles ("blocks") of `mesocycleWeeks` weeks — 5/3/1's
 * four 3-week blocks. Returns null when there is nothing to group: one-week blocks
 * (Leangains, RPT) or a program that is a single block, where a lone "Mesocycle 1"
 * header would only add noise.
 */
export function groupWeeksIntoBlocks(
  weeks: WeekRow[],
  mesocycleWeeks: number,
): { block: number; firstWeek: number; lastWeek: number; rows: WeekRow[] }[] | null {
  if (mesocycleWeeks <= 1) return null;
  const blocks = new Map<number, { firstWeek: number; lastWeek: number; rows: WeekRow[] }>();
  for (const row of weeks) {
    const block = Math.ceil(row.week / mesocycleWeeks);
    const group = blocks.get(block);
    if (group) {
      group.rows.push(row);
      group.lastWeek = row.week;
    } else {
      blocks.set(block, { firstWeek: row.week, lastWeek: row.week, rows: [row] });
    }
  }
  if (blocks.size <= 1) return null;
  return [...blocks.entries()].map(([block, group]) => ({ block, ...group }));
}

/** Whether a week has any set to count, planned or done, or a lift it couldn't count. */
function hasVolume(volume: NonNullable<WeekRow['volume']>): boolean {
  return [volume.planned.muscles, volume.done.muscles].some((v) => v.counts.length > 0 || v.uncounted.length > 0);
}

/** The first week with a workout still to do, or undefined when none is left. */
function findCurrentWeek(weeks: WeekRow[]): number | undefined {
  return weeks.find((row) => row.workouts.some((w) => w.status === 'upcoming'))?.week;
}

/**
 * The workout the Up next card offers (#3057): the first upcoming one, or with none upcoming the
 * first missed one, which can still be logged (the rule that picks the open week, #2926).
 */
export function findUpNext(weeks: WeekRow[]): WorkoutCell | undefined {
  const cells = weeks.flatMap((row) => row.workouts);
  return cells.find((w) => w.status === 'upcoming') ?? cells.find((w) => w.status === 'missed');
}

const STATUS_LABELS: Record<WorkoutCell['status'], string> = {
  completed: 'Completed',
  upcoming: 'Upcoming',
  missed: 'Missed',
  skipped: 'Skipped',
};

function StatusBadge({ status }: { status: WorkoutCell['status'] }) {
  return (
    <span className={`${styles.badge} ${styles[`badge_${status}`]}`}>
      {STATUS_LABELS[status]}
    </span>
  );
}

function WorkoutCard({
  cell,
  macrocycleNum,
  unit,
  DayHeading,
}: {
  cell: WorkoutCell;
  macrocycleNum: number;
  unit: WeightUnit;
  /** One level below the card's week heading, so heading navigation reaches each workout (#2941). */
  DayHeading: 'h3' | 'h4';
}) {
  const workoutPath = `/macrocycle/${macrocycleNum}/workout/${cell.workoutNum}`;
  // Names the workout in each link's accessible name, so a list of links tells the cards apart (#2871).
  const which = cell.dayNumber !== undefined ? `Day ${cell.dayNumber} · ${cell.date}` : cell.date;
  return (
    // A box holding two links, not one link, so Start isn't nested in the card's link (#2871).
    <article className={`${styles.workoutCard} ${styles[`card_${cell.status}`]}`}>
      <div className={styles.cardHeader}>
        <DayHeading className={styles.cardDay}>
          {cell.dayNumber !== undefined && <strong>Day {cell.dayNumber} · </strong>}
          <time dateTime={cell.date}>{cell.date}</time>
        </DayHeading>
        <StatusBadge status={cell.status} />
      </div>
      {/* Above the sets, so opening the workout needs no scroll past a day of ~20 sets (#2934). */}
      <div className={styles.cardActions}>
        <Link href={`${workoutPath}/detail`} aria-label={`Details, ${which}`} className={`${styles.cardLink} focus-ring`}>
          Details
        </Link>
        {/* Offered where the detail page offers its start controls: not on a done or skipped workout. */}
        {isTimeable(cell.status) && (
          <Link href={workoutPath} aria-label={`Start Logging, ${which}`} className={`${styles.cardStart} focus-ring`}>
            Start Logging
          </Link>
        )}
      </div>
      <ul className={styles.liftList}>
        {cell.lifts.map((lift, i) => (
          <li key={`${lift.name}:${i}`} className={styles.liftItem}>
            <strong>{lift.name}</strong>
            <ol className={styles.setList}>
              {lift.sets.map((s) => (
                <li key={s.setLabel}>
                  {s.setLabel}: {cardWeight(s.weight, lift.bodyweight === true, unit)} × {s.reps}
                </li>
              ))}
            </ol>
          </li>
        ))}
      </ul>
    </article>
  );
}

/**
 * The next workout to log, at the top of the page so its Start Logging is on the first screen at any
 * size and in any week (#3057). Lift names only, no sets, to keep it short; its week lists the sets.
 */
function UpNextCard({ cell, macrocycleNum, today }: { cell: WorkoutCell; macrocycleNum: number; today?: string }) {
  const workoutPath = `/macrocycle/${macrocycleNum}/workout/${cell.workoutNum}`;
  // "up next" keeps these names apart from the same workout's links in its week (#3057).
  const which = `up next, ${cell.dayNumber !== undefined ? `Day ${cell.dayNumber} · ${cell.date}` : cell.date}`;
  return (
    <section
      className={`${styles.workoutCard} ${styles[`card_${cell.status}`]} ${styles.upNext}`}
      aria-labelledby="up-next-heading"
    >
      <div className={styles.cardHeader}>
        <h2 id="up-next-heading" className={styles.upNextHeading}>
          Up next
        </h2>
        <StatusBadge status={cell.status} />
      </div>
      <p className={styles.upNextDay}>
        {cell.dayNumber !== undefined && <strong>Day {cell.dayNumber} · </strong>}
        {/* Says so when it's today's, which the date alone left to the lifter (#3057 usability test). */}
        {cell.date === today && <strong>Today · </strong>}
        <time dateTime={cell.date}>{cell.date}</time>
      </p>
      {/* Each lift once: a supplemental day runs its main lift again (5/3/1 Boring But Big). */}
      {cell.lifts.length > 0 && (
        <p className={styles.upNextLifts}>{[...new Set(cell.lifts.map((l) => l.name))].join(' · ')}</p>
      )}
      <div className={`${styles.cardActions} ${styles.upNextActions}`}>
        <Link href={`${workoutPath}/detail`} aria-label={`Details, ${which}`} className={`${styles.cardLink} focus-ring`}>
          Details
        </Link>
        <Link href={workoutPath} aria-label={`Start Logging, ${which}`} className={`${styles.cardStart} focus-ring`}>
          Start Logging
        </Link>
      </div>
    </section>
  );
}

export default function MacrocycleDashboardGrid({
  macrocycleNum,
  weeks,
  unit,
  mesocycleWeeks = 1,
  unlistedLogged = [],
  today,
  finishedWorkoutNum = null,
  volumeNotes = {},
}: {
  macrocycleNum: number;
  weeks: WeekRow[];
  unit: WeightUnit;
  /** Weeks per mesocycle; when > 1 the weeks are grouped under block headers. */
  mesocycleWeeks?: number;
  /** Workouts with logged sets that the grid doesn't list, and how many sets (#1019). */
  unlistedLogged?: { workoutNum: number; sets: number }[];
  /** The workout Finish workout just finished, to say so on arrival (#2198). */
  finishedWorkoutNum?: number | null;
  /** The lifter's today (YYYY-MM-DD), so the Up next card can say a workout is today's (#3057). */
  today?: string;
  /** Which of the lifter's muscle settings and custom lifts failed to load for the counts. */
  volumeNotes?: { muscleSettingsFailed?: boolean; customLiftsFailed?: boolean };
}) {
  const currentWeek = findCurrentWeek(weeks);
  // With nothing upcoming, the first week holding a missed workout opens, since it can still be
  // logged (#2926); with neither, the last week. Only an upcoming workout makes a week current.
  const openWeek =
    currentWeek ??
    weeks.find((row) => row.workouts.some((w) => w.status === 'missed'))?.week ??
    weeks[weeks.length - 1]?.week;

  const [expanded, setExpanded] = useState<Record<number, boolean>>(() => {
    const initial: Record<number, boolean> = {};
    for (const row of weeks) {
      initial[row.week] = row.week === openWeek;
    }
    return initial;
  });

  const progress = computeMacrocycleProgress(weeks);
  const blocks = groupWeeksIntoBlocks(weeks, mesocycleWeeks);
  const upNext = findUpNext(weeks);

  // A week sits under its mesocycle's h2, or straight under the page's h1 (#1963).
  const WeekHeading = blocks ? 'h3' : 'h2';
  // A week's workouts, and its set counts, are headed one level below the week (#2941).
  const DayHeading = blocks ? 'h4' : 'h3';

  const renderWeek = (row: WeekRow) => {
    const isExpanded = expanded[row.week] ?? row.week === openWeek;
    return (
      <div key={row.week} className={styles.weekSection}>
        <WeekHeading>
          <button
            type="button"
            className={styles.weekToggle}
            onClick={() =>
              setExpanded((prev) => ({
                ...prev,
                [row.week]: !prev[row.week],
              }))
            }
            aria-expanded={isExpanded}
          >
            <span>Week {row.week}</span>{' '}
            {row.week === currentWeek && <span className={styles.currentWeek}>Current week</span>}
            <span className={styles.toggleIcon} aria-hidden="true">
              {isExpanded ? '▲' : '▼'}
            </span>
          </button>
        </WeekHeading>
        {isExpanded && (
          <div className={styles.workouts}>
            {row.workouts.some((w) => w.status === 'missed') && (
              <p className={styles.missedNote}>
                A missed workout doesn’t change your training maxes: only the sets you log do. You can still open it and
                log it.
              </p>
            )}
            {row.workouts.map((cell) => (
              <WorkoutCard
                key={cell.workoutNum}
                cell={cell}
                macrocycleNum={macrocycleNum}
                unit={unit}
                DayHeading={DayHeading}
              />
            ))}
            {row.volume && hasVolume(row.volume) && (
              <div className={styles.weekVolume}>
                {/* Ends the last workout's heading section, so the counts read as the week's (#2941). */}
                <DayHeading className={styles.srOnly}>Working sets</DayHeading>
                <VolumeSummary
                  caption={`Week ${row.week} working sets`}
                  muscles={[
                    { label: 'Planned', volume: row.volume.planned.muscles },
                    { label: 'Done', volume: row.volume.done.muscles },
                  ]}
                  patterns={[
                    { label: 'Planned', volume: row.volume.planned.patterns },
                    { label: 'Done', volume: row.volume.done.patterns },
                  ]}
                />
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <section className={styles.container}>
      <p className={styles.eyebrow}>Dashboard</p>
      <div className={styles.headingRow}>
        <h1 className={styles.heading}>Macrocycle {macrocycleNum}</h1>
        <GlossaryLink id="macrocycle" />
      </div>
      <FinishedNotice message={finishedWorkoutNum === null ? null : `Workout ${finishedWorkoutNum} finished.`} />
      {upNext && <UpNextCard cell={upNext} macrocycleNum={macrocycleNum} today={today} />}
      {progress.totalWorkouts > 0 && (
        <div className={styles.progressSection}>
          <div className={styles.progressHeader}>
            <span className={styles.progressLabel}>Macrocycle progress</span>
            <span className={styles.progressCount}>
              {progress.completedWorkouts} of {progress.totalWorkouts} workouts
            </span>
          </div>
          <div
            className={styles.progressTrack}
            role="progressbar"
            aria-label="Macrocycle progress"
            aria-valuenow={progress.completedWorkouts}
            aria-valuemin={0}
            aria-valuemax={progress.totalWorkouts}
          >
            <div
              className={`${styles.progressFill} ${
                progress.completedWorkouts === progress.totalWorkouts
                  ? styles.progressFill_complete
                  : ''
              }`}
              style={{ width: `${progress.percent}%` }}
            />
          </div>
        </div>
      )}
      <nav aria-label="Macrocycle pages" className={styles.quickNav}>
        <Link href={`/macrocycle/${macrocycleNum}/program`}>📋 Current Program</Link>
        <Link href={`/macrocycle/${macrocycleNum}/plan`}>🗓 Macrocycle Plan</Link>
        <Link href="/settings/training-maxes">💪 Training Maxes</Link>
        <Link href="/settings/strength-goals">🎯 Strength Goals</Link>
        {/* Reachable only from Programs before #2556. */}
        <Link href="/programs/focus">🧩 Focus Work</Link>
        <Link href="/history">📚 Lift History</Link>
        <Link href="/non-cycle/new">🏋 Non-cycle Workout</Link>
        <Link href="/programs">🗂 Program Catalog</Link>
      </nav>
      <div className={styles.grid}>
        {blocks
          ? blocks.map(({ block, firstWeek, lastWeek, rows }) => (
              <section
                key={block}
                aria-labelledby={`block-${block}-heading`}
                className={styles.blockGroup}
              >
                <div className={styles.blockHeadingRow}>
                  <h2 id={`block-${block}-heading`} className={styles.blockHeading}>
                    Mesocycle {block} · Weeks {firstWeek}–{lastWeek}
                  </h2>
                  <GlossaryLink id="mesocycle" />
                </div>
                {rows.map(renderWeek)}
              </section>
            ))
          : weeks.map(renderWeek)}
      </div>
      {volumeNotes.muscleSettingsFailed && (
        <p className={styles.note}>Your muscle settings didn’t load, so lifts are counted by their built-in muscles.</p>
      )}
      {volumeNotes.customLiftsFailed && (
        <p className={styles.note}>Your custom lifts didn’t load, so they aren’t counted.</p>
      )}
      {unlistedLogged.length > 0 && (
        <p className={styles.note}>
          Not in any week above, so not counted:{' '}
          {unlistedLogged
            .map(({ workoutNum, sets }) => `workout ${workoutNum} (${sets} ${sets === 1 ? 'set' : 'sets'} logged)`)
            .join(', ')}
          .
        </p>
      )}
    </section>
  );
}
