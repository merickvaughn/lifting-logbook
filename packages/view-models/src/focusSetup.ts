// Pure logic for the focus setup page (`/programs/focus`, #1057), ported from the
// prototype's `focus-setup.jsx` (docs/mockups/focus-work.html). Status always comes from
// the dates through core's `blockStatus`, never from a stored field (ADR-039).

import {
  FOCUS_STYLE_SPECS,
  blockRange,
  blockStatus,
  formatWeight,
  styleSets,
  waveMax,
  waveRaiseOn,
  daysLeft,
  focusSettingsFor,
  nextStart,
  parseIsoDate,
  WAVE_RAISE_WEEK,
  type FocusStyleSpec,
  type StyledPoolEntry,
} from '@lifting-logbook/core';
import type {
  CreateFocusBlockRequest,
  EquipmentItem,
  FocusArea,
  FocusBlock,
  FocusDeload,
  FocusInclude,
  FocusOverlap,
  FocusProgression,
  FocusSelection,
  FocusStyle,
  FocusTarget,
  UpdateFocusBlockRequest,
  WeightUnit,
} from '@lifting-logbook/types';
import {
  DEFAULT_FOCUS_TIMER,
  FOCUS_AREAS,
} from '@lifting-logbook/types/values';

/** A block ending within this many days asks what comes next, as in the prototype. */
export const RENEW_WINDOW_DAYS = 10;

export const SELECTION_LABELS: Readonly<Record<FocusSelection, string>> = {
  rules: 'Rules',
  rotate: 'Rotate',
  fixed: 'Fixed',
  pick: 'I pick',
};

export const SELECTION_HINTS: Readonly<Record<FocusSelection, string>> = {
  rules: 'Every eligible lift in the pool, after your rules and overlap handling.',
  rotate: 'One lift per workout, cycling through the pool. Lifts marked Always are added on top.',
  fixed: 'The first eligible lift in the pool, every workout.',
  pick: 'Eligible lifts are offered as suggestions. You choose on the day.',
};

export const OVERLAP_LABELS: Readonly<Record<FocusOverlap, string>> = {
  swap: 'Swap',
  reduce: 'Reduce',
  skip: 'Skip',
  anyway: 'Do it anyway',
};

export const DELOAD_LABELS: Readonly<Record<FocusDeload, string>> = {
  none: 'No change',
  reduce: 'Reduce',
  skip: 'Skip',
};

/**
 * The Reduce rule in words, as core's `deloadSets` applies it. Every label that states the rule
 * builds on this, so a change to the rule is one edit here.
 */
export const DELOAD_REDUCE_RULE = 'half the sets per lift, rounded up';

/** What each choice does, for the setup card's hint. */
export const DELOAD_HINTS: Readonly<Record<FocusDeload, string>> = {
  none: 'A deload week plans the full focus work.',
  reduce: `A deload week plans ${DELOAD_REDUCE_RULE}.`,
  skip: 'A deload week plans no focus work.',
};

/** The deload choice the setup card suggests, and why. */
export interface DeloadSuggestion {
  choice: FocusDeload;
  reason: string;
}

const REDUCE_BASIS = 'Coaches cut accessory work in a deload rather than drop it, as Boring But Big’s 5×10 becomes 3×10.';

/**
 * The deload choice to suggest from the block's last recorded sessions (#2234). A pool lift
 * whose last session had a set below the bottom of its rep range missed reps, a sign of fatigue,
 * so Skip gives the week to recovery. Otherwise Reduce, which a Delphi consensus of coaches and
 * Wendler's deload both follow. No change is never suggested: no source supports full volume in
 * a deload, though the lifter can still choose it. Sessions are recorded for double progression,
 * so a block without it has nothing to judge from and gets Reduce. A lift running a program's
 * style is left out (#2540): falling short is how its sets are meant to go (a 10×10's last sets,
 * a reverse pyramid's top set before the weight goes up), not a sign of fatigue.
 */
