// Physique analysis (#2274, proposal docs/proposals/2026-12-13-physique-explorer.md sections 2 to 4).
// Four checks over the lifter's measurements: left versus right, size against frame, ratios between
// areas and change over time. Each returns the comparisons it made, the ones that flag (its
// findings) with the numbers, reference text and source behind them, and the measurements it is
// missing. Pure functions: missing or unusable data gives no finding, never an exception.
//
// The references are conventions about proportion, not health norms.

import type { BodyFatFormula, FocusArea } from '@lifting-logbook/types';
import type { MeasurementSide } from './catalog';

const CM_PER_INCH = 2.54;
const KG_PER_LB = 0.45359237;
const MM_PER_CM = 10;

const PROPOSAL = 'docs/proposals/2026-12-13-physique-explorer.md';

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

/** kind → date → side → base value. A later duplicate of one date, kind and side replaces the earlier. */
type ReadingIndex = Map<string, Map<string, Map<MeasurementSide, number>>>;

function indexReadings(readings: readonly PhysiqueReading[]): ReadingIndex {
  const index: ReadingIndex = new Map();
  for (const r of readings) {
    const v = baseValue(r);
    if (v === null) continue;
    const byDate = index.get(r.kind) ?? new Map<string, Map<MeasurementSide, number>>();
    const sides = byDate.get(r.date) ?? new Map<MeasurementSide, number>();
    sides.set(r.side, v);
    byDate.set(r.date, sides);
    index.set(r.kind, byDate);
  }
  return index;
}

/** The dates a kind was recorded on, oldest first. */
function datesOf(index: ReadingIndex, kind: string): string[] {
  return [...(index.get(kind)?.keys() ?? [])].sort();
}

/**
 * A kind's size on one date: the mean of the values recorded that date. A limb holds either one
 * `none` value or a `left` and a `right` on a date, so this is the one value or the mean of the two
 * sides.
 */
function sizeOn(index: ReadingIndex, kind: string, date: string): number | null {
  const sides = index.get(kind)?.get(date);
  if (!sides || sides.size === 0) return null;
  let sum = 0;
  for (const v of sides.values()) sum += v;
  return sum / sides.size;
}

