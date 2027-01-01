/**
 * Which workout to remind the lifter about (#3395): one started and left unfinished.
 *
 * Started is at least one logged set (`completedWorkoutNums`); finished is its end mark from
 * Finish workout or End workout (`endedWorkoutNums`, #2850). A workout marked skipped is neither,
 * so it is never picked. Of the rest, the latest by workout number: the one the lifter most
 * likely means to finish. Shared by the web banner and, later, the phone's reminders (#3440).
 */
export interface UnfinishedWorkoutInputs {
  completedWorkoutNums: readonly number[];
  /** Undefined from an API before #3395: nothing can be told unfinished then, so none is picked. */
  endedWorkoutNums?: readonly number[] | undefined;
  skippedWorkoutNums: readonly number[];
}

/** The workout number to remind about, or null when every started workout is finished. */
export function unfinishedWorkoutNum(dashboard: UnfinishedWorkoutInputs): number | null {
  if (dashboard.endedWorkoutNums === undefined) return null;
  const ended = new Set(dashboard.endedWorkoutNums);
  const skipped = new Set(dashboard.skippedWorkoutNums);
  let latest: number | null = null;
  for (const num of dashboard.completedWorkoutNums) {
    if (ended.has(num) || skipped.has(num)) continue;
    if (latest === null || num > latest) latest = num;
  }
  return latest;
}

/** The banner's words for workout `num`. */
export function unfinishedWorkoutMessage(num: number): string {
  return `Workout ${num} isn't finished.`;
}

/**
 * The notification when a timed run ends with workout `num` started and not finished: how many
 * sets are left to log, or, with every set logged, that Finish workout is left.
 */
export function unfinishedNotificationContent(num: number, setsLeft: number): { title: string; body: string } {
  const body =
    setsLeft > 0
      ? `${setsLeft === 1 ? '1 set is' : `${setsLeft} sets are`} left to log. Tap to go back to it.`
      : 'Every set is logged. Tap to go back and finish it.';
  return { title: unfinishedWorkoutMessage(num), body };
}
