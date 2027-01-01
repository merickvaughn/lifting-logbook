import { convertWeight, daysLeft, focusSettingsFor, formatWeight, nextStart, parseIsoDate, toIsoDate } from '@lifting-logbook/core';
import type {
  BodyWeightResponse,
  CreateFocusBlockRequest,
  EquipmentItem,
  FocusBlockResponse,
  FocusTarget,
  FocusBlockStatus,
  FocusBlockSummaryResponse,
  PhaseStretchResponse,
  WeightUnit,
} from '@lifting-logbook/types';
import { formatDay } from './days';
import { focusPeriodName } from './focusPage';
import { RENEW_WINDOW_DAYS, runLabel, shortDate } from './focusSetup';
import type { ProgramPhase } from './programPlan';
import type { WorkoutDay } from './workoutPlan';

// Layout math for the calendar page (#1059): where each bar sits on the Gantt, which lanes
// it has, and the dates of the program's phases. Dates are ISO calendar days; the arithmetic
// runs on UTC midnights, as in core's focus date helpers, so it never depends on the host's
// time zone. Moved from the web for the phone's calendar (#3542), so both place bars alike,
// with the words its rows and cards say.

/** A focus block's status as its bar's card names it. */
export const FOCUS_STATUS_LABELS: Record<FocusBlockStatus, string> = {
  active: 'Active',
  ended: 'Ended',
  queued: 'Queued',
};

const MS_PER_DAY = 86_400_000;
const MONTH = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' });

/** The first and last day the Gantt shows, both inclusive. */
export interface CalendarWindow {
  start: string;
  end: string;
}

/**
 * Seven months: the one before `today`'s, so a block that just ended stays in view, through
 * five after it, so a queued quarter fits. Bars outside the window are clipped.
 */
export function calendarWindow(today: string): CalendarWindow {
  const t = parseIsoDate(today);
  const year = t.getUTCFullYear();
  const month = t.getUTCMonth();
  return {
    start: toIsoDate(new Date(Date.UTC(year, month - 1, 1))),
    end: toIsoDate(new Date(Date.UTC(year, month + 6, 0))),
  };
}

function dayMs(iso: string): number {
  return parseIsoDate(iso).getTime();
}

function windowSpan(window: CalendarWindow): { from: number; span: number } {
  const from = dayMs(window.start);
  return { from, span: dayMs(window.end) + MS_PER_DAY - from };
}

function clampPct(value: number): number {
  return Math.max(0, Math.min(100, value));
}

/** Horizontal placement in percent of the track width. */
export interface BarPlacement {
  left: number;
  width: number;
}

/**
 * Where a bar for the days `start` through `end` (both inclusive) sits, or null when none
 * of it is inside the window. A bar partly outside is cut at the window's edge.
 */
export function barPlacement(start: string, end: string, window: CalendarWindow): BarPlacement | null {
  const { from, span } = windowSpan(window);
  const left = clampPct(((dayMs(start) - from) / span) * 100);
  const right = clampPct(((dayMs(end) + MS_PER_DAY - from) / span) * 100);
  return right > left ? { left, width: right - left } : null;
}

/** The Today marker's position: the middle of today's day, in percent of the track. */
export function todayOffset(today: string, window: CalendarWindow): number {
  const { from, span } = windowSpan(window);
  return clampPct(((dayMs(today) + MS_PER_DAY / 2 - from) / span) * 100);
}

export interface MonthTick {
  /** First day of the month. */
  start: string;
  /** "Oct", or "Jan ’27" for a January, so the year change shows. */
  label: string;
  left: number;
}

export function monthTicks(window: CalendarWindow): MonthTick[] {
  const { from, span } = windowSpan(window);
  const last = parseIsoDate(window.end);
  const ticks: MonthTick[] = [];
  const first = parseIsoDate(window.start);
  for (
    let d = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), 1));
    d <= last;
    d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))
  ) {
    ticks.push({
      start: toIsoDate(d),
      label: d.getUTCMonth() === 0 ? `${MONTH.format(d)} ’${String(d.getUTCFullYear()).slice(2)}` : MONTH.format(d),
      left: clampPct(((d.getTime() - from) / span) * 100),
    });
  }
  return ticks;
}

