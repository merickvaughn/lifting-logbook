'use client';

import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import {
  describeWorkRest,
  groupRounds,
  groupTimingOf,
  groupTitle,
  occurrenceKey,
  type LiftData,
  type LoggerGroup,
  type RoundSet,
  type WorkingSetData,
  type ZoneState,
} from '@lifting-logbook/view-models';
import GroupCard, { GROUP_MAXES_NOTE } from './GroupCard';
import rowStyles from './SetRows.module.css';
import type { UngroupScope } from './useUngroup';
import { ZoneClock } from './useZoneClocks';
import styles from './WorkoutLogger.module.css';

/**
 * A superset or circuit on the group card (#1744): each member's own controls and warm-ups, then
 * the rounds, round *k* being each member's set *k* in the day's order, each the ordinary set row
 * with its own weight, reps, Log and Edit. **Ungroup** takes a pairing made in the logger apart at
 * once and asks which for a program-day group. A group the program's rows plan is split for this
 * workout only (#1846): changing every week's is editing the program.
 */
export default function SupersetCard({
  group,
  members,
  dayNumber,
  isReadOnly,
  busy,
  error,
  renderMember,
  renderSet,
  onUngroup,
  maxesNote = GROUP_MAXES_NOTE,
  footer,
  zone,
  onTimeRounds,
}: {
  /**
   * Starts the page's timer at a work/rest group's first round (#2709), as a timed complex's card
   * does; absent where the page has no timer or the workout is read-only.
   */
  onTimeRounds?: () => void;
  /**
   * A capped group's zone (#2066): its cap and where its clock is, the set it offers next, and a
   * way to add a round once every set shown is logged. Absent for any other group.
   */
  zone?: {
    capSeconds: number;
    state: ZoneState;
    next: RoundSet | undefined;
    nextName: string | undefined;
    onAddRound: () => void;
  };
  /** What the group does to maxes, where it isn't a program's workout (#1745). */
  maxesNote?: string;
  /** After the rounds, such as a non-cycle workout's **Add a round** (#1745). */
  footer?: ReactNode;
  group: LoggerGroup;
  /** The group's lifts as the logger shows them, with today's added sets, in the day's order. */
  members: readonly LiftData[];
  /** The program day the workout is, from 1, for "every Day N"; absent where none is known. */
  dayNumber: number | undefined;
  isReadOnly: boolean;
  /** An ungroup is being written. */
  busy: boolean;
  /** Why the last ungroup failed, if it did. */
  error: string | null;
  renderMember: (lift: LiftData) => ReactNode;
  renderSet: (lift: LiftData, set: WorkingSetData) => ReactNode;
  onUngroup: (scope: UngroupScope) => void;
}) {
  const title = groupTitle(group);
  const [asking, setAsking] = useState(false);
  // The question takes focus when it opens, and gives it back to Ungroup when cancelled.
  const firstAnswer = useRef<HTMLButtonElement>(null);
  const ungroupButton = useRef<HTMLButtonElement>(null);
  const [answered, setAnswered] = useState(0);
  useEffect(() => {
    if (asking) firstAnswer.current?.focus();
    else if (answered > 0) ungroupButton.current?.focus();
  }, [asking, answered]);
  // A failed ungroup leaves the group on the page: focus goes back to its Ungroup (WCAG 2.4.3).
  useEffect(() => {
    if (error) ungroupButton.current?.focus();
  }, [error]);
  const questionId = useId();
  const rounds = groupRounds(members);
  const everyDay = dayNumber === undefined ? 'every day like this one' : `every Day ${dayNumber}`;

  const zoneNote = zone && <ZoneNote title={title} zone={zone} isReadOnly={isReadOnly} />;
  // An interval group (#2066): the rest timer starts its rounds, so the card says how often.
  const timing = groupTimingOf({ source: group.source, members });
  const intervalNote =
    timing?.kind === 'interval' ?
      <p className={styles.complexNote}>
        {`A round every ${timing.seconds} seconds, ${timing.rounds} rounds: the rest timer starts each round.`}
      </p>
    : timing?.kind === 'workrest' && (
        // A work/rest group (#2150): each lift's work then rest, round after round.
        <p className={styles.complexNote}>
          {`Work/rest: ${describeWorkRest(timing)}. The rest timer times each lift's work and rest.`}
          {onTimeRounds && (
            <>
              {' '}
              <button type="button" className={rowStyles.editBtn} onClick={onTimeRounds}>
                ▶ Time the rounds
              </button>
            </>
          )}
        </p>
      );

  const planned = 'Your program plans these lifts together.';
  const rowNote = (text: string) => group.source === 'row' && <p className={styles.complexNote}>{text}</p>;
  const controls =
    isReadOnly ? rowNote(planned)
    : asking ?
      <div role="group" aria-labelledby={questionId}>
        <p id={questionId} className={styles.complexNote}>
          {`Ungroup ${title} for this workout only, or for ${everyDay}?`}
        </p>
        <div className={styles.liftActions}>
        <button
          ref={firstAnswer}
          className={rowStyles.editBtn}
          type="button"
          disabled={busy}
          onClick={() => {
            setAsking(false);
            onUngroup('workout');
          }}
        >
          This workout only
        </button>
        <button
          className={rowStyles.editBtn}
          type="button"
          disabled={busy}
          onClick={() => {
            setAsking(false);
            onUngroup('every');
          }}
        >
          {dayNumber === undefined ? 'Every day like this one' : `Every Day ${dayNumber}`}
        </button>
        <button
          className={rowStyles.cancelBtn}
          type="button"
          onClick={() => {
            setAsking(false);
            setAnswered((n) => n + 1);
          }}
        >
          Cancel
        </button>
        </div>
      </div>
    : <>
        {rowNote(`${planned} Ungroup splits them for this workout only; your other workouts keep them paired.`)}
        <div className={styles.liftActions}>
          <button
            ref={ungroupButton}
            className={rowStyles.editBtn}
            type="button"
            disabled={busy}
            aria-label={`Ungroup ${title}`}
            onClick={() => (group.source === 'day' ? setAsking(true) : onUngroup('workout'))}
          >
            {busy ? '…' : 'Ungroup'}
          </button>
        </div>
      </>;

  return (
    <div className={styles.groupCard}>
      <GroupCard
        id={`group-${group.label}-heading`}
        heading={title}
        level={2}
        maxesNote={maxesNote}
        controls={
          <>
            {group.source === 'day' && (
              <p className={styles.complexNote}>Paired for {everyDay} of this program.</p>
            )}
            {controls}
            {zoneNote}
            {intervalNote}
            {error && (
              <p className={rowStyles.setError} role="alert">
                {error}
              </p>
            )}
          </>
        }
      >
        {members.map((lift) => (
          <div key={occurrenceKey(lift)}>{renderMember(lift)}</div>
        ))}
        {rounds.map((round, k) => (
          <section key={k} className={styles.groupRound} aria-label={`${title} round ${k + 1}`}>
            <h3 className={styles.groupRoundTitle}>Round {k + 1}</h3>
            <ul className={rowStyles.setList}>
              {round.map(({ lift, set }) => (
                <Fragment key={`${occurrenceKey(lift)}-${set.setNum}`}>{renderSet(lift, set)}</Fragment>
              ))}
            </ul>
          </section>
        ))}
        {footer}
      </GroupCard>
    </div>
  );
}

