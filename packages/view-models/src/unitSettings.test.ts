import {
  lengthUnitAfterWeightChange,
  midThighBounds,
  midThighShown,
  parseMidThighDistance,
  unitsUpdate,
} from './unitSettings';

const saved = { unit: 'lbs', lengthUnit: 'in' } as const;

describe('lengthUnitAfterWeightChange (#1866)', () => {
  it('follows the weight unit while the lifter hasn’t picked a length unit', () => {
    expect(lengthUnitAfterWeightChange('kg', 'in', saved, false)).toBe('cm');
  });

  it('goes back to the saved length unit when the weight unit goes back', () => {
    expect(lengthUnitAfterWeightChange('lbs', 'cm', { unit: 'lbs', lengthUnit: 'cm' }, false)).toBe('cm');
  });

  it('keeps a length unit the lifter picked', () => {
    expect(lengthUnitAfterWeightChange('kg', 'in', saved, true)).toBe('in');
  });
});

describe('unitsUpdate', () => {
  it('sends the weight unit alone when neither unit changed', () => {
    expect(unitsUpdate('lbs', 'in', saved)).toEqual({ unit: 'lbs' });
  });

  it('sends both when either changed', () => {
    expect(unitsUpdate('kg', 'cm', saved)).toEqual({ unit: 'kg', lengthUnit: 'cm' });
    expect(unitsUpdate('lbs', 'cm', saved)).toEqual({ unit: 'lbs', lengthUnit: 'cm' });
  });
});

describe('mid-thigh distance (#2272)', () => {
  it('shows cm in the length unit to a tenth', () => {
    expect(midThighShown(15.24, 'in')).toBe(6);
    expect(midThighShown(15.24, 'cm')).toBe(15.2);
  });

  it('rounds the API’s limits inward', () => {
    expect(midThighBounds('cm')).toEqual({ min: 5, max: 30 });
    expect(midThighBounds('in')).toEqual({ min: 2, max: 11.8 });
  });

  it('saves the typed distance in cm', () => {
    expect(parseMidThighDistance('6', 'in')).toEqual({ cm: 15.24 });
    expect(parseMidThighDistance('15.24', 'cm')).toEqual({ cm: 15.24 });
  });

  it.each(['', ' ', 'abc', '1.9', '12'])('refuses %p in inches with the range', (text) => {
    expect(parseMidThighDistance(text, 'in')).toEqual({ error: 'Enter a distance from 2 to 11.8 in.' });
  });
});