export function suggestDeload(block: Pick<FocusBlock, 'pool'>): DeloadSuggestion {
  const recorded = block.pool.filter(
    (entry) => entry.include !== 'off' && entry.style === undefined && (entry.lastReps?.length ?? 0) > 0,
  );
  const missed = recorded.find((entry) => entry.lastReps?.some((reps) => reps < entry.repsLow));
  if (missed) {
    return {
      choice: 'skip',
      reason: `Last session, ${missed.lift} fell short of ${missed.repsLow} reps (${missed.lastReps?.join(', ')}). A week without focus work gives it time to recover.`,
    };
  }
  return {
    choice: 'reduce',
    reason:
      recorded.length > 0 ?
        `Every recorded lift reached its rep range last session. ${REDUCE_BASIS}`
      : `No focus session recorded yet to judge from. ${REDUCE_BASIS}`,
  };
}

export const FOCUS_PROGRESSION_LABELS: Readonly<Record<FocusProgression, string>> = {
  double: 'Double progression',
  manual: 'Fixed',
  percent_wave: '% of TM',
  rpe: 'RPE',
};

/**
 * What a block's progression does to a pool lift that runs no style, as core's `prescribe` plans
 * it: said in "What the styles do", since a usability tester of #2582 couldn't tell.
 */
export const FOCUS_PROGRESSION_SHAPES: Readonly<Record<FocusProgression, string>> = {
  double: 'The sets, rep range and weight set for this lift; the weight goes up by your increment once every set reaches the top of the range',
  manual: 'The sets, reps and weight set for this lift, the same every time',
  percent_wave: 'The sets and reps set for this lift, at a percentage of its training max, which rises when the block rolls over',
  rpe: 'The sets and reps set for this lift, at a weight chosen by how hard the sets should feel',
};

/** A program's progression style a pool lift can run (#2540), named with the programs it comes from. */
export const FOCUS_STYLE_LABELS: Readonly<Record<FocusStyle, string>> = {
  reverse_pyramid: 'Reverse pyramid (RPT, Leangains)',
  ten_by_ten: '10×10 (German Volume Training)',
  wave_531: '5/3/1 wave (Wendler)',
};

/** What a style plans, read from core's copy of its program row, so the two can't differ. */
function styleShape({ row, share, weeks }: FocusStyleSpec): string {
  if (weeks) return waveShape(weeks);
  const sets = `${row.sets} sets of ${row.reps}`;
  const load = share === 1 ? 'the training max' : `${Math.round(share * 100)}% of the training max`;
  if (row.wtDecrementPct === 0) return `${sets}, every set at ${load}`;
  const lighter = `each set about ${Math.round(row.wtDecrementPct * 100)}% lighter, rounded to your plates`;
  return `${sets}: the top set first${row.amrap ? ' and all-out' : ''}, at ${load}, then ${lighter}`;
}

/**
 * A wave's weeks (#2570), as "sets of 5 up to 85%" and "5, 3 and 1 reps up to 95%", in plain
 * words: "5/3/1 week" read as jargon to both usability testers (#2582).
 */
function waveShape(weeks: NonNullable<FocusStyleSpec['weeks']>): string {
  const week = ({ row, share }: (typeof weeks)[number]) => {
    const reps = row.setReps ? `${row.setReps.slice(0, -1).join(', ')} and ${row.setReps.slice(-1).join('')} reps` : `sets of ${row.reps}`;
    return `${reps} up to ${Math.round(share * 100)}%`;
  };
  const training = weeks.filter(({ row }) => row.amrap).map(week);
  const deloads = weeks.filter(({ row }) => !row.amrap).map(week);
  const sets = weeks[0]?.row.sets ?? 0;
  return (
    `${weeks.length} weeks of ${sets} sets, heaviest last: ${training.slice(0, -1).join(', ')}, then ${training.slice(-1).join('')} ` +
    `of the training max, the last set all-out; then a deload week, ${deloads.join(', ')}; each set rounded to your plates. ` +
    `The max rises by the lift’s raise per wave after week ${WAVE_RAISE_WEEK} of each wave`
  );
}

