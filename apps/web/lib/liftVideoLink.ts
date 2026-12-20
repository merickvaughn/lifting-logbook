// The round trip from a lift in the workout logger to its how-to video link and back (#2293).

/** The one `from` value the lift's settings page reads; any other is ignored. */
export const FROM_WORKOUT = 'workout';

/** A lift's settings, opened at its how-to video link. `lift` is the stored one, not its display name. */
export function liftVideoLinkPath(macrocycleNum: number, workoutNum: number, lift: string): string {
  return `/macrocycle/${macrocycleNum}/workout/${workoutNum}/detail/manage-lifts/edit/${encodeURIComponent(lift)}?from=${FROM_WORKOUT}`;
}

/** The workout logger, opened on `lift`. */
export function workoutAtLiftPath(macrocycleNum: number, workoutNum: number, lift: string): string {
  return `/macrocycle/${macrocycleNum}/workout/${workoutNum}?lift=${encodeURIComponent(lift)}`;
}
