import { notFound, redirect } from 'next/navigation';
import { withTimerAsk } from '@/lib/timerParam';

// page title: redirects only

/**
 * The old timed-session page, now part of the workout screen (#3067): the timer runs beside the
 * set being logged, and its full view and settings open over the logger. Kept as a redirect, so
 * a bookmark or an old link still lands on the workout: a run in progress shows there, as it is
 * stored per workout, and the Settings tab's address opens the timer's settings.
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

  // The logger follows an old macrocycle number to the current one itself (#1198).
  const workout = `/macrocycle/${macrocycleNum}/workout/${workoutNum}`;
  redirect((await searchParams).tab === 'settings' ? withTimerAsk(workout, 'settings') : workout);
}
