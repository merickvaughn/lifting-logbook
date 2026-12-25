import type { BodyFatFormula, BodyMeasurementSide } from './api';
import type { WeightUnit } from './domain';
import type { FocusArea } from './focus';

/**
 * The physique explorer (#2275, proposal docs/proposals/2026-12-13-physique-explorer.md): the
 * lifter's Physique settings and age, and `GET /physique`, which runs core's `analyzePhysique` over
 * the lifter's measurements. Lengths are in cm whatever unit they were entered in.
 */

/** The areas the frame check can compare with a frame-scaled reference. */
export const PHYSIQUE_FRAME_AREAS = ['chest', 'flexed_upper_arm', 'forearm', 'neck', 'thigh', 'calf'] as const;
export type PhysiqueFrameArea = (typeof PHYSIQUE_FRAME_AREAS)[number];

/** The ratios between areas the ratio check reports. */
export const PHYSIQUE_RATIO_IDS = ['shoulders_to_waist', 'chest_to_waist', 'upper_arm_to_calf', 'mid_thigh_to_calf'] as const;
export type PhysiqueRatioId = (typeof PHYSIQUE_RATIO_IDS)[number];

/** The four checks, in the order the page lists them. */
export const PHYSIQUE_CHECK_IDS = ['leftRight', 'frame', 'ratio', 'change'] as const;
export type PhysiqueCheckId = (typeof PHYSIQUE_CHECK_IDS)[number];

/**
 * What each Physique setting may be set to. The ends are wide enough for any lifter's choice and
 * narrow enough to refuse a typo: a left/right threshold under 0.5% is inside tape error, a frame
 * share past 100% asks for more than the reference, and a change window past two years compares
 * readings too far apart to say anything about the current block.
 */
export const PHYSIQUE_SETTINGS_LIMITS = {
  leftRightThresholdPercent: { min: 0.5, max: 50 },
  frameSharePercent: { min: 50, max: 100 },
  ratioBand: { min: 0.1, max: 10 },
  changeThresholdPercent: { min: 0, max: 50 },
  changeWindowMonths: { min: 1, max: 24 },
} as const;

/**
 * The age a lifter may enter, in whole years. The Jackson-Pollock equations were fitted on adults,
 * so they read less well at the ends; the limits refuse a typo, not an unusual lifter.
 */
export const AGE_LIMITS = { MIN_YEARS: 13, MAX_YEARS: 100 } as const;

/** A lifter-set band for a ratio; either end may be left open. */
export interface PhysiqueRatioBand {
  min?: number;
  max?: number;
}

/** The Physique settings: each check's switch and thresholds. */
export interface PhysiqueSettings {
  leftRight: { enabled: boolean; thresholdPercent: number };
  frame: { enabled: boolean; sharePercent: number; areas: Record<PhysiqueFrameArea, boolean> };
  ratio: { enabled: boolean; bands: Partial<Record<PhysiqueRatioId, PhysiqueRatioBand>> };
  change: { enabled: boolean; thresholdPercent: number; windowMonths: number };
}

/**
 * The lifter's maintenance body-weight range (#2874, proposal
 * docs/proposals/2026-12-23-maintenance-weight-range.md): a bottom below a top, both inside the
 * weigh-in bounds, stored as entered in `unit`.
 */
export interface MaintenanceRange {
  bottom: number;
  top: number;
  unit: WeightUnit;
}

/** `GET` and `PATCH /users/me/settings/physique`. */
export interface PhysiqueSettingsResponse {
  /** Whole years, as the lifter entered it; null until entered. */
  age: number | null;
  /** The day (YYYY-MM-DD) the age was entered, so the page can ask again a year later; null with no age. */
  ageSetOn: string | null;
  /** The lifter's settings, defaults filling anything never set. Never null. */
  settings: PhysiqueSettings;
  /** The maintenance body-weight range as entered (#2874); null until set. */
  maintenanceRange: MaintenanceRange | null;
}

/**
 * `PATCH /users/me/settings/physique?today=YYYY-MM-DD`. `undefined` leaves a field unchanged.
 * `age: null` clears the age; an age stores `today` as the day it was set, so `today` is required
 * with one. `settings` replaces the whole of them, a field left out taking its default; `null`
 * puts every default back. `maintenanceRange` replaces the range whole, and `null` clears it.
 */
export interface UpdatePhysiqueSettingsRequest {
  age?: number | null;
  settings?: Partial<PhysiqueSettings> | null;
  maintenanceRange?: MaintenanceRange | null;
}

/** Why a measurement, or for a setting the setting named in `kind`, is listed as missing. */
export type PhysiqueMissingReason =
  | 'not_recorded'
  | 'not_on_one_date'
  | 'no_reading_at_window_start'
  | 'no_reading_near_window_end'
  | 'no_area_chosen'
  | 'window_not_positive_whole_months';

