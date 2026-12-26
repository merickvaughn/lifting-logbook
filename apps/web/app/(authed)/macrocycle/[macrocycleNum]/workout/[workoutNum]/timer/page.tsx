import { notFound, redirect } from 'next/navigation';
import { getActiveProgram } from '@/lib/active-program';
import { loadFocusPlan, loadWorkoutPlan } from '@/lib/loadWorkoutPlan';
import { movedWorkoutPath } from '@/lib/macrocycleUrl';
import { timerGrouping } from '@/lib/timerPlan';
import { isTimeable } from '@lifting-logbook/view-models';
import WorkoutTimerView from './WorkoutTimerView';
import type { Metadata } from 'next';
import { pageTitle, titleNumber } from '@/lib/page-title';

export async function generateMetadata({ params }: { params: Promise<{ macrocycleNum: string; workoutNum: string }> }): Promise<Metadata> {
  return { title: pageTitle('Timer', `Workout ${titleNumber((await params).workoutNum)}`) };
}

/**
 * The timed-session page.
 *
 * The plan the timer counts down must be the same plan the detail page
 * displays, so both take it from `loadWorkoutPlan` — one code path, nothing to
 * keep in step (issue #984).
 */
export default async function WorkoutTimerPage({
  params,
  searchParams,
}: {
  params: Promise<{ macrocycleNum: string; workoutNum: string }>;
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const { macrocycleNum: macrocycleNumParam, workoutNum: workoutNumParam } = await params;
  const macrocycleNum = Number(macrocycleNumParam);
  const workoutNum = Number(workoutNumParam);

  if (!Number.isInteger(macrocycleNum) || !Number.isInteger(workoutNum) || workoutNum < 1) {
    notFound();
  }

  const program = await getActiveProgram();
  const plan = await loadWorkoutPlan(program, workoutNum, 'WorkoutTimerPage');

  if (!plan) {
    notFound();
    return null;
  }
  // The same focus work the details page shows, queued in the same order (#1060), for the
  // workout's own date (#2581). It never rejects, so a redirect below can leave it unawaited.
  const focus = loadFocusPlan(program, workoutNum, 'WorkoutTimerPage', plan.sessionDate);

  // The plan is the current macrocycle's, so an old URL follows it (#1198).
  const moved = movedWorkoutPath(`/macrocycle/${macrocycleNum}/workout/${workoutNum}/timer`, macrocycleNum, plan.workout.macrocycleNum);
  // The view reads the address's tab, so the move keeps it (#2399).
  if (moved) redirect((await searchParams).tab === 'settings' ? `${moved}?tab=settings` : moved);

  // The detail page declines to mount the timer for a finished or skipped
  // workout; this route has to agree, or it would hand out a fully working timer
  // for a session that is already done — and a run started here would then have
  // no dock on the detail page able to end it.
  if (!isTimeable(plan.status)) {
    redirect(`/macrocycle/${macrocycleNum}/workout/${workoutNum}/detail`);
  }

  const [lifts, { plan: focusPlan }] = await Promise.all([plan.timerLifts(focus.then((f) => f.plan)), focus]);
  return (
    <WorkoutTimerView
      lifts={lifts}
      // The timer groups the lifts as the logger's card does, a pairing kept on the device too (#1744).
      grouping={timerGrouping(plan.workout.lifts, focusPlan)}
      program={program}
      macrocycleNum={macrocycleNum}
      macrocycleId={plan.workout.macrocycleId}
      workoutNum={workoutNum}
      week={plan.workout.week}
    />
  );
}
