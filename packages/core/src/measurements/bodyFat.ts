// Body-fat methods (#2070, proposal docs/proposals/2026-12-10-body-fat-projection-by-method.md).
// The two methods the app calculates from tape measurements, and the typical reading error of each
// method, which the projection's body-fat range includes.

import type { BodyFatFormula, BodyFatMethod } from '@lifting-logbook/types';
import { BODY_FAT_METHODS } from '@lifting-logbook/types/values';
import { getMeasurementKind } from './catalog';

/**
 * The methods the app calculates on read, from tape measurements or, for Jackson-Pollock, the seven
 * skinfolds and age (#2275); their values are never stored.
 */
export const CALCULATED_BODY_FAT_METHODS: readonly BodyFatMethod[] = ['us_navy', 'relative_fat_mass', 'jackson_pollock_7'];

export function isCalculatedBodyFatMethod(method: BodyFatMethod): boolean {
  return CALCULATED_BODY_FAT_METHODS.includes(method);
}

const CM_PER_INCH = 2.54;

export interface UsNavyMeasurements {
  heightCm: number;
  neckCm: number;
  /** Men: the abdomen at the navel. Women: the waist at its narrowest. */
  waistCm: number;
  /** Women only: the hips at their fullest. */
  hipsCm?: number;
}

/**
 * The US Navy circumference equations, in the inch form the Department of Defense uses:
 *
 * - Male formula: 86.010 × log10(abdomen − neck) − 70.041 × log10(height) + 36.76
 * - Female formula: 163.205 × log10(waist + hips − neck) − 97.684 × log10(height) − 78.387
 *
 * Hodgdon J. A., Beckett M. B., "Prediction of percent body fat for U.S. Navy men from body
 * circumferences and height", NHRC report 84-11, 1984, https://apps.dtic.mil/sti/pdfs/ADA143890.pdf;
 * "... for U.S. Navy women ...", NHRC report 84-29, 1984, https://apps.dtic.mil/sti/pdfs/ADA146456.pdf;
 * in this form in Hodgdon J. A., Friedl K. E., "Development of the DoD body composition estimation
 * equations", NHRC technical document 99-2B, 1999, https://apps.dtic.mil/sti/pdfs/ADA370158.pdf.
 *
 * Returns null when the measurements can't be put through the equation: one that isn't a finite
 * number, a female formula without hips, or a neck at least as large as the waist (the logarithm
 * needs a positive argument).
 */
export function usNavyBodyFatPercent(formula: BodyFatFormula, m: UsNavyMeasurements): number | null {
  if (![m.heightCm, m.neckCm, m.waistCm, m.hipsCm ?? 0].every(Number.isFinite)) return null;
  const height = m.heightCm / CM_PER_INCH;
  const neck = m.neckCm / CM_PER_INCH;
  const waist = m.waistCm / CM_PER_INCH;
  if (height <= 0) return null;
  if (formula === 'male') {
    const span = waist - neck;
    if (span <= 0) return null;
    return 86.01 * Math.log10(span) - 70.041 * Math.log10(height) + 36.76;
  }
  if (m.hipsCm === undefined) return null;
  const span = waist + m.hipsCm / CM_PER_INCH - neck;
  if (span <= 0) return null;
  return 163.205 * Math.log10(span) - 97.684 * Math.log10(height) - 78.387;
}

/**
 * Each method's typical reading error, percentage points, as one standard deviation. Where possible
 * it is the total error (root mean squared error) against a five-compartment model in one study of
 * 170 adults: Tinsley G. M., "Five-component model validation of reference, laboratory and field
 * methods of body composition assessment", Br J Nutr 2021;125:1246–1259, Table 3,
 * https://www.cambridge.org/core/services/aop-cambridge-core/content/view/2653EB19A2CA66CD730B422FAA23DE64/S0007114520003578a.pdf.
 * Where a method had two rows there, the larger is used. Methods missing here have no figure we
 * could cite; they take the largest cited one (see `UNCITED_BODY_FAT_METHODS`).
 */