/**
 * A capped group's zone (#2066): before the first set, what the cap is and that the first set starts
 * it; while it runs, the time left and the set it offers next, or **Add a round** once every set
 * shown is logged; after it, that the group is done and a set logged now is kept as over time.
 */
function ZoneNote({
  title,
  zone,
  isReadOnly,
}: {
  title: string;
  zone: NonNullable<Parameters<typeof SupersetCard>[0]['zone']>;
  isReadOnly: boolean;
}) {
  const minutes = Math.round((zone.capSeconds / 60) * 100) / 100;
  const cap = `${minutes}-minute time cap`;
  if (zone.state.status === 'waiting') {
    return (
      <p className={styles.complexNote}>
        {isReadOnly ? `A ${cap}.` : `A ${cap}: the clock starts with your first set, and you go round until it runs out.`}
      </p>
    );
  }
  const addRound = !isReadOnly && (
    <button className={rowStyles.editBtn} type="button" onClick={zone.onAddRound}>
      Add a round
    </button>
  );
  if (zone.state.status === 'over') {
    return (
      <div className={styles.zoneNote}>
        <p className={styles.zoneOver} role="status">
          {`Time’s up: ${title} is done. A set logged now is kept and marked over time.`}
        </p>
        {!zone.next && addRound}
      </div>
    );
  }
  return (
    <div className={styles.zoneNote}>
      {/* Read once a minute at most would still be noise: the clock is a timer, not announced. */}
      <p className={styles.zoneClock} role="timer" aria-label={`${title} time left`}>
        <ZoneClock startedAt={zone.state.startedAt} capSeconds={zone.capSeconds} /> left
      </p>
      {zone.next && zone.nextName ?
        <p className={styles.complexNote}>{`Next: ${zone.nextName} set ${zone.next.set.setNum}`}</p>
      : addRound}
    </div>
  );
}
