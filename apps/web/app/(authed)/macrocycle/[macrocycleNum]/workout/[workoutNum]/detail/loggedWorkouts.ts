import type { AttachableWorkoutResponse } from '@lifting-logbook/types';
import { NON_CYCLE_PROGRAM } from '@lifting-logbook/types/values';
import { fetchAttachableWorkouts } from '@/lib/api';
import { readUserPrograms } from '@/lib/read-user-programs';

/** A logged workout the lifter can move into this one, with where it belongs now (#2790). */
export interface LoggedWorkout {
  macrocycleId: string;
  workoutNum: number;
  /** YYYY-MM-DD. */
  date: string;
  sets: number;
  /** The macrocycle the workout belongs to now, or that it belongs to none. */
  belongsTo: string;
}

/**
 * Names the macrocycle a workout belongs to now, as the owner asked every attach to show
 * (#2790 decision 1): none for a non-cycle workout, the number alone for this program's own, and
 * the program's name too for another program's.
 */
export function belongsTo(
  workout: Pick<AttachableWorkoutResponse, 'program' | 'macrocycleNum' | 'workoutNum'>,
  program: string,
  programNames: ReadonlyMap<string, string>,
): string {
  if (workout.program === NON_CYCLE_PROGRAM) return 'a non-cycle workout, in no macrocycle';
  const macrocycle =
    workout.program === program
      ? `macrocycle ${workout.macrocycleNum}`
      : `${programNames.get(workout.program) ?? workout.program} macrocycle ${workout.macrocycleNum}`;
  return `workout ${workout.workoutNum} of ${macrocycle}`;
}

/**
 * The workouts that could move into this empty workout of the current macrocycle, labelled. A
 * failed read offers none and leaves the rest of the page alone. Program names are read only when
 * a workout belongs to another program.
 */
export async function loadLoggedWorkouts(program: string, macrocycleNum: number, caller: string): Promise<LoggedWorkout[]> {
  // fallback-covered-by: apps/web/app/(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/detail/loggedWorkouts.test.ts
  const workouts = await fetchAttachableWorkouts(program, macrocycleNum).catch((err: unknown) => {
    console.error(`[${caller}] attachable workouts fetch failed, offering none`, err);
    return [] as AttachableWorkoutResponse[];
  });
  const others = workouts.some((w) => w.program !== program && w.program !== NON_CYCLE_PROGRAM);
  const names = new Map(others ? (await readUserPrograms(caller)).programs.map((p) => [p.id, p.name] as const) : []);
  return workouts.map((w) => ({
    macrocycleId: w.macrocycleId,
    workoutNum: w.workoutNum,
    date: w.date,
    sets: w.sets,
    belongsTo: belongsTo(w, program, names),
  }));
}
