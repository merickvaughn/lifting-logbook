// Physique analysis (#2274, proposal docs/proposals/2026-12-13-physique-explorer.md sections 2 to 4).
// Four checks over the lifter's measurements: left versus right, size against frame, ratios between
// areas and change over time. Each returns the comparisons it made, the ones that flag (its
// findings) with the numbers, reference text and source behind them, and the measurements it is
// missing. Pure functions: missing or unusable data gives no finding, never an exception.
//
// The references are conventions about proportion, not health norms.

import type {
  BodyFatFormula,
  FocusArea,
  PhysiqueFrameArea,
  PhysiqueRatioBand,
  PhysiqueRatioId as PhysiqueRatioIdValue,
  PhysiqueSettingKind,
  PhysiqueSettings as PhysiqueSettingsValue,
} from '@lifting-logbook/types';
import { PHYSIQUE_FRAME_AREAS, PHYSIQUE_SETTINGS_LIMITS } from '@lifting-logbook/types/values';
import type { MeasurementSide } from './catalog';

const CM_PER_INCH = 2.54;
const KG_PER_LB = 0.45359237;
const MM_PER_CM = 10;

// ---------------------------------------------------------------------------------------------
// Readings

/** One stored measurement, dated `YYYY-MM-DD`, in the unit it was entered in. */
export interface PhysiqueReading {
  date: string;
  kind: string;
  side: MeasurementSide;
  value: number;
  unit: string;
}

/** A value in its base unit: cm for a length, mm for a skinfold, kg for weight; null when unusable. */
function baseValue(r: PhysiqueReading): number | null {
  if (!(r.value > 0 && Number.isFinite(r.value))) return null;
  switch (r.unit) {
    case 'cm':
    case 'mm':
    case 'kg':
      return r.value;
    case 'in':
      return r.value * CM_PER_INCH;
    case 'lbs':
      return r.value * KG_PER_LB;
    default:
      return null;
  }
}

/** Whether `date` is a real `YYYY-MM-DD` calendar date: not a timestamp, and not one like 2026-02-30. */
function isCalendarDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  const d = Number(date.slice(8, 10));
  const parsed = new Date(Date.UTC(y, m - 1, d));
  return parsed.getUTCFullYear() === y && parsed.getUTCMonth() === m - 1 && parsed.getUTCDate() === d;
}

/** The readings, indexed once for every check. */
interface ReadingIndex {
  /** kind → date → side → base value. A later duplicate of one date, kind and side replaces the earlier. */
  values: Map<string, Map<string, Map<MeasurementSide, number>>>;
  /** Each kind's dates, oldest first, sorted once. */
  dates: Map<string, string[]>;
}

/** Indexes the usable readings; one with an unusable value, unit or date is left out. */
function indexReadings(readings: readonly PhysiqueReading[]): ReadingIndex {
  const values: ReadingIndex['values'] = new Map();
  for (const r of readings) {
    const v = baseValue(r);
    if (v === null || !isCalendarDate(r.date)) continue;
    const byDate = values.get(r.kind) ?? new Map<string, Map<MeasurementSide, number>>();
    const sides = byDate.get(r.date) ?? new Map<MeasurementSide, number>();
    sides.set(r.side, v);
    byDate.set(r.date, sides);
    values.set(r.kind, byDate);
  }
  const dates: ReadingIndex['dates'] = new Map();
  for (const [kind, byDate] of values) dates.set(kind, [...byDate.keys()].sort());
  return { values, dates };
}

/** The dates a kind was recorded on, oldest first. */
function datesOf(index: ReadingIndex, kind: string): readonly string[] {
  return index.dates.get(kind) ?? [];
}

/**
 * A kind's size on one date: the mean of the values recorded that date. A limb holds either one
 * `none` value or a `left` and a `right` on a date, so this is the one value or the mean of the two
 * sides.
 */
function sizeOn(index: ReadingIndex, kind: string, date: string): number | null {
  const sides = index.values.get(kind)?.get(date);
  if (!sides || sides.size === 0) return null;
  let sum = 0;
  for (const v of sides.values()) sum += v;
  return sum / sides.size;
}

function sideOn(index: ReadingIndex, kind: string, date: string, side: MeasurementSide): number | null {
  return index.values.get(kind)?.get(date)?.get(side) ?? null;
}

/** A kind's size on each date it was recorded, oldest first. */
function sizesOf(index: ReadingIndex, kind: string): { date: string; cm: number }[] {
  return datesOf(index, kind).flatMap((date) => {
    const cm = sizeOn(index, kind, date);
    return cm === null ? [] : [{ date, cm }];
  });
}

/** The newest size of a kind on any date, or null. */
function newestSize(index: ReadingIndex, kind: string): number | null {
  const date = datesOf(index, kind).slice(-1)[0];
  return date === undefined ? null : sizeOn(index, kind, date);
}

/** The newest date on or before `date` a kind was recorded on, or null. */
function newestDateOnOrBefore(index: ReadingIndex, kind: string, date: string): string | null {
  const dates = datesOf(index, kind).filter((d) => d <= date);
  return dates.slice(-1)[0] ?? null;
}