export const BODY_FAT_READING_ERROR_PERCENT: Readonly<Partial<Record<BodyFatMethod, number>>> = {
  /** Tinsley 2021, row "DoD" (the US Navy circumference equations), total error 5.4. */
  us_navy: 5.4,
  /**
   * Woolcott O. O., Bergman R. N., Sci Rep 2018, https://www.nature.com/articles/s41598-018-29362-1,
   * Table 2: against DXA, the middle half of women's errors spans
   * 4.9 points (men's 4.2). For normally spread errors that span is 1.349 standard deviations, so
   * 4.9 / 1.349 = 3.6. Measured against DXA, which has its own error, so it is if anything low.
   */
  relative_fat_mass: 3.6,
  /**
   * Jackson A. S., Pollock M. L., Ward A., "Generalized equations for predicting body density of
   * women", Med Sci Sports Exerc 1980, https://pubmed.ncbi.nlm.nih.gov/7402053/: standard error of
   * estimate 3.7 to 4.0 points on cross-validation against underwater weighing; the larger is used.
   */
  calipers: 4.0,
  /**
   * The same seven-site equations the app works out from the lifter's own skinfolds (#2275), so the
   * same cited figure as `calipers`: Jackson, Pollock and Ward 1980, 3.7 to 4.0 points, the larger used.
   */
  jackson_pollock_7: 4.0,
  /** Tinsley 2021, rows "DXAREG" 2.8 and "DXATISS" 3.6 (GE Lunar Prodigy). */
  dexa: 3.6,
  /** Tinsley 2021, rows "ADPBROZEK" 2.3 and "ADPSIRI" 2.6 (Bod Pod). */
  air_displacement: 2.6,
  /**
   * Root mean squared error 4.57 against DXA (Hologic) for one research-grade scanner, the Size
   * Stream SS20, in 158 adults: https://pmc.ncbi.nlm.nih.gov/articles/PMC7220828, Results and
   * Figure 2. Consumer scanners and phone apps may do worse.
   */
  body_scan_3d: 4.57,
};

/**
 * Methods with no figure we could cite, which take the largest cited one, so their range is never
 * narrower than a cited method's:
 * - `bioimpedance`: the readings are mostly from consumer scales. The cited lab-grade analyzers (2.4
 *   to 3.3 in Tinsley 2021) don't stand for them, and Frija-Masson et al. 2021
 *   (https://pmc.ncbi.nlm.nih.gov/articles/PMC8122302) report scale errors only in kg of fat mass.
 * - `underwater_weighing`: no current figure against a multi-compartment model was found.
 * - `visual_estimate`: no figure was found.
 * - `not_recorded`: the method is unknown.
 */
export const UNCITED_BODY_FAT_METHODS: readonly BodyFatMethod[] = [
  'bioimpedance',
  'underwater_weighing',
  'visual_estimate',
  'not_recorded',
];

const LARGEST_CITED_ERROR_PERCENT = Math.max(...Object.values(BODY_FAT_READING_ERROR_PERCENT));

/** The method's reading error, percentage points: its cited figure, else the largest cited one. */
export function bodyFatReadingErrorPercent(method: BodyFatMethod): number {
  return BODY_FAT_READING_ERROR_PERCENT[method] ?? LARGEST_CITED_ERROR_PERCENT;
}

export interface RelativeFatMassMeasurements {
  heightCm: number;
  waistCm: number;
}

/**
 * Relative Fat Mass: 64 − 20 × height / waist, plus 12 for the female formula. Woolcott O. O.,
 * Bergman R. N., "Relative fat mass (RFM) as a new estimator of whole-body fat percentage — a
 * cross-sectional study in American adult individuals", Sci Rep 2018,
 * https://www.nature.com/articles/s41598-018-29362-1. Height and waist in the same unit, so the
 * ratio has none. Returns null for a waist or height that isn't a positive, finite number.
 */
