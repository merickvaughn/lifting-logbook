import type { AttachableWorkoutResponse } from '@lifting-logbook/types';
import { NON_CYCLE_PROGRAM } from '@lifting-logbook/types/values';
import type { DayFormat } from './macrocycleLength';
import { liftDisplayName, slotName, type ComplexPlan } from './workoutPlan';

// The texts and rules of the workout detail page's Reschedule, Use a logged workout and duplicate-lift
// advisory, moved from apps/web so the phone's workout detail screen says the same (#3438).

/** What Reschedule's form says before its date. */
export const RESCHEDULE_HINT = 'Move this workout to a different day. Lifts stay the same.';

/** A failed reschedule with no message of the API's own. */
export const RESCHEDULE_FAILED = 'Failed to reschedule. Please try again.';

/** Said once a reschedule is saved, while the date at the top is still the old one. */
export function rescheduledText(newDate: string): string {
  return `Workout moved to ${newDate}.`;
}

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

/** Whether any of `workouts` belongs to another program, whose name then has to be read. */
export function needsProgramNames(workouts: readonly Pick<AttachableWorkoutResponse, 'program'>[], program: string): boolean {
  return workouts.some((w) => w.program !== program && w.program !== NON_CYCLE_PROGRAM);
}

/** The workouts that could move into this one, each saying where it belongs now. */
export function loggedWorkouts(
  workouts: readonly AttachableWorkoutResponse[],
  program: string,
  programNames: ReadonlyMap<string, string>,
): LoggedWorkout[] {
  return workouts.map((w) => ({
    macrocycleId: w.macrocycleId,
    workoutNum: w.workoutNum,
    date: w.date,
    sets: w.sets,
    belongsTo: belongsTo(w, program, programNames),
  }));
}

export const USE_LOGGED_WORKOUT_LABEL = 'Use a workout you already logged';

/** What the form says about a move before its choice; each app then says what happens to the maxes here. */
export const USE_LOGGED_WORKOUT_HINT =
  'Did this workout before the plan had it here, as a non-cycle workout or in another macrocycle? Move it in. ' +
  'The sets move rather than copy, so they count once, and they keep their date. The macrocycle it comes from ' +
  'loses it from its history; its training maxes stay as they are.';

/** The web's logger then asks about each lift's training max (`openMovedWorkout`). */
export const MOVED_MAXES_ASKED = 'Then, as when you finish a workout, you’re asked whether each lift’s training max here follows its sets.';

/** The phone doesn't ask that yet (#3300), and says so. */
export const MOVED_MAXES_NOT_ASKED = 'The web then asks whether each lift’s training max here follows its sets; the phone doesn’t ask yet.';

/** A failed move with no message of the API's own. */
export const MOVE_LOGGED_WORKOUT_FAILED = 'Couldn’t move the workout. Please try again.';

export function setCount(n: number): string {
  return n === 1 ? '1 set' : `${n} sets`;
}

/** One logged workout as the form offers it: its day, its sets and where it belongs now. */
export function loggedWorkoutChoice(workout: LoggedWorkout, formatDay: DayFormat): string {
  return `${formatDay(workout.date)} · ${setCount(workout.sets)} · ${workout.belongsTo}`;
}

/** The confirmation before a move, which can't be undone in the app. */
export function moveLoggedWorkoutConfirm(source: LoggedWorkout, workoutNum: number, formatDay: DayFormat): string {
  return (
    `Move ${setCount(source.sets)} logged on ${formatDay(source.date)} into workout ${workoutNum}? ` +
    `That workout is ${source.belongsTo} now; after the move it is part of this macrocycle and gone from there.`
  );
}

/** The duplicate-lift advisory's question for one lift the workout lists twice (#1109). */
export function duplicateLiftQuestion(name: string): string {
  return `${name} is listed more than once, and the program doesn’t plan it that way. Combine them into one, or leave them as they are?`;
}

/** A failed answer with no message of the API's own. */
export function duplicateLiftFailed(name: string): string {
  return `Failed to save your answer for ${name}. Please try again.`;
}

/**
 * Each lift the workout lists twice, with the name its plan shows: its slot's, since the plan has a
 * slot per workout lift, or the lift as stored when no slot has it.
 */
export function duplicateLiftNames(
  duplicates: readonly string[],
  slots: readonly { lift: string; complex?: Pick<ComplexPlan, 'name'> }[],
  liftName: (lift: string) => string,
): { lift: string; name: string }[] {
  return duplicates.map((lift) => {
    const slot = slots.find((d) => d.lift === lift);
    return { lift, name: slot ? slotName(slot, liftName) : liftDisplayName(lift, []) };
  });
}