/** `YYYY-MM-DD` moved back by whole months; a day past the target month's end becomes its last day. */
export function monthsBefore(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number);
  if (y === undefined || m === undefined || d === undefined || ![y, m, d, months].every(Number.isFinite)) return date;
  const totalMonths = y * 12 + (m - 1) - months;
  const year = Math.floor(totalMonths / 12);
  const monthIndex = totalMonths - year * 12;
  const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const day = Math.min(d, lastDay);
  return `${String(year).padStart(4, '0')}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------------------------
// Focus areas (proposal section 4)

/**
 * Each measured area's focus areas, exactly as the proposal's section 4 table. Natural waist has
 * none: a waist finding is shown for information and offers no focus block.
 */
export const PHYSIQUE_FOCUS_AREAS: Readonly<Record<string, readonly FocusArea[]>> = {
  shoulders: ['Shoulders'],
  back_width: ['Back'],
  chest: ['Chest'],
  upper_arm: ['Biceps', 'Triceps'],
  flexed_upper_arm: ['Biceps', 'Triceps'],
  forearm: ['Forearms'],
  mid_thigh: ['Quads', 'Hamstrings'],
  thigh: ['Quads', 'Hamstrings'],
  calf: ['Calves'],
  hips: ['Glutes'],
  natural_waist: [],
};

/** A measurement kind's focus areas; none for a kind outside the table. */
export function physiqueFocusAreas(kind: string): readonly FocusArea[] {
  return PHYSIQUE_FOCUS_AREAS[kind] ?? [];
}

// ---------------------------------------------------------------------------------------------
// Fat corrections (proposal section 2)

/**
 * Corrected arm muscle circumference, cm: arm circumference − π × triceps skinfold. The arm muscle
 * circumference of Gurney J. M., Jelliffe D. B., "Arm anthropometry in nutritional assessment:
 * nomogram for rapid calculation of muscle circumference and cross-sectional muscle and fat areas",
 * Am J Clin Nutr 1973;26(9):912–915, https://doi.org/10.1093/ajcn/26.9.912, the step Heymsfield et
 * al. 1982 (https://doi.org/10.1093/ajcn/36.4.680) start from before their bone-free area correction.
 * The skinfold is in mm, so it is divided by 10. Returns null for a value that isn't a positive,
 * finite number, or a skinfold so large the result isn't positive.
 */
export function correctedArmMuscleCircumferenceCm(armCm: number, tricepsSkinfoldMm: number): number | null {
  return correctedMuscleCircumference(armCm, tricepsSkinfoldMm);
}

/**
 * Corrected mid-thigh muscle circumference, cm: mid-thigh circumference − π × thigh skinfold. An
 * EXTENSION of Gurney and Jelliffe 1973, which covers the arm only; the correction is not validated
 * for the thigh, and a result from it is labelled as an extension.
 */
export function correctedMidThighMuscleCircumferenceCm(midThighCm: number, thighSkinfoldMm: number): number | null {
  return correctedMuscleCircumference(midThighCm, thighSkinfoldMm);
}

function correctedMuscleCircumference(circumferenceCm: number, skinfoldMm: number): number | null {
  if (!(circumferenceCm > 0 && skinfoldMm > 0 && Number.isFinite(circumferenceCm) && Number.isFinite(skinfoldMm))) {
    return null;
  }
  const corrected = circumferenceCm - Math.PI * (skinfoldMm / MM_PER_CM);
  return corrected > 0 ? corrected : null;
}

/** `published`: the method's own site. `extension`: the arm method applied to the thigh, unvalidated. */
export type FatCorrection = 'none' | 'published' | 'extension';

/** The skinfold that corrects each area, the function that corrects it, and whether the correction is the published one. */
const FAT_CORRECTIONS: Readonly<
  Record<string, { skinfold: string; correct: (cm: number, skinfoldMm: number) => number | null; correction: Exclude<FatCorrection, 'none'> }>
> = {
  upper_arm: { skinfold: 'skinfold_triceps', correct: correctedArmMuscleCircumferenceCm, correction: 'published' },
  mid_thigh: { skinfold: 'skinfold_thigh', correct: correctedMidThighMuscleCircumferenceCm, correction: 'extension' },
};

// ---------------------------------------------------------------------------------------------
// Frame references (proposal section 3, check 2)

/**
 * The source the frame references come from, and what they predict. The author's live page doesn't
 * load, so this names the archived copy the formulas were read from (#2350).
 */
export const FRAME_REFERENCE_SOURCE =
  "Butt C., Your Maximum Muscular Bodyweight and Measurements (the author's own site, archived 11 August 2015), " +
  'https://web.archive.org/web/20150811031821/http://www.weightrainer.net/potential.html. ' +
  'It predicts the most a lean, drug-free bodybuilder builds, not an average size: the author says most people ' +
  'never reach it in every area.';

/** Why the frame check is unavailable with the female formula (owner decision on #2274). */
export const FRAME_FEMALE_UNAVAILABLE_REASON =
  "The frame reference was derived from men's measurements, so it is not used with the female body-fat formula.";

/** The list lives in `@lifting-logbook/types`, so the settings the API stores name the same areas. */
export type FrameArea = PhysiqueFrameArea;

export const FRAME_AREAS: readonly FrameArea[] = PHYSIQUE_FRAME_AREAS;

/** The frame sizes a formula may read. */
const FRAME_SIZES = ['wrist', 'ankle', 'height'] as const;

/**
 * A frame formula's coefficients: the reference size in inches is the sum of each coefficient times
 * that frame size in inches. A size the formula doesn't read has no coefficient.
 */
interface FrameFormula {
  wrist?: number;
  ankle?: number;
  height: number;
}

/**
 * Casey Butt's maximum-muscular-measurement formulas, in inches, each checked against the author's
 * page under "Maximum Muscular Measurements" (#2350):
 * https://web.archive.org/web/20150811031821/http://www.weightrainer.net/potential.html (archived
 * 2015-08-11; the captures of 2009-01-22 and 2010-12-01 give the same six).
 * Each entry holds the coefficients of size = wrist × w + ankle × a + height × h, in inches.
 *
 * The page tapes three areas differently from the catalog's hints: see `FRAME_MEASUREMENT_NOTES`.
 */
export const FRAME_FORMULAS: Readonly<Record<FrameArea, FrameFormula>> = {
  // "chest", archived 2015-08-11 at the URL above.
  chest: { wrist: 1.6817, ankle: 1.3759, height: 0.3314 },
  // "biceps", taped flexed, same page and date.
  flexed_upper_arm: { wrist: 1.2033, height: 0.1236 },
  // "forearms", same page and date.
  forearm: { wrist: 0.9626, height: 0.0989 },
  // "neck", same page and date.
  neck: { wrist: 1.1424, height: 0.1236 },
  // "thighs", same page and date.
  thigh: { ankle: 1.3868, height: 0.1805 },
  // "calves", same page and date.
  calf: { ankle: 0.9298, height: 0.121 },
};

/**
 * What the lifter is told where the formulas' author tapes an area differently from the catalog's
 * hint, and which way that shifts its percentage; null where they tape it alike. The hints stay as
 * they are, so past entries stay comparable (owner decision on #2438). How far each one shifts
 * hasn't been measured, so the words give only the direction.
 */
export const FRAME_MEASUREMENT_NOTES: Readonly<Record<FrameArea, string | null>> = {
  chest: null,
  flexed_upper_arm: null,
  forearm:
    'The formula was made for a forearm measured with the fist clenched. This app measures it relaxed, which is usually smaller, so the percentage may come out too low.',
  neck: 'The formula was made for a neck measured at its narrowest point. This app measures it at the base, which is usually larger, so the percentage may come out too high.',
  thigh:
    'The formula was made for a thigh measured midway between hip and knee. This app measures it at its fullest, which is usually larger, so the percentage may come out too high.',
  calf: null,
};

/** The frame sizes an area's formula reads. */
function frameNeeds(area: FrameArea): ('wrist' | 'ankle' | 'height')[] {
  return FRAME_SIZES.filter((size) => FRAME_FORMULAS[area][size] !== undefined);
}

/** An area's frame reference size, cm, from height, wrist and ankle in cm; null when one it needs is missing. */
export function frameReferenceCm(
  area: FrameArea,
  frameCm: { heightCm?: number; wristCm?: number; ankleCm?: number },
): number | null {
  const formula = FRAME_FORMULAS[area];
  const cm = { height: frameCm.heightCm, wrist: frameCm.wristCm, ankle: frameCm.ankleCm };
  let inches = 0;
  for (const size of FRAME_SIZES) {
    const coefficient = formula[size];
    if (coefficient === undefined) continue;
    const v = cm[size];
    if (v === undefined || !(v > 0 && Number.isFinite(v))) return null;
    inches += coefficient * (v / CM_PER_INCH);
  }
  return inches * CM_PER_INCH;
}

// ---------------------------------------------------------------------------------------------
// Ratios (proposal section 3, check 3)

export type PhysiqueRatioId = PhysiqueRatioIdValue;

export const PHYSIQUE_RATIOS: Readonly<Record<PhysiqueRatioId, { numerator: string; denominator: string; label: string }>> = {
  shoulders_to_waist: { numerator: 'shoulders', denominator: 'natural_waist', label: 'Shoulders to waist' },
  chest_to_waist: { numerator: 'chest', denominator: 'natural_waist', label: 'Chest to waist' },
  upper_arm_to_calf: { numerator: 'upper_arm', denominator: 'calf', label: 'Upper arm to calf' },
  mid_thigh_to_calf: { numerator: 'mid_thigh', denominator: 'calf', label: 'Mid-thigh to calf' },
};

export const PHYSIQUE_RATIO_IDS = Object.keys(PHYSIQUE_RATIOS) as PhysiqueRatioId[];

/** The label every suggested ratio carries in settings (owner decision on #2274). */
export const POPULAR_CONVENTION_LABEL = 'A popular convention with no scientific source';

/**
 * Values the physique settings may suggest when the lifter sets a band. Never a default: with no
 * band set, a ratio is reported with no finding. A ratio with no widely repeated value has none.
 */
export const POPULAR_RATIO_CONVENTIONS: Readonly<Record<PhysiqueRatioId, { value: number; label: string } | null>> = {
  // The golden ratio, often repeated as the ideal shoulders-to-waist ratio.
  shoulders_to_waist: { value: 1.618, label: POPULAR_CONVENTION_LABEL },
  chest_to_waist: null,
  // The classic bodybuilding saying that upper arm and calf should measure the same.
  upper_arm_to_calf: { value: 1, label: POPULAR_CONVENTION_LABEL },
  mid_thigh_to_calf: null,
};

/** A lifter-set band; either end may be left open. */
export type RatioBand = PhysiqueRatioBand;

// ---------------------------------------------------------------------------------------------
// Settings

/** The settings type lives in `@lifting-logbook/types`, so the API stores and serves this shape (#2275). */
export type PhysiqueSettings = PhysiqueSettingsValue;

/**
 * The defaults. A tape measurement repeats to within about 1 to 2%, the proposal's stated
 * rationale (section 3; no primary source for the figure is cited in this repo), so the left/right
 * and change thresholds sit above that error: a smaller gap could be the tape, not the body. The
 * lifter can lower either.
 */
export const DEFAULT_PHYSIQUE_SETTINGS: PhysiqueSettings = {
  // 3%: clears the 1 to 2% tape error on each side (proposal section 3, check 1).
  leftRight: { enabled: true, thresholdPercent: 3 },
  frame: {
    enabled: true,
    // 90% of the frame-scaled reference (proposal section 3, check 2).
    sharePercent: 90,
    // Every area off: the formulas predict champion drug-free bodybuilders, so 90% of them would flag
    // nearly everyone (owner decision on #2350, Open Question 1).
    areas: { chest: false, flexed_upper_arm: false, forearm: false, neck: false, thigh: false, calf: false },
  },
  // No default band: no ratio has a primary source (owner decision on #2274, Open Question 2).
  ratio: { enabled: true, bands: {} },
  // 1% over 3 months: growth below tape error over a training quarter (proposal section 3, check 4).
  change: { enabled: true, thresholdPercent: 1, windowMonths: 3 },
};

// ---------------------------------------------------------------------------------------------
// Results

export type PhysiqueCheckId = 'leftRight' | 'frame' | 'ratio' | 'change';

/** Why a measurement, or for a setting the setting named in `kind`, is listed as missing. */
export type MissingReason =
  /** Never recorded; for weight in the change check, none on or before the window's end. */
  | 'not_recorded'
  /** Recorded, but never on the same date as the other measurement the comparison needs. */
  | 'not_on_one_date'
  /** No reading on or before the start of the change window; for weight, none in the `MAX_WEIGH_IN_AGE_DAYS` up to it. */
  | 'no_reading_at_window_start'
  /** Weight only: no weigh-in in the `MAX_WEIGH_IN_AGE_DAYS` up to the window's end, so the change over it is unknown. */
  | 'no_reading_near_window_end'
  /** A setting, not a measurement: the frame check is on with no area chosen (`kind` is `areas`). */
  | 'no_area_chosen'
  /** A setting, not a measurement: the change window isn't a positive whole number of months (`kind` is `windowMonths`). */
  | 'window_not_positive_whole_months';

export interface MissingMeasurement {
  /** A measurement kind, or a setting (`areas`, `windowMonths`) when the reason is about a setting. */
  kind: string;
  side: MeasurementSide;
  reason: MissingReason;
}

interface ComparisonBase {
  /** Whether the comparison falls outside its reference: a finding. */
  flagged: boolean;
  focusAreas: readonly FocusArea[];
  /** The reference, in words, for the page. */
  reference: string;
  source: string;
}

export interface LeftRightComparison extends ComparisonBase {
  kind: string;
  date: string;
  leftCm: number;
  rightCm: number;
  smallerSide: 'left' | 'right' | null;
  /** The gap as a percentage of the larger side. */
  differencePercent: number;
  thresholdPercent: number;
}

export interface FrameComparison extends ComparisonBase {
  kind: FrameArea;
  date: string;
  measuredCm: number;
  referenceCm: number;
  /** The measured size as a percentage of the reference. */
  sharePercent: number;
  thresholdSharePercent: number;
  heightCm: number | null;
  wristCm: number | null;
  ankleCm: number | null;
}

export interface RatioComparison extends ComparisonBase {
  ratio: PhysiqueRatioId;
  date: string;
  numeratorKind: string;
  denominatorKind: string;
  numeratorCm: number;
  denominatorCm: number;
  value: number;
  /** The lifter's band; null when none is set, and then the ratio is never flagged. */
  band: RatioBand | null;
  /** Which end the ratio falls outside, if any. */
  outside: 'below' | 'above' | null;
}

/** A ratio outside its band (#2275): the band, which end, and that end's value, always set. */
export interface RatioFinding extends RatioComparison {
  band: RatioBand;
  outside: 'below' | 'above';
  /** The band end the ratio falls outside: `band.min` below it, `band.max` above it. */
  bandEnd: number;
}

export interface ChangeComparison extends ComparisonBase {
  kind: string;
  side: MeasurementSide;
  startDate: string;
  endDate: string;
  startCm: number;
  endCm: number;
  changePercent: number;
  thresholdPercent: number;
  windowMonths: number;
  /** Whether the sizes are fat-corrected: by the published method, by its labelled extension, or not. */
  fatCorrection: FatCorrection;
  startWeightKg: number;
  endWeightKg: number;
  /** False when body weight fell over the window; such a comparison is never flagged. */
  bodyWeightHeldOrRose: boolean;
}

export interface CheckResult<C, F extends C = C> {
  /** `off` by setting; `unavailable` for a reason the lifter can't set (the frame check's female case). */
  status: 'on' | 'off' | 'unavailable';
  unavailableReason: string | null;
  /** Every comparison the check could make. */
  comparisons: C[];
  /** The comparisons that flag. */
  findings: F[];
  missing: MissingMeasurement[];
}

export interface PhysiqueAnalysis {
  leftRight: CheckResult<LeftRightComparison>;
  frame: CheckResult<FrameComparison>;
  ratio: CheckResult<RatioComparison, RatioFinding>;
  change: CheckResult<ChangeComparison>;
}

function result<C extends { flagged: boolean }>(comparisons: C[], missing: MissingMeasurement[]): CheckResult<C> {
  return {
    status: 'on',
    unavailableReason: null,
    comparisons,
    findings: comparisons.filter((c) => c.flagged),
    missing: dedupe(missing),
  };
}

function off<C, F extends C = C>(status: 'off' | 'unavailable' = 'off', unavailableReason: string | null = null): CheckResult<C, F> {
  return { status, unavailableReason, comparisons: [], findings: [], missing: [] };
}

function dedupe(missing: MissingMeasurement[]): MissingMeasurement[] {
  const seen = new Set<string>();
  return missing.filter((m) => {
    const key = `${m.kind}|${m.side}|${m.reason}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Why the threshold is where it is. Only the default carries the tape-error reasoning; a threshold
 * the lifter set is theirs, so the line names the default it replaced instead of defending it.
 */