export function relativeFatMassPercent(formula: BodyFatFormula, m: RelativeFatMassMeasurements): number | null {
  if (!(m.waistCm > 0 && m.heightCm > 0 && Number.isFinite(m.waistCm) && Number.isFinite(m.heightCm))) return null;
  return 64 - (20 * m.heightCm) / m.waistCm + (formula === 'female' ? 12 : 0);
}

/**
 * The seven Jackson-Pollock skinfold sites, as catalog kind ids (#2272), in the order of Jackson and
 * Pollock 1978: chest, midaxillary, triceps, subscapular, abdomen, suprailiac and thigh.
 */
export const JACKSON_POLLOCK_7_SITES = [
  'skinfold_chest',
  'skinfold_midaxillary',
  'skinfold_triceps',
  'skinfold_subscapular',
  'skinfold_abdomen',
  'skinfold_suprailiac',
  'skinfold_thigh',
] as const;

export type JacksonPollock7Site = (typeof JACKSON_POLLOCK_7_SITES)[number];

/** The coefficients of {@link jacksonPollock7BodyDensity}'s equations; `sum` and `age` are subtracted. */
const JACKSON_POLLOCK_7_COEFFICIENTS: Readonly<Record<BodyFatFormula, { intercept: number; sum: number; sumSquared: number; age: number }>> = {
  // Jackson and Pollock 1978.
  male: { intercept: 1.112, sum: 0.00043499, sumSquared: 0.00000055, age: 0.00028826 },
  // Jackson, Pollock and Ward 1980.
  female: { intercept: 1.097, sum: 0.00046971, sumSquared: 0.00000056, age: 0.00012828 },
};

/**
 * Body density, g/cm³, from the sum of the seven skinfolds (mm) and age (years), with the quadratic
 * seven-site equations (#2274):
 *
 * - Male formula: 1.112 − 0.00043499 × S + 0.00000055 × S² − 0.00028826 × age. Jackson A. S.,
 *   Pollock M. L., "Generalized equations for predicting body density of men", Br J Nutr
 *   1978;40(3):497–504, https://doi.org/10.1079/BJN19780152.
 * - Female formula: 1.097 − 0.00046971 × S + 0.00000056 × S² − 0.00012828 × age. Jackson A. S.,
 *   Pollock M. L., Ward A., "Generalized equations for predicting body density of women", Med Sci
 *   Sports Exerc 1980;12(3):175–181, https://pubmed.ncbi.nlm.nih.gov/7402053/.
 *
 * Returns null for a sum or age that isn't a positive, finite number, and for a sum at or past the
 * quadratic's turning point (sum coefficient / (2 × squared coefficient): about 395.4 mm for men and
 * 419.4 mm for women), beyond which a larger sum would read as a higher density, so as less fat.
 */
export function jacksonPollock7BodyDensity(formula: BodyFatFormula, sumMm: number, ageYears: number): number | null {
  if (!(sumMm > 0 && ageYears > 0 && Number.isFinite(sumMm) && Number.isFinite(ageYears))) return null;
  const c = JACKSON_POLLOCK_7_COEFFICIENTS[formula];
  if (sumMm >= c.sum / (2 * c.sumSquared)) return null;
  return c.intercept - c.sum * sumMm + c.sumSquared * sumMm * sumMm - c.age * ageYears;
}

/**
 * Percent body fat from body density: 495 / density − 450. Siri W. E., "Body composition from fluid
 * spaces and density: analysis of methods", in Brozek J., Henschel A. (eds.), Techniques for
 * Measuring Body Composition, National Academy of Sciences, 1961, pp. 223–244. Returns null for a
 * density that isn't a positive, finite number, and for one above 495 / 450 = 1.1, which would give
 * a negative percentage.
 */
