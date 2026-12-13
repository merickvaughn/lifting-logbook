/**
 * The query flag Finish workout leaves on the page it goes to, naming the workout it finished, so
 * that page can say so (#2198). A plain module, not the client component's, so a server page can
 * read the flag.
 */
export const FINISHED_PARAM = 'finished';

/** `path` with the flag saying workout `workoutNum` was just finished. */
export function finishedHref(path: string, workoutNum: number): string {
  return `${path}?${FINISHED_PARAM}=${workoutNum}`;
}

/** The workout number in a `finished` search param, or null when it isn't one. */
export function finishedWorkoutNum(value: string | string[] | undefined): number | null {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) return null;
  return Number(value);
}
