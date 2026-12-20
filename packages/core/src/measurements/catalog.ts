// The body-measurement catalog (#1864, proposal docs/proposals/2026-12-08-body-measurement-tracking.md).
// Every kind a lifter can record, with what validation and the entry form need. The how-to-measure
// hints follow the definitions in ISO 8559-1:2017. A value is stored in the unit it was entered in;
// a kind with a flat span is always stored as its circumference. The skinfold sites (#2272) are the
// seven of Jackson and Pollock (1978), described as in ACSM's Guidelines for Exercise Testing and
// Prescription, which ISO 8559-1 doesn't cover.

import type { BodyMeasurementSide, BodyMeasurementUnit } from '@lifting-logbook/types';

export type MeasurementValueType = 'weight' | 'length' | 'percent' | 'skinfold';

export type MeasurementGroup = 'weight' | 'static' | 'circumference' | 'skinfold' | 'clothing' | 'composition';

export type MeasurementSide = BodyMeasurementSide;

export type MeasurementUnit = BodyMeasurementUnit;

// body_measurement's CHECK constraints list these sides and units; the migration spec compares them.
export const MEASUREMENT_SIDES: readonly MeasurementSide[] = ['none', 'left', 'right'];

/** The units each value type may be stored in. */
export const UNITS_BY_VALUE_TYPE: Readonly<Record<MeasurementValueType, readonly MeasurementUnit[]>> = {
  weight: ['lbs', 'kg'],
  length: ['in', 'cm'],
  percent: ['%'],
  skinfold: ['mm'],
};

export const MEASUREMENT_GROUPS: readonly MeasurementGroup[] = [
  'weight',
  'static',
  'circumference',
  'skinfold',
  'clothing',
  'composition',
];

export interface MeasurementBounds {
  /** Inclusive limits, in the value type's base unit: lb, in, percent, or mm. */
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
const FRAME = 'It measures frame size, so it hardly changes with training.';
const PINCH =
  'Stand relaxed and take it on the right side. Pinch the skin and the fat under it firmly between thumb and finger, ' +
  'lift it away from the muscle, put the caliper jaws 1 cm from your fingers and read the dial after 1 to 2 seconds. ' +
  'Take two readings and record the average; take a third if they differ by more than 2 mm.';
const SKINFOLD_BOUNDS = { min: 1, max: 80 } as const;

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
    id: 'back_width',
    label: 'Back width',
    group: 'static',
    valueType: 'length',
    hint: `Measure across the back at the widest part of the lats, from the fold of one armpit to the other, arms relaxed at your sides. ${POINT_TO_POINT}`,
    bounds: { min: 8, max: 35 },
  }),
  def({
    id: 'wrist',
    label: 'Wrist',
    group: 'static',
    valueType: 'length',
    hint: `Measure around the wrist just above the wrist bone, on the hand side, at its smallest point. ${FRAME} ${AROUND}`,
    bounds: { min: 4, max: 12 },
  }),
  def({
    id: 'ankle',
    label: 'Ankle',
    group: 'static',
    valueType: 'length',
    hint: `Measure around the narrowest point of the ankle, just above the ankle bones. ${FRAME} ${AROUND}`,
    bounds: { min: 5, max: 16 },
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
    hint: `Measure around the middle of the upper arm, between shoulder and elbow, with the arm hanging relaxed. ${AROUND}`,
    bounds: { min: 5, max: 30 },
  }),
  def({
    id: 'flexed_upper_arm',
    label: 'Flexed upper arm',
    group: 'circumference',
    valueType: 'length',
    limb: true,
    hint: `Raise the arm to shoulder height, bend the elbow and flex the biceps as hard as you can. Measure around the peak of the biceps. ${AROUND}`,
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
    id: 'mid_thigh',
    label: 'Mid-thigh',
    group: 'circumference',
    valueType: 'length',
    limb: true,
    hint: `Mark your mid-thigh distance (Settings → Units) above the top of the kneecap and measure around the thigh there, standing with weight evenly on both feet and the leg relaxed. ${AROUND}`,
    bounds: { min: 8, max: 40 },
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
    id: 'skinfold_chest',
    label: 'Chest skinfold',
    group: 'skinfold',
    valueType: 'skinfold',
    hint: `A diagonal fold halfway between the front of the armpit and the nipple; for women, a third of the way from the armpit. ${PINCH}`,
    bounds: SKINFOLD_BOUNDS,
  }),
  def({
    id: 'skinfold_midaxillary',
    label: 'Midaxillary skinfold',
    group: 'skinfold',
    valueType: 'skinfold',
    hint: `A vertical fold on the side of the body, in line with the middle of the armpit, level with the bottom of the breastbone. ${PINCH}`,
    bounds: SKINFOLD_BOUNDS,
  }),
  def({
    id: 'skinfold_triceps',
    label: 'Triceps skinfold',
    group: 'skinfold',
    valueType: 'skinfold',
    hint: `A vertical fold on the back of the upper arm, halfway between the tip of the shoulder and the elbow, arm hanging relaxed. ${PINCH}`,
    bounds: SKINFOLD_BOUNDS,
  }),
  def({
    id: 'skinfold_subscapular',
    label: 'Subscapular skinfold',
    group: 'skinfold',
    valueType: 'skinfold',
    hint: `A diagonal fold, angled down and out at 45 degrees, 1 to 2 cm below the bottom tip of the shoulder blade. ${PINCH}`,
    bounds: SKINFOLD_BOUNDS,
  }),
  def({
    id: 'skinfold_abdomen',
    label: 'Abdomen skinfold',
    group: 'skinfold',
    valueType: 'skinfold',
    hint: `A vertical fold 2 cm to the right of the navel. ${PINCH}`,
    bounds: SKINFOLD_BOUNDS,
  }),
  def({
    id: 'skinfold_suprailiac',
    label: 'Suprailiac skinfold',
    group: 'skinfold',
    valueType: 'skinfold',
    hint: `A diagonal fold just above the top of the hip bone, in line with the front of the armpit, following the angle of the hip bone. ${PINCH}`,
    bounds: SKINFOLD_BOUNDS,
  }),
  def({
    id: 'skinfold_thigh',
    label: 'Thigh skinfold',
    group: 'skinfold',
    valueType: 'skinfold',
    hint: `A vertical fold on the front of the thigh, halfway between the top of the kneecap and the crease of the hip, weight on the other leg. ${PINCH}`,
    bounds: SKINFOLD_BOUNDS,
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
