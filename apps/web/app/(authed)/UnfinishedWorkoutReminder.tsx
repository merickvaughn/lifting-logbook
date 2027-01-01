import { unfinishedWorkoutNum } from '@lifting-logbook/view-models';
import { getActiveProgram } from '@/lib/active-program';
import { readMacrocycleDashboard } from '@/lib/currentDashboard';
import type { UnfinishedReminderWorkout } from '@/lib/unfinishedReminder';
import UnfinishedWorkoutBanner from './UnfinishedWorkoutBanner';

/**
 * Finds the workout to remind about (#3395) from the current macrocycle's dashboard: the signed-in
 * layout renders it on each full load and each router refresh, and client navigation keeps it. The
 * read is shared with a page that reads the dashboard too (`readMacrocycleDashboard`). The banner
 * decides the rest in the browser (the switch, dismissals, the page it's on).
 *
 * Fails to nothing: the layout wraps this in Suspense, so a slow dashboard doesn't hold a page, and
 * a failed one shows no banner and is logged on the server.
 */
export default async function UnfinishedWorkoutReminder() {
  let workout: UnfinishedReminderWorkout | null = null;
  try {
    const program = await getActiveProgram();
    const dashboard = await readMacrocycleDashboard(program);
    const workoutNum = dashboard ? unfinishedWorkoutNum(dashboard) : null;
    if (dashboard && workoutNum !== null) {
      const startedOn = dashboard.loggedDates[workoutNum];
      workout = { program, macrocycleNum: dashboard.macrocycleNum, workoutNum, startedOn };
    }
  } catch (error) {
    // Structure-only fallback (docs/standards/error-fallback-test-coverage.md): no banner, and the
    // failure in the server log. The success path is tested beside the fallback in
    // UnfinishedWorkoutReminder.test.tsx.
    console.error('UnfinishedWorkoutReminder: failed to read the dashboard', error);
  }
  return workout ? <UnfinishedWorkoutBanner workout={workout} /> : null;
}
