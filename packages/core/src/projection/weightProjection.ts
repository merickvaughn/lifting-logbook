import type { BodyFatMethod } from '@lifting-logbook/types';
import { bodyFatReadingErrorPercent } from '../measurements/bodyFat';
import { getMeasurementKind } from '../measurements/catalog';
import { addDaysUTC, parseIsoDate, toIsoDate } from '../utils/dates';
import {
  BODY_WEIGHT_KCAL_PER_KG_DAY,
  DEFAULT_BODY_FAT_PERCENT,
  FAT_KCAL_PER_KG,
  FAT_REST_KCAL_PER_KG_DAY,
  FORBES_C_KG,
  HORIZON_UNIT_DAYS,
  LEAN_KCAL_PER_KG,
  LEAN_REST_KCAL_PER_KG_DAY,
  LIFTING_FULL_EFFECT_DAYS_PER_WEEK,
  LIFTING_LEAN_LOSS_REDUCTION,
  LIKELY_RANGE_Z,
  MAX_HORIZON_DAYS,
  MIN_FAT_MASS_KG,
  MIN_TRACKER_DAYS,
  MIN_WEIGH_IN_DAYS,
  MIN_WEIGH_IN_SCATTER_KG,
  PROJECTION_WINDOW_DAYS,
  RECENT_ACTIVITY_DAYS,
  TREND_HISTORY_DAYS,
  TREND_SMOOTHING_FACTOR,
  UNMEASURED_BODY_FAT_SPAN_PERCENT,
} from './constants';

/**
 * Weight projection (#2037): a pure model of where the lifter's weight is heading. See
 * docs/proposals/2026-12-10-weight-projection.md, section *Model*.
 *
 * 1. The trend slope is a least-squares line through the window's weigh-ins; the projection starts
 *    from that line at the as-of date. The smoothed trend (an exponentially weighted moving
 *    average) is returned for the chart; it lags a steady change, so it is not the start.
 * 2. The slope times the energy density of the tissue changing is the energy stored a day. With
 *    tracker energy, the inferred intake is the window's mean total expenditure plus that, so a
 *    steady tracker error cancels: only a change in activity moves the projection.
 * 3. Day by day, expenditure moves with fat mass, lean mass and body weight (Hall), so the deficit
 *    shrinks as weight falls instead of holding as under the 3500 kcal/lb rule.
 * 4. Each day's change splits between fat and lean by Forbes's rule; in a deficit, lifting lowers
 *    the lean share.
 * 5. The likely range covers the line's level and slope errors, and the starting body fat: an
 *    unmeasured one's whole span, or a measured one's reading error.
 * 6. With a body-fat reading, each point also carries a body-fat percentage and range (#2070), each
 *    bound read off one scenario's own fat mass and weight. A reading older than the as-of date is
 *    first carried forward along the weight trend, split between fat and lean as in step 4.
 *
 * All weights are kg and all dates `YYYY-MM-DD`.
 */

/** A weigh-in. Several on one day count as their mean. */
export interface ProjectionWeighIn {
  date: string;
  weightKg: number;
}

/**
 * One day of activity-tracker energy, as Health Connect gives it from a Garmin: total expenditure,
 * the active kcal of recorded activities, and steps. Garmin writes no basal rate, so there is no
 * resting figure. The model reads only the total: the active kcal and steps are part of the row so
 * one shape flows from storage, and are for display.
 */
export interface TrackerEnergyDay {
  date: string;
  totalKcal: number;
  activeKcal: number;
  steps: number;
}

/** A body-fat reading of one method. Methods are never mixed: pass the newest reading of the one in use. */
export interface ProjectionBodyFatReading {
  date: string;
  percent: number;
  method: BodyFatMethod;
}

/**
 * Every date here is a calendar date, `YYYY-MM-DD`; anything else is the caller's error, and an
 * unparseable `asOf` or weigh-in date throws a `RangeError`. Omit an absent optional field rather
 * than passing `undefined`.
 */
