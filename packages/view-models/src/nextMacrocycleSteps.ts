import { blockRange, formatWeight, isIsoDate, lookupByStoredId, planStretch, rangeLabel, stretchHolds } from '@lifting-logbook/core';
import type {
  CreateFocusBlockRequest,
  FocusBlockResponse,
  FocusPeriod,
  FocusTarget,
  PhaseStretchResponse,
  StrengthGoalResponse,
  WeightUnit,
} from '@lifting-logbook/types';
import { shortDate } from './focusSetup';
import type { DayFormat } from './macrocycleLength';
import { focusBlocksBetween } from './macrocycleDates';
import { endedStretch, stretchInTheWay, stretchLabel } from './phases';
import { goalText } from './strengthGoals';

/**
 * The training phase, focus blocks and strength goals steps of the next-macrocycle form, as the
 * web decides them (#2318) and the phone does too (#3451). Each step saves on its own, not at
 * Start; these say what it shows and what an answer means, and each screen keeps its own state.
 */

/** Said by a step that needs the start date while the date field is empty. */
export const CHOOSE_START_DATE_FIRST = 'Choose a start date for the macrocycle first.';

// --- Training phase ---------------------------------------------------------------------------

/** The training phase stretch that holds `date`, if any. */
export function trainingPhaseOn(stretches: readonly PhaseStretchResponse[], date: string): PhaseStretchResponse | undefined {
  return stretches.find((s) => s.setting === 'training' && stretchHolds(s, date));
}

/** "Hypertrophy, since Mon, Nov 2", with its end when it has one. */
export function phaseText(stretch: PhaseStretchResponse, formatDay: DayFormat): string {
  const since = `${stretchLabel(stretch)}, since ${formatDay(stretch.startDate)}`;
  return stretch.endDate === null ? since : `${since}, until ${formatDay(stretch.endDate)}`;
}

export const PHASE_STEP_INTRO =
  'A training phase says what your training is for over a stretch of weeks, whichever program you’re on. It is saved as soon as you begin it here, not when you start the macrocycle.';

/** Said under the choice when beginning one ends the phase running on the start date. */
export function phaseEndsHint(current: PhaseStretchResponse): string {
  return `${stretchLabel(current)} ends the day before.`;
}

/** Why no phase can begin on the start date: another phase begins there or later. */
export function phaseInTheWayText(inTheWay: PhaseStretchResponse, day: string, formatDay: DayFormat): string {
  const until = inTheWay.endDate !== null ? `, until ${formatDay(inTheWay.endDate)}` : '';
  return `To begin another phase on ${day}, first change the dates of ${stretchLabel(inTheWay)} (from ${formatDay(inTheWay.startDate)}${until}) on Settings → Phases.`;
}

/** What Begin phase came to: saved, with the list to show and what it says, or an error. */
export type PhaseBeginOutcome = { kind: 'saved'; stretches: PhaseStretchResponse[]; status: string } | { kind: 'error'; message: string };

/**
 * What Begin phase came to (#2318), from the list it was sent from, the API's answer (null when
 * none came) and the list read back after it (null when that read failed). The phase on the start
 * date isn't offered, so one like it there now is this one: a lost answer, or a refusal because an
 * earlier try was stored after all. With no list read back, what the API did is worked out from the
 * list it was sent from.
 */
export function phaseBeginOutcome(s: {
  stretches: readonly PhaseStretchResponse[];
  result: { ok: true; data: PhaseStretchResponse } | { ok: false; conflictMessage: string } | null;
  fresh: PhaseStretchResponse[] | null;
  phase: string;
  startDate: string;
  formatDay: DayFormat;
}): PhaseBeginOutcome {
  const { stretches, result, fresh, phase, startDate, formatDay } = s;
  const span = { startDate, endDate: null };
  const saved = result?.ok
    ? result.data
    : fresh?.find((x) => x.setting === 'training' && x.phase === phase && x.startDate === startDate);
  if (!saved && result && !result.ok) {
    const inTheWay = fresh && stretchInTheWay(fresh, 'training', span);
    const why = inTheWay ? `This overlaps ${phaseText(inTheWay, formatDay)}` : result.conflictMessage.replace(/[.!?]$/, '');
    return { kind: 'error', message: `${why}. Change its dates on Settings → Phases, then come back and press Begin phase again.` };
  }
  if (!saved) {
    return {
      kind: 'error',
      message: fresh
        ? 'Couldn’t save the training phase. Try again.'
        : 'Couldn’t confirm the training phase was saved. Press Begin phase again: it won’t be saved twice.',
    };
  }
  let ended = fresh ? endedStretch(stretches, fresh, saved) : undefined;
  let list: PhaseStretchResponse[];
  if (fresh) {
    list = fresh;
  } else {
    const plan = planStretch(
      stretches.filter((x) => x.setting === 'training'),
      span,
    );
    const ends = plan.kind === 'ok' ? plan.endOpen : undefined;
    const open = stretches.find((x) => x.id === ends?.id);
    if (ends && open) ended = { ...open, endDate: ends.endDate };
    const now = ended;
    list = [...stretches.map((x) => (x.id === now?.id ? now : x)), saved];
  }
  return {
    kind: 'saved',
    stretches: list,
    status:
      `Saved. ${stretchLabel(saved)} begins ${formatDay(startDate)}.` +
      (ended ? ` ${stretchLabel(ended)} now ends ${formatDay(ended.endDate)}.` : ''),
  };
}