/** What a style plans, for the pool row and the workout's hint. */
export const FOCUS_STYLE_SHAPES: Readonly<Record<FocusStyle, string>> = {
  reverse_pyramid: styleShape(FOCUS_STYLE_SPECS.reverse_pyramid),
  ten_by_ten: styleShape(FOCUS_STYLE_SPECS.ten_by_ten),
  wave_531: styleShape(FOCUS_STYLE_SPECS.wave_531),
};

/** A wave's preview on the Focus page (#2582): one line per week, then when the max rises. */
export interface FocusWavePreview {
  weeks: string[];
  raise: string;
}

/** Any date: the preview counts only whole weeks from it to reach each week of the wave. */
const PREVIEW_START = '2026-01-05';

/**
 * Each week of a wave lift's wave, planned by core's own `styleSets` at that week, so the
 * preview shows the weights the workout plans (#2582). They plan from the max the lift's wave
 * plans from `today` (core's `waveMax`): the training max, less a raise its week 3 already
 * earned for the next wave. Weights are shown as the workout shows them. `increment` rounds
 * them, as the program's does. The max rises after week 3 by the lift's raise, or once week 3 is
 * logged, by what it rose (core's `waveRaiseOn`, #2595).
 */
export function focusWavePreview(
  entry: StyledPoolEntry,
  increment: number,
  unit: WeightUnit,
  today: string,
): FocusWavePreview {
  const weeks = FOCUS_STYLE_SPECS[entry.style].weeks ?? [];
  const raise = waveRaiseOn(entry, today);
  const max = waveMax(entry, today);
  // A fresh wave from that max, with no session yet, walked one week at a time.
  const fresh: StyledPoolEntry = { ...entry, trainingMax: max, waveStart: PREVIEW_START };
  delete fresh.lastDate;
  delete fresh.lastReps;
  const lines = weeks.map((_, i) => {
    const day = new Date(Date.parse(PREVIEW_START) + i * 7 * 86_400_000).toISOString().slice(0, 10);
    const planned = styleSets(fresh, weeks[i]?.row.sets ?? 0, increment, day);
    // Worded as the workout words a set, so the two read alike (#2582's usability test).
    const sets = planned.weights.map((weight, set) => {
      const reps = planned.reps[set] ?? 0;
      return `${reps} ${reps === 1 ? 'rep' : 'reps'} @ ${formatWeight(weight, 'lbs', unit)}`;
    });
    const label = i === weeks.length - 1 ? `Week ${i + 1}, deload` : `Week ${i + 1}`;
    return `${label}: ${sets.join(', ')}${planned.amrapSet === null ? '' : ', last set all-out'}`;
  });
  const by = formatWeight(raise, 'lbs', unit);
  return {
    weeks: lines,
    raise:
      max < entry.trainingMax ?
        `Week ${WAVE_RAISE_WEEK} is logged, so the max rises by ${by}, to ${formatWeight(entry.trainingMax, 'lbs', unit)}, for the next wave.`
      : `Once week ${WAVE_RAISE_WEEK} is logged, the max rises by ${by}, to ${formatWeight(max + raise, 'lbs', unit)}, for the next wave.`,
  };
}

export const INCLUDE_LABELS: Readonly<Record<FocusInclude, string>> = {
  auto: 'Follows selection',
  always: 'Always',
  rule: 'Only when a lift isn’t planned',
  swap: 'Only to stand in for another lift',
  off: 'Off',
};

/**
 * The block's sit-out rules, one line each, for its collapsed card (#2606): "Lateral Raise sits out
 * on Bench Press days (Face Pull instead)". `liftName` names a program lift stored by its id. A
 * substitute that is Off or gone from the pool isn't named: core skips the lift then (`selectForDay`).
 */
export function focusRuleLines(block: FocusBlock, liftName: (stored: string) => string): string[] {
  return block.pool
    .filter((entry) => entry.include === 'rule' && entry.ruleLift !== '')
    .map((entry) => {
      const instead = block.pool.find((other) => other.lift === entry.ruleInstead && other.include !== 'off');
      return `${entry.lift} sits out on ${liftName(entry.ruleLift)} days` + (instead ? ` (${instead.lift} instead)` : '');
    });
}