function tapeErrorSource(thresholdPercent: number, defaultPercent: number): string {
  return thresholdPercent === defaultPercent
    ? // Lifters read this line, so it carries no repository path (#2385 re-review 25); the figure's
      // origin is docs/proposals/2026-12-13-physique-explorer.md, section 3.
      'A tape measurement repeats to within about 1 to 2%; the default clears that.'
    : `Your setting; the default is ${defaultPercent}%. A tape measurement repeats to within about 1 to 2%.`;
}

// ---------------------------------------------------------------------------------------------
// Check 1: left versus right

/** The limb circumferences recorded left and right. */
export const LEFT_RIGHT_KINDS: readonly string[] = ['upper_arm', 'flexed_upper_arm', 'forearm', 'thigh', 'mid_thigh', 'calf'];

export function leftRightCheck(readings: readonly PhysiqueReading[], settings: PhysiqueSettings['leftRight']): CheckResult<LeftRightComparison> {
  return leftRightOf(indexReadings(readings), settings);
}

function leftRightOf(index: ReadingIndex, settings: PhysiqueSettings['leftRight']): CheckResult<LeftRightComparison> {
  if (!settings.enabled) return off();
  const comparisons: LeftRightComparison[] = [];
  const missing: MissingMeasurement[] = [];
  for (const kind of LEFT_RIGHT_KINDS) {
    const dates = datesOf(index, kind);
    const both = dates.flatMap((date) => {
      const leftCm = sideOn(index, kind, date, 'left');
      const rightCm = sideOn(index, kind, date, 'right');
      return leftCm === null || rightCm === null ? [] : [{ date, leftCm, rightCm }];
    });
    const newest = both.slice(-1)[0];
    if (newest === undefined) {
      const hasLeft = dates.some((d) => sideOn(index, kind, d, 'left') !== null);
      const hasRight = dates.some((d) => sideOn(index, kind, d, 'right') !== null);
      // Both sides recorded, never on one date.
      if (hasLeft && hasRight) {
        missing.push({ kind, side: 'left', reason: 'not_on_one_date' }, { kind, side: 'right', reason: 'not_on_one_date' });
      } else {
        if (!hasLeft) missing.push({ kind, side: 'left', reason: 'not_recorded' });
        if (!hasRight) missing.push({ kind, side: 'right', reason: 'not_recorded' });
      }
      continue;
    }
    const { date, leftCm, rightCm } = newest;
    const larger = Math.max(leftCm, rightCm);
    const differencePercent = (Math.abs(leftCm - rightCm) / larger) * 100;
    comparisons.push({
      kind,
      date,
      leftCm,
      rightCm,
      smallerSide: leftCm === rightCm ? null : leftCm < rightCm ? 'left' : 'right',
      differencePercent,
      thresholdPercent: settings.thresholdPercent,
      flagged: differencePercent > settings.thresholdPercent,
      focusAreas: physiqueFocusAreas(kind),
      reference: `Left and right within ${settings.thresholdPercent}% of the larger side`,
      source: tapeErrorSource(settings.thresholdPercent, DEFAULT_PHYSIQUE_SETTINGS.leftRight.thresholdPercent),
    });
  }
  return result(comparisons, missing);
}