export interface WeightProjectionInput {
  /** The day the projection starts from, usually today. Later weigh-ins are ignored. */
  asOf: string;
  /** Days ahead, 1 to `MAX_HORIZON_DAYS`. */
  horizonDays: number;
  weighIns: readonly ProjectionWeighIn[];
  /** Dates with a logged lifting workout. Duplicates count once. */
  liftingDays: readonly string[];
  /**
   * The newest body-fat reading of the method in use, if any. One dated before the as-of date is
   * carried forward to it; one dated after is ignored, as later weigh-ins are. A percent that isn't
   * a finite number between 0 and 100 throws a `RangeError`.
   */
  bodyFatReading?: ProjectionBodyFatReading;
  /** Used only once `MIN_TRACKER_DAYS` of them fall in the window; `energy.trackerApplied` says so. */
  trackerDays?: readonly TrackerEnergyDay[];
  /**
   * A daily intake to project instead of the inferred one ("what if I eat N kcal a day"). Used only
   * when tracker energy applies, since it needs an expenditure to set against;
   * `energy.calorieTargetApplied` says whether it was.
   */
  calorieTargetKcal?: number;
}

/** A projected body-fat percentage and its likely range. */
export interface ProjectedBodyFat {
  percent: number;
  lowPercent: number;
  highPercent: number;
}

/** One projected day. Changes are from the start. */
export interface ProjectionPoint {
  date: string;
  weightKg: number;
  lowKg: number;
  highKg: number;
  fatChangeKg: number;
  leanChangeKg: number;
  /** Only with a body-fat reading: an assumed body fat projects no percentage. */
  bodyFat?: ProjectedBodyFat;
}

export interface WeightProjection {
  kind: 'projection';
  asOf: string;
  horizonDays: number;
  start: {
    date: string;
    weightKg: number;
    fatMassKg: number;
    leanMassKg: number;
    /** At the as-of date: the reading carried forward, or the assumed figure. */
    bodyFatPercent: number;
    /** True exactly when `bodyFatReading` is set. */
    bodyFatMeasured: boolean;
    /** The reading the start came from, as given, or null when body fat is assumed. */
    bodyFatReading: ProjectionBodyFatReading | null;
    /** The method's typical reading error the range includes, percentage points; 0 when assumed. */
    bodyFatReadingErrorPercent: number;
  };
  /**
   * The smoothed trend at each weigh-in day in the last `TREND_HISTORY_DAYS`, for the chart. Earlier
   * weigh-ins warm the average up but are not returned, so the list stays bounded however long the
   * history.
   */
  trend: { date: string; weightKg: number }[];
  /** The window's trend slope. */
  slopeKgPerWeek: number;
  liftingDaysPerWeek: number;
  /** Energy in minus energy out at the start, kcal/day; negative in a deficit. */
  startingBalanceKcalPerDay: number;
  energy: {
    trackerDays: number;
    /** Zero once tracker energy applies. */
    trackerDaysMissing: number;
    trackerApplied: boolean;
    /**
     * The intake the weigh-ins and tracker imply, kcal/day, when tracker energy applies. It carries
     * any steady tracker error, so it is a starting point for a calorie target, not a measurement.
     */
    inferredIntakeKcalPerDay: number | null;
    calorieTargetApplied: boolean;
  };
  /** One point a day, from the day after the as-of date to the horizon. */
  points: ProjectionPoint[];
}

/** The body_fat catalog kind's upper bound, as a fraction: no projected body starts above it. */
const MAX_BODY_FAT_FRACTION = (getMeasurementKind('body_fat')?.bounds.max ?? 70) / 100;

export interface NotEnoughHistory {
  kind: 'not-enough-history';
  /** Days with a weigh-in in the window. */
  weighInDays: number;
  weighInDaysNeeded: number;
  weighInDaysMissing: number;
  windowDays: number;
}

export interface ProjectionRefused {
  kind: 'refused';
  reason: 'horizon-out-of-range';
  maxHorizonDays: number;
}

export type WeightProjectionResult = WeightProjection | NotEnoughHistory | ProjectionRefused;

export type ProjectionHorizonUnit = keyof typeof HORIZON_UNIT_DAYS;