/** Active focus blocks, highest priority first. */
export function activeBlocks(blocks: readonly FocusBlock[], today: string): FocusBlock[] {
  return blocks
    .filter((block) => blockStatus(block, today) === 'active')
    .sort((a, b) => a.priority - b.priority);
}

/** One row of the "Up next" list: a queued block, and the block auto-rolling into it. */
export interface UpNextRow {
  block: FocusBlock;
  /** The predecessor this block is the auto-roll of; undefined for one the user queued. */
  rolledFrom: FocusBlock | undefined;
}

/**
 * Queued focus blocks, soonest first. A queued block is an auto-roll when its series has
 * a block set to auto-roll into its area that ends the day before it starts: the API
 * creates those successors itself (`expandRollovers`), so the page never does. The area
 * check keeps a same-area renewal queued by hand from passing for one.
 */
export function upNext(blocks: readonly FocusBlock[], today: string): UpNextRow[] {
  return blocks
    .filter((block) => blockStatus(block, today) === 'queued')
    .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.priority - b.priority))
    .map((block) => ({
      block,
      rolledFrom: blocks.find(
        (other) =>
          other.id !== block.id &&
          other.series === block.series &&
          other.onEnd === 'autoroll' &&
          other.nextArea === block.area &&
          nextStart(other) === block.start,
      ),
    }));
}

/**
 * Active blocks that ask what follows them: set to prompt, ending within
 * {@link RENEW_WINDOW_DAYS}, not dismissed with "Let it end", and with nothing queued in
 * their series yet. A `macrocycle` block never asks: it ends with the program, and the next
 * macrocycle's setup is where its successor is chosen (#2672).
 */
export function renewalPrompts(
  blocks: readonly FocusBlock[],
  today: string,
  dismissed: ReadonlySet<string>,
): FocusBlock[] {
  return activeBlocks(blocks, today).filter(
    (block) =>
      block.onEnd === 'prompt' &&
      block.period !== 'macrocycle' &&
      daysLeft(block, today) <= RENEW_WINDOW_DAYS &&
      !dismissed.has(block.id) &&
      !blocks.some((other) => other.series === block.series && blockStatus(other, today) === 'queued'),
  );
}

/**
 * The ids `PUT /focus/blocks/order` takes after moving `id` one place up (`-1`) or down
 * (`+1`) among the active blocks: every block that has not ended, highest priority first.
 * Queued blocks keep their places. Null when the block is already at that end.
 */
export function reorderedIds(
  blocks: readonly FocusBlock[],
  today: string,
  id: string,
  delta: -1 | 1,
): string[] | null {
  const order = blocks
    .filter((block) => blockStatus(block, today) !== 'ended')
    .sort((a, b) => a.priority - b.priority);
  const active = order.filter((block) => blockStatus(block, today) === 'active');
  const from = active.findIndex((block) => block.id === id);
  const neighbor = active[from + delta];
  if (from < 0 || !neighbor) return null;
  const ids = order.map((block) => block.id);
  const i = ids.indexOf(id);
  const j = ids.indexOf(neighbor.id);
  ids[i] = neighbor.id;
  ids[j] = id;
  return ids;
}

/** Priorities as the API assigns them after a reorder: each block's 1-based position. */
export function withPriorities<B extends FocusBlock>(blocks: readonly B[], ids: readonly string[]): B[] {
  return blocks.map((block) => {
    const index = ids.indexOf(block.id);
    return index < 0 ? block : { ...block, priority: index + 1 };
  });
}

/**
 * `patch` for a running block, re-anchored so the block still covers `today`. Changing the
 * period or alignment keeps `start`, which can leave a running block entirely in the past:
 * a quarterly block from Oct 1 switched to Monthly in November would cover October alone,
 * end, and leave the page. When that would happen, the block restarts from this month (or
 * this quarter, which the 1st of this month also falls in) for calendar alignment, or from
 * today for a custom date.
 */
export function anchoredPatch(
  block: FocusBlock,
  patch: UpdateFocusBlockRequest,
  today: string,
): UpdateFocusBlockRequest {
  if (patch.start !== undefined || (patch.period === undefined && patch.align === undefined)) return patch;
  const next = { ...block, ...patch };
  if (blockStatus(block, today) !== 'active' || blockStatus(next, today) === 'active') return patch;
  return { ...patch, start: next.align === 'calendar' ? `${today.slice(0, 8)}01` : today };
}