// ---------------------------------------------------------------------------------------------
// Check 2: size against frame

export function frameCheck(
  readings: readonly PhysiqueReading[],
  settings: PhysiqueSettings['frame'],
  formula: BodyFatFormula | null,
): CheckResult<FrameComparison> {
  return frameOf(indexReadings(readings), settings, formula);
}

function frameOf(index: ReadingIndex, settings: PhysiqueSettings['frame'], formula: BodyFatFormula | null): CheckResult<FrameComparison> {
  if (!settings.enabled) return off();
  if (formula === 'female') return off('unavailable', FRAME_FEMALE_UNAVAILABLE_REASON);
  // On, but nothing to compare: said apart from the lifter turning the check off.
  if (!FRAME_AREAS.some((a) => settings.areas[a])) return result([], [{ kind: 'areas' satisfies PhysiqueSettingKind, side: 'none', reason: 'no_area_chosen' }]);
  // Frame sizes hardly change, so the newest of each is used whatever its date.
  const heightCm = newestSize(index, 'height');
  const wristCm = newestSize(index, 'wrist');
  const ankleCm = newestSize(index, 'ankle');
  const frame = { height: heightCm, wrist: wristCm, ankle: ankleCm };
  const comparisons: FrameComparison[] = [];
  const missing: MissingMeasurement[] = [];
  for (const area of FRAME_AREAS) {
    if (!settings.areas[area]) continue;
    for (const need of frameNeeds(area)) {
      if (frame[need] === null) missing.push({ kind: need, side: 'none', reason: 'not_recorded' });
    }
    const newest = sizesOf(index, area).slice(-1)[0];
    if (newest === undefined) {
      missing.push({ kind: area, side: 'none', reason: 'not_recorded' });
      continue;
    }
    const { date, cm: measuredCm } = newest;
    const referenceCm = frameReferenceCm(area, {
      ...(heightCm === null ? {} : { heightCm }),
      ...(wristCm === null ? {} : { wristCm }),
      ...(ankleCm === null ? {} : { ankleCm }),
    });
    // A frame size it needs is missing, and listed above.
    if (referenceCm === null) continue;
    const sharePercent = (measuredCm / referenceCm) * 100;
    comparisons.push({
      kind: area,
      date,
      measuredCm,
      referenceCm,
      sharePercent,
      thresholdSharePercent: settings.sharePercent,
      heightCm,
      wristCm,
      ankleCm,
      flagged: sharePercent < settings.sharePercent,
      focusAreas: physiqueFocusAreas(area),
      reference: `At least ${settings.sharePercent}% of the size your frame predicts`,
      source: FRAME_REFERENCE_SOURCE,
    });
  }
  return result(comparisons, missing);
}