function ordinal(n: number): string {
  const teen = Math.floor(n / 10) % 10 === 1;
  const suffix = teen ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th';
  return `${n}${suffix}`;
}

/** One Gantt lane: every focus block in a series, oldest first. */
export interface FocusLane {
  series: string;
  blocks: FocusBlockResponse[];
  /** "Quarterly", or "Monthly · from the 12th" for a custom-start series. */
  label: string;
}

/**
 * One lane per series, ordered by the priority of the series' active focus block (then its
 * queued one, for a series that has not started), highest first. A lane whose blocks all fall
 * outside the window is dropped, so old series don't leave empty rows.
 */
export function focusLanes(blocks: readonly FocusBlockResponse[], window: CalendarWindow): FocusLane[] {
  const bySeries = new Map<string, FocusBlockResponse[]>();
  for (const block of blocks) {
    bySeries.set(block.series, [...(bySeries.get(block.series) ?? []), block]);
  }
  const rank = (lane: FocusBlockResponse[]): number =>
    (lane.find((b) => b.status === 'active') ?? lane.find((b) => b.status === 'queued'))?.priority ??
    Number.POSITIVE_INFINITY;

  return [...bySeries.entries()]
    .flatMap(([series, members]) => {
      const sorted = [...members].sort((a, b) => a.rangeStart.localeCompare(b.rangeStart));
      const current = sorted.find((b) => b.status === 'active') ?? sorted[sorted.length - 1];
      if (!current) return [];
      const period = focusPeriodName(current.period);
      const label =
        current.align === 'custom' && current.period !== 'macrocycle'
          ? `${period} · from the ${ordinal(parseIsoDate(current.start).getUTCDate())}`
          : period;
      return [{ series, blocks: sorted, label }];
    })
    .filter((lane) => lane.blocks.some((b) => barPlacement(b.rangeStart, b.rangeEnd, window)))
    .sort((a, b) => rank(a.blocks) - rank(b.blocks) || a.series.localeCompare(b.series));
}

/** "Week 3 of 13": which week of the focus block `today` is in. */
export function blockWeek(block: Pick<FocusBlockResponse, 'rangeStart' | 'rangeEnd'>, today: string): {
  week: number;
  weeks: number;
} {
  const start = dayMs(block.rangeStart);
  const days = (dayMs(block.rangeEnd) - start) / MS_PER_DAY + 1;
  const weeks = Math.ceil(days / 7);
  const week = Math.floor((dayMs(today) - start) / MS_PER_DAY / 7) + 1;
  return { week: Math.max(1, Math.min(weeks, week)), weeks };
}

/**
 * The focus block a queued one auto-rolls from: the one in its series set to roll, ending
 * the day before it starts. Undefined for a block the user queued.
 */
export function autoRollSource(
  block: FocusBlockResponse,
  blocks: readonly FocusBlockResponse[],
): FocusBlockResponse | undefined {
  return blocks.find(
    (b) =>
      b.id !== block.id &&
      b.series === block.series &&
      b.onEnd === 'autoroll' &&
      nextStart(b) === block.start,
  );
}

/** A program phase with the dates of its first and last workouts. */
export interface DatedPhase {
  name: string;
  type: ProgramPhase['type'];
  start: string;
  end: string;
  /** Program weeks in the phase, as the Macrocycle Plan counts them. */
  weeks: number;
}

/**
 * Dates each phase from its workouts as the dashboard dates them (`dateOf`, from
 * `workoutDateResolver`), so a rescheduled workout moves its phase's bar. A phase with no
 * workouts is left out.
 */
export function datedProgramPhases(
  phases: readonly Pick<ProgramPhase, 'name' | 'type' | 'startWeek' | 'endWeek'>[],
  days: readonly Pick<WorkoutDay, 'workoutNum' | 'week' | 'date'>[],
  dateOf: (day: Pick<WorkoutDay, 'workoutNum' | 'date'>) => string,
): DatedPhase[] {
  return phases.flatMap((phase) => {
    const dates = days
      .filter((d) => d.week >= phase.startWeek && d.week <= phase.endWeek)
      .map(dateOf)
      .sort();
    const [start] = dates;
    const end = dates[dates.length - 1];
    const weeks = phase.endWeek - phase.startWeek + 1;
    return start && end ? [{ name: phase.name, type: phase.type, start, end, weeks }] : [];
  });
}