/** Days in `count` of `unit`, for example 3 months = 90. May exceed the cap; `projectWeight` refuses that. */
export function projectionHorizonDays(count: number, unit: ProjectionHorizonUnit): number {
  return count * HORIZON_UNIT_DAYS[unit];
}

/** The date `horizonDays` after `start`. */
export function projectionEndDate(start: string, horizonDays: number): string {
  return addDays(start, horizonDays);
}

function addDays(date: string, days: number): string {
  return toIsoDate(addDaysUTC(parseIsoDate(date), days));
}

const MS_PER_DAY = 86_400_000;

function daysBetween(from: string, to: string): number {
  return Math.round((parseIsoDate(to).getTime() - parseIsoDate(from).getTime()) / MS_PER_DAY);
}

/** Mean weight per day, in date order. */
function dailyMeans(weighIns: readonly ProjectionWeighIn[], asOf: string): ProjectionWeighIn[] {
  const byDay = new Map<string, { sum: number; n: number }>();
  for (const w of weighIns) {
    if (w.date > asOf) continue;
    const day = byDay.get(w.date) ?? { sum: 0, n: 0 };
    day.sum += w.weightKg;
    day.n += 1;
    byDay.set(w.date, day);
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, { sum, n }]) => ({ date, weightKg: sum / n }));
}

function smoothedTrend(days: readonly ProjectionWeighIn[]): { date: string; weightKg: number }[] {
  const trend: { date: string; weightKg: number }[] = [];
  for (const day of days) {
    const prev = trend[trend.length - 1];
    if (prev === undefined) {
      trend.push({ ...day });
      continue;
    }
    const step = 1 - (1 - TREND_SMOOTHING_FACTOR) ** daysBetween(prev.date, day.date);
    trend.push({ date: day.date, weightKg: prev.weightKg + step * (day.weightKg - prev.weightKg) });
  }
  return trend;
}

interface LineFit {
  /** The line's value at the as-of date. */
  level: number;
  slopePerDay: number;
  levelError: number;
  slopeError: number;
}

/** Least squares through the days, with x in days from the as-of date. Needs 3+ distinct days. */
function fitLine(days: readonly ProjectionWeighIn[], asOf: string): LineFit {
  const pts = days.map((d) => ({ x: daysBetween(asOf, d.date), y: d.weightKg }));
  const n = pts.length;
  const xMean = mean(pts.map((p) => p.x));
  const yMean = mean(pts.map((p) => p.y));
  let sxx = 0;
  let sxy = 0;
  for (const { x, y } of pts) {
    sxx += (x - xMean) ** 2;
    sxy += (x - xMean) * (y - yMean);
  }
  const slopePerDay = sxy / sxx;
  const level = yMean - slopePerDay * xMean;
  let sse = 0;
  for (const { x, y } of pts) sse += (y - (level + slopePerDay * x)) ** 2;
  // A scale that rounds, or weigh-ins that sit on a line, would otherwise claim no uncertainty.
  const sigma = Math.max(Math.sqrt(sse / (n - 2)), MIN_WEIGH_IN_SCATTER_KG);
  return {
    level,
    slopePerDay,
    levelError: sigma * Math.sqrt(1 / n + xMean ** 2 / sxx),
    slopeError: sigma / Math.sqrt(sxx),
  };
}

/** The lean share of a change at this fat mass: Forbes, lowered by lifting in a deficit. */
function leanShare(fatKg: number, inDeficit: boolean, liftingDaysPerWeek: number): number {
  const forbes = FORBES_C_KG / (FORBES_C_KG + fatKg);
  if (!inDeficit) return forbes;
  const dose = Math.min(liftingDaysPerWeek, LIFTING_FULL_EFFECT_DAYS_PER_WEEK) / LIFTING_FULL_EFFECT_DAYS_PER_WEEK;
  return forbes * (1 - LIFTING_LEAN_LOSS_REDUCTION * dose);
}

/** kcal stored or released per kg of change at this lean share. */
function energyDensity(leanShareOfChange: number): number {
  return leanShareOfChange * LEAN_KCAL_PER_KG + (1 - leanShareOfChange) * FAT_KCAL_PER_KG;
}