// ---------------------------------------------------------------------------------------------
// Check 3: ratios between areas

export function ratioCheck(
  readings: readonly PhysiqueReading[],
  settings: PhysiqueSettings['ratio'],
): CheckResult<RatioComparison, RatioFinding> {
  return ratioOf(indexReadings(readings), settings);
}

/** A band the check can use, or null: an inverted band or a non-finite end is treated as unset. */
function usableBand(band: RatioBand | undefined): RatioBand | null {
  if (band === undefined) return null;
  if (band.min !== undefined && !Number.isFinite(band.min)) return null;
  if (band.max !== undefined && !Number.isFinite(band.max)) return null;
  if (band.min !== undefined && band.max !== undefined && band.min > band.max) return null;
  return band;
}

function ratioOf(index: ReadingIndex, settings: PhysiqueSettings['ratio']): CheckResult<RatioComparison, RatioFinding> {
  if (!settings.enabled) return off();
  const comparisons: RatioComparison[] = [];
  const findings: RatioFinding[] = [];
  const missing: MissingMeasurement[] = [];
  for (const ratio of PHYSIQUE_RATIO_IDS) {
    const { numerator, denominator, label } = PHYSIQUE_RATIOS[ratio];
    const numeratorSizes = sizesOf(index, numerator);
    const denominatorSizes = new Map(sizesOf(index, denominator).map((s) => [s.date, s.cm]));
    const pair = numeratorSizes
      .flatMap(({ date, cm }) => {
        const denominatorCm = denominatorSizes.get(date);
        return denominatorCm === undefined ? [] : [{ date, numeratorCm: cm, denominatorCm }];
      })
      .slice(-1)[0];
    if (pair === undefined) {
      if (numeratorSizes.length === 0) missing.push({ kind: numerator, side: 'none', reason: 'not_recorded' });
      if (denominatorSizes.size === 0) missing.push({ kind: denominator, side: 'none', reason: 'not_recorded' });
      if (numeratorSizes.length > 0 && denominatorSizes.size > 0) {
        missing.push({ kind: numerator, side: 'none', reason: 'not_on_one_date' }, { kind: denominator, side: 'none', reason: 'not_on_one_date' });
      }
      continue;
    }
    const { date, numeratorCm, denominatorCm } = pair;
    const value = numeratorCm / denominatorCm;
    const band = usableBand(settings.bands[ratio]);
    const below = band?.min !== undefined && value < band.min ? band.min : null;
    const above = below === null && band?.max !== undefined && value > band.max ? band.max : null;
    const outside = below !== null ? 'below' : above !== null ? 'above' : null;
    const comparison: RatioComparison = {
      ratio,
      date,
      numeratorKind: numerator,
      denominatorKind: denominator,
      numeratorCm,
      denominatorCm,
      value,
      band,
      outside,
      flagged: outside !== null,
      // Below the band the first area lags; above it, the second.
      focusAreas: outside === 'below' ? physiqueFocusAreas(numerator) : outside === 'above' ? physiqueFocusAreas(denominator) : [],
      reference: band === null ? `${label}: no band set, so no finding` : `${label} within your band of ${bandText(band)}`,
      source: band === null ? 'No band set' : 'Your own band; ratios between areas have no scientific reference',
    };
    comparisons.push(comparison);
    if (band !== null && below !== null) findings.push({ ...comparison, band, outside: 'below', bandEnd: below });
    if (band !== null && above !== null) findings.push({ ...comparison, band, outside: 'above', bandEnd: above });
  }
  return { ...result(comparisons, missing), findings };
}

