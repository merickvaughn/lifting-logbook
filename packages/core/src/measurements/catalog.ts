// The body-measurement catalog (#1864, proposal docs/proposals/2026-12-08-body-measurement-tracking.md).
// Every kind a lifter can record, with what validation and the entry form need. The how-to-measure
// hints follow the definitions in ISO 8559-1:2017. A value is stored in the unit it was entered in;
// a kind with a flat span is always stored as its circumference.

import type { BodyMeasurementSide, BodyMeasurementUnit } from '@lifting-logbook/types';

export type MeasurementValueType = 'weight' | 'length' | 'percent';

export type MeasurementGroup = 'weight' | 'static' | 'circumference' | 'clothing' | 'composition';

export type MeasurementSide = BodyMeasurementSide;

export type MeasurementUnit = BodyMeasurementUnit;

// body_measurement's CHECK constraints list these sides and units; the migration spec compares them.
export const MEASUREMENT_SIDES: readonly MeasurementSide[] = ['none', 'left', 'right'];

/** The units each value type may be stored in. */
export const UNITS_BY_VALUE_TYPE: Readonly<Record<MeasurementValueType, readonly MeasurementUnit[]>> = {
  weight: ['lbs', 'kg'],
  length: ['in', 'cm'],
  percent: ['%'],
};

export const MEASUREMENT_GROUPS: readonly MeasurementGroup[] = [
  'weight',
  'static',
  'circumference',
  'clothing',
  'composition',
];

export interface MeasurementBounds {
  /** Inclusive limits, in the value type's base unit: lb, in, or percent. */
  readonly min: number;
  readonly max: number;
}

export interface MeasurementKindDef {
  readonly id: string;
  readonly label: string;
  readonly group: MeasurementGroup;
  readonly valueType: MeasurementValueType;
  /** A limb can be recorded left and right as well as once. */
  readonly limb: boolean;
  /** Has a flat span: chest, natural waist, pant waist and hips / seat. */
  readonly flatSpan: boolean;
  /** How to take the measurement, shown beside the field. */
  readonly hint: string;
  readonly bounds: MeasurementBounds;
}

const AROUND = 'Keep the tape snug and level, not compressing the skin.';
const FLAT_NOTE =
  'A flat measurement is the width across the front, as a garment is measured laid flat, about half the way around. ' +
  "A garment's flat measurement includes ease, so it runs larger than half your body. " +
  "A size chart's measure without the word flat or ½ usually means around.";
const POINT_TO_POINT = 'Measure in a straight line along the body, standing relaxed.';

const def = (d: Omit<MeasurementKindDef, 'limb' | 'flatSpan'> & { limb?: true; flatSpan?: true }): MeasurementKindDef => ({
  limb: false,
  flatSpan: false,
  ...d,
});

