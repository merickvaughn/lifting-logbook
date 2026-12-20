import type { BodyMeasurementValue } from '@lifting-logbook/types';
import { bodyFatMethodOf, findMeasurementProblem, replacedSides } from '../../../src/measurements';

describe('replacedSides (#1865)', () => {
  it('replaces the sides with none, none with a side, and nothing for a kind that is not a limb', () => {
    expect(replacedSides('upper_arm', 'none')).toEqual(['left', 'right']);
    expect(replacedSides('upper_arm', 'left')).toEqual(['none']);
    expect(replacedSides('chest', 'none')).toEqual([]);
    expect(replacedSides('wingspan', 'none')).toEqual([]);
  });
});

const ok = (values: BodyMeasurementValue[]) => expect(findMeasurementProblem(values)).toBeNull();
const refused = (values: BodyMeasurementValue[], why: RegExp) => expect(findMeasurementProblem(values)).toMatch(why);

describe('skinfolds and the physique kinds (#2272)', () => {
  it('records a skinfold in mm only, and no length kind in mm', () => {
    ok([{ kind: 'skinfold_triceps', value: 12.5, unit: 'mm' }]);
    refused([{ kind: 'skinfold_triceps', value: 0.5, unit: 'in' }], /recorded in mm, not in/);
    refused([{ kind: 'chest', value: 1000, unit: 'mm' }], /recorded in in or cm, not mm/);
  });

  it('checks a skinfold against its bounds in mm, and gives it no sides', () => {
    refused([{ kind: 'skinfold_abdomen', value: 0.5, unit: 'mm' }], /outside its range/);
    refused([{ kind: 'skinfold_abdomen', value: 81, unit: 'mm' }], /outside its range/);
    refused([{ kind: 'skinfold_thigh', side: 'left', value: 10, unit: 'mm' }], /has no sides/);
  });

  it('records the new kinds, the limbs by side', () => {
    ok([
      { kind: 'flexed_upper_arm', side: 'left', value: 16, unit: 'in' },
      { kind: 'mid_thigh', side: 'right', value: 55, unit: 'cm' },
      { kind: 'wrist', value: 7, unit: 'in' },
      { kind: 'ankle', value: 22, unit: 'cm' },
      { kind: 'back_width', value: 18, unit: 'in' },
    ]);
  });
});

describe('findMeasurementProblem (#1865)', () => {
  it('accepts values inside their bounds, in a unit that fits their kind', () => {
    ok([
      { kind: 'weight', value: 180, unit: 'lbs' },
      { kind: 'chest', value: 104, unit: 'cm' },
      { kind: 'upper_arm', side: 'left', value: 15, unit: 'in' },
      { kind: 'upper_arm', side: 'right', value: 15.25, unit: 'in' },
      { kind: 'body_fat', value: 14, unit: '%' },
    ]);
  });

  it('checks bounds in the base unit, so a value in cm or kg is converted first', () => {
    ok([{ kind: 'chest', value: 200, unit: 'cm' }]); // 78.7 in
    refused([{ kind: 'chest', value: 240, unit: 'cm' }], /outside its range/); // 94.5 in
    ok([{ kind: 'weight', value: 400, unit: 'kg' }]); // 882 lb
    refused([{ kind: 'weight', value: 500, unit: 'kg' }], /outside its range/); // 1102 lb
  });

  it('refuses a value outside its bounds', () => {
    refused([{ kind: 'chest', value: 400, unit: 'in' }], /Chest of 400 in is outside its range/);
    refused([{ kind: 'chest', value: 0, unit: 'in' }], /outside its range/);
  });

  it("refuses a unit that doesn't fit the kind's value type", () => {
    refused([{ kind: 'chest', value: 40, unit: 'kg' }], /Chest is recorded in in or cm, not kg/);
    refused([{ kind: 'body_fat', value: 14, unit: 'cm' }], /recorded in %/);
    refused([{ kind: 'weight', value: 180, unit: 'in' }], /recorded in lbs or kg/);
  });

  it('refuses an unknown kind, a side on a kind that is not a limb, and an unknown side', () => {
    refused([{ kind: 'wingspan', value: 70, unit: 'in' }], /not a measurement/);
    refused([{ kind: 'chest', side: 'left', value: 40, unit: 'in' }], /Chest has no sides/);
    refused([{ kind: 'upper_arm', side: 'middle' as 'left', value: 15, unit: 'in' }], /side must be one of/);
  });

  it('refuses a kind and side sent twice, and a limb sent both once and by side', () => {
    refused(
      [
        { kind: 'chest', value: 40, unit: 'in' },
        { kind: 'chest', value: 41, unit: 'in' },
      ],
      /Chest \(none\) more than once/,
    );
    refused(
      [
        { kind: 'upper_arm', value: 15, unit: 'in' },
        { kind: 'upper_arm', side: 'left', value: 15, unit: 'in' },
      ],
      /both once and by side/,
    );
  });

  it('refuses an empty request and a value that is not a finite number', () => {
    refused([], /must not be empty/);
    refused([{ kind: 'chest', value: Number.NaN, unit: 'in' }], /must be a number/);
  });
});

describe('body-fat methods in findMeasurementProblem (#2071)', () => {
  it('accepts two methods of body fat on one date', () => {
    ok([
      { kind: 'body_fat', value: 14, unit: '%', method: 'dexa' },
      { kind: 'body_fat', value: 16, unit: '%', method: 'calipers' },
    ]);
  });

  it('reads a body-fat value with no method as not recorded, so it clashes with an explicit one', () => {
    refused(
      [
        { kind: 'body_fat', value: 14, unit: '%' },
        { kind: 'body_fat', value: 15, unit: '%', method: 'not_recorded' },
      ],
      /more than once/,
    );
    refused(
      [
        { kind: 'body_fat', value: 14, unit: '%', method: 'dexa' },
        { kind: 'body_fat', value: 15, unit: '%', method: 'dexa' },
      ],
      /more than once/,
    );
  });

  it('refuses a calculated method, a method that is not on the list, and a method on another kind', () => {
    refused([{ kind: 'body_fat', value: 14, unit: '%', method: 'us_navy' }], /is calculated by the app, not recorded/);
    refused([{ kind: 'body_fat', value: 14, unit: '%', method: 'relative_fat_mass' }], /calculated/);
    refused([{ kind: 'body_fat', value: 14, unit: '%', method: 'jackson_pollock_7' }], /jackson_pollock_7 is calculated by the app, not recorded/);
    refused([{ kind: 'body_fat', value: 14, unit: '%', method: 'guess' as unknown as 'dexa' }], /method must be one of/);
    refused([{ kind: 'chest', value: 40, unit: 'in', method: 'dexa' }], /Chest has no method/);
  });
});

describe('bodyFatMethodOf (#2071)', () => {
  it('gives body fat its method or not_recorded, and every other kind none', () => {
    expect(bodyFatMethodOf({ kind: 'body_fat', method: 'dexa' })).toBe('dexa');
    expect(bodyFatMethodOf({ kind: 'body_fat' })).toBe('not_recorded');
    expect(bodyFatMethodOf({ kind: 'chest' })).toBeUndefined();
  });
});
