'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { attachWorkout } from '@/lib/client-api';
import { formatDay } from '@/lib/formatSchedule';
import { logClientError } from '@/lib/log-client-error';
import { followMovedMacrocycle, writeFailureMessage } from '@/lib/macrocycleUrl';
import { openMovedWorkout } from '@/lib/movedWorkoutFlag';
import { suggestedTarget, type AttachOffer } from './attachTargets';
import styles from './NonCycleWorkout.module.css';

interface Props {
  offer: AttachOffer;
  /** The non-cycle workout's number, its macrocycle's id, and its date (YYYY-MM-DD). */
  workoutNum: number;
  nonCycleMacrocycleId: string;
  date: string;
  /** How many sets move, for the confirmation. */
  sets: number;
  /** Clears what the page keeps on the device for this workout, once it has moved. */
  onMoved: () => void;
}

/**
 * Add to macrocycle (#2790): moves this non-cycle workout into a workout of the current
 * macrocycle with nothing logged, for a lifter who started the macrocycle on a past date and
 * trained in the meantime. The sets keep their date and leave the non-cycle workouts. Says the
 * workout belongs to no macrocycle now, as the owner asked every attach to show.
 */
export default function AttachToMacrocycle({ offer, workoutNum, nonCycleMacrocycleId, date, sets, onMoved }: Props) {
  const ids = useId();
  const router = useRouter();
  const [chosen, setChosen] = useState(() => suggestedTarget(offer.targets, date)?.workoutNum);
  const [moving, setMoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const heading = <h2 id={`${ids}-heading`} className={styles.subtitle}>Add to your macrocycle</h2>;

  if (date < offer.startDate) {
    return (
      <section aria-labelledby={`${ids}-heading`}>
        {heading}
        <p className={styles.hint}>
          Your current macrocycle starts on {formatDay(offer.startDate)}, after this workout, so it can’t be added to it.
        </p>
      </section>
    );
  }
  if (offer.targets.length === 0) return null;

  async function move() {
    const target = offer.targets.find((t) => t.workoutNum === chosen);
    if (!target) return;
    const sets_ = sets === 1 ? '1 set' : `${sets} sets`;
    if (
      !window.confirm(
        `Move this non-cycle workout’s ${sets_} into workout ${target.workoutNum} of your macrocycle? ` +
          'It belongs to no macrocycle now; after the move it is part of this one and no longer a non-cycle workout.',
      )
    ) {
      return;
    }
    setError(null);
    setMoving(true);
    try {
      await attachWorkout(
        offer.program,
        offer.macrocycleNum,
        target.workoutNum,
        { sourceMacrocycleId: nonCycleMacrocycleId, sourceWorkoutNum: workoutNum },
        offer.macrocycleId,
      );
      onMoved();
      openMovedWorkout(router, { macrocycleId: offer.macrocycleId, macrocycleNum: offer.macrocycleNum, workoutNum: target.workoutNum });
    } catch (err) {
      logClientError('attachWorkout', err, { workoutNum, target: target.workoutNum });
      setMoving(false);
      // A macrocycle started or deleted since the page loaded: reload, as the other move does.
      if (followMovedMacrocycle(err)) return;
      setError(writeFailureMessage(err, 'Couldn’t move the workout. Please try again.'));
    }
  }

  return (
    <section aria-labelledby={`${ids}-heading`}>
      {heading}
      <p id={`${ids}-hint`} className={styles.hint}>
        This workout belongs to no macrocycle. If you did it as part of your current macrocycle, move it into one of
        the macrocycle’s workouts with nothing logged yet. The sets move rather than copy, so they count once, and
        they keep this workout’s date, {formatDay(date)}. Then, as when you finish a workout, you’re asked
        whether each lift’s training max follows its sets.
      </p>
      {error && <p className={styles.error} role="alert">{error}</p>}
      <label className={styles.field}>
        <span>Workout</span>
        <select
          value={chosen ?? ''}
          onChange={(e) => setChosen(Number(e.target.value))}
          aria-describedby={`${ids}-hint`}
          disabled={moving}
        >
          {offer.targets.map((t) => (
            <option key={t.workoutNum} value={t.workoutNum}>
              {`Workout ${t.workoutNum} · Week ${t.week} · planned ${formatDay(t.date)}${t.skipped ? ' (skipped)' : ''}`}
            </option>
          ))}
        </select>
      </label>
      <div className={styles.actions}>
        <button type="button" className={styles.secondary} disabled={moving || chosen === undefined} onClick={() => void move()}>
          Move to this workout
        </button>
      </div>
      <p role="status" className={styles.hint}>{moving ? 'Moving the workout…' : ''}</p>
    </section>
  );
}