/** The settings a missing entry names in `kind`, in place of a measurement, when its reason is about a setting. */
export const PHYSIQUE_SETTING_KINDS = ['areas', 'windowMonths'] as const;
export type PhysiqueSettingKind = (typeof PHYSIQUE_SETTING_KINDS)[number];

export interface PhysiqueMissingResponse {
  /** A measurement kind, or a setting (one of `PHYSIQUE_SETTING_KINDS`) when the reason is about a setting. */
  kind: string;
  side: BodyMeasurementSide;
  reason: PhysiqueMissingReason;
}

/** An active or queued focus block on one area. */
export interface PhysiqueFocusBlockRef {
  id: string;
  status: 'active' | 'queued';
  /** First and last day of the block (YYYY-MM-DD). */
  rangeStart: string;
  rangeEnd: string;
}

/** A focus area a finding offers, with the area's active or queued block if it has one. */
export interface PhysiqueFocusOffer {
  area: FocusArea;
  /** The area's active block, else its soonest queued one; null when it has neither. */
  block: PhysiqueFocusBlockRef | null;
}

interface PhysiqueFindingBase {
  /** The focus areas the finding offers; none for the waist. */
  focus: PhysiqueFocusOffer[];
  /** The reference, in words. Holds no size: `referenceCm` carries a frame finding's, for the page to show in the lifter's unit. */
  reference: string;
  source: string;
}

export interface PhysiqueLeftRightFinding extends PhysiqueFindingBase {
  kind: string;
  date: string;
  leftCm: number;
  rightCm: number;
  smallerSide: 'left' | 'right' | null;
  /** The gap as a percentage of the larger side. */
  differencePercent: number;
  thresholdPercent: number;
}

export interface PhysiqueFrameFinding extends PhysiqueFindingBase {
  kind: PhysiqueFrameArea;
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

export interface PhysiqueRatioFinding extends PhysiqueFindingBase {
  ratio: PhysiqueRatioId;
  date: string;
  numeratorKind: string;
  denominatorKind: string;
  numeratorCm: number;
  denominatorCm: number;
  value: number;
  /** A finding is outside the lifter's band, so the band is always set. */
  band: PhysiqueRatioBand;
  outside: 'below' | 'above';
  /** The band end the ratio falls outside: `band.min` below it, `band.max` above it. */
  bandEnd: number;
}

export interface PhysiqueChangeFinding extends PhysiqueFindingBase {
  kind: string;
  side: BodyMeasurementSide;
  startDate: string;
  endDate: string;
  startCm: number;
  endCm: number;
  changePercent: number;
  thresholdPercent: number;
  windowMonths: number;
  /** `published`: Gurney and Jelliffe's arm correction. `extension`: the same applied to the thigh, unvalidated. */
  fatCorrection: 'none' | 'published' | 'extension';
  startWeightKg: number;
  endWeightKg: number;
  bodyWeightHeldOrRose: boolean;
}

/** One check's result: its findings (the comparisons that flag) and what it is missing. */
export interface PhysiqueCheckResponse<F> {
  /** `off` by setting; `unavailable` for a reason the lifter can't set (the frame check with the female formula). */
  status: 'on' | 'off' | 'unavailable';
  unavailableReason: string | null;
  findings: F[];
  missing: PhysiqueMissingResponse[];
}

/** A figure and the date it came from. */
export interface PhysiqueDatedFigure {
  date: string;
  cm: number;
}

/** One row of the all-areas table. */
export interface PhysiqueAreaResponse {
  kind: string;
  focusAreas: FocusArea[];
  /** The newest size: the one value, or the mean of left and right, on the newest date. */
  newest: PhysiqueDatedFigure | null;
  /** The newest left and right values, for a limb recorded by side. */
  left: PhysiqueDatedFigure | null;
  right: PhysiqueDatedFigure | null;
  /** The frame reference, when the frame check compared this area. */
  frame: { date: string; referenceCm: number; sharePercent: number } | null;
  /** The ratios this area is part of, as the ratio check computed them. */
  ratios: { ratio: PhysiqueRatioId; date: string; value: number }[];
}

/** `GET /physique?today=YYYY-MM-DD`. */
export interface PhysiqueResponse {
  /** The body-fat formula setting; the frame check is unavailable with `female`. */
  formula: BodyFatFormula | null;
  /** The settings the checks ran with. */
  settings: PhysiqueSettings;
  checks: {
    leftRight: PhysiqueCheckResponse<PhysiqueLeftRightFinding>;
    frame: PhysiqueCheckResponse<PhysiqueFrameFinding>;
    ratio: PhysiqueCheckResponse<PhysiqueRatioFinding>;
    change: PhysiqueCheckResponse<PhysiqueChangeFinding>;
  };
  /** Every area's newest figures. */
  areas: PhysiqueAreaResponse[];
}
