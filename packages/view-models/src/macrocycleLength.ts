import { MACROCYCLE_LENGTH_MAX_WEEKS, programLengthWeeks, withMacrocycleLength } from '@lifting-logbook/core';
import type {
  ChangeMacrocycleLengthResponse,
  LiftingProgramSpecResponse,
  LoggedPastEndChoice,
} from '@lifting-logbook/types';

/**
 * A macrocycle's length, as the web's dashboard and next-macrocycle form give it and the phone's
 * Change length screen gives it too (#2675, #2726, #3449): the texts and rules each screen renders
 * the same way. Each screen keeps its own state and timing; these only say what it shows.
 */

/** A day as a screen writes it ("Mon, Dec 14" on the web); the texts take it so each keeps its own. */
export type DayFormat = (iso: string) => string;

/** How long after the last key press a length is checked. */
export const LENGTH_CHECK_DELAY_MS = 300;

/** A refused save that means what is logged past the end changed since the check: check again. */
export const LENGTH_STALE_CHECK_CODES: ReadonlySet<string> = new Set([
  'length-plan-changed',
  'logged-past-end',
  'logged-past-end-no-room',
]);

/** Said when a check fails and the error carries no message of its own. */
export const LENGTH_CHECK_FAILED = 'The change couldn’t be checked.';

/** Said when a save fails and the error carries no message of its own. */
export const LENGTH_SAVE_FAILED = 'The length couldn’t be changed. Nothing was changed; try again.';

/** A length in the program's units: "12 weeks" for a repeating program, "4 mesocycles (12 weeks)" otherwise. */
export function lengthText(weeks: number, stepWeeks: number): string {
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  // A length that isn't whole mesocycles (a custom program's own) is given in weeks alone.
  return stepWeeks > 1 && weeks % stepWeeks === 0
    ? `${plural(weeks / stepWeeks, 'mesocycle')} (${plural(weeks, 'week')})`
    : plural(weeks, 'week');
}

/**
 * What a typed length means (#2675, #2726): `weeks` is the typed length in weeks, or null when the
 * field is empty or `invalid`. A program built from mesocycles is typed in mesocycles, a repeating
 * one in weeks.
 */
export function parseLength(typed: string | null, stepWeeks: number) {
  const maxUnits = stepWeeks > 0 ? Math.floor(MACROCYCLE_LENGTH_MAX_WEEKS / stepWeeks) : 0;
  const units = typed === null || typed.trim() === '' ? null : Number(typed);
  const invalid = units !== null && (!Number.isInteger(units) || units < 1 || units > maxUnits);
  const unit = stepWeeks > 1 ? 'mesocycles' : 'weeks';
  return {
    weeks: units !== null && !invalid ? units * stepWeeks : null,
    invalid,
    maxUnits,
    unit,
    // Says why the bound is what it is, not just the bound.
    refusal: `Enter a whole number of ${unit} from 1 to ${maxUnits}: a macrocycle runs at most ${MACROCYCLE_LENGTH_MAX_WEEKS} weeks.`,
  };
}

/** The length field's label: a mesocycle's weeks in it, so a lifter thinking in weeks isn't misled (#2726). */
export function lengthFieldLabel(stepWeeks: number): string {
  return stepWeeks > 1 ? `Mesocycles (${stepWeeks} weeks each)` : 'Weeks';
}

/** The weeks a macrocycle runs now: its program's own length, or the one chosen for it (#2675). */
export function currentLengthWeeks(
  program: string,
  spec: LiftingProgramSpecResponse[],
  lengthWeeks: number | undefined,
): number {
  return programLengthWeeks(program, withMacrocycleLength(spec, lengthWeeks));
}

/** The field's starting value: the length it runs now in the program's units, or empty when that isn't whole units. */
export function lengthFieldValue(weeks: number, stepWeeks: number): string {
  return stepWeeks > 0 && weeks % stepWeeks === 0 ? String(weeks / stepWeeks) : '';
}

/** "Macrocycle 3 runs 4 mesocycles (12 weeks), last workout Mon, Dec 14." */
export function lengthSummary(
  macrocycleNum: number,
  weeks: number,
  stepWeeks: number,
  lastDate: string | null,
  formatDay: DayFormat,
): string {
  return `Macrocycle ${macrocycleNum} runs ${lengthText(weeks, stepWeeks)}${lastDate ? `, last workout ${formatDay(lastDate)}` : ''}.`;
}

/** Under the change's heading. */
export function lengthChangeIntro(weeks: number, stepWeeks: number, scheduled: boolean): string {
  return `It runs ${lengthText(weeks, stepWeeks)} now. Lengthen or shorten it; workouts you’ve logged stay logged.${
    scheduled ? ' You’ll choose how your schedule follows.' : ''
  }`;
}

/** Once a save went through; it says only what changed, so it can't disagree with the screen's own line. */
export function lengthSavedText(macrocycleNum: number, weeks: number, stepWeeks: number): string {
  return `Saved: Macrocycle ${macrocycleNum} now runs ${lengthText(weeks, stepWeeks)}.`;
}