// --- Focus blocks -----------------------------------------------------------------------------

export const FOCUS_STEP_INTRO =
  'A focus block adds extra work for one area or strength quality, on top of your program. It is saved as soon as you save it here, not when you start the macrocycle.';

/** Said when no block runs during the macrocycle. */
export const NO_FOCUS_BLOCKS = 'None during this macrocycle';

/** A block that runs during the macrocycle: what it is, and where it stands on the start date. */
export interface FocusBlockLine {
  id: string;
  /** "Strength, Dec 1 – Feb 28". */
  text: string;
  /** "active at the start", or "starts Mon, Jan 4". */
  when: string;
}

/** The blocks that run during the macrocycle, each with where it stands on the start date. */
export function focusBlockLines(
  blocks: readonly FocusBlockResponse[],
  startDate: string,
  lastDay: string | null,
  formatDay: DayFormat,
): FocusBlockLine[] {
  return focusBlocksBetween(blocks, startDate, lastDay).map((block) => ({
    id: block.id,
    text: `${block.area}, ${rangeLabel(block)}`,
    when: block.rangeStart <= startDate ? 'active at the start' : `starts ${formatDay(block.rangeStart)}`,
  }));
}

/** The heading of the step's list. */
export function focusListHeading(startDate: string, lastDay: string | null, formatDay: DayFormat): string {
  return lastDay === null
    ? `Focus blocks from ${formatDay(startDate)} on:`
    : `Focus blocks between ${formatDay(startDate)} and ${formatDay(lastDay)}, the macrocycle’s last workout:`;
}

/** A start date offered by name, such as the next macrocycle's. */
export interface FocusStartOption {
  label: string;
  /** ISO date, from today on. */
  date: string;
}

/** The named starts a new block offers: the macrocycle's start first, as the likeliest; a past one can't start a block. */
export function focusStartOptions(startDate: string, today: string): [FocusStartOption, ...FocusStartOption[]] {
  const todayOption: FocusStartOption = { label: 'Today', date: today };
  return startDate > today ? [{ label: 'With the macrocycle', date: startDate }, todayOption] : [todayOption];
}

/** The length the lifter picked; a macrocycle's carries the last workout day it ends on. */
export type FocusLength = { period: 'monthly' | 'quarterly' } | { period: 'macrocycle'; end: string };

/** What the new-block form says about each length, after "Runs". */
const FOCUS_LENGTH_TEXT: Record<FocusPeriod, string> = {
  monthly: 'a month from its start, on a calendar of its own',
  quarterly: 'three months from its start, on a calendar of its own',
  macrocycle: 'from its start to the macrocycle’s last workout, and follows the macrocycle if it ends sooner or runs longer',
};

/** The length picked: the macrocycle's goes away, to a quarter, when the macrocycle's end isn't known. */
export function pickedFocusLength(length: FocusPeriod, macrocycleEnd: string | null): FocusLength {
  if (length !== 'macrocycle') return { period: length };
  return macrocycleEnd !== null ? { period: 'macrocycle', end: macrocycleEnd } : { period: 'quarterly' };
}

/** A month's or a quarter's last day from the start, while that start is one Save takes; else null. */
function focusPeriodEnd(period: 'monthly' | 'quarterly', start: string, today: string): string | null {
  return isIsoDate(start) && start >= today ? blockRange({ period, align: 'custom', start }).end : null;
}

/** The lengths offered, each with its label: a month, a quarter and, given its last workout, the macrocycle. */
export function focusLengthChoices(start: string, today: string, macrocycleEnd: string | null): [FocusPeriod, string][] {
  const to = (end: string | null) => (end === null ? '' : `, to ${shortDate(end)}`);
  return [
    ['monthly', `A month${to(focusPeriodEnd('monthly', start, today))}`],
    ['quarterly', `A quarter${to(focusPeriodEnd('quarterly', start, today))}`],
    ...(macrocycleEnd ? ([['macrocycle', `For the program’s duration, to ${shortDate(macrocycleEnd)}`]] as [FocusPeriod, string][]) : []),
  ];
}

