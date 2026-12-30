// Screen data for History → Measurements (#1866, proposal docs/proposals/2026-12-08-body-measurement-tracking.md).
// Weigh-ins keep their own section (the weight chart, list and note scan), so these helpers cover
// every other catalog kind.

import {
  BODY_FAT_KIND,
  getMeasurementKind,
  isCalculatedBodyFatMethod,
  MEASUREMENT_KINDS,
  type MeasurementGroup,
  type MeasurementKindDef,
} from '@lifting-logbook/core';
import type {
  BodyFatFormula,
  BodyFatMethod,
  BodyMeasurementResponse,
  BodyMeasurementSide,
  BodyMeasurementUnit,
  BodyMeasurementValue,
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

// The Record measurements form, shared by History > Measurements on the web and the app's
// Physique tab (#3210).

/** A side's name, as a form field and a Latest row say it. */
export const MEASUREMENT_SIDE_LABELS: Readonly<Record<BodyMeasurementSide, string>> = { none: '', left: 'Left', right: 'Right' };

const GROUPS = Object.entries(MEASUREMENT_GROUP_LABELS) as [Exclude<MeasurementGroup, 'weight'>, string][];

export interface MeasurementFormSection {
  key: 'yours' | Exclude<MeasurementGroup, 'weight'>;
  legend: string;
  kinds: MeasurementKindDef[];
}

/**
 * The form's field groups: the kinds in `recorded` first, as "Measurements you record", then each
 * catalog group with the rest (#2988). A group left with no kinds isn't shown.
 */
export function measurementFormSections(recorded: ReadonlySet<string>): MeasurementFormSection[] {
  const sections: MeasurementFormSection[] = [
    { key: 'yours', legend: 'Measurements you record', kinds: RECORDABLE_MEASUREMENT_KINDS.filter((k) => recorded.has(k.id)) },
    ...GROUPS.map(([group, legend]): MeasurementFormSection => ({
      key: group,
      legend,
      kinds: RECORDABLE_MEASUREMENT_KINDS.filter((k) => k.group === group && !recorded.has(k.id)),
    })),
  ];
  return sections.filter((s) => s.kinds.length > 0);
}

/** A field's name: "Upper arm", or "Upper arm, left". */
export function measurementFieldName(kind: { label: string }, side: BodyMeasurementSide): string {
  return side === 'none' ? kind.label : `${kind.label}, ${MEASUREMENT_SIDE_LABELS[side].toLowerCase()}`;
}

/** A latest row's name, its side in brackets: "Upper arm (left)"; a body-fat row's method after a colon. */
export function measurementRowName(row: {
  kind: { label: string };
  side: BodyMeasurementSide;
  method?: BodyFatMethod | undefined;
}): string {
  const name = [row.kind.label, row.side === 'none' ? '' : `(${MEASUREMENT_SIDE_LABELS[row.side].toLowerCase()})`]
    .filter(Boolean)
    .join(' ');
  return row.method ? `${name}: ${BODY_FAT_METHOD_LABELS[row.method]}` : name;
}

/** The recordable methods the form offers, before the ones the app calculates (#2072). */
export const FORM_BODY_FAT_METHODS: readonly BodyFatMethod[] = BODY_FAT_METHODS.filter(
  (m) => m !== 'not_recorded' && !isCalculatedBodyFatMethod(m),
);
/** The calculated methods the form offers: those from tape, then Jackson-Pollock from skinfolds (#2276). */
export const CALCULATED_BODY_FAT_METHODS: readonly BodyFatMethod[] = BODY_FAT_METHODS.filter(isCalculatedBodyFatMethod);
/** Worked out from skinfolds and the lifter's age, which Physique settings hold (#2276). */
export const SKINFOLD_BODY_FAT_METHOD: BodyFatMethod = 'jackson_pollock_7';

/** A method's name in the form's list, saying when the app calculates it. */
export function bodyFatMethodChoiceLabel(method: BodyFatMethod): string {
  if (!isCalculatedBodyFatMethod(method)) return BODY_FAT_METHOD_LABELS[method];
  return method === SKINFOLD_BODY_FAT_METHOD ?
      `${BODY_FAT_METHOD_LABELS[method]} (calculated)`
    : `${BODY_FAT_METHOD_LABELS[method]} (calculated from tape)`;
}

/** What a calculated method is worked out from, by formula setting (null while unknown). */
export function bodyFatCalculatedFrom(method: BodyFatMethod, formula: BodyFatFormula | null): string {
  if (method === 'us_navy') {
    if (formula === 'male') return 'your height, neck and natural waist';
    if (formula === 'female') return 'your height, neck, natural waist and hips';
    return 'your height, neck and natural waist, and your hips too with the female formula';
  }
  if (method === 'relative_fat_mass') return 'your height and natural waist';
  if (method === SKINFOLD_BODY_FAT_METHOD) return 'your seven skinfolds, recorded on one date, and your age';
  return 'your tape measurements';
}

export const BODY_FAT_FORMULA_LABELS: Readonly<Record<BodyFatFormula, string>> = { male: 'Male', female: 'Female' };

/** What the formula prompt says the formulas are and how to choose one (#2072). */
export const BODY_FAT_FORMULA_NOTE =
  'These formulas were developed on groups of men and women. For most people, pick your sex at birth. If hormone ' +
  'therapy has changed your body composition, neither is validated for you; pick the one that matches your results ' +
  'from other methods, or use another method.';

/** A field's key in the form's values: the kind and side. */
export const measurementFieldKey = (kind: string, side: BodyMeasurementSide) => `${kind}|${side}`;

export interface MeasurementFormInput {
  /** What is typed, by `measurementFieldKey`. */
  fields: Readonly<Record<string, string>>;
  /** Limb kinds entered as left and right. */
  split: ReadonlySet<string>;
  /** Flat-span kinds entered flat, saved as around. */
  flat: ReadonlySet<string>;
  /** How body fat was measured, or '' for not chosen. */
  fatMethod: BodyFatMethod | '';
  lengthUnit: LengthUnit;
}

/**
 * The values to send, or a message naming the first field that can't be saved. A calculated
 * body-fat method saves no value. A comma is read as a decimal point, as a phone in a
 * comma-decimal language types it.
 */
export function collectMeasurements({ fields, split, flat, fatMethod, lengthUnit }: MeasurementFormInput): BodyMeasurementValue[] | string {
  const fatCalculated = fatMethod !== '' && isCalculatedBodyFatMethod(fatMethod);
  const values: BodyMeasurementValue[] = [];
  for (const kind of RECORDABLE_MEASUREMENT_KINDS) {
    const sides: BodyMeasurementSide[] = split.has(kind.id) ? ['left', 'right'] : ['none'];
    for (const side of sides) {
      const raw = (fields[measurementFieldKey(kind.id, side)] ?? '').trim();
      if (raw === '') continue;
      const isFat = kind.id === BODY_FAT_KIND;
      if (isFat && fatCalculated) continue;
      if (isFat && fatMethod === '') return 'Choose how body fat was measured.';
      const n = Number(raw.replace(',', '.'));
      if (!Number.isFinite(n) || n <= 0) return `${measurementFieldName(kind, side)} needs a number above 0.`;
      const value = flat.has(kind.id) ? flatToAround(kind.id, n) : n;
      const method = isFat && fatMethod !== '' ? { method: fatMethod } : {};
      values.push({ kind: kind.id, side, value, unit: displayUnitFor(kind, lengthUnit), ...method });
    }
  }
  return values.length === 0 ? 'Enter at least one measurement.' : values;
}

/**
 * What a save recorded, naming each value as the Latest table does (#2938). A kind in `flat` was
 * entered flat and saved as around, so its value says both, or the doubled number reads as a
 * wrong one (#3210).
 */
export function measurementsSavedText(
  date: string,
  values: readonly BodyMeasurementValue[],
  flat: ReadonlySet<string> = new Set(),
): string {
  const named = values.map((v) => {
    const kind = RECORDABLE_MEASUREMENT_KINDS.find((k) => k.id === v.kind);
    // The API reads a missing side as 'none'; collectMeasurements always sets one.
    const name = kind ? measurementRowName({ kind, side: v.side ?? 'none', method: v.method }) : v.kind;
    const fromFlat = flat.has(v.kind) ? ` around (from ${aroundToFlat(v.kind, v.value)} ${v.unit} flat)` : '';
    return `${name} ${v.value} ${v.unit}${fromFlat}`;
  });
  return `${values.length} measurement${values.length === 1 ? '' : 's'} for ${date}: ${named.join('; ')}.`;
}

/** The API names a rejected entry (`values[2]: …`, `values[2].kind …`); the form names the field. */
export function withoutValueIndex(message: string): string {
  return message.replace(/^values\[\d+\](?:: |\.)/, '');
}

// Weigh-ins and the time-chart layout their chart uses (#3284).
export * from './timeChart';
export * from './weighIns';
