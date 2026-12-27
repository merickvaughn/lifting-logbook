/**
 * Where a workout sits relative to today and what has been logged against it.
 *
 * Shared by the web's dashboard, detail and timer pages and the phone's current workout
 * (`currentWorkoutCandidates`, #3054), so they cannot disagree: the detail page declines to mount
 * the timer for a completed or skipped workout, and the timer route has to make the same call or it
 * would happily hand out a full working timer for a session that is already done.
 */
export type WorkoutStatus = 'completed' | 'partial' | 'upcoming' | 'missed' | 'skipped';

/**
 * A workout with logged sets is completed once the lifter ended it (Finish workout or End
 * workout, #2850), else partly logged (#2797, #2851). `ended` is undefined only from an API
 * that predates the mark, which read any logged workout as completed, so this does too.
 *
 * Logged sets win over skipped, intentionally: a partially-logged workout can also
 * be marked skipped, because the two are independent records. When both are true
 * the workout reads as completed or partly logged, and the detail page hides its SkipForm.
 *
 * `today` is the lifter's calendar day, which the caller supplies (the web's `getUserToday`, the
 * phone's `localToday`), not the server's UTC one. Without `ended` a workout is never partly logged,
 * and the return type says so.
 */
export function workoutStatus(date: string, hasLogs: boolean, skipped: boolean, today: string): Exclude<WorkoutStatus, 'partial'>;
export function workoutStatus(date: string, hasLogs: boolean, skipped: boolean, today: string, ended: boolean | undefined): WorkoutStatus;
export function workoutStatus(
  date: string,
  hasLogs: boolean,
  skipped: boolean,
  today: string,
  ended?: boolean,
): WorkoutStatus {
  if (hasLogs) return ended === false ? 'partial' : 'completed';
  if (skipped) return 'skipped';
  if (date < today) return 'missed';
  return 'upcoming';
}

/** A completed or skipped workout has nothing left to time; a partly logged one does. */
export function isTimeable(status: WorkoutStatus): boolean {
  return status !== 'completed' && status !== 'skipped';
}

/** Logged sets are what the page shows: a completed or a partly logged workout. */
export function hasLoggedSets(status: WorkoutStatus): boolean {
  return status === 'completed' || status === 'partial';
}

/**
 * The date an unlogged workout falls on: the reschedule override, else its
 * original date. The one owner of that rule: `statusOf` judges against it, and
 * {@link sessionDateOf}, which the pages display, falls back to it.
 */
export function effectiveDateOf(workout: { date: string; overrideDate?: string | null }): string {
  return workout.overrideDate ?? workout.date;
}

/**
 * The day a workout's sets belong to (#2456): the day they were logged, which `date` is once any
 * are, else the day the workout falls on. The two differ when a rescheduled workout was logged on
 * another day.
 */
export function sessionDateOf(workout: {
  date: string;
  overrideDate?: string | null;
  lifts: { planned?: boolean }[];
}): string {
  return workout.lifts.some((l) => !l.planned) ? workout.date : effectiveDateOf(workout);
}

/** Status inputs, derived from a workout the API returned. */
export function statusOf(
  workout: {
    date: string;
    overrideDate?: string | null;
    skipped: boolean;
    ended?: boolean;
    lifts: { planned?: boolean }[];
  },
  today: string,
): WorkoutStatus {
  const hasLogs = workout.lifts.some((l) => !l.planned);
  return workoutStatus(effectiveDateOf(workout), hasLogs, workout.skipped, today, workout.ended);
}

/**
 * The workout to log next (#3057, #3054): the first upcoming one, or with none upcoming the first
 * missed one, which can still be logged (the rule that picks the dashboard's open week, #2926).
 * `undefined` when every workout is done or skipped.
 */
export function pickUpNext<T extends { status: WorkoutStatus }>(workouts: readonly T[]): T | undefined {
  return workouts.find((w) => w.status === 'upcoming') ?? workouts.find((w) => w.status === 'missed');
}