/** A Keep or Move the lifter chose, and the workouts logged past the end it was chosen about. */
export interface LoggedChoice {
  forPastEnd: string;
  value: LoggedPastEndChoice;
}

/** The workouts logged past the end, as a key a choice is made about. */
export function pastEndKey(pastEnd: readonly number[]): string {
  return pastEnd.join(',');
}

/**
 * The Keep or Move that still holds for this check: it holds only for the workouts it was made
 * about, so a new length asks again, and a Move chosen for a length with room doesn't carry over to
 * one without.
 */
export function heldLoggedChoice(
  check: Pick<ChangeMacrocycleLengthResponse, 'loggedPastEnd' | 'canMove'> | null,
  chosen: LoggedChoice | null,
): LoggedPastEndChoice | null {
  const pastEnd = check?.loggedPastEnd ?? [];
  if (pastEnd.length === 0 || chosen?.forPastEnd !== pastEndKey(pastEnd)) return null;
  return chosen.value !== 'move' || check?.canMove === true ? chosen.value : null;
}

/** What a length change's screen knows when it says why Save can't be pressed. */
export interface LengthSaveState {
  invalid: boolean;
  changed: boolean;
  /** The check for this length and schedule came back. */
  checked: boolean;
  /** The check for this length and schedule failed. */
  checkFailed: boolean;
  /** Workouts are logged past the new end, so a Keep or Move is needed. */
  needsChoice: boolean;
  choice: LoggedPastEndChoice | null;
}

/** Why Save can't be pressed yet, said beside it rather than left to a dimmed button; null when it can. */
export function lengthSaveBlocker(s: LengthSaveState): string | null {
  if (s.invalid) return 'Fix the length to save.';
  if (!s.changed) return 'Enter a different length to save.';
  if (s.checkFailed && !s.checked) return 'The change has to be checked before it can be saved.';
  if (!s.checked) return 'Checking the change…';
  if (s.needsChoice && s.choice === null) return 'Choose what happens to the logged workouts to save.';
  return null;
}

/** The length field's hint for a valid length: its weeks and, once checked, the new last workout. */
export function lengthHint(
  weeks: number | null,
  s: {
    changed: boolean;
    check: Pick<ChangeMacrocycleLengthResponse, 'lastDate'> | null;
    checkFailed: boolean;
    choice: LoggedPastEndChoice | null;
  },
  formatDay: DayFormat,
): string | null {
  if (weeks === null) return null;
  if (!s.changed) return `${weeks} week${weeks === 1 ? '' : 's'} (the length it runs now)`;
  if (s.check) {
    const last = s.check.lastDate ? formatDay(s.check.lastDate) : 'not dated';
    // A moved workout keeps the day it was logged, so the scheduled last day may change.
    return `${weeks} weeks, last workout ${last}${s.choice === 'move' ? ' as scheduled, before the logged workouts move' : ''}`;
  }
  return s.checkFailed ? `${weeks} weeks` : `${weeks} weeks, checking the last workout…`;
}

/** The schedule choice's texts, asked when the length changed and a schedule is saved. */
export function scheduleChoiceTexts(lengthening: boolean) {
  return {
    legend: 'How should the schedule change?',
    extend: {
      label: lengthening ? 'Extend the end' : 'Trim the end',
      hint: lengthening
        ? 'Every workout keeps its date. The added weeks follow your last workout on your training days.'
        : 'Every workout keeps its date. Workouts you haven’t logged past the new end are dropped.',
    },
    redistribute: {
      label: 'Redistribute',
      hint: 'Every workout you haven’t logged gets a new date, from today, across the new length. Dates you changed by hand are kept.',
    },
  };
}

/** The Keep or Move choice's texts, asked when workouts are logged past the new end. */
export function loggedPastEndTexts(pastEnd: readonly number[], weeks: number, canMove: boolean) {
  const one = pastEnd.length === 1;
  return {
    legend: `${one ? `Workout ${pastEnd[0]} is` : `Workouts ${pastEnd.join(', ')} are`} logged past week ${weeks}`,
    keep: {
      label: 'Keep as extra',
      hint: `${one ? 'It stays' : 'They stay'} logged, listed under the schedule, and no longer count toward the program’s weeks.`,
    },
    move: {
      label: 'Move onto the last scheduled days',
      hint: canMove
        ? `The sets move onto the last ${one ? 'day' : `${pastEnd.length} days`} you haven’t logged, keeping the day they were logged. This can’t be undone by changing the length back.`
        : 'The shorter macrocycle has too few days you haven’t logged to move them onto.',
    },
  };
}

/** The button that shortens only as far as the logged workouts allow. */
export function shortenLessText(shortestWeeks: number, stepWeeks: number): string {
  return `Shorten less: ${lengthText(shortestWeeks, stepWeeks)}, through week ${shortestWeeks}`;
}