function bandText(band: RatioBand): string {
  if (band.min !== undefined && band.max !== undefined) return `${band.min} to ${band.max}`;
  if (band.min !== undefined) return `at least ${band.min}`;
  if (band.max !== undefined) return `at most ${band.max}`;
  return 'any value';
}

// ---------------------------------------------------------------------------------------------
// Check 4: change over time

/** The areas whose growth the change check follows: every area with a focus area. */
export const CHANGE_KINDS: readonly string[] = Object.keys(PHYSIQUE_FOCUS_AREAS).filter((k) => physiqueFocusAreas(k).length > 0);

/**
 * How old, in days, the weigh-in standing for body weight at either end of the change window may be
 * (owner decision on #2355). An older one can't say whether weight held.
 */
export const MAX_WEIGH_IN_AGE_DAYS = 14;

/** Whole days from one `YYYY-MM-DD` date to a later one. */
function daysBetween(from: string, to: string): number {
  return (Date.parse(to) - Date.parse(from)) / 86_400_000;
}

const SIDES: readonly MeasurementSide[] = ['none', 'left', 'right'];

interface ChangeWindow {
  kind: string;
  side: MeasurementSide;
  startDate: string;
  endDate: string;
}

/**
 * Each change kind and side's window, in check order: its newest date, and the newest date on or
 * before `windowMonths` earlier; or why it has none.
 */
function changeWindowsOf(index: ReadingIndex, windowMonths: number): (ChangeWindow | MissingMeasurement)[] {
  const windows: (ChangeWindow | MissingMeasurement)[] = [];
  for (const kind of CHANGE_KINDS) {
    const dates = datesOf(index, kind);
    if (dates.length === 0) {
      windows.push({ kind, side: 'none', reason: 'not_recorded' });
      continue;
    }
    for (const side of SIDES) {
      const sideDates = dates.filter((d) => sideOn(index, kind, d, side) !== null);
      const endDate = sideDates.slice(-1)[0];
      if (endDate === undefined) continue;
      const windowStart = monthsBefore(endDate, windowMonths);
      const startDate = sideDates.filter((d) => d <= windowStart).slice(-1)[0];
      // A start on or after the end would compare a reading with itself.
      if (startDate === undefined || startDate >= endDate) {
        windows.push({ kind, side, reason: 'no_reading_at_window_start' });
        continue;
      }
      windows.push({ kind, side, startDate, endDate });
    }
  }
  return windows;
}

/**
 * The weigh-ins the change check can use (#2275), so a caller can read those rather than every one.
 * For each window it takes the newest weigh-in on or before the start date and on or before the end
 * date, so the weigh-ins from `from` to `to` and the newest one on or before `from` are all it can
 * use. Null when it uses none: the check is off, its window is unusable, or no area has a window.
 * Weight in `readings` is ignored.
 */
export function changeWeightRange(
  readings: readonly PhysiqueReading[],
  settings: PhysiqueSettings['change'],
): { from: string; to: string } | null {
  if (!settings.enabled || !(Number.isInteger(settings.windowMonths) && settings.windowMonths > 0)) return null;
  let from: string | null = null;
  let to: string | null = null;
  for (const w of changeWindowsOf(indexReadings(readings), settings.windowMonths)) {
    if ('reason' in w) continue;
    if (from === null || w.startDate < from) from = w.startDate;
    if (to === null || w.endDate > to) to = w.endDate;
  }
  return from === null || to === null ? null : { from, to };
}

export function changeCheck(readings: readonly PhysiqueReading[], settings: PhysiqueSettings['change']): CheckResult<ChangeComparison> {
  return changeOf(indexReadings(readings), settings);
}