function sideOn(index: ReadingIndex, kind: string, date: string, side: MeasurementSide): number | null {
  return index.get(kind)?.get(date)?.get(side) ?? null;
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
 * The focus areas a physique finding can offer. Quads, Hamstrings and Forearms join `FOCUS_AREAS`
 * in their own pull request (#2273); until then they are added here so the mapping is complete.
 */
export type PhysiqueFocusArea = FocusArea | 'Forearms' | 'Quads' | 'Hamstrings';

/**
 * Each measured area's focus areas, exactly as the proposal's section 4 table. Natural waist has
 * none: a waist finding is shown for information and offers no focus block.
 */
export const PHYSIQUE_FOCUS_AREAS: Readonly<Record<string, readonly PhysiqueFocusArea[]>> = {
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
export function physiqueFocusAreas(kind: string): readonly PhysiqueFocusArea[] {
  return PHYSIQUE_FOCUS_AREAS[kind] ?? [];
}

// ---------------------------------------------------------------------------------------------
// Fat corrections (proposal section 2)

/**
 * Corrected arm muscle circumference, cm: arm circumference − π × triceps skinfold. The geometric
 * step of the corrected-arm-muscle-area method of Heymsfield S. B., McManus C., Smith J., Stevens V.,
 * Nixon D. W., "Anthropometric measurement of muscle mass: revised equations for calculating
 * bone-free arm muscle area", Am J Clin Nutr 1982;36(4):680–690, https://doi.org/10.1093/ajcn/36.4.680.
 * The skinfold is in mm, so it is divided by 10. Returns null for a value that isn't a positive,
 * finite number, or a skinfold so large the result isn't positive.
 */
export function correctedArmMuscleCircumferenceCm(armCm: number, tricepsSkinfoldMm: number): number | null {
  return correctedMuscleCircumference(armCm, tricepsSkinfoldMm);
}

/**
 * Corrected mid-thigh muscle circumference, cm: mid-thigh circumference − π × thigh skinfold. An
 * EXTENSION of Heymsfield et al. 1982, which covers the arm only; the correction is not validated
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

/** The skinfold that corrects each area, and whether the correction is the published one. */
const FAT_CORRECTIONS: Readonly<Record<string, { skinfold: string; correction: Exclude<FatCorrection, 'none'> }>> = {
  upper_arm: { skinfold: 'skinfold_triceps', correction: 'published' },
  mid_thigh: { skinfold: 'skinfold_thigh', correction: 'extension' },
};

// ---------------------------------------------------------------------------------------------
// Frame references (proposal section 3, check 2)

/** The source the frame references come from, and why every area's frame check defaults off. */
export const FRAME_REFERENCE_SOURCE =
  "Butt C., Your Muscular Potential, http://www.weightrainer.net/potential.html (the author's own site). " +
  'The coefficients are the widely reproduced ones; they could not be checked against the page, which ' +
  'would not load, so every area is off by default.';

/** Why the frame check is unavailable with the female formula (owner decision on #2274). */
export const FRAME_FEMALE_UNAVAILABLE_REASON =
  "The frame reference was derived from men's measurements, so it is not used with the female body-fat formula.";

export type FrameArea = 'chest' | 'flexed_upper_arm' | 'forearm' | 'neck' | 'thigh' | 'calf';

export const FRAME_AREAS: readonly FrameArea[] = ['chest', 'flexed_upper_arm', 'forearm', 'neck', 'thigh', 'calf'];

/** Frame size in inches: height, wrist and ankle. */
interface FrameInches {
  height: number;
  wrist: number;
  ankle: number;
}

interface FrameFormula {
  /** The frame measurements the formula reads. */
  needs: readonly ('height' | 'wrist' | 'ankle')[];
  /** The reference size, inches, from frame sizes in inches. */
  inches: (f: FrameInches) => number;
}

/**
 * Casey Butt's maximum-muscular-potential circumference formulas, in inches. Every coefficient's
 * source: Butt C., Your Muscular Potential, http://www.weightrainer.net/potential.html, as widely
 * reproduced; UNVERIFIED against that page, which could not be loaded (owner decision on #2274).
 * The page's formula for each measured area is matched to the catalog kind taken the same way.
 */
export const FRAME_FORMULAS: Readonly<Record<FrameArea, FrameFormula>> = {
  // chest = 1.6817 × wrist + 1.3759 × ankle + 0.3314 × height (Butt; unverified)
  chest: { needs: ['wrist', 'ankle', 'height'], inches: (f) => 1.6817 * f.wrist + 1.3759 * f.ankle + 0.3314 * f.height },
  // flexed upper arm = 1.2033 × wrist + 0.1236 × height (Butt; unverified)
  flexed_upper_arm: { needs: ['wrist', 'height'], inches: (f) => 1.2033 * f.wrist + 0.1236 * f.height },
  // forearm = 0.950 × wrist + 0.1041 × height (Butt; unverified)
  forearm: { needs: ['wrist', 'height'], inches: (f) => 0.95 * f.wrist + 0.1041 * f.height },
  // neck = 1.1424 × wrist + 0.1236 × height (Butt; unverified)
  neck: { needs: ['wrist', 'height'], inches: (f) => 1.1424 * f.wrist + 0.1236 * f.height },
  // thigh = 1.3868 × ankle + 0.1782 × height (Butt; unverified)
  thigh: { needs: ['ankle', 'height'], inches: (f) => 1.3868 * f.ankle + 0.1782 * f.height },
  // calf = 0.9298 × ankle + 0.1278 × height (Butt; unverified)
  calf: { needs: ['ankle', 'height'], inches: (f) => 0.9298 * f.ankle + 0.1278 * f.height },
};

/** An area's frame reference size, cm, from height, wrist and ankle in cm; null when one it needs is missing. */
export function frameReferenceCm(
  area: FrameArea,
  frameCm: { heightCm?: number; wristCm?: number; ankleCm?: number },
): number | null {
  const formula = FRAME_FORMULAS[area];
  const cm = { height: frameCm.heightCm, wrist: frameCm.wristCm, ankle: frameCm.ankleCm };
  for (const need of formula.needs) {
    const v = cm[need];
    if (v === undefined || !(v > 0 && Number.isFinite(v))) return null;
  }
  const inches: FrameInches = {
    height: (cm.height ?? 0) / CM_PER_INCH,
    wrist: (cm.wrist ?? 0) / CM_PER_INCH,
    ankle: (cm.ankle ?? 0) / CM_PER_INCH,
  };
  return formula.inches(inches) * CM_PER_INCH;
}

// ---------------------------------------------------------------------------------------------
// Ratios (proposal section 3, check 3)

export type PhysiqueRatioId = 'shoulders_to_waist' | 'chest_to_waist' | 'upper_arm_to_calf' | 'mid_thigh_to_calf';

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
export interface RatioBand {
  min?: number;
  max?: number;
}

// ---------------------------------------------------------------------------------------------
// Settings

export interface PhysiqueSettings {
  leftRight: { enabled: boolean; thresholdPercent: number };
  frame: { enabled: boolean; sharePercent: number; areas: Readonly<Record<FrameArea, boolean>> };
  ratio: { enabled: boolean; bands: Readonly<Partial<Record<PhysiqueRatioId, RatioBand>>> };
  change: { enabled: boolean; thresholdPercent: number; windowMonths: number };
}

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
    // Every area off: the coefficients are unverified (owner decision on #2274, Open Question 1).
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

/** Why a measurement is listed as missing. */
export type MissingReason =
  /** Never recorded. */
  | 'not_recorded'
  /** Recorded, but never on the same date as the other measurement the comparison needs. */
  | 'not_on_one_date'
  /** No reading on or before the start of the change window. */
  | 'no_reading_at_window_start';

export interface MissingMeasurement {
  kind: string;
  side: MeasurementSide;
  reason: MissingReason;
}

interface ComparisonBase {
  /** Whether the comparison falls outside its reference: a finding. */
  flagged: boolean;
  focusAreas: readonly PhysiqueFocusArea[];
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
  /** Always true: the coefficients are not verified against their source. */
  unverified: true;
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

export interface CheckResult<C> {
  /** `off` by setting; `unavailable` for a reason the lifter can't set (the frame check's female case). */
  status: 'on' | 'off' | 'unavailable';
  unavailableReason: string | null;
  /** Every comparison the check could make. */
  comparisons: C[];
  /** The comparisons that flag. */
  findings: C[];
  missing: MissingMeasurement[];
}

export interface PhysiqueAnalysis {
  leftRight: CheckResult<LeftRightComparison>;
  frame: CheckResult<FrameComparison>;
  ratio: CheckResult<RatioComparison>;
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

function off<C>(status: 'off' | 'unavailable' = 'off', unavailableReason: string | null = null): CheckResult<C> {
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

const TAPE_ERROR_SOURCE = `A tape measurement repeats to within about 1 to 2%; the default clears that (${PROPOSAL}, section 3).`;

// ---------------------------------------------------------------------------------------------
// Check 1: left versus right

/** The limb circumferences recorded left and right. */
export const LEFT_RIGHT_KINDS: readonly string[] = ['upper_arm', 'flexed_upper_arm', 'forearm', 'thigh', 'mid_thigh', 'calf'];

export function leftRightCheck(readings: readonly PhysiqueReading[], settings: PhysiqueSettings['leftRight']): CheckResult<LeftRightComparison> {
  if (!settings.enabled) return off();
  const index = indexReadings(readings);
  const comparisons: LeftRightComparison[] = [];
  const missing: MissingMeasurement[] = [];
  for (const kind of LEFT_RIGHT_KINDS) {
    const dates = datesOf(index, kind);
    const both = dates.filter((d) => sideOn(index, kind, d, 'left') !== null && sideOn(index, kind, d, 'right') !== null);
    const date = both.slice(-1)[0];
    if (date === undefined) {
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
    const leftCm = sideOn(index, kind, date, 'left') ?? 0;
    const rightCm = sideOn(index, kind, date, 'right') ?? 0;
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
      source: TAPE_ERROR_SOURCE,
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
  if (!settings.enabled) return off();
  if (formula === 'female') return off('unavailable', FRAME_FEMALE_UNAVAILABLE_REASON);
  if (!FRAME_AREAS.some((a) => settings.areas[a])) return off();
  const index = indexReadings(readings);
  // Frame sizes hardly change, so the newest of each is used whatever its date.
  const heightCm = newestSize(index, 'height');
  const wristCm = newestSize(index, 'wrist');
  const ankleCm = newestSize(index, 'ankle');
  const frame = { height: heightCm, wrist: wristCm, ankle: ankleCm };
  const comparisons: FrameComparison[] = [];
  const missing: MissingMeasurement[] = [];
  for (const area of FRAME_AREAS) {
    if (!settings.areas[area]) continue;
    for (const need of FRAME_FORMULAS[area].needs) {
      if (frame[need] === null) missing.push({ kind: need, side: 'none', reason: 'not_recorded' });
    }
    const date = datesOf(index, area).slice(-1)[0];
    if (date === undefined) {
      missing.push({ kind: area, side: 'none', reason: 'not_recorded' });
      continue;
    }
    const referenceCm = frameReferenceCm(area, {
      ...(heightCm === null ? {} : { heightCm }),
      ...(wristCm === null ? {} : { wristCm }),
      ...(ankleCm === null ? {} : { ankleCm }),
    });
    const measuredCm = sizeOn(index, area, date);
    if (referenceCm === null || measuredCm === null) continue;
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
      unverified: true,
      flagged: sharePercent < settings.sharePercent,
      focusAreas: physiqueFocusAreas(area),
      reference: `At least ${settings.sharePercent}% of the frame-scaled size of ${referenceCm.toFixed(1)} cm`,
      source: FRAME_REFERENCE_SOURCE,
    });
  }
  return result(comparisons, missing);
}

// ---------------------------------------------------------------------------------------------
// Check 3: ratios between areas

export function ratioCheck(readings: readonly PhysiqueReading[], settings: PhysiqueSettings['ratio']): CheckResult<RatioComparison> {
  if (!settings.enabled) return off();
  const index = indexReadings(readings);
  const comparisons: RatioComparison[] = [];
  const missing: MissingMeasurement[] = [];
  for (const ratio of PHYSIQUE_RATIO_IDS) {
    const { numerator, denominator, label } = PHYSIQUE_RATIOS[ratio];
    const numeratorDates = datesOf(index, numerator);
    const denominatorDates = new Set(datesOf(index, denominator));
    const date = numeratorDates.filter((d) => denominatorDates.has(d)).slice(-1)[0];
    if (date === undefined) {
      if (numeratorDates.length === 0) missing.push({ kind: numerator, side: 'none', reason: 'not_recorded' });
      if (denominatorDates.size === 0) missing.push({ kind: denominator, side: 'none', reason: 'not_recorded' });
      if (numeratorDates.length > 0 && denominatorDates.size > 0) {
        missing.push({ kind: numerator, side: 'none', reason: 'not_on_one_date' }, { kind: denominator, side: 'none', reason: 'not_on_one_date' });
      }
      continue;
    }
    const numeratorCm = sizeOn(index, numerator, date);
    const denominatorCm = sizeOn(index, denominator, date);
    if (numeratorCm === null || denominatorCm === null) continue;
    const value = numeratorCm / denominatorCm;
    const band = settings.bands[ratio] ?? null;
    const outside = band === null ? null : band.min !== undefined && value < band.min ? 'below' : band.max !== undefined && value > band.max ? 'above' : null;
    comparisons.push({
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
    });
  }
  return result(comparisons, missing);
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

const SIDES: readonly MeasurementSide[] = ['none', 'left', 'right'];

export function changeCheck(readings: readonly PhysiqueReading[], settings: PhysiqueSettings['change']): CheckResult<ChangeComparison> {
  if (!settings.enabled) return off();
  const index = indexReadings(readings);
  const comparisons: ChangeComparison[] = [];
  const missing: MissingMeasurement[] = [];
  for (const kind of CHANGE_KINDS) {
    const dates = datesOf(index, kind);
    if (dates.length === 0) {
      missing.push({ kind, side: 'none', reason: 'not_recorded' });
      continue;
    }
    for (const side of SIDES) {
      const sideDates = dates.filter((d) => sideOn(index, kind, d, side) !== null);
      const endDate = sideDates.slice(-1)[0];
      if (endDate === undefined) continue;
      const windowStart = monthsBefore(endDate, settings.windowMonths);
      const startDate = sideDates.filter((d) => d <= windowStart).slice(-1)[0];
      if (startDate === undefined) {
        missing.push({ kind, side, reason: 'no_reading_at_window_start' });
        continue;
      }
      const startWeightDate = newestDateOnOrBefore(index, 'weight', startDate);
      const endWeightDate = newestDateOnOrBefore(index, 'weight', endDate);
      if (startWeightDate === null || endWeightDate === null) {
        missing.push({ kind: 'weight', side: 'none', reason: startWeightDate === null && datesOf(index, 'weight').length > 0 ? 'no_reading_at_window_start' : 'not_recorded' });
        continue;
      }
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
        const correctedStart = startFold === null ? null : correctedMuscleCircumference(rawStart, startFold);
        const correctedEnd = endFold === null ? null : correctedMuscleCircumference(rawEnd, endFold);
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
        source: `${TAPE_ERROR_SOURCE} ${correctionSource(fatCorrection)}`,
      });
    }
  }
  return result(comparisons, missing);
}

function correctionSource(fatCorrection: FatCorrection): string {
  if (fatCorrection === 'published') {
    return 'Fat-corrected: arm − π × triceps skinfold, Heymsfield et al. 1982, https://doi.org/10.1093/ajcn/36.4.680.';
  }
  if (fatCorrection === 'extension') {
    return 'Fat-corrected by an extension: mid-thigh − π × thigh skinfold applies the arm method of Heymsfield et al. 1982 to the thigh, where it is not validated.';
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
  return {
    leftRight: leftRightCheck(readings, settings.leftRight),
    frame: frameCheck(readings, settings.frame, formula),
    ratio: ratioCheck(readings, settings.ratio),
    change: changeCheck(readings, settings.change),
  };
}
