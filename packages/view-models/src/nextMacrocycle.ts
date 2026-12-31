import { macrocycleLengthStepWeeks, programOwnLengthWeeks } from '@lifting-logbook/core';
import type {
  LiftingProgramSpecResponse,
  NextMacrocycleMax,
  NextMacrocycleResponse,
  StartNextMacrocycleRequest,
} from '@lifting-logbook/types';
import { lengthText, parseLength, type DayFormat } from './macrocycleLength';

/**
 * Starting the next macrocycle, as the web's next-macrocycle form decides it (#2315, #2317) and the
 * phone's Review screen decides it too (#3450): the rows, which maxes are sent, the request, when
 * Start is refused and what each part says. Each screen keeps its own state and timing; these only
 * say what it shows and sends.
 */

/** The rows of Review that open a step, in the order Review lists them. */
export type NextMacrocycleRow = 'program' | 'length' | 'maxes' | 'dates' | 'phase' | 'focus' | 'goals';
export const NEXT_MACROCYCLE_ROWS: readonly NextMacrocycleRow[] = [
  'program',
  'length',
  'maxes',
  'dates',
  'phase',
  'focus',
  'goals',
];

/** A length typed in the Length step, for the program it was typed for: another program starts at its own. */
export interface LengthEdit {
  program: string;
  value: string;
}

/**
 * The next macrocycle's length (#2675): the program's own unless the lifter changed it, in whole
 * mesocycles for a program built from them and in weeks for a repeating one. Before the program's
 * spec loads, the weeks are null.
 */
export function nextLengthChoice(program: string, spec: LiftingProgramSpecResponse[] | null | undefined, edit: LengthEdit | null) {
  const ownWeeks = spec ? programOwnLengthWeeks(program, spec) : null;
  const stepWeeks = spec ? macrocycleLengthStepWeeks(program, spec) : null;
  const typed = edit?.program === program ? edit.value : null;
  const parsed = parseLength(typed, stepWeeks ?? 0);
  const weeks = parsed.weeks ?? ownWeeks;
  return {
    ownWeeks,
    stepWeeks,
    /** What the lifter typed for this program, or null when they typed nothing for it. */
    typed,
    weeks,
    invalid: parsed.invalid,
    changed: weeks !== null && ownWeeks !== null && weeks !== ownWeeks,
    unit: parsed.unit,
    refusal: parsed.refusal,
  };
}

/** Typed training maxes, by the lift as the program stores it; a lift with none keeps its suggestion. */
export type MaxEdits = Readonly<Record<string, string>>;