function changeOf(index: ReadingIndex, settings: PhysiqueSettings['change']): CheckResult<ChangeComparison> {
  if (!settings.enabled) return off();
  // Zero, negative or fractional months would put the window start on or after its end.
  if (!(Number.isInteger(settings.windowMonths) && settings.windowMonths > 0)) {
    return result([], [{ kind: 'windowMonths' satisfies PhysiqueSettingKind, side: 'none', reason: 'window_not_positive_whole_months' }]);
  }
  const comparisons: ChangeComparison[] = [];
  const missing: MissingMeasurement[] = [];
  for (const window of changeWindowsOf(index, settings.windowMonths)) {
    if ('reason' in window) {
      missing.push(window);
      continue;
    }
    const { kind, side, startDate, endDate } = window;
    const startWeightDate = newestDateOnOrBefore(index, 'weight', startDate);
    const endWeightDate = newestDateOnOrBefore(index, 'weight', endDate);
    if (endWeightDate === null) {
      // None by the end date, whether or not later ones exist.
      missing.push({ kind: 'weight', side: 'none', reason: 'not_recorded' });
      continue;
    }
    // A window is at least a month, longer than the limit, so the end's limit also rules out one
    // weigh-in standing for both ends. With neither end covered, both are listed at once.
    const endCovered = daysBetween(endWeightDate, endDate) <= MAX_WEIGH_IN_AGE_DAYS;
    const startCovered = startWeightDate !== null && daysBetween(startWeightDate, startDate) <= MAX_WEIGH_IN_AGE_DAYS;
    if (!endCovered) missing.push({ kind: 'weight', side: 'none', reason: 'no_reading_near_window_end' });
    if (!startCovered) missing.push({ kind: 'weight', side: 'none', reason: 'no_reading_at_window_start' });
    if (!endCovered || !startCovered) continue;
    const startWeightKg = sizeOn(index, 'weight', startWeightDate);
    const endWeightKg = sizeOn(index, 'weight', endWeightDate);
    const rawStart = sideOn(index, kind, startDate, side);
    const rawEnd = sideOn(index, kind, endDate, side);
    if (startWeightKg === null || endWeightKg === null || rawStart === null || rawEnd === null) continue;

    // Fat-corrected only when the skinfold was taken on both dates; mixing would compare unlike sizes.
    let startCm = rawStart;
    let endCm = rawEnd;
    let fatCorrection: FatCorrection = 'none';
    const correction = FAT_CORRECTIONS[kind];
    if (correction) {
      const startFold = sizeOn(index, correction.skinfold, startDate);
      const endFold = sizeOn(index, correction.skinfold, endDate);
      const correctedStart = startFold === null ? null : correction.correct(rawStart, startFold);
      const correctedEnd = endFold === null ? null : correction.correct(rawEnd, endFold);
      if (correctedStart !== null && correctedEnd !== null) {
        startCm = correctedStart;
        endCm = correctedEnd;
        fatCorrection = correction.correction;
      }
    }

    const changePercent = ((endCm - startCm) / startCm) * 100;
    const bodyWeightHeldOrRose = endWeightKg >= startWeightKg;
    comparisons.push({
      kind,
      side,
      startDate,
      endDate,
      startCm,
      endCm,
      changePercent,
      thresholdPercent: settings.thresholdPercent,
      windowMonths: settings.windowMonths,
      fatCorrection,
      startWeightKg,
      endWeightKg,
      bodyWeightHeldOrRose,
      flagged: bodyWeightHeldOrRose && changePercent < settings.thresholdPercent,
      focusAreas: physiqueFocusAreas(kind),
      reference: `Grows at least ${settings.thresholdPercent}% over ${settings.windowMonths} months while body weight holds or rises`,
      source: `${tapeErrorSource(settings.thresholdPercent, DEFAULT_PHYSIQUE_SETTINGS.change.thresholdPercent)} ${correctionSource(fatCorrection)}`,
    });
  }
  return result(comparisons, missing);
}

function correctionSource(fatCorrection: FatCorrection): string {
  if (fatCorrection === 'published') {
    return 'Fat-corrected: arm − π × triceps skinfold, Gurney and Jelliffe 1973, https://doi.org/10.1093/ajcn/26.9.912.';
  }
  if (fatCorrection === 'extension') {
    return 'Fat-corrected by an extension: mid-thigh − π × thigh skinfold applies the arm method of Gurney and Jelliffe 1973 to the thigh, where it is not validated.';
  }
  return 'Raw size: no skinfold corrects this area on both dates.';
}

// ---------------------------------------------------------------------------------------------
// Entry point

export interface PhysiqueInput {
  readings: readonly PhysiqueReading[];
  /** The body-fat formula setting; the frame check is unavailable with `female`. */
  formula: BodyFatFormula | null;
  settings?: PhysiqueSettings;
}

/** Runs the four checks over the lifter's measurements. */
export function analyzePhysique({ readings, formula, settings = DEFAULT_PHYSIQUE_SETTINGS }: PhysiqueInput): PhysiqueAnalysis {
  // Indexed once for all four checks.
  const index = indexReadings(readings);
  return {
    leftRight: leftRightOf(index, settings.leftRight),
    frame: frameOf(index, settings.frame, formula),
    ratio: ratioOf(index, settings.ratio),
    change: changeOf(index, settings.change),
  };
}

/** Every kind the checks read, so a caller can read just those (#2275). */
export const PHYSIQUE_SOURCE_KINDS: readonly string[] = [
  ...new Set([
    'weight',
    'height',
    'wrist',
    'ankle',
    ...LEFT_RIGHT_KINDS,
    ...FRAME_AREAS,
    ...PHYSIQUE_RATIO_IDS.flatMap((r) => [PHYSIQUE_RATIOS[r].numerator, PHYSIQUE_RATIOS[r].denominator]),
    ...CHANGE_KINDS,
    ...Object.values(FAT_CORRECTIONS).map((c) => c.skinfold),
  ]),
];

// ---------------------------------------------------------------------------------------------
// The all-areas table (#2275, proposal section 6)

/** The areas the table lists, head to foot. */
export const PHYSIQUE_TABLE_AREAS: readonly string[] = [
  'neck',
  'shoulders',
  'back_width',
  'chest',
  'natural_waist',
  'hips',
  'upper_arm',
  'flexed_upper_arm',
  'forearm',
  'thigh',
  'mid_thigh',
  'calf',
];

/** A size and the date it was recorded, cm. */
export interface DatedSize {
  date: string;
  cm: number;
}

export interface PhysiqueAreaRow {
  kind: string;
  focusAreas: FocusArea[];
  /** The newest size: the one value, or the mean of left and right, on the newest date. */
  newest: DatedSize | null;
  /** The newest left and right values, each from the newest date that side was recorded on. */
  left: DatedSize | null;
  right: DatedSize | null;
  /** The frame check's comparison for the area, when it made one. */
  frame: { date: string; referenceCm: number; sharePercent: number } | null;
  /** The ratio check's comparisons the area is part of. */
  ratios: { ratio: PhysiqueRatioId; date: string; value: number }[];
}

/** Every table area's newest figures, its frame reference and its ratios, each with its date. */
export function physiqueAreaTable(readings: readonly PhysiqueReading[], analysis: PhysiqueAnalysis): PhysiqueAreaRow[] {
  const index = indexReadings(readings);
  const newestSide = (kind: string, side: 'left' | 'right'): DatedSize | null => {
    for (const date of [...datesOf(index, kind)].reverse()) {
      const cm = sideOn(index, kind, date, side);
      if (cm !== null) return { date, cm };
    }
    return null;
  };
  return PHYSIQUE_TABLE_AREAS.map((kind) => {
    const last = sizesOf(index, kind).slice(-1)[0];
    const frame = analysis.frame.comparisons.find((c) => c.kind === kind);
    return {
      kind,
      focusAreas: [...physiqueFocusAreas(kind)],
      newest: last === undefined ? null : last,
      left: newestSide(kind, 'left'),
      right: newestSide(kind, 'right'),
      frame: frame === undefined ? null : { date: frame.date, referenceCm: frame.referenceCm, sharePercent: frame.sharePercent },
      ratios: analysis.ratio.comparisons
        .filter((c) => c.numeratorKind === kind || c.denominatorKind === kind)
        .map((c) => ({ ratio: c.ratio, date: c.date, value: c.value })),
    };
  });
}