/** The auto-roll successor the API created for `block`, if it has one queued. */
export function autoRollSuccessor(blocks: readonly FocusBlock[], block: FocusBlock, today: string): FocusBlock | undefined {
  return upNext(blocks, today).find((row) => row.rolledFrom?.id === block.id)?.block;
}

/**
 * True for a start date the page can save: a real ISO date from 2000 on (a date input
 * reports "0002-10-26" partway through typing a year), on which the block has not
 * already ended. An ended block leaves this page, so the user could not undo it here. A
 * macrocycle block's start can't pass its end, the macrocycle's last workout (#2672).
 */
export function isUsableStart(block: FocusBlock, start: string, today: string): boolean {
  try {
    parseIsoDate(start);
  } catch {
    return false;
  }
  if (block.period === 'macrocycle' && block.end !== undefined && start > block.end) return false;
  return start >= '2000-01-01' && blockStatus({ ...block, start }, today) !== 'ended';
}

/** The first area without an active block, so "+ Add focus block" starts somewhere new. */
export function suggestedArea(blocks: readonly FocusBlock[], today: string): FocusArea {
  const taken = new Set(activeBlocks(blocks, today).map((block) => block.area));
  return FOCUS_AREAS.find((area) => !taken.has(area)) ?? FOCUS_AREAS[0];
}

/** A length "+ Add focus block" offers (#2814): the dates it stores, and its end, named in its label. */
export interface FocusAddLength {
  key: 'month' | 'quarter' | 'macrocycle';
  label: string;
  dates: Pick<CreateFocusBlockRequest, 'period' | 'align' | 'start' | 'macrocycleStart' | 'end'>;
}

/**
 * The lengths a new block can run, from `today` (#2814): a month from today, to the end of the
 * calendar quarter, and, while `macrocycle` has a workout after today, to its last workout, as a
 * block that follows the macrocycle (#2672). The first is the default.
 */
export function focusAddLengths(
  today: string,
  macrocycle: { start: string; lastWorkout: string } | null,
): [FocusAddLength, ...FocusAddLength[]] {
  const month = { period: 'monthly', align: 'custom', start: today } as const;
  const quarter = { period: 'quarterly', align: 'calendar', start: today } as const;
  const end = (dates: typeof month | typeof quarter) => shortDate(blockRange(dates).end);
  return [
    { key: 'month', label: `A month, to ${end(month)}`, dates: month },
    { key: 'quarter', label: `To the end of the quarter, ${end(quarter)}`, dates: quarter },
    ...(macrocycle && macrocycle.lastWorkout > today
      ? [
          {
            key: 'macrocycle',
            label: `To the end of this macrocycle, ${shortDate(macrocycle.lastWorkout)}`,
            dates: { period: 'macrocycle', align: 'custom', start: today, macrocycleStart: macrocycle.start, end: macrocycle.lastWorkout },
          } as const,
        ]
      : []),
  ];
}

/**
 * A new focus block for `area`, as "+ Add focus block" makes it: for the `length` chosen (a month
 * from today unless given), one set fewer when the program already trains the area, and the default
 * pool, selection and progression core gives the area or strength quality (`focusSettingsFor`), its
 * pool of the lifts `owned` can do.
 */
export function newFocusBlock(
  area: FocusTarget,
  today: string,
  owned?: readonly EquipmentItem[],
  length: FocusAddLength = focusAddLengths(today, null)[0],
): CreateFocusBlockRequest {
  return {
    area,
    ...length.dates,
    overlap: 'reduce',
    timer: { ...DEFAULT_FOCUS_TIMER },
    onEnd: 'prompt',
    nextArea: null,
    ...focusSettingsFor(area, undefined, owned),
  };
}

/**
 * A new focus block for `area` from a physique finding (#2276) or a training phase (#2478): its
 * default pool, on a custom calendar from `start`, otherwise as "+ Add focus block" makes one.
 * Nothing saves it; the lifter does, where it is offered.
 */
