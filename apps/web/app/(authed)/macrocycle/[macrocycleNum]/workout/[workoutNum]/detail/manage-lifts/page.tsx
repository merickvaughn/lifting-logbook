import { notFound, redirect } from 'next/navigation';
import Link from 'next/link';
import { fetchWorkout } from '@/lib/api';
import { getActiveProgram } from '@/lib/active-program';
import { loadComplexes, loadCustomLiftNames } from '@/lib/loadWorkoutPlan';
import { movedWorkoutPath, withMacrocycleId } from '@/lib/macrocycleUrl';
import {
  ADDED_LIFT_PARAM,
  SAVED_LIFT_PARAM,
  SWAPPED_LIFT_PARAM,
  pickedLiftMessage,
  savedLiftMessage,
} from '@/lib/savedLiftFlag';
import FinishedNotice from '@/components/FinishedNotice';
import ManageLiftsActions from './ManageLiftsActions';
import styles from './manage-lifts.module.css';
import type { Metadata } from 'next';
import { pageTitle, titleNumber } from '@/lib/page-title';

export async function generateMetadata({ params }: { params: Promise<{ macrocycleNum: string; workoutNum: string }> }): Promise<Metadata> {
  return { title: pageTitle('Manage Lifts', `Workout ${titleNumber((await params).workoutNum)}`) };
}

export default async function ManageLiftsPage({
  params,
  searchParams,
}: {
  params: Promise<{ macrocycleNum: string; workoutNum: string }>;
  searchParams: Promise<{
    [SAVED_LIFT_PARAM]?: string | string[];
    [ADDED_LIFT_PARAM]?: string | string[];
    [SWAPPED_LIFT_PARAM]?: string | string[];
  }>;
}) {
  const { macrocycleNum: macrocycleNumParam, workoutNum: workoutNumParam } = await params;
  const macrocycleNum = Number(macrocycleNumParam);
  const workoutNum = Number(workoutNumParam);
  const { [SAVED_LIFT_PARAM]: saved, [ADDED_LIFT_PARAM]: added, [SWAPPED_LIFT_PARAM]: swapped } = await searchParams;

  if (!Number.isInteger(macrocycleNum) || !Number.isInteger(workoutNum) || workoutNum < 1) {
    notFound();
  }

  const program = await getActiveProgram();
  const workout = await fetchWorkout(program, workoutNum);

  if (!workout) {
    notFound();
  }
  const moved = movedWorkoutPath(
    `/macrocycle/${macrocycleNum}/workout/${workoutNum}/detail/manage-lifts`,
    macrocycleNum,
    workout.macrocycleNum,
  );
  if (moved) redirect(moved);
  // A complex slot is listed by the complex's name (#1495), and a lift stored under a custom
  // lift's id by the custom lift's name (#1807).
  const [complexes, customLifts] = await Promise.all([
    loadComplexes(workout.lifts, 'ManageLiftsPage'),
    loadCustomLiftNames(
      workout.lifts.map((l) => l.lift),
      'ManageLiftsPage',
    ),
  ]);

  return (
    <div className={styles.container}>
      <Link
        href={`/macrocycle/${macrocycleNum}/workout/${workoutNum}/detail`}
        className={styles.backLink}
      >
        ← Back to Workout
      </Link>

      <FinishedNotice flag={SAVED_LIFT_PARAM} message={savedLiftMessage(saved, workout.lifts, customLifts)} />
      {/* Add Lift and a swap come back here naming the lift, said the same way (#2555). */}
      <FinishedNotice
        flag={ADDED_LIFT_PARAM}
        message={pickedLiftMessage(ADDED_LIFT_PARAM, added, workout.lifts, customLifts)}
      />
      <FinishedNotice
        flag={SWAPPED_LIFT_PARAM}
        message={pickedLiftMessage(SWAPPED_LIFT_PARAM, swapped, workout.lifts, customLifts)}
      />

      <header className={styles.header}>
        <h1 className={styles.title}>Manage Lifts</h1>
        <p className={styles.subtitle}>Workout {workoutNum} · Week {workout.week}</p>
      </header>

      <section className={styles.liftsSection}>
        <ManageLiftsActions
          program={program}
          macrocycleNum={macrocycleNum}
          macrocycleId={workout.macrocycleId}
          workoutNum={workoutNum}
          lifts={workout.lifts}
          complexes={complexes}
          customLifts={customLifts}
        />
      </section>

      <div className={styles.addLift}>
        <Link
          href={withMacrocycleId(
            `/macrocycle/${macrocycleNum}/workout/${workoutNum}/detail/manage-lifts/pick?action=add`,
            workout.macrocycleId,
          )}
          className={styles.btnPrimary}
        >
          + Add Lift
        </Link>
      </div>
    </div>
  );
}