/** A program phase's card line: "Sep 7 – Oct 4 · 4 weeks". */
export function phaseSpan(phase: Pick<DatedPhase, 'start' | 'end' | 'weeks'>): string {
  return `${runLabel(phase.start, phase.end)} · ${phase.weeks} ${phase.weeks === 1 ? 'week' : 'weeks'}`;
}

/**
 * A diet or training phase stretch's dates: "Dec 1 – Jan 31, 2025", or "Feb 1, 2025 onward" when
 * it has no end. A closed range uses `runLabel`, as every other bar on the calendar does, rather
 * than Settings → Phases' "Dec 1, 2024 to Jan 31, 2025": on the calendar it should read like the
 * bars beside it.
 */
export function stretchSpan(stretch: Pick<PhaseStretchResponse, 'startDate' | 'endDate'>): string {
  return stretch.endDate === null ? `${formatDay(stretch.startDate)} onward` : runLabel(stretch.startDate, stretch.endDate);
}

/** A focus block's card line under its name: "Oct 1 – Oct 31 · monthly, calendar-aligned". */
export function blockSpan(block: Pick<FocusBlockResponse, 'rangeStart' | 'rangeEnd' | 'period' | 'align'>): string {
  const how =
    block.period === 'macrocycle' ? 'for the macrocycle'
    : `${block.period}, ${block.align === 'calendar' ? 'calendar-aligned' : 'custom start'}`;
  return `${runLabel(block.rangeStart, block.rangeEnd)} · ${how}`;
}

/** What a queued focus block's card says of it, given the block it auto-rolls from, if any. */
export function queuedNote(block: Pick<FocusBlockResponse, 'rangeStart'>, source: Pick<FocusBlockResponse, 'area'> | undefined): string {
  return source ?
      `Auto-rolls from ${source.area} when it ends. Removing it turns that off.`
    : `Queued. Starts ${shortDate(block.rangeStart)}.`;
}

/** Whether an active focus block auto-rolls when it ends; one set to roll with no next area prompts. */
export function rollsOn(block: Pick<FocusBlockResponse, 'onEnd' | 'nextArea'>): boolean {
  // Core's expandRollovers skips an auto-roll with no next area, so that one prompts too.
  return block.onEnd === 'autoroll' && block.nextArea !== null;
}

/** An active focus block's "When it ends" value. */
export function whenItEnds(block: Pick<FocusBlockResponse, 'onEnd' | 'nextArea' | 'period'>): string {
  if (rollsOn(block)) return `Auto-roll to ${block.nextArea}`;
  return block.period === 'macrocycle' ? 'Let it end' : 'Prompt me';
}

/**
 * Whether an active focus block's card offers to renew it: it won't auto-roll, it isn't a
 * macrocycle block (the next macrocycle's setup chooses what follows, #2672), it ends within the
 * renew window, and nothing is queued in its series yet.
 */
export function offersRenew(block: FocusBlockResponse, blocks: readonly FocusBlockResponse[], today: string): boolean {
  return (
    !rollsOn(block) &&
    block.period !== 'macrocycle' &&
    daysLeft(block, today) <= RENEW_WINDOW_DAYS &&
    !blocks.some((b) => b.series === block.series && b.status === 'queued')
  );
}

/**
 * The list after a queued focus block is removed: it goes, and the block it auto-rolled from is
 * set to prompt, as the API does when it deletes it.
 */
export function withoutQueued(blocks: readonly FocusBlockResponse[], removed: FocusBlockResponse): FocusBlockResponse[] {
  const source = autoRollSource(removed, blocks);
  return blocks.filter((b) => b.id !== removed.id).map((b) => (b.id === source?.id ? { ...b, onEnd: 'prompt' as const } : b));
}

