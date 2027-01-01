import {
  displayWeight,
  findMaintenanceRangeProblem,
  maintenanceRangeLimits,
  PHYSIQUE_RATIOS,
} from '@lifting-logbook/core';
import type {
  MaintenanceRange,
  PhysiqueRatioBand,
  PhysiqueRatioId,
  PhysiqueSettings,
  PhysiqueSettingsResponse,
  UpdatePhysiqueSettingsRequest,
  WeightUnit,
} from '@lifting-logbook/types';
import { AGE_LIMITS, PHYSIQUE_RATIO_IDS, PHYSIQUE_SETTINGS_LIMITS } from '@lifting-logbook/types/values';

/**
 * Settings → Physique's rules (#2276, #2874), shared by web's `PhysiqueSettingsForm` and the mobile
 * Physique settings screen (#3378): the form's fields from the stored settings, what a save sends,
 * the first bad value and the field it is in, and converting the maintenance range's edges when its
 * unit changes. The values are health data; nothing here logs.
 */

/** The form's fields: each number as typed, so a half-typed value never reads as another. */
export interface PhysiqueFields {
  age: string;
  rangeBottom: string;
  rangeTop: string;
  rangeUnit: WeightUnit;
  leftRightOn: boolean;
  leftRightPercent: string;
  frameOn: boolean;
  framePercent: string;
  frameAreas: PhysiqueSettings['frame']['areas'];
  ratioOn: boolean;
  bands: Record<PhysiqueRatioId, { min: string; max: string }>;
  changeOn: boolean;
  changePercent: string;
  changeMonths: string;
}

/** The fields typed as text. */
export type PhysiqueTextField =
  | 'age'
  | 'rangeBottom'
  | 'rangeTop'
  | 'leftRightPercent'
  | 'framePercent'
  | 'changePercent'
  | 'changeMonths';

/** An input a problem can name: a text field, or one end of a ratio band. */
export type PhysiqueInput = PhysiqueTextField | `${PhysiqueRatioId}.${'min' | 'max'}`;

/** A bad value, and the input it is in. */
export interface PhysiqueProblem {
  message: string;
  field: PhysiqueInput;
}

const text = (n: number | null | undefined) => (n === undefined || n === null ? '' : String(n));

/** The fields for stored settings. `unit` is the lifter's weight unit, which a range not yet set starts in. */
export function physiqueFields({ age, settings, maintenanceRange }: PhysiqueSettingsResponse, unit: WeightUnit): PhysiqueFields {
  const bandText = (id: PhysiqueRatioId) => ({ min: text(settings.ratio.bands[id]?.min), max: text(settings.ratio.bands[id]?.max) });
  return {
    age: text(age),
    rangeBottom: text(maintenanceRange?.bottom),
    rangeTop: text(maintenanceRange?.top),
    rangeUnit: maintenanceRange?.unit ?? unit,
    leftRightOn: settings.leftRight.enabled,
    leftRightPercent: text(settings.leftRight.thresholdPercent),
    frameOn: settings.frame.enabled,
    framePercent: text(settings.frame.sharePercent),
    frameAreas: { ...settings.frame.areas },
    ratioOn: settings.ratio.enabled,
    bands: {
      shoulders_to_waist: bandText('shoulders_to_waist'),
      chest_to_waist: bandText('chest_to_waist'),
      upper_arm_to_calf: bandText('upper_arm_to_calf'),
      mid_thigh_to_calf: bandText('mid_thigh_to_calf'),
    },
    changeOn: settings.change.enabled,
    changePercent: text(settings.change.thresholdPercent),
    changeMonths: text(settings.change.windowMonths),
  };
}

class Problem extends Error {
  constructor(
    message: string,
    readonly field: PhysiqueInput,
  ) {
    super(message);
  }
}

/** A typed number inside `limits`, or a problem naming the field as its label does. */
function numberIn(raw: string, field: PhysiqueInput, label: string, limits: { min: number; max: number }, whole = false): number {
  const n = Number(raw.trim());
  if (raw.trim() === '' || !Number.isFinite(n) || (whole && !Number.isInteger(n)) || n < limits.min || n > limits.max) {
    throw new Problem(`${label} must be ${whole ? 'a whole number' : 'a number'} from ${limits.min} to ${limits.max}.`, field);
  }
  return n;
}

function settingsOf(f: PhysiqueFields): PhysiqueSettings {
  const L = PHYSIQUE_SETTINGS_LIMITS;
  const bands: Partial<Record<PhysiqueRatioId, PhysiqueRatioBand>> = {};
  for (const id of PHYSIQUE_RATIO_IDS) {
    const { min, max } = f.bands[id];
    const label = PHYSIQUE_RATIOS[id].label;
    const band: PhysiqueRatioBand = {
      ...(min.trim() === '' ? {} : { min: numberIn(min, `${id}.min`, `${label}, lowest`, L.ratioBand) }),
      ...(max.trim() === '' ? {} : { max: numberIn(max, `${id}.max`, `${label}, highest`, L.ratioBand) }),
    };
    if (band.min !== undefined && band.max !== undefined && band.min > band.max) {
      throw new Problem(`${label}: the lowest must not be above the highest.`, `${id}.min`);
    }
    if (band.min !== undefined || band.max !== undefined) bands[id] = band;
  }
  return {
    leftRight: {
      enabled: f.leftRightOn,
      thresholdPercent: numberIn(f.leftRightPercent, 'leftRightPercent', 'Left and right difference', L.leftRightThresholdPercent),
    },
    frame: {
      enabled: f.frameOn,
      sharePercent: numberIn(f.framePercent, 'framePercent', 'Share of the size your frame predicts', L.frameSharePercent),
      areas: f.frameAreas,
    },
    ratio: { enabled: f.ratioOn, bands },
    change: {
      enabled: f.changeOn,
      thresholdPercent: numberIn(f.changePercent, 'changePercent', 'Least growth', L.changeThresholdPercent),
      windowMonths: numberIn(f.changeMonths, 'changeMonths', 'Window', L.changeWindowMonths, true),
    },
  };
}

