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

  it('marks exactly upper arm, forearm, thigh and calf as limbs', () => {
    expect(ids((k) => k.limb)).toEqual(['calf', 'forearm', 'thigh', 'upper_arm']);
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
      ].sort(),
    );
  });

  it('keeps the weight units the body_weight table already stores', () => {
    expect(UNITS_BY_VALUE_TYPE.weight).toEqual(['lbs', 'kg']);
  });
});