/** Display order: catalog group, then the order listed here. */
export const MEASUREMENT_KINDS: readonly MeasurementKindDef[] = [
  def({
    id: 'weight',
    label: 'Weight',
    group: 'weight',
    valueType: 'weight',
    hint: 'Weigh yourself at the same time of day, ideally in the morning, before eating.',
    bounds: { min: 20, max: 1000 },
  }),
  def({
    id: 'height',
    label: 'Height',
    group: 'static',
    valueType: 'length',
    hint: 'Stand barefoot against a wall, heels together, looking straight ahead. Measure from the floor to the top of the head.',
    bounds: { min: 20, max: 100 },
  }),
  def({
    id: 'arm_span',
    label: 'Arm span',
    group: 'static',
    valueType: 'length',
    hint: 'Stand with both arms stretched out to the sides at shoulder height. Measure from fingertip to fingertip.',
    bounds: { min: 20, max: 100 },
  }),
  def({
    id: 'neck',
    label: 'Neck (collar)',
    group: 'circumference',
    valueType: 'length',
    hint: `Measure around the base of the neck, where a collar sits. ${AROUND}`,
    bounds: { min: 8, max: 30 },
  }),
  def({
    id: 'shoulders',
    label: 'Shoulders',
    group: 'circumference',
    valueType: 'length',
    hint: `Measure around the widest part of the shoulders, over the deltoids, with arms relaxed. ${AROUND}`,
    bounds: { min: 25, max: 80 },
  }),
  def({
    id: 'chest',
    label: 'Chest',
    group: 'circumference',
    valueType: 'length',
    flatSpan: true,
    hint: `Measure around the fullest part of the chest, under the arms, with arms relaxed. ${AROUND} ${FLAT_NOTE}`,
    bounds: { min: 20, max: 90 },
  }),
  def({
    id: 'natural_waist',
    label: 'Natural waist',
    group: 'circumference',
    valueType: 'length',
    flatSpan: true,
    hint: `Measure around the waist at the navel, breathing out normally. ${AROUND} ${FLAT_NOTE}`,
    bounds: { min: 15, max: 90 },
  }),
  def({
    id: 'hips',
    label: 'Hips / seat',
    group: 'circumference',
    valueType: 'length',
    flatSpan: true,
    hint: `Measure around the fullest part of the hips and seat, feet together. ${AROUND} ${FLAT_NOTE}`,
    bounds: { min: 20, max: 90 },
  }),
  def({
    id: 'upper_arm',
    label: 'Upper arm',
    group: 'circumference',
    valueType: 'length',
    limb: true,
    hint: `Measure around the middle of the upper arm, between shoulder and elbow, arm relaxed or flexed (use the same each time). ${AROUND}`,
    bounds: { min: 5, max: 30 },
  }),
  def({
    id: 'forearm',
    label: 'Forearm',
    group: 'circumference',
    valueType: 'length',
    limb: true,
    hint: `Measure around the thickest part of the forearm, arm relaxed. ${AROUND}`,
    bounds: { min: 4, max: 24 },
  }),
  def({
    id: 'thigh',
    label: 'Thigh',
    group: 'circumference',
    valueType: 'length',
    limb: true,
    hint: `Measure around the fullest part of the thigh, standing with weight evenly on both feet. ${AROUND}`,
    bounds: { min: 8, max: 45 },
  }),
  def({
    id: 'calf',
    label: 'Calf',
    group: 'circumference',
    valueType: 'length',
    limb: true,
    hint: `Measure around the fullest part of the calf, standing with weight evenly on both feet. ${AROUND}`,
    bounds: { min: 6, max: 30 },
  }),
  def({
    id: 'pant_waist',
    label: 'Pant waist',
    group: 'clothing',
    valueType: 'length',
    flatSpan: true,
    hint: `Measure around the waist where trousers sit, usually below the navel. ${AROUND} ${FLAT_NOTE}`,
    bounds: { min: 15, max: 90 },
  }),
  def({
    id: 'inseam',
    label: 'Inseam',
    group: 'clothing',
    valueType: 'length',
    hint: `Measure from the crotch to the ankle bone along the inside of the leg. ${POINT_TO_POINT}`,
    bounds: { min: 10, max: 50 },
  }),
  def({
    id: 'outseam',
    label: 'Outseam',
    group: 'clothing',
    valueType: 'length',
    hint: `Measure from the waistband at the side to the ankle bone along the outside of the leg. ${POINT_TO_POINT}`,
    bounds: { min: 15, max: 60 },
  }),
  def({
    id: 'sleeve',
    label: 'Sleeve',
    group: 'clothing',
    valueType: 'length',
    hint: `Measure from the centre of the back of the neck, over the shoulder and along a slightly bent arm, to the wrist bone. ${POINT_TO_POINT}`,
    bounds: { min: 15, max: 50 },
  }),
  def({
    id: 'shoulder_width',
    label: 'Shoulder width',
    group: 'clothing',
    valueType: 'length',
    hint: `Measure across the back from one shoulder point (the edge of the shoulder bone) to the other. ${POINT_TO_POINT}`,
    bounds: { min: 8, max: 30 },
  }),
  def({
    id: 'body_fat',
    label: 'Body fat',
    group: 'composition',
    valueType: 'percent',
    hint: 'Enter the percentage your scale, calipers or scan reported. It is recorded as entered, not calculated.',
    bounds: { min: 2, max: 70 },
  }),
];

const BY_ID: ReadonlyMap<string, MeasurementKindDef> = new Map(MEASUREMENT_KINDS.map((k) => [k.id, k]));

export function getMeasurementKind(id: string): MeasurementKindDef | undefined {
  return BY_ID.get(id);
}
