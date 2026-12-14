import {
  MEASUREMENT_GROUPS,
  MEASUREMENT_KINDS,
  UNITS_BY_VALUE_TYPE,
  getMeasurementKind,
} from '../../../src/measurements';

const ids = (pick: (k: (typeof MEASUREMENT_KINDS)[number]) => boolean) =>
  MEASUREMENT_KINDS.filter(pick)
    .map((k) => k.id)
    .sort();

describe('measurement catalog (#1864)', () => {
  it('gives every kind a group, a value type, a hint and bounds', () => {
    for (const k of MEASUREMENT_KINDS) {
      expect(MEASUREMENT_GROUPS).toContain(k.group);
      expect(Object.keys(UNITS_BY_VALUE_TYPE)).toContain(k.valueType);
      expect(k.hint.length).toBeGreaterThan(10);
      expect(k.bounds.min).toBeGreaterThan(0);
      expect(k.bounds.max).toBeGreaterThan(k.bounds.min);
    }
  });

  it('has unique ids and labels', () => {
    expect(new Set(MEASUREMENT_KINDS.map((k) => k.id)).size).toBe(MEASUREMENT_KINDS.length);
    expect(new Set(MEASUREMENT_KINDS.map((k) => k.label)).size).toBe(MEASUREMENT_KINDS.length);
  });

  it('marks exactly the arm, forearm, thigh and calf kinds as limbs', () => {
    expect(ids((k) => k.limb)).toEqual(['calf', 'flexed_upper_arm', 'forearm', 'mid_thigh', 'thigh', 'upper_arm']);
  });

  it('marks exactly chest, natural waist, pant waist and hips / seat as having a flat span', () => {
    expect(ids((k) => k.flatSpan)).toEqual(['chest', 'hips', 'natural_waist', 'pant_waist']);
  });

  it('explains both the around and the flat measurement in a flat-span hint', () => {
    const hint = getMeasurementKind('chest')?.hint ?? '';
    expect(hint).toMatch(/around/i);
    expect(hint).toMatch(/flat/i);
  });

  it('lists the proposal\'s kinds and no others', () => {
    expect(ids(() => true)).toEqual(
      [
        'weight', 'height', 'arm_span', 'neck', 'shoulders', 'chest', 'natural_waist', 'hips', 'upper_arm',
        'forearm', 'thigh', 'calf', 'pant_waist', 'inseam', 'outseam', 'sleeve', 'shoulder_width', 'body_fat',
        // The physique explorer's kinds and the seven Jackson-Pollock skinfold sites (#2272).
        'flexed_upper_arm', 'back_width', 'mid_thigh', 'wrist', 'ankle',
        'skinfold_chest', 'skinfold_midaxillary', 'skinfold_triceps', 'skinfold_subscapular',
        'skinfold_abdomen', 'skinfold_suprailiac', 'skinfold_thigh',
      ].sort(),
    );
  });

  it('puts the seven Jackson-Pollock sites in the skinfold group, recorded in mm only (#2272)', () => {
    expect(ids((k) => k.group === 'skinfold')).toEqual(
      ['abdomen', 'chest', 'midaxillary', 'subscapular', 'suprailiac', 'thigh', 'triceps'].map((s) => `skinfold_${s}`),
    );
    for (const k of MEASUREMENT_KINDS.filter((d) => d.group === 'skinfold')) {
      expect(k.valueType).toBe('skinfold');
      expect(k.limb).toBe(false);
    }
    expect(UNITS_BY_VALUE_TYPE.skinfold).toEqual(['mm']);
  });

  it('records the upper arm relaxed only, and the flexed arm as its own kind (#2272)', () => {
    expect(getMeasurementKind('upper_arm')?.hint).not.toMatch(/flex/i);
    expect(getMeasurementKind('upper_arm')?.hint).toMatch(/relaxed/i);
    expect(getMeasurementKind('flexed_upper_arm')?.hint).toMatch(/flex/i);
  });

  it('measures mid-thigh at the distance set in Settings (#2272)', () => {
    expect(getMeasurementKind('mid_thigh')?.hint).toMatch(/Settings/);
  });

  it('keeps the weight units the body_weight table already stores', () => {
    expect(UNITS_BY_VALUE_TYPE.weight).toEqual(['lbs', 'kg']);
  });
});
