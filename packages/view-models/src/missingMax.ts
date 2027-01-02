import type { MissingTrainingMaxResponse, WeightUnit } from '@lifting-logbook/types';

/**
 * The offer to set up a training max for a lift that has none (#1246), the same on web and mobile:
 * Settings → Training Maxes, the workout's dialog and the import's Done step all show these rows.
 */

/** One lift on offer, as the missing list reports it, or from a progression `skipped` entry. */
export type MissingMaxEntry = Pick<MissingTrainingMaxResponse, 'lift' | 'name' | 'liftId' | 'estimate' | 'dismissed'> &
  Partial<Pick<MissingTrainingMaxResponse, 'setCount' | 'lastLoggedDate'>>;

/**
 * `2026-11-03` → `3 Nov`, with the year when it isn't this year's (`6 Jan 2025`), so an old
 * estimate doesn't read as a recent one. The date is a calendar day, so it is read as UTC.
 */
export function missingMaxDate(iso: string, now: Date = new Date()): string {
  const sameYear = Number(iso.slice(0, 4)) === now.getFullYear();
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
    timeZone: 'UTC',
  });
}

/** The weight a row starts with: the estimate, or empty with none. */
export function initialValue(entry: MissingMaxEntry): string {
  return entry.estimate ? String(entry.estimate.weight) : '';
}

/**
 * The unit a row's weight is entered and saved in: its estimate's, or the stored unit (lbs) with
 * none, as the Training Maxes table does (`docs/standards/training-max-precision.md`).
 */
export function rowUnit(entry: MissingMaxEntry): WeightUnit {
  return entry.estimate?.unit ?? 'lbs';
}

/** A typed weight as a positive number, or null when it isn't one. */
export function parseWeight(value: string): number | null {
  const weight = Number(value);
  return value.trim() !== '' && Number.isFinite(weight) && weight > 0 ? weight : null;
}

/**
 * The training max whose top set plans `weight`, for a row that plans its top set at `share` of
 * the max (#3544): a lifter knows what they lift for the row's reps, not a max. To the hundredth,
 * which absorbs a share like 2/3 and keeps the planned top set at `weight`
 * (`docs/standards/training-max-precision.md`: the lifter's weight is directly known).
 */
export function maxFromWorkingWeight(weight: number, share: number): number {
  return Math.round((weight / share) * 100) / 100;
}

/** Where the starting weight came from, under the row. */
export function estimateLine(entry: MissingMaxEntry): string {
  const { estimate } = entry;
  if (!estimate) return 'No set to estimate from: enter a training max';
  const { from } = estimate;
  return `Estimated from ${from.weight} ${estimate.unit} × ${from.reps} on ${missingMaxDate(from.date)}`;
}

/** How much of the lift is logged, beside its name, when the entry says. */
export function loggedLine(entry: MissingMaxEntry): string | null {
  if (entry.setCount === undefined || entry.lastLoggedDate === undefined) return null;
  const sets = `${entry.setCount} ${entry.setCount === 1 ? 'set' : 'sets'}`;
  return `${sets}, last on ${missingMaxDate(entry.lastLoggedDate)}`;
}

/** What the status line says after a lift is set up, hidden or asked about again (#1290). */
export function missingMaxNotice(name: string, change: 'set-up' | 'dismissed' | 'undismissed'): string {
  if (change === 'set-up') return `Training max set up for ${name}.`;
  return change === 'dismissed' ? `${name} hidden from prompts.` : `${name} will be asked about again.`;
}