/**
 * What the calendar's renew prompt creates after an ending focus block: the next one in its series
 * with its priority, as an auto-roll successor has, so it takes over the lane when this one ends.
 * Renewing the same area keeps its lifts; a new area picks them for the area, from `owned` when
 * the lifter has listed their equipment (#2289).
 */
export function calendarRenewal(
  block: FocusBlockResponse,
  area: FocusTarget,
  owned?: readonly EquipmentItem[],
): CreateFocusBlockRequest {
  return {
    series: block.series,
    priority: block.priority,
    area,
    period: block.period,
    align: block.align,
    start: nextStart(block),
    overlap: block.overlap,
    deload: block.deload,
    timer: block.timer,
    onEnd: block.onEnd,
    nextArea: block.nextArea,
    ...(area === block.area ?
      { selection: block.selection, progression: block.progression, pool: block.pool }
    : focusSettingsFor(area, block, owned)),
  };
}

/** One weigh-in on the Body weight row, placed in percent of the track (0 is the top). */
export interface WeightPoint {
  x: number;
  y: number;
  /** "Oct 3: 180 lb". */
  title: string;
}

/** The Body weight row's line (#1631): its points and what a screen reader says of it. */
export interface WeightLine {
  points: WeightPoint[];
  /** Empty when no weigh-in is in the window. */
  label: string;
  /** The label without its row name, for a caption under the line where nothing shows a point's
   * value on hover (the phone). Empty when no weigh-in is in the window. */
  summary: string;
}

/**
 * The weigh-ins in the window as a line on the calendar's date axis, in the preferred unit: each
 * at the middle of its day, the heaviest at the top and the lightest at the bottom, or in the
 * middle when there is one, or all weigh the same.
 */
export function weightLine(entries: readonly BodyWeightResponse[], window: CalendarWindow, unit: WeightUnit): WeightLine {
  const inView = entries
    .filter((e) => e.date >= window.start && e.date <= window.end)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((e) => ({ date: e.date, shown: convertWeight(e.weight, e.unit, unit), label: formatWeight(e.weight, e.unit, unit) }));
  const [first] = inView;
  const last = inView[inView.length - 1];
  if (!first || !last) return { points: [], label: '', summary: '' };
  const lightest = inView.reduce((a, e) => (e.shown < a.shown ? e : a), first);
  const heaviest = inView.reduce((a, e) => (e.shown > a.shown ? e : a), first);
  const low = lightest.shown;
  const high = heaviest.shown;
  const points = inView.map((e) => ({
    x: todayOffset(e.date, window),
    y: high === low ? 50 : ((high - e.shown) / (high - low)) * 100,
    title: `${shortDate(e.date)}: ${e.label}`,
  }));
  // Dated as the bars are, so a screen reader hears one format across the calendar.
  const summary =
    inView.length === 1 ?
      `1 weigh-in on ${shortDate(first.date)}, ${first.label}`
    : `${inView.length} weigh-ins, ${runLabel(first.date, last.date)}, between ${lightest.label} and ${heaviest.label}`;
  return { points, label: `Body weight, ${summary}`, summary };
}

/** Two decimals at most, so a difference of decimal weights shows no float noise. */
const WEIGHT_DELTA = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

/** What an ended focus block's PR beat its previous best by: "+5 lb", or "+2 reps" at the same weight. */
export function prDelta(pr: FocusBlockSummaryResponse['prs'][number], unit: WeightUnit): string {
  return pr.weight > pr.previousWeight ?
      `+${WEIGHT_DELTA.format(pr.weight - pr.previousWeight)} ${unit}`
    : `+${pr.reps - pr.previousReps} ${pr.reps - pr.previousReps === 1 ? 'rep' : 'reps'}`;
}

/** An ended focus block's PR line: "Lateral Raise: 30 lb × 12 (+5 lb)". */
export function prLine(pr: FocusBlockSummaryResponse['prs'][number], unit: WeightUnit): string {
  return `${pr.lift}: ${pr.weight} ${unit} × ${pr.reps} (${prDelta(pr, unit)})`;
}