export function siriBodyFatPercent(density: number): number | null {
  if (!(density > 0 && Number.isFinite(density))) return null;
  if (density > 495 / 450) return null;
  // At exactly 495 / 450 floating point gives about -6e-14, so clamp that rounding to 0.
  return Math.max(0, 495 / density - 450);
}

/**
 * Jackson-Pollock seven-site body fat (#2274): the seven skinfolds (mm) summed, put through
 * {@link jacksonPollock7BodyDensity}, then {@link siriBodyFatPercent}. Returns null when a site is
 * missing or isn't a positive, finite number, the age isn't usable, or the result falls outside the
 * equations' meaningful range (a sum at or past the turning point, or a negative percentage).
 * {@link bodyFatReadings} serves it as the calculated method `jackson_pollock_7` (#2275).
 */
export function jacksonPollock7BodyFatPercent(
  formula: BodyFatFormula,
  skinfoldsMm: Readonly<Partial<Record<JacksonPollock7Site, number>>>,
  ageYears: number,
): number | null {
  let sum = 0;
  for (const site of JACKSON_POLLOCK_7_SITES) {
    const mm = skinfoldsMm[site];
    if (mm === undefined || !(mm > 0 && Number.isFinite(mm))) return null;
    sum += mm;
  }
  const density = jacksonPollock7BodyDensity(formula, sum, ageYears);
  return density === null ? null : siriBodyFatPercent(density);
}

/** A stored measurement as the readings below take it, dated `YYYY-MM-DD`. */
export interface BodyFatSourceValue {
  date: string;
  kind: string;
  side: string;
  value: number;
  unit: string;
  /** Body fat only; absent reads as `not_recorded`. */
  method?: BodyFatMethod;
}

/** One body-fat reading: recorded, or calculated from that date's tape measurements. */
export interface BodyFatReading {
  date: string;
  method: BodyFatMethod;
  percent: number;
  calculated: boolean;
}

function lengthCm(v: BodyFatSourceValue): number | null {
  if (v.unit === 'cm') return v.value;
  if (v.unit === 'in') return v.value * CM_PER_INCH;
  return null;
}

/** The kind whose values carry a method (#2071). */
export const BODY_FAT_KIND = 'body_fat';

/** The kinds {@link bodyFatReadings} reads: recorded body fat and the tape measurements and skinfolds it calculates from. */
export const BODY_FAT_SOURCE_KINDS: readonly string[] = [
  BODY_FAT_KIND,
  'height',
  'neck',
  'natural_waist',
  'hips',
  ...JACKSON_POLLOCK_7_SITES,
];

const BODY_FAT_BOUNDS = (() => {
  const kind = getMeasurementKind(BODY_FAT_KIND);
  if (!kind) throw new Error('the measurement catalog has no body_fat kind');
  return kind.bounds;
})();
const methodOrder = (m: BodyFatMethod) => BODY_FAT_METHODS.indexOf(m);

/**
 * Every body-fat reading, in date order: each recorded `body_fat` value, and, when a formula is set,
 * the two calculated methods on each date with a complete set of their tape measurements. Those are
 * the natural waist (and for US Navy the neck, and hips for its female formula) on that date, with
 * the newest height on or before it, or the earliest height when none is that old, since height
 * rarely changes. With a formula and the lifter's age, Jackson-Pollock seven-site on each date with
 * all seven skinfolds recorded in mm (#2275); the one age is used for every date. A calculated value
 * outside body fat's bounds is left out as a mismeasurement. On one date, recorded readings come
 * before calculated ones, then methods in list order.
 */
