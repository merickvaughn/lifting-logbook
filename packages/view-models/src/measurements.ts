// Screen data for History → Measurements (#1866, proposal docs/proposals/2026-12-08-body-measurement-tracking.md).
// Weigh-ins keep their own section (the weight chart, list and note scan), so these helpers cover
// every other catalog kind.

import {
  BODY_FAT_KIND,
  getMeasurementKind,
  MEASUREMENT_KINDS,
  type MeasurementGroup,
  type MeasurementKindDef,
} from '@lifting-logbook/core';
import type {
  BodyFatMethod,
  BodyMeasurementResponse,
  BodyMeasurementSide,
  BodyMeasurementUnit,
  LengthUnit,
} from '@lifting-logbook/types';
import { BODY_FAT_METHODS } from '@lifting-logbook/types/values';

const CM_PER_IN = 2.54;

/** The kinds the Measurements form, table and chart show, in catalog order: every kind but weight. */
export const RECORDABLE_MEASUREMENT_KINDS: readonly MeasurementKindDef[] = MEASUREMENT_KINDS.filter(
  (k) => k.valueType !== 'weight',
);

/** The Record measurements form's fieldset legends, by catalog group. */
export const MEASUREMENT_GROUP_LABELS: Readonly<Record<Exclude<MeasurementGroup, 'weight'>, string>> = {
  static: 'Height and reach',
  circumference: 'Around the body',
  skinfold: 'Skinfolds (calipers, in mm)',
  clothing: 'Clothing sizes',
  composition: 'Body composition',
};

/** Each body-fat method's name, from the proposal's method table (#2069). */
export const BODY_FAT_METHOD_LABELS: Readonly<Record<BodyFatMethod, string>> = {
  us_navy: 'US Navy tape method',
  relative_fat_mass: 'Relative Fat Mass',
  jackson_pollock_7: 'Jackson-Pollock seven-site (skinfolds)',
  calipers: 'Calipers (skinfold)',
  dexa: 'DEXA (dual-energy X-ray absorptiometry)',
  air_displacement: 'Air displacement (Bod Pod)',
  underwater_weighing: 'Underwater weighing',
  bioimpedance: 'Bioelectrical impedance (smart scale or handheld)',
  body_scan_3d: '3D body scan',
  visual_estimate: 'Visual estimate',
  not_recorded: 'Not recorded',
};

/** A body-fat value's method; values saved before methods existed are `not_recorded`. */
export function bodyFatMethodOf(entry: { kind: string; method?: BodyFatMethod }): BodyFatMethod | undefined {
  return entry.kind === BODY_FAT_KIND ? (entry.method ?? 'not_recorded') : undefined;
}

/** The body-fat methods with a recorded value, in method-list order. */
export function recordedBodyFatMethods(entries: readonly BodyMeasurementResponse[]): BodyFatMethod[] {
  const held = new Set(entries.flatMap((e) => bodyFatMethodOf(e) ?? []));
  return BODY_FAT_METHODS.filter((m) => held.has(m));
}

function flatSpanKind(kind: string): MeasurementKindDef {
  const def = getMeasurementKind(kind);
  if (!def?.flatSpan) throw new Error(`${kind} has no flat span`);
  return def;
}

/** The circumference saved for a flat entry: twice the width across the front. */
export function flatToAround(kind: string, flat: number): number {
  flatSpanKind(kind);
  return round(flat * 2);
}

/** A stored circumference shown as a flat width: half of it. */
export function aroundToFlat(kind: string, around: number): number {
  flatSpanKind(kind);
  return round(around / 2);
}

/** The unit a kind is entered and shown in, given the lifter's length unit. Skinfolds are always mm (#2272). */
export function displayUnitFor(kind: MeasurementKindDef, lengthUnit: LengthUnit): BodyMeasurementUnit {
  if (kind.valueType === 'percent') return '%';
  if (kind.valueType === 'skinfold') return 'mm';
  return lengthUnit;
}

/** A stored value in the unit it is shown in; percentages and values already in that unit pass through. */
export function convertMeasurement(value: number, from: BodyMeasurementUnit, to: BodyMeasurementUnit): number {
  if (from === to) return value;
  if (from === 'in' && to === 'cm') return round(value * CM_PER_IN);
  if (from === 'cm' && to === 'in') return round(value / CM_PER_IN);
  throw new Error(`Can't convert ${from} to ${to}`);
}