// ---------------------------------------------------------------------------------------------
// Reading stored or sent settings (#2275)

class SettingsProblem extends Error {}

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** An object's fields, refusing a key no setting has; `{}` when it is left out. */
function sectionOf(value: unknown, name: string, keys: readonly string[]): Record<string, unknown> {
  if (value === undefined) return {};
  if (!isPlainObject(value)) throw new SettingsProblem(`${name} must be an object`);
  const stray = Object.keys(value).find((k) => !keys.includes(k));
  if (stray !== undefined) throw new SettingsProblem(`${name}.${stray} is not a setting`);
  return value;
}

function booleanOf(value: unknown, name: string, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') throw new SettingsProblem(`${name} must be true or false`);
  return value;
}

function numberOf(value: unknown, name: string, fallback: number, limits: { min: number; max: number }, whole = false): number {
  if (value === undefined) return fallback;
  const problem = `${name} must be ${whole ? 'a whole number' : 'a number'} from ${limits.min} to ${limits.max}`;
  if (typeof value !== 'number' || !Number.isFinite(value) || (whole && !Number.isInteger(value))) throw new SettingsProblem(problem);
  if (value < limits.min || value > limits.max) throw new SettingsProblem(problem);
  return value;
}

function bandOf(value: unknown, name: string): RatioBand | null {
  const fields = sectionOf(value, name, ['min', 'max']);
  const limits = PHYSIQUE_SETTINGS_LIMITS.ratioBand;
  const min = fields['min'] === undefined ? undefined : numberOf(fields['min'], `${name}.min`, 0, limits);
  const max = fields['max'] === undefined ? undefined : numberOf(fields['max'], `${name}.max`, 0, limits);
  if (min !== undefined && max !== undefined && min > max) throw new SettingsProblem(`${name}.min must not be above ${name}.max`);
  // A band with neither end is no band.
  if (min === undefined && max === undefined) return null;
  return { ...(min === undefined ? {} : { min }), ...(max === undefined ? {} : { max }) };
}

/**
 * Physique settings as stored or sent (#2275). A field left out takes its default; one of the wrong
 * type, outside `PHYSIQUE_SETTINGS_LIMITS`, or a key no setting has, is a problem, given in words.
 */
export function parsePhysiqueSettings(
  value: unknown,
): { settings: PhysiqueSettings; problem: null } | { settings: null; problem: string } {
  try {
    return { settings: readSettings(value), problem: null };
  } catch (err) {
    if (err instanceof SettingsProblem) return { settings: null, problem: err.message };
    throw err;
  }
}

/**
 * Stored Physique settings as the checks use them: the parsed settings, or every default when the
 * stored value is missing or no longer parses (a manual edit, or a setting since removed).
 */
export function storedPhysiqueSettings(value: unknown): PhysiqueSettings {
  return parsePhysiqueSettings(value ?? undefined).settings ?? readSettings(undefined);
}

/** The settings in `value`, each field left out taking its default; throws `SettingsProblem`. */
function readSettings(value: unknown): PhysiqueSettings {
  const d = DEFAULT_PHYSIQUE_SETTINGS;
  const limits = PHYSIQUE_SETTINGS_LIMITS;
  const root = sectionOf(value, 'settings', ['leftRight', 'frame', 'ratio', 'change']);
  const leftRight = sectionOf(root['leftRight'], 'leftRight', ['enabled', 'thresholdPercent']);
  const frame = sectionOf(root['frame'], 'frame', ['enabled', 'sharePercent', 'areas']);
  const areas = sectionOf(frame['areas'], 'frame.areas', FRAME_AREAS);
  const ratio = sectionOf(root['ratio'], 'ratio', ['enabled', 'bands']);
  const bands = sectionOf(ratio['bands'], 'ratio.bands', PHYSIQUE_RATIO_IDS);
  const change = sectionOf(root['change'], 'change', ['enabled', 'thresholdPercent', 'windowMonths']);
  const parsedAreas = { ...d.frame.areas };
  for (const a of FRAME_AREAS) parsedAreas[a] = booleanOf(areas[a], `frame.areas.${a}`, d.frame.areas[a]);
  const parsedBands: Partial<Record<PhysiqueRatioId, RatioBand>> = {};
  for (const id of PHYSIQUE_RATIO_IDS) {
    const band = bands[id] === undefined ? null : bandOf(bands[id], `ratio.bands.${id}`);
    if (band !== null) parsedBands[id] = band;
  }
  return {
    leftRight: {
      enabled: booleanOf(leftRight['enabled'], 'leftRight.enabled', d.leftRight.enabled),
      thresholdPercent: numberOf(
        leftRight['thresholdPercent'],
        'leftRight.thresholdPercent',
        d.leftRight.thresholdPercent,
        limits.leftRightThresholdPercent,
      ),
    },
    frame: {
      enabled: booleanOf(frame['enabled'], 'frame.enabled', d.frame.enabled),
      sharePercent: numberOf(frame['sharePercent'], 'frame.sharePercent', d.frame.sharePercent, limits.frameSharePercent),
      areas: parsedAreas,
    },
    ratio: { enabled: booleanOf(ratio['enabled'], 'ratio.enabled', d.ratio.enabled), bands: parsedBands },
    change: {
      enabled: booleanOf(change['enabled'], 'change.enabled', d.change.enabled),
      thresholdPercent: numberOf(
        change['thresholdPercent'],
        'change.thresholdPercent',
        d.change.thresholdPercent,
        limits.changeThresholdPercent,
      ),
      windowMonths: numberOf(change['windowMonths'], 'change.windowMonths', d.change.windowMonths, limits.changeWindowMonths, true),
    },
  };
}
