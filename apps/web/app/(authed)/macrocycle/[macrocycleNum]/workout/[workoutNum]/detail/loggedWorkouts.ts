import type { AttachableWorkoutResponse } from '@lifting-logbook/types';
import { loggedWorkouts, needsProgramNames } from '@lifting-logbook/view-models';
import { fetchAttachableWorkouts } from '@/lib/api';
import { readUserPrograms } from '@/lib/read-user-programs';

// The rules moved to view-models for the phone's workout detail screen (#3438).
export { belongsTo, type LoggedWorkout } from '@lifting-logbook/view-models';

/**
 * The workouts that could move into this empty workout of the current macrocycle, labelled. A
 * failed read offers none and leaves the rest of the page alone. Program names are read only when
 * a workout belongs to another program.
 */
export async function loadLoggedWorkouts(program: string, macrocycleNum: number, caller: string) {
  // fallback-covered-by: apps/web/app/(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/detail/loggedWorkouts.test.ts
  const workouts = await fetchAttachableWorkouts(program, macrocycleNum).catch((err: unknown) => {
    console.error(`[${caller}] attachable workouts fetch failed, offering none`, err);
    return [] as AttachableWorkoutResponse[];
  });
  const names = new Map(
    needsProgramNames(workouts, program) ? (await readUserPrograms(caller)).programs.map((p) => [p.id, p.name] as const) : [],
  );
  return loggedWorkouts(workouts, program, names);
}
