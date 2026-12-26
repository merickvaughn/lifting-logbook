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

const askedKey = (macrocycleId: string, workoutNum: number) => `moved-workout-asked:${macrocycleId}:${workoutNum}`;

/**
 * True the first time the logger of `workoutNum` asks about a move into it, false after that.
 * Back restores the logger from the router's cache with the flag's props, though the flag is off
 * the URL by then, so without this the lifter would be asked again about lifts already answered.
 */
export function claimMovedQuestion(macrocycleId: string, workoutNum: number): boolean {
  const key = askedKey(macrocycleId, workoutNum);
  try {
    if (window.sessionStorage.getItem(key)) return false;
    window.sessionStorage.setItem(key, '1');
  } catch {
    // Storage blocked: ask, as before this guard. A Back after answering may ask again.
  }
  return true;
}

/**
 * Opens the logger of `workoutNum` after a move into it, which asks about the moved sets once. It
 * replaces the page the move started from rather than pushing after it, so Back skips that page
 * instead of restoring it with a move that no longer applies: the non-cycle workout is gone, and
 * a workout's own page would offer to move sets into a workout that now has them.
 */
export function openMovedWorkout(
  router: { replace: (href: string) => void },
  target: { macrocycleId: string; macrocycleNum: number; workoutNum: number },
): void {
  try {
    window.sessionStorage.removeItem(askedKey(target.macrocycleId, target.workoutNum));
  } catch {
    // Storage blocked: claimMovedQuestion can't have recorded an earlier move either.
  }
  router.replace(movedWorkoutHref(target.macrocycleNum, target.workoutNum));
}

/** What the logger says on arriving with the flag. */
export function movedWorkoutMessage(macrocycleNum: number, workoutNum: number): string {
  return `Moved the logged workout into workout ${workoutNum} of macrocycle ${macrocycleNum}.`;
}