export function prefilledFocusBlock(
  area: FocusTarget,
  start: string,
  today: string,
  owned?: readonly EquipmentItem[],
): CreateFocusBlockRequest {
  return { ...newFocusBlock(area, today, owned), align: 'custom', start };
}

/** The current macrocycle's last scheduled workout day, in any order; null with no workouts. */
export function lastWorkoutDate(workouts: readonly FocusWeekWorkout[]): string | null {
  return workouts.reduce<string | null>((max, w) => (max === null || w.date > max ? w.date : max), null);
}

/**
 * The day after the current macrocycle's last scheduled workout, where a focus block for the next
 * macrocycle starts (#2276); null with no workouts, or when that day isn't after `today`, so the
 * lifter picks the date.
 */
export function nextMacrocycleStart(workouts: readonly FocusWeekWorkout[], today: string): string | null {
  const last = lastWorkoutDate(workouts);
  if (last === null) return null;
  const [y, m, d] = last.split('-').map(Number) as [number, number, number];
  const next = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
  return next > today ? next : null;
}

/**
 * The block that follows `block` in its series, from the renewal prompt: the same
 * settings from the day after it ends, a month long after a `macrocycle` block. Renewing the same area keeps its pool; a new area
 * starts from that area's default pool, of the lifts `owned` can do. A move to or from a strength
 * quality also takes the new target's selection and progression.
 */
export function followOnBlock(
  block: FocusBlock,
  area: FocusTarget,
  owned?: readonly EquipmentItem[],
): CreateFocusBlockRequest {
  const settings =
    area === block.area ?
      { selection: block.selection, progression: block.progression, pool: block.pool.map((entry) => ({ ...entry })) }
    : focusSettingsFor(area, block, owned);
  return {
    series: block.series,
    area,
    // A macrocycle block's successor belongs to no macrocycle, so it runs a month (#2672).
    ...(block.period === 'macrocycle' ? { period: 'monthly', align: 'custom' } : { period: block.period, align: block.align }),
    start: nextStart(block),
    overlap: block.overlap,
    deload: block.deload,
    timer: { ...block.timer },
    onEnd: 'prompt',
    nextArea: null,
    ...settings,
  };
}

/** A workout of the current macrocycle, as the page lists it under "This week". */
export interface FocusWeekWorkout {
  workoutNum: number;
  week: number;
  /** ISO date. */
  date: string;
  done: boolean;
}

/**
 * The workouts of the week in progress: the first week with a workout not yet done on or
 * after `today`, or the last week once every one is behind. Mirrors the Macrocycle
 * Dashboard's current week.
 */
export function currentWeek(workouts: readonly FocusWeekWorkout[], today: string): FocusWeekWorkout[] {
  const upcoming = workouts.find((workout) => !workout.done && workout.date >= today);
  const week = upcoming?.week ?? workouts[workouts.length - 1]?.week;
  return workouts.filter((workout) => workout.week === week);
}

const WEEKDAY = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });

/** "Mon, Oct 26" for an ISO date. */
export function shortDate(iso: string): string {
  const [year, month, day] = iso.split('-').map(Number) as [number, number, number];
  return WEEKDAY.format(new Date(Date.UTC(year, month - 1, day)));
}

/** "Oct 1 – Dec 31, 2026": a block's run for the Period hint. */
export function runLabel(rangeStart: string, rangeEnd: string): string {
  const year = rangeEnd.slice(0, 4);
  const [a, b] = [rangeStart, rangeEnd].map((iso) => shortDate(iso).split(', ')[1]);
  return `${a} – ${b}, ${year}`;
}

/** The month a block's successor starts in, for "Renew for November". */
export function nextMonthName(block: FocusBlock): string {
  const start = nextStart(block);
  const [year, month] = start.split('-').map(Number) as [number, number];
  return new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(
    new Date(Date.UTC(year, month - 1, 1)),
  );
}

/** "today", "in 1 day", "in 6 days". */
export function endsIn(days: number): string {
  if (days <= 0) return 'today';
  return days === 1 ? 'in 1 day' : `in ${days} days`;
}