export function bodyFatReadings(
  values: readonly BodyFatSourceValue[],
  formula: BodyFatFormula | null,
  ageYears: number | null = null,
): BodyFatReading[] {
  const readings: BodyFatReading[] = values
    .filter((v) => v.kind === BODY_FAT_KIND)
    .map((v) => ({ date: v.date, method: v.method ?? 'not_recorded', percent: v.value, calculated: false }));

  if (formula !== null) {
    const heights = values
      .filter((v) => v.kind === 'height' && v.side === 'none')
      .flatMap((v) => {
        const cm = lengthCm(v);
        return cm === null ? [] : [{ date: v.date, cm }];
      })
      .sort((a, b) => a.date.localeCompare(b.date));
    const byDate = new Map<string, Map<string, number>>();
    for (const v of values) {
      if (v.side !== 'none' || !['neck', 'natural_waist', 'hips'].includes(v.kind)) continue;
      const cm = lengthCm(v);
      if (cm === null) continue;
      const day = byDate.get(v.date) ?? new Map<string, number>();
      day.set(v.kind, cm);
      byDate.set(v.date, day);
    }
    // Dates in order, so the newest height on or before each one is found by walking the heights once.
    let newest = -1;
    for (const [date, day] of [...byDate].sort(([a], [b]) => a.localeCompare(b))) {
      while (newest + 1 < heights.length && (heights[newest + 1]?.date ?? '') <= date) newest++;
      const waistCm = day.get('natural_waist');
      const heightCm = (heights[newest] ?? heights[0])?.cm;
      if (waistCm === undefined || heightCm === undefined) continue;
      const neckCm = day.get('neck');
      const hipsCm = day.get('hips');
      const calculated: [BodyFatMethod, number | null][] = [
        [
          'us_navy',
          neckCm === undefined
            ? null
            : usNavyBodyFatPercent(formula, { heightCm, neckCm, waistCm, ...(hipsCm === undefined ? {} : { hipsCm }) }),
        ],
        ['relative_fat_mass', relativeFatMassPercent(formula, { heightCm, waistCm })],
      ];
      for (const [method, percent] of calculated) {
        if (percent === null || percent < BODY_FAT_BOUNDS.min || percent > BODY_FAT_BOUNDS.max) continue;
        readings.push({ date, method, percent, calculated: true });
      }
    }

    if (ageYears !== null) {
      const skinfolds = new Map<string, Partial<Record<JacksonPollock7Site, number>>>();
      for (const v of values) {
        const site = JACKSON_POLLOCK_7_SITES.find((s) => s === v.kind);
        if (site === undefined || v.side !== 'none' || v.unit !== 'mm') continue;
        skinfolds.set(v.date, { ...skinfolds.get(v.date), [site]: v.value });
      }
      for (const [date, sites] of skinfolds) {
        const percent = jacksonPollock7BodyFatPercent(formula, sites, ageYears);
        if (percent === null || percent < BODY_FAT_BOUNDS.min || percent > BODY_FAT_BOUNDS.max) continue;
        readings.push({ date, method: 'jackson_pollock_7', percent, calculated: true });
      }
    }
  }

  return readings.sort(
    (a, b) =>
      a.date.localeCompare(b.date) || Number(a.calculated) - Number(b.calculated) || methodOrder(a.method) - methodOrder(b.method),
  );
}

/** One method's readings, as History and the projection show them; methods are never mixed. */
export interface BodyFatHistory {
  /** Every method with a reading, the one with the newest reading first. */
  methods: BodyFatMethod[];
  /** `requested` when given, else the newest reading's method; null with no readings at all. */
  method: BodyFatMethod | null;
  /** That method's readings, in date order. */
  readings: BodyFatReading[];
}

/** Picks one method's readings from {@link bodyFatReadings}' date-ordered list. */
export function bodyFatHistory(readings: readonly BodyFatReading[], requested?: BodyFatMethod): BodyFatHistory {
  const methods: BodyFatMethod[] = [];
  // Newest date first; the sort is stable, so within a date the listed order (recorded first) holds.
  const newestFirst = [...readings].sort((a, b) => b.date.localeCompare(a.date));
  for (const r of newestFirst) if (!methods.includes(r.method)) methods.push(r.method);
  const method = requested ?? methods[0] ?? null;
  return { methods, method, readings: readings.filter((r) => r.method === method) };
}
