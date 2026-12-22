'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { attachNonCycleWorkout } from '@/lib/client-api';
import { formatDay } from '@/lib/formatSchedule';
import { logClientError } from '@/lib/log-client-error';
import { writeFailureMessage } from '@/lib/macrocycleUrl';
import { suggestedTarget, type AttachOffer } from './attachTargets';
import styles from './NonCycleWorkout.module.css';

interface Props {
  offer: AttachOffer;
  /** The non-cycle workout's number and date (YYYY-MM-DD). */
  workoutNum: number;
  date: string;
  /** How many sets move, for the confirmation. */
  sets: number;
  /** Clears what the page keeps on the device for this workout, once it has moved. */
  onMoved: () => void;
}

/**
 * Add to macrocycle (#2790): moves this non-cycle workout into a workout of the current
 * macrocycle with nothing logged, for a lifter who started the macrocycle on a past date and
 * trained in the meantime. The sets keep their date and leave the non-cycle workouts.
 */
export default function AttachToMacrocycle({ offer, workoutNum, date, sets, onMoved }: Props) {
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
    if (!window.confirm(`Move this workout’s ${sets_} into workout ${target.workoutNum} of your macrocycle? It will no longer be a non-cycle workout.`)) {
      return;
    }
    setError(null);
    setMoving(true);
    try {
      await attachNonCycleWorkout(offer.program, offer.macrocycleNum, target.workoutNum, workoutNum, offer.macrocycleId);
      onMoved();
      router.push(`/macrocycle/${offer.macrocycleNum}/workout/${target.workoutNum}/detail`);
    } catch (err) {
      logClientError('attachNonCycleWorkout', err, { workoutNum, target: target.workoutNum });
      setError(writeFailureMessage(err, 'Couldn’t move the workout. Please try again.'));
      setMoving(false);
    }
  }

  return (
    <section aria-labelledby={`${ids}-heading`}>
      {heading}
      <p id={`${ids}-hint`} className={styles.hint}>
        Did this workout as part of your macrocycle? Move it into one of the macrocycle’s workouts that has nothing
        logged. Its sets keep their date, and the end of the macrocycle reads them as it reads that workout’s.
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
              {`Workout ${t.workoutNum} · Week ${t.week} · ${formatDay(t.date)}${t.skipped ? ' (skipped)' : ''}`}
            </option>
          ))}
        </select>
      </label>
      <div className={styles.actions}>
        <button type="button" className={styles.secondary} disabled={moving || chosen === undefined} onClick={() => void move()}>
          {moving ? 'Moving…' : 'Move to this workout'}
        </button>
      </div>
    </section>
  );
}