interface Day {
  weightKg: number;
  fatKg: number;
  fatChangeKg: number;
  leanChangeKg: number;
}

/**
 * A body starting at `startKg` and `fatFraction` body fat; each call steps it one day. The balance
 * starts at `startBalance` kcal/day and falls by the expenditure that each kg of fat, lean and body
 * weight gained adds (or a kg lost takes away).
 */
function body(
  startKg: number,
  fatFraction: number,
  startBalance: number,
  liftingDaysPerWeek: number,
): () => Day {
  const fat0 = startKg * fatFraction;
  const lean0 = startKg - fat0;
  let fat = fat0;
  let lean = lean0;
  return () => {
    const expenditureChange =
      FAT_REST_KCAL_PER_KG_DAY * (fat - fat0) +
      LEAN_REST_KCAL_PER_KG_DAY * (lean - lean0) +
      BODY_WEIGHT_KCAL_PER_KG_DAY * (fat + lean - startKg);
    const balance = startBalance - expenditureChange;
    const share = leanShare(fat, balance < 0, liftingDaysPerWeek);
    const change = balance / energyDensity(share);
    let fatChange = (1 - share) * change;
    let leanChange = share * change;
    if (fat + fatChange < MIN_FAT_MASS_KG && fatChange < 0) {
      // Fat stops at MIN_FAT_MASS_KG; the rest of the day's energy comes from lean, at lean's density.
      fatChange = Math.min(0, MIN_FAT_MASS_KG - fat);
      leanChange = (balance - fatChange * FAT_KCAL_PER_KG) / LEAN_KCAL_PER_KG;
    }
    fat += fatChange;
    lean += leanChange;
    return { weightKg: fat + lean, fatKg: fat, fatChangeKg: fat - fat0, leanChangeKg: lean - lean0 };
  };
}