/** The maintenance range to send: null with both edges empty, which clears it. */
function rangeOf(f: PhysiqueFields): MaintenanceRange | null {
  const bottom = f.rangeBottom.trim();
  const top = f.rangeTop.trim();
  if (bottom === '' && top === '') return null;
  if (bottom === '' || top === '') {
    throw new Problem(
      'Enter both the bottom and the top of the range, or leave both empty to clear it.',
      bottom === '' ? 'rangeBottom' : 'rangeTop',
    );
  }
  const range = { bottom: Number(bottom), top: Number(top), unit: f.rangeUnit };
  const problem = findMaintenanceRangeProblem(range);
  if (problem !== null) throw new Problem(problem.message, problem.edge === 'top' ? 'rangeTop' : 'rangeBottom');
  return range;
}

const sameRange = (a: MaintenanceRange | null, b: MaintenanceRange | null) =>
  a === null || b === null ? a === b : a.bottom === b.bottom && a.top === b.top && a.unit === b.unit;

/**
 * What one Save sends: the settings whole, and the age and range only when they changed, so the
 * age's date stays the day it was entered. Or the first bad value and the input it is in.
 */
export function physiqueUpdate(
  fields: PhysiqueFields,
  saved: PhysiqueSettingsResponse,
): { body: UpdatePhysiqueSettingsRequest } | { problem: PhysiqueProblem } {
  try {
    const body: UpdatePhysiqueSettingsRequest = { settings: settingsOf(fields) };
    // Compared as numbers, so `34.0` with 34 stored isn't a change that would move the age's date.
    const age =
      fields.age.trim() === ''
        ? null
        : numberIn(fields.age, 'age', 'Age', { min: AGE_LIMITS.MIN_YEARS, max: AGE_LIMITS.MAX_YEARS }, true);
    if (age !== saved.age) body.age = age;
    const range = rangeOf(fields);
    if (!sameRange(range, saved.maintenanceRange)) body.maintenanceRange = range;
    return { body };
  } catch (e) {
    if (!(e instanceof Problem)) throw e;
    return { problem: { message: e.message, field: e.field } };
  }
}

/** The range's edges as typed, and their unit. */
export interface RangeEdges {
  bottom: string;
  top: string;
  unit: WeightUnit;
}

/**
 * The edges in a new unit, converted so 160 lb doesn't become 160 kg (#2874), rounded to 2 places
 * as any converted weight is shown. An edge the rule accepts stays accepted: 20 lb becomes 9.08 kg,
 * the lowest kg edge, not 9.07. An edge outside the bounds, or not a number, converts as it is.
 */
function convertRangeEdges(entered: RangeEdges, next: WeightUnit): Pick<RangeEdges, 'bottom' | 'top'> {
  const was = maintenanceRangeLimits(entered.unit);
  const to = maintenanceRangeLimits(next);
  const convert = (raw: string) => {
    const n = Number(raw.trim());
    if (raw.trim() === '' || !Number.isFinite(n)) return raw;
    const converted = displayWeight(n, entered.unit, next);
    return String(n >= was.min && n <= was.max ? Math.min(to.max, Math.max(to.min, converted)) : converted);
  };
  return { bottom: convert(entered.bottom), top: convert(entered.top) };
}

/**
 * The form after the range's unit changes to `next`, with its edges converted. They're converted
 * from `entered`, the edges as last typed, when the screen kept them, so switching back gives them
 * exactly (160, not 159.99). The screen keeps the returned `entered` until an edge is typed in, when
 * it passes `null` again.
 */
export function changeRangeUnit(
  fields: PhysiqueFields,
  entered: RangeEdges | null,
  next: WeightUnit,
): { fields: PhysiqueFields; entered: RangeEdges } {
  const from = entered ?? { bottom: fields.rangeBottom, top: fields.rangeTop, unit: fields.rangeUnit };
  const { bottom, top } = convertRangeEdges(from, next);
  return { fields: { ...fields, rangeUnit: next, rangeBottom: bottom, rangeTop: top }, entered: from };
}

/** True when `setOn` (YYYY-MM-DD) is a year or more before `today`, so the age may have moved on. */
export function ageYearOld(setOn: string, today: string): boolean {
  const [y, m, d] = setOn.split('-').map(Number) as [number, number, number];
  return `${String(y + 1).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` <= today;
}