/** The max a lift starts from, in lbs: what the lifter typed, else the suggestion; null when neither is a weight. */
export function chosenMax(max: NextMacrocycleMax, edits: MaxEdits): number | null {
  const typed = edits[max.lift];
  if (typed !== undefined && typed.trim() !== '') {
    const n = Number(typed);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  return max.suggested?.weight ?? null;
}

/** The lifts whose typed max isn't a positive number. */
export function invalidMaxes(maxes: readonly NextMacrocycleMax[], edits: MaxEdits): NextMacrocycleMax[] {
  return maxes.filter((m) => {
    const typed = edits[m.lift];
    return typed !== undefined && typed.trim() !== '' && chosenMax(m, edits) === null;
  });
}

/**
 * What the start stores for a lift on its own, with no `trainingMaxes`: on the same program, the
 * recalculation where the end moves the max, else the program's own stored max. A suggestion
 * from another program, newer than this one's, is not stored unless it is sent. Another
 * program's start stores only what it is sent.
 */
export function storedWithoutSending(max: NextMacrocycleMax, switching: boolean): number | null {
  if (switching) return null;
  return max.suggested?.source.kind === 'recalculated' ? max.suggested.weight : max.stored;
}

/** What Start sends as `trainingMaxes`: every chosen max the start wouldn't store anyway. */
export function maxesToSend(
  preview: NextMacrocycleResponse | null,
  edits: MaxEdits,
  switching: boolean,
): StartNextMacrocycleRequest['trainingMaxes'] {
  const send = preview
    ? preview.maxes.flatMap((m) => {
        const weight = chosenMax(m, edits);
        if (weight === null || weight === storedWithoutSending(m, switching)) return [];
        return [{ lift: m.lift, weight, unit: 'lbs' as const }];
      })
    : // A reload of the preview failed after maxes were typed: the typed ones still go.
      Object.entries(edits).flatMap(([lift, typed]) => {
        const weight = Number(typed);
        return typed.trim() !== '' && Number.isFinite(weight) && weight > 0 ? [{ lift, weight, unit: 'lbs' as const }] : [];
      });
  return send.length > 0 ? send : undefined;
}

/** What Review knows when it builds the start's request. */
export interface NextMacrocycleChoice {
  fromProgram: string;
  program: string;
  startDate: string;
  /** The macrocycle Start ends, or null when none is in progress. */
  endingMacrocycleNum: number | null;
  /** The preview's `alsoEnding`: the chosen program's own macrocycle in progress, when switching. */
  alsoEnding: NextMacrocycleResponse['alsoEnding'];
  trainingMaxes: StartNextMacrocycleRequest['trainingMaxes'];
  /** The length chosen, sent only when it differs from the program's own. */
  lengthWeeks: number | null;
  changedLength: boolean;
}

/** The body Start sends to `startNextMacrocycle`. */
export function nextMacrocycleRequest(c: NextMacrocycleChoice): StartNextMacrocycleRequest {
  const switching = c.program !== c.fromProgram;
  return {
    fromProgram: c.fromProgram,
    program: c.program,
    macrocycleDate: c.startDate,
    ...(c.endingMacrocycleNum !== null && { expectedMacrocycleNum: c.endingMacrocycleNum }),
    // The preview said which of the chosen program's own macrocycles this ends, if any.
    ...(switching && c.alsoEnding && { expectedTargetMacrocycleNum: c.alsoEnding.macrocycleNum }),
    ...(c.trainingMaxes && { trainingMaxes: c.trainingMaxes }),
    // Only a changed length is sent, so the program's own still applies otherwise.
    ...(c.changedLength && c.lengthWeeks !== null && { lengthWeeks: c.lengthWeeks }),
  };
}

/**
 * Whether Start must refuse a press. Another program starts from the maxes the lifter reviewed, so
 * they must have loaded.
 */
export function nextStartBlocked(s: {
  starting: boolean;
  startDate: string;
  invalidLifts: readonly NextMacrocycleMax[];
  lengthInvalid: boolean;
  switching: boolean;
  previewLoaded: boolean;
}): boolean {
  return s.starting || !s.startDate || s.invalidLifts.length > 0 || s.lengthInvalid || (s.switching && !s.previewLoaded);
}

/** Said beside Start when the start date was cleared. */
export const FIX_START_DATE = 'Choose a start date before you start.';
/** Said beside Start when the typed length can't run. */
export const FIX_LENGTH = 'Fix the length before you start.';
/** Said beside Start when a typed max isn't a weight. */
export function fixMaxesText(invalidLifts: readonly Pick<NextMacrocycleMax, 'name'>[]): string {
  return `Fix the training max for ${invalidLifts.map((m) => m.name).join(', ')} before you start.`;
}

/** Said when a start fails and the error carries no message of its own. */
export const START_FAILED = 'Failed to start the next macrocycle. Please try again.';

/** A review row that depends on the start date, while the date is cleared (#2836). */
export const DATE_NEEDED = 'Shown once you choose a start date';

/** The start date's hint, and its hint once the lifter cleared it (#2836). */
export const START_DATE_HINT =
  'Today unless you change it. It can be in the past or the future; the macrocycle’s workouts are dated from it.';
export const START_DATE_MISSING = 'Choose a start date. The macrocycle’s workouts are dated from it.';

/** Why a lift starts from its max, under the field and on Review. */
export function maxSourceText(
  max: NextMacrocycleMax,
  program: string,
  nameOf: (program: string) => string,
  formatDay: DayFormat,
): string {
  const source = max.suggested?.source;
  if (!source) return 'No training max yet: enter one';
  if (source.kind === 'recalculated') {
    const which = `Macrocycle ${source.macrocycleNum}`;
    return source.program === program
      ? `Recalculated from your sets in ${which}`
      : `Recalculated from your sets in ${nameOf(source.program)} ${which}`;
  }
  const when = formatDay(source.date);
  return source.program === program ? `Your max here, set ${when}` : `From ${nameOf(source.program)}, set ${when}`;
}

/**
 * How a lift's max reads on Review: `invalid` is the typed entry that isn't a weight; otherwise
 * `weight` is what it starts from, and `previous` and `why` say what it was and why it moved, so the
 * lifter needn't open the step to find out (#2317).
 */
export function maxReviewLine(
  max: NextMacrocycleMax,
  edits: MaxEdits,
  source: string,
): { invalid: string | null; weight: number | null; previous: number | null; why: string } {
  const weight = chosenMax(max, edits);
  const typed = edits[max.lift] !== undefined && weight !== max.suggested?.weight;
  const why = typed ? 'your change' : source.charAt(0).toLowerCase() + source.slice(1);
  const invalid = invalidMaxes([max], edits).length > 0 ? (edits[max.lift] ?? '').trim() : null;
  const changed = weight !== null && max.stored !== null && weight !== max.stored;
  return { invalid, weight, previous: changed ? max.stored : null, why };
}

/** The typed entry that isn't a weight, as Review names it (#2834). */
export function invalidMaxText(typed: string): string {
  return `“${typed}” isn’t a positive number to start from`;
}

/** How many of the ending macrocycle's workouts were logged on or after the start date (#2807). */
export function overlappingWorkouts(loggedDates: readonly string[], startDay: string, endingMacrocycleNum: number | null): number {
  return endingMacrocycleNum !== null && startDay ? loggedDates.filter((d) => d.slice(0, 10) >= startDay).length : 0;
}

/** The ending macrocycle's workouts on or after a past start date stay in it unless moved (#2807). */
export function overlapText(overlapping: number, endingMacrocycleNum: number | null): string {
  if (overlapping === 0) return '';
  const one = overlapping === 1;
  return `${one ? '1 workout' : `${overlapping} workouts`} of Macrocycle ${endingMacrocycleNum} ${one ? 'is' : 'are'} on or after this date. ${
    one ? 'It stays' : 'They stay'
  } in Macrocycle ${endingMacrocycleNum} unless you move ${one ? 'it' : 'them'}: after you start, open a workout with nothing logged and choose “Use a workout you already logged”.`;
}

/** A macrocycle's logged and planned workouts, said in the warning. */
export interface LoggedProgress {
  completed: number;
  total: number;
}

/** The warning on Review when Start ends the macrocycle in progress on the same program. */
export function endingText(endingNum: number, progress: LoggedProgress | undefined): string {
  return `This ends Macrocycle ${endingNum}${
    progress ? `, with ${progress.completed} of ${progress.total} workouts logged,` : ''
  } and recalculates your training maxes from the sets you logged in it. A max that would go down stays as it is. You can’t undo this in the app.`;
}

/** Start's label. */
export function startLabel(s: { starting: boolean; endingMacrocycleNum: number | null; switching: boolean; programName: string }): string {
  if (s.starting) return 'Starting…';
  return s.endingMacrocycleNum !== null && !s.switching
    ? `End Macrocycle ${s.endingMacrocycleNum} and start the next`
    : `Start ${s.programName} macrocycle`;
}

/** The switch confirmation's texts (#2317). */
export function switchTexts(s: {
  programName: string;
  fromName: string;
  startDay: string;
  ending: NextMacrocycleResponse['ending'];
  alsoEnding: NextMacrocycleResponse['alsoEnding'];
  progress: LoggedProgress | undefined;
  formatDay: DayFormat;
}) {
  const { programName, fromName, progress } = s;
  return {
    heading: `Switch to ${programName}?`,
    intro: `${programName} becomes your active program, and its macrocycle starts on ${s.formatDay(s.startDay)} from the training maxes you reviewed.`,
    ending: s.ending
      ? `This ends Macrocycle ${s.ending.macrocycleNum} of ${fromName}${
          progress ? `, with ${progress.completed} of ${progress.total} workouts logged,` : ''
        } and recalculates its training maxes. ${fromName} then has no macrocycle in progress, and you can start one there later. You can’t undo this in the app.`
      : `${fromName} has no macrocycle in progress, so nothing ends.`,
    alsoEnding: s.alsoEnding
      ? `${programName} still has Macrocycle ${s.alsoEnding.macrocycleNum} in progress from when you last trained it. That ends too, and the new one follows it.`
      : null,
    confirm: `Switch and start ${programName}`,
  };
}

/** Said when the training maxes couldn't be loaded: another program can't start without them. */
export function previewErrorText(switching: boolean): string {
  return switching
    ? 'Your training maxes couldn’t be loaded. Load them to start this program.'
    : 'Your training maxes couldn’t be loaded. Starting still uses them.';
}

/** Said when a switch is refused because the chosen program's own macrocycle changed meanwhile. */
export function targetChangedText(programName: string): string {
  return `${programName} started or ended a macrocycle since this page loaded. Check the review and start again.`;
}

/** The Length step's intro. */
export function nextLengthIntro(programName: string, ownWeeks: number, stepWeeks: number): string {
  return `${programName} runs ${lengthText(ownWeeks, stepWeeks)}. Change it for this macrocycle only; your next one starts at ${programName}’s own length again.`;
}

/** The Length step's hint for a valid length: its weeks and the last workout. */
export function nextLengthHint(
  weeks: number | null,
  lastDay: string | null,
  changed: boolean,
  programName: string,
  formatDay: DayFormat,
): string | null {
  if (weeks === null) return null;
  return `${weeks} week${weeks === 1 ? '' : 's'}${lastDay ? `, last workout ${formatDay(lastDay)}` : ''}${
    changed ? '' : ` (${programName}’s own length)`
  }`;
}

/** The Length row on Review, its main part and its muted note, for a valid length. */
export function lengthReviewText(
  s: { weeks: number; stepWeeks: number; ownWeeks: number | null; changed: boolean; lastDay: string | null; programName: string },
  formatDay: DayFormat,
): { main: string; note: string } {
  return {
    main: `${lengthText(s.weeks, s.stepWeeks)}${s.lastDay ? `, last workout ${formatDay(s.lastDay)}` : ''}`,
    note:
      s.changed && s.ownWeeks !== null
        ? `; ${s.programName}’s own is ${lengthText(s.ownWeeks, s.stepWeeks)}`
        : ` (${s.programName}’s own)`,
  };
}

/** The Length row on Review for a typed length the program can't run: the typed length, not the last valid one. */
export function lengthInvalidText(typed: string, unit: string, programName: string, refusal: string): string {
  return `${typed.trim()} ${unit} isn’t a length ${programName} can run. ${refusal}`;
}

/**
 * After a switch is refused as stale, whether the refusal was about the macrocycle this ends
 * ('from') or the chosen program's own ('target'). The answer carries no program, so this reads
 * the ending program again; `readFrom` is that read, and a failed read is 'unknown'.
 */
export async function whichIsStale(
  readFrom: () => Promise<NextMacrocycleResponse>,
  endingMacrocycleNum: number | null,
  onReadError: (err: unknown) => void,
): Promise<'from' | 'target' | 'unknown'> {
  try {
    const now = await readFrom();
    return (now.ending?.macrocycleNum ?? null) === endingMacrocycleNum ? 'target' : 'from';
  } catch (err) {
    onReadError(err);
    return 'unknown';
  }
}