/** Tracker days in the window, one per date (the last given wins), in date order. */
function trackerInWindow(days: readonly TrackerEnergyDay[], windowStart: string, asOf: string): TrackerEnergyDay[] {
  const byDate = new Map<string, TrackerEnergyDay>();
  for (const day of days) if (day.date >= windowStart && day.date <= asOf) byDate.set(day.date, day);
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/**
 * The body-fat fraction at the as-of date of a reading taken `gapDays` before it: the weight change
 * since the reading is split day by day between fat and lean by `leanShare`, at the window's lifting
 * days a week. Inside the window the change is the line's; before it, the smoothed trend's change
 * from the reading to the as-of date. Both ends come from the same estimator, so the trend's lag
 * cancels and the two agree at the window's edge. A reading older than every weigh-in is carried
 * from the first one. The fat never falls below the floor.
 */
function carryForward(
  readingFraction: number,
  readingDate: string,
  gapDays: number,
  fit: LineFit,
  windowStart: string,
  trend: readonly { date: string; weightKg: number }[],
  liftingDaysPerWeek: number,
): number {
  if (gapDays <= 0) return readingFraction;
  let weightChange = fit.slopePerDay * gapDays;
  if (readingDate < windowStart) {
    const then = trend.filter((t) => t.date <= readingDate).pop() ?? trend[0];
    const now = trend[trend.length - 1];
    // Unreachable past the history check, which needs weigh-ins in the window.
    if (then === undefined || now === undefined) return readingFraction;
    // The trend ends at the last weigh-in; the line carries it the rest of the way to the as-of date.
    weightChange = now.weightKg - then.weightKg + fit.slopePerDay * (gapDays - daysBetween(readingDate, now.date));
  }
  const weightThen = fit.level - weightChange;
  const dailyChange = weightChange / gapDays;
  let fat = weightThen * readingFraction;
  for (let d = 0; d < gapDays; d++) {
    fat += (1 - leanShare(fat, dailyChange < 0, liftingDaysPerWeek)) * dailyChange;
    fat = Math.max(fat, MIN_FAT_MASS_KG);
  }
  return fat / fit.level;
}

function mean(values: readonly number[]): number {
  return values.reduce((a, b) => a + b, 0) / values.length;
}

export function projectWeight(input: WeightProjectionInput): WeightProjectionResult {
  const { asOf, horizonDays } = input;
  if (!Number.isInteger(horizonDays) || horizonDays < 1 || horizonDays > MAX_HORIZON_DAYS) {
    return { kind: 'refused', reason: 'horizon-out-of-range', maxHorizonDays: MAX_HORIZON_DAYS };
  }

  const windowStart = addDays(asOf, 1 - PROJECTION_WINDOW_DAYS);
  const days = dailyMeans(input.weighIns, asOf);
  const windowWeighIns = days.filter((d) => d.date >= windowStart);
  if (windowWeighIns.length < MIN_WEIGH_IN_DAYS) {
    return {
      kind: 'not-enough-history',
      weighInDays: windowWeighIns.length,
      weighInDaysNeeded: MIN_WEIGH_IN_DAYS,
      weighInDaysMissing: MIN_WEIGH_IN_DAYS - windowWeighIns.length,
      windowDays: PROJECTION_WINDOW_DAYS,
    };
  }

  const fit = fitLine(windowWeighIns, asOf);
  const smoothed = smoothedTrend(days);
  const liftingDates = new Set(input.liftingDays.filter((d) => d >= windowStart && d <= asOf));
  const liftingDaysPerWeek = (liftingDates.size * 7) / PROJECTION_WINDOW_DAYS;

  const tracker = trackerInWindow(input.trackerDays ?? [], windowStart, asOf);
  const trackerApplied = tracker.length >= MIN_TRACKER_DAYS;
  const windowExpenditure = trackerApplied ? mean(tracker.map((d) => d.totalKcal)) : 0;
  // Current activity: tracker days in the last RECENT_ACTIVITY_DAYS calendar days. With none (the
  // tracker stopped syncing), there is no evidence activity changed, so take the window's mean.
  const recentStart = addDays(asOf, 1 - RECENT_ACTIVITY_DAYS);
  const recent = trackerApplied ? tracker.filter((d) => d.date >= recentStart) : [];
  const recentExpenditure = recent.length > 0 ? mean(recent.map((d) => d.totalKcal)) : windowExpenditure;
  const calorieTarget = trackerApplied ? input.calorieTargetKcal : undefined;

  /** Energy stored a day by a body at `fatFraction` whose weight moves `slopePerDay`. */
  const stored = (fatFraction: number, slopePerDay: number): number =>
    slopePerDay * energyDensity(leanShare(fit.level * fatFraction, slopePerDay < 0, liftingDaysPerWeek));

  /** The starting balance for a body at `fatFraction`, with the slope moved by `slopeShift`. */
  const startingBalance = (fatFraction: number, slopeShift: number): number => {
    const observed = stored(fatFraction, fit.slopePerDay);
    const shifted = stored(fatFraction, fit.slopePerDay + slopeShift);
    if (calorieTarget !== undefined) {
      // Target intake less current expenditure. The slope's error stands for the error in that
      // expenditure, so it widens the range the same way.
      return calorieTarget - recentExpenditure + (shifted - observed);
    }
    // Inferred intake (window expenditure + stored) less current expenditure.
    return shifted - (recentExpenditure - windowExpenditure);
  };

  // A reading after the as-of date is ignored, as later weigh-ins are: it wasn't known then.
  const given = input.bodyFatReading;
  if (given !== undefined && !(Number.isFinite(given.percent) && given.percent > 0 && given.percent < 100)) {
    // The value stays out of the message: body fat is health data, kept out of logs (#2069).
    throw new RangeError('body-fat reading is not a percentage between 0 and 100');
  }
  const reading = given !== undefined && given.date <= asOf ? given : undefined;
  const bodyFatMeasured = reading !== undefined;
  const gapDays = reading ? daysBetween(reading.date, asOf) : 0;
  // A body's fat fraction stays between the fat floor and the catalog's top body-fat bound.
  const clampFraction = (f: number) => Math.min(Math.max(f, MIN_FAT_MASS_KG / fit.level), MAX_BODY_FAT_FRACTION);
  const fatFraction = reading
    ? clampFraction(
        carryForward(reading.percent / 100, reading.date, gapDays, fit, windowStart, smoothed, liftingDaysPerWeek),
      )
    : DEFAULT_BODY_FAT_PERCENT / 100;
  const readingErrorPercent = reading ? bodyFatReadingErrorPercent(reading.method) : 0;
  // A measured body fat's range covers its reading error each way, plus the error of carrying it
  // forward: the slope's error over the gap, all counted as fat, which bounds it from above. Before
  // the window the window's slope error stands in for the trend's, which has none of its own.
  const readingShift =
    (LIKELY_RANGE_Z * readingErrorPercent) / 100 + (LIKELY_RANGE_Z * fit.slopeError * gapDays) / fit.level;
  const fatFractions = bodyFatMeasured
    ? [fatFraction, clampFraction(fatFraction - readingShift), clampFraction(fatFraction + readingShift)]
    : [fatFraction, UNMEASURED_BODY_FAT_SPAN_PERCENT.low / 100, UNMEASURED_BODY_FAT_SPAN_PERCENT.high / 100];
  const slopeShift = LIKELY_RANGE_Z * fit.slopeError;

  const centralBalance = startingBalance(fatFraction, 0);
  const central = body(fit.level, fatFraction, centralBalance, liftingDaysPerWeek);
  // The range: the slope's error each way, at each starting body fat the range covers. The
  // central body fat with no shift is `central` itself.
  const scenarios = fatFractions.flatMap((f, i) =>
    [-slopeShift, 0, slopeShift]
      .filter((shift) => i > 0 || shift !== 0)
      .map((shift) => body(fit.level, f, startingBalance(f, shift), liftingDaysPerWeek)),
  );
  const levelShift = LIKELY_RANGE_Z * fit.levelError;

  const points: ProjectionPoint[] = [];
  for (let d = 1; d <= horizonDays; d++) {
    const { fatKg, ...day } = central();
    const others = scenarios.map((step) => step());
    const weights = [day.weightKg, ...others.map((o) => o.weightKg)];
    const point: ProjectionPoint = {
      date: projectionEndDate(asOf, d),
      ...day,
      lowKg: Math.min(...weights) - levelShift,
      highKg: Math.max(...weights) + levelShift,
    };
    if (bodyFatMeasured) {
      // Each scenario's percentage is its own fat over its own weight, so errors that move both
      // together cancel instead of compounding as dividing the ranges would. The line's level error
      // is left out: it scales fat and lean together, which leaves the percentage where it is.
      const percent = (fatKg / day.weightKg) * 100;
      const percents = [percent, ...others.map((o) => (o.fatKg / o.weightKg) * 100)];
      point.bodyFat = {
        percent,
        lowPercent: Math.min(...percents),
        highPercent: Math.max(...percents),
      };
    }
    points.push(point);
  }

  const fatMassKg = fit.level * fatFraction;
  const trendStart = addDays(asOf, 1 - TREND_HISTORY_DAYS);
  return {
    kind: 'projection',
    asOf,
    horizonDays,
    start: {
      date: asOf,
      weightKg: fit.level,
      fatMassKg,
      leanMassKg: fit.level - fatMassKg,
      bodyFatPercent: fatFraction * 100,
      bodyFatMeasured,
      bodyFatReading: reading ?? null,
      bodyFatReadingErrorPercent: readingErrorPercent,
    },
    trend: smoothed.filter((t) => t.date >= trendStart),
    slopeKgPerWeek: fit.slopePerDay * 7,
    liftingDaysPerWeek,
    startingBalanceKcalPerDay: centralBalance,
    energy: {
      trackerDays: tracker.length,
      trackerDaysMissing: Math.max(0, MIN_TRACKER_DAYS - tracker.length),
      trackerApplied,
      inferredIntakeKcalPerDay: trackerApplied ? windowExpenditure + stored(fatFraction, fit.slopePerDay) : null,
      calorieTargetApplied: calorieTarget !== undefined,
    },
    points,
  };
}