/** "Runs …", and whether it runs past the macrocycle's last workout. */
export function focusRunsText(picked: FocusLength, start: string, today: string, macrocycleEnd: string | null): string {
  const end = picked.period === 'macrocycle' ? picked.end : focusPeriodEnd(picked.period, start, today);
  const past = picked.period !== 'macrocycle' && macrocycleEnd !== null && end !== null && end > macrocycleEnd;
  return `Runs ${FOCUS_LENGTH_TEXT[picked.period]}.` + (past && macrocycleEnd !== null ? ` That is past the macrocycle’s last workout, ${shortDate(macrocycleEnd)}.` : '');
}

/** Why Save can't take this start, or null when it can. */
export function focusStartProblem(start: string, today: string, picked: FocusLength): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || start < today) return 'Choose a start date from today on.';
  if (picked.period === 'macrocycle' && start > picked.end) {
    return `Choose a start on or before the macrocycle’s last workout, ${shortDate(picked.end)}.`;
  }
  return null;
}

/**
 * The request a new block sends, from the block filled in for its area and start. A macrocycle
 * block lasts for the macrocycle starting on `startDate`; the API keeps its end in step with that
 * macrocycle once it starts (#2672).
 */
export function focusBlockRequest(prefilled: CreateFocusBlockRequest, length: FocusLength, startDate: string): CreateFocusBlockRequest {
  return length.period === 'macrocycle'
    ? { ...prefilled, period: 'macrocycle', macrocycleStart: startDate, end: length.end }
    : { ...prefilled, period: length.period };
}

/** A block whose save got no answer: it may be stored, so another isn't sent until the list says. */
export interface UnconfirmedBlock {
  area: FocusTarget;
  start: string;
  /** The blocks there were before it, so an older one like it isn't taken for it. */
  knownIds: readonly string[];
}

/** Whether the list read back holds the block an unanswered save tried. */
export function triedBlockStored(fresh: readonly FocusBlockResponse[], tried: UnconfirmedBlock): boolean {
  return fresh.some((b) => b.area === tried.area && b.rangeStart === tried.start && !tried.knownIds.includes(b.id));
}

export function focusSavedText(area: FocusTarget, start: string, formatDay: DayFormat): string {
  return `Saved the ${area} focus block, starting ${formatDay(start)}.`;
}

export function focusNotSavedText(area: FocusTarget): string {
  return `The ${area} focus block wasn’t saved.`;
}

export function focusSaveAgainText(area: FocusTarget): string {
  return `The ${area} focus block wasn’t saved. Press Save focus block to try again.`;
}

export function focusUnconfirmedText(area: FocusTarget): string {
  return `Couldn’t confirm the ${area} focus block was saved. Press Check again to see whether it was.`;
}

export const FOCUS_FORM_INTRO = 'Filled in for this macrocycle and not saved yet. Check it, then press Save focus block.';

// --- Strength goals ---------------------------------------------------------------------------

/** A lift of the chosen program and the training max it would start from, in lbs. */
export interface StartingMax {
  lift: string;
  name: string;
  weight: number | null;
}

export const GOALS_STEP_INTRO = 'Goals are kept per program. Each one is saved when you press its Save, not when you start the macrocycle.';

/** Said by the goals step until the training maxes Start would use have loaded. */
export const GOALS_WAIT_FOR_MAXES = 'Your goals show here once your training maxes have loaded.';

/** Said by the goals step for a program that plans no lifts. */
export const GOALS_NO_LIFTS = 'This program plans no lifts yet, so there’s nothing to set a goal for.';

/** Said by Review's goals row when the training maxes couldn't be read. */
export const GOALS_AFTER_MAXES = 'Shown once your training maxes load.';

/** Said under Review: the steps that save on their own. */
export const SAVED_IN_THEIR_OWN_STEP =
  'Training days, training phase, focus blocks and strength goals are saved in their own step, so they stay changed even if you don’t start the macrocycle.';

/** Said when none of the program's lifts has a goal. */
export const NO_GOALS = 'No goals set for this program’s lifts';

/** A lift's goal beside the max it starts from. */
export interface GoalLine {
  lift: string;
  name: string;
  /** "1.5× BW" or "405 lbs". */
  goal: string;
  /** "starting from 315 lbs", or "no max yet". */
  from: string;
}

/** Each lift's goal beside the max it starts from; lifts with no goal are left out. */
export function goalLines(goals: readonly StrengthGoalResponse[], maxes: readonly StartingMax[], unit: WeightUnit): GoalLine[] {
  const goalFor = lookupByStoredId(goals.map((goal) => [goal.lift, goal] as const));
  return maxes.flatMap((max) => {
    const goal = goalFor(max.lift);
    if (!goal) return [];
    return [
      {
        lift: max.lift,
        name: max.name,
        goal: goalText(goal, unit),
        from: max.weight === null ? 'no max yet' : `starting from ${formatWeight(max.weight, 'lbs', unit)}`,
      },
    ];
  });
}