/**
 * A kind's how-to hint. Mid-thigh's names the lifter's distance above the kneecap (#2272), in the
 * length unit, since every reading must be taken at the same point.
 */
export function measurementHint(kind: MeasurementKindDef, lengthUnit: LengthUnit, midThighDistanceCm: number): string {
  if (kind.id !== 'mid_thigh') return kind.hint;
  const distance = round(convertMeasurement(midThighDistanceCm, 'cm', lengthUnit));
  return `${kind.hint} Your mid-thigh distance is ${distance} ${lengthUnit}.`;
}

function round(n: number): number {
  return Math.round(n * 10) / 10;
}

export interface LatestMeasurement {
  kind: MeasurementKindDef;
  side: BodyMeasurementSide;
  date: string;
  value: number;
  unit: BodyMeasurementUnit;
  /** A body-fat row's method (#2072): body fat has one row per method recorded. */
  method?: BodyFatMethod;
}

/**
 * Each kind and side's newest value, in catalog order, a limb's sides in left-then-right order.
 * A limb's newest date decides its form: sides recorded after a single value replace it in the table.
 * Body fat has a row per method, in method-list order, since readings of two methods don't replace
 * each other (#2072).
 */
export function latestMeasurements(entries: readonly BodyMeasurementResponse[]): LatestMeasurement[] {
  const newest = new Map<string, BodyMeasurementResponse>();
  for (const e of entries) {
    const key = `${e.kind}|${e.side}|${bodyFatMethodOf(e) ?? ''}`;
    const held = newest.get(key);
    if (!held || e.date > held.date) newest.set(key, e);
  }
  const rows: LatestMeasurement[] = [];
  for (const kind of RECORDABLE_MEASUREMENT_KINDS) {
    if (kind.id === BODY_FAT_KIND) {
      for (const method of BODY_FAT_METHODS) {
        const e = newest.get(`${kind.id}|none|${method}`);
        if (e) rows.push({ kind, side: 'none', date: e.date, value: e.value, unit: e.unit, method });
      }
      continue;
    }
    const forms = (['none', 'left', 'right'] as const)
      .map((side) => newest.get(`${kind.id}|${side}|`))
      .filter((e): e is BodyMeasurementResponse => e !== undefined);
    if (forms.length === 0) continue;
    const lastDate = forms.reduce((d, e) => (e.date > d ? e.date : d), '');
    const single = forms.find((e) => e.side === 'none');
    const sides = forms.filter((e) => e.side !== 'none');
    // The form recorded last is the limb's current one; one date holds one form, so there's no tie.
    const shown = single?.date === lastDate ? [single] : sides;
    for (const e of shown) rows.push({ kind, side: e.side, date: e.date, value: e.value, unit: e.unit });
  }
  return rows;
}

export interface MeasurementSeries {
  side: BodyMeasurementSide;
  /** Oldest first, each value in `unit`. */
  points: { date: string; value: number }[];
}

/**
 * One kind's values over time, one series per side recorded, values converted to the unit shown.
 * Given a method, body fat keeps only that method's values, since methods are never mixed (#2072).
 */
export function measurementSeries(
  entries: readonly BodyMeasurementResponse[],
  kind: string,
  unit: BodyMeasurementUnit,
  method?: BodyFatMethod,
): MeasurementSeries[] {
  const bySide = new Map<BodyMeasurementSide, { date: string; value: number }[]>();
  for (const e of entries) {
    if (e.kind !== kind) continue;
    if (method !== undefined && bodyFatMethodOf(e) !== method) continue;
    const points = bySide.get(e.side) ?? [];
    points.push({ date: e.date, value: convertMeasurement(e.value, e.unit, unit) });
    bySide.set(e.side, points);
  }
  return (['none', 'left', 'right'] as const)
    .filter((side) => bySide.has(side))
    .map((side) => ({ side, points: (bySide.get(side) ?? []).sort((a, b) => a.date.localeCompare(b.date)) }));
}

// Weigh-ins and the time-chart layout their chart uses (#3284).
export * from './timeChart';
export * from './weighIns';
