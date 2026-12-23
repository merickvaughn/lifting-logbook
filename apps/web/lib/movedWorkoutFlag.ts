/**
 * The query flag moving a logged workout into the current macrocycle leaves on the target workout's
 * logger (#2790). The logger then asks, per lift, whether its training max follows the moved sets,
 * as Finish workout asks (the owner's decision 2). A plain module, so a server page can read it.
 */
export const MOVED_WORKOUT_PARAM = 'moved';

/** The logger of `workoutNum`, flagged as just having a logged workout moved into it. */
export function movedWorkoutHref(macrocycleNum: number, workoutNum: number): string {
  return `/macrocycle/${macrocycleNum}/workout/${workoutNum}?${MOVED_WORKOUT_PARAM}=1`;
}

/** What the logger says on arriving with the flag. */
export function movedWorkoutMessage(macrocycleNum: number, workoutNum: number): string {
  return `Moved the logged workout into workout ${workoutNum} of macrocycle ${macrocycleNum}.`;
}
