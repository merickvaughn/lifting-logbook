import { DEFAULT_PHYSIQUE_SETTINGS } from '@lifting-logbook/core';
import type { PhysiqueSettingsResponse } from '@lifting-logbook/types';
import { ageYearOld, convertRangeEdges, physiqueFields, physiqueUpdate } from './physiqueSettings';

// spec: requirement-328

const STORED: PhysiqueSettingsResponse = {
  age: 34,
  ageSetOn: '2026-01-02',
  settings: DEFAULT_PHYSIQUE_SETTINGS,
  maintenanceRange: { bottom: 170, top: 180, unit: 'lbs' },
};

describe('physiqueFields', () => {
  it('shows the stored values as text', () => {
    const f = physiqueFields(STORED, 'kg');
    expect(f.age).toBe('34');
    expect([f.rangeBottom, f.rangeTop, f.rangeUnit]).toEqual(['170', '180', 'lbs']);
    expect(f.leftRightPercent).toBe(String(DEFAULT_PHYSIQUE_SETTINGS.leftRight.thresholdPercent));
  });

  it('starts a range not yet set in the lifter’s unit, with empty edges and no age', () => {
    const f = physiqueFields({ ...STORED, age: null, maintenanceRange: null }, 'kg');
    expect([f.age, f.rangeBottom, f.rangeTop, f.rangeUnit]).toEqual(['', '', '', 'kg']);
  });
});

describe('physiqueUpdate', () => {
  it('sends the settings whole, and the age and range only when they changed', () => {
    const f = physiqueFields(STORED, 'lbs');
    const same = physiqueUpdate({ ...f, age: '34.0' }, STORED);
    expect(same).toEqual({ body: { settings: expect.any(Object) } });
    const changed = physiqueUpdate({ ...f, age: '35', rangeTop: '185' }, STORED);
    expect(changed).toMatchObject({ body: { age: 35, maintenanceRange: { bottom: 170, top: 185, unit: 'lbs' } } });
  });

  it('clears the age and the range when emptied', () => {
    const f = physiqueFields(STORED, 'lbs');
    expect(physiqueUpdate({ ...f, age: '', rangeBottom: '', rangeTop: '' }, STORED)).toMatchObject({
      body: { age: null, maintenanceRange: null },
    });
  });

  it('names the field of the first bad value', () => {
    const f = physiqueFields(STORED, 'lbs');
    expect(physiqueUpdate({ ...f, age: '34.5' }, STORED)).toEqual({
      problem: { message: expect.stringMatching(/^Age must be a whole number from/), field: 'age' },
    });
    expect(physiqueUpdate({ ...f, rangeTop: '' }, STORED)).toEqual({
      problem: {
        message: 'Enter both the bottom and the top of the range, or leave both empty to clear it.',
        field: 'rangeTop',
      },
    });
    expect(physiqueUpdate({ ...f, leftRightPercent: 'abc' }, STORED)).toMatchObject({ problem: { field: 'leftRightPercent' } });
    expect(
      physiqueUpdate({ ...f, bands: { ...f.bands, chest_to_waist: { min: '1.5', max: '1.2' } } }, STORED),
    ).toMatchObject({ problem: { message: expect.stringMatching(/the lowest must not be above the highest\.$/), field: 'chest_to_waist.min' } });
  });

  it('sends a band with only one end set', () => {
    const f = physiqueFields(STORED, 'lbs');
    const result = physiqueUpdate({ ...f, bands: { ...f.bands, shoulders_to_waist: { min: '1.4', max: '' } } }, STORED);
    expect(result).toMatchObject({ body: { settings: { ratio: { bands: { shoulders_to_waist: { min: 1.4 } } } } } });
  });
});

describe('convertRangeEdges', () => {
  it('converts typed edges to the new unit, leaving text that isn’t a number', () => {
    expect(convertRangeEdges({ bottom: '160', top: 'x', unit: 'lbs' }, 'kg')).toEqual({ bottom: '72.57', top: 'x', unit: 'kg' });
  });

  it('keeps an accepted edge accepted at the new unit’s bounds', () => {
    // 20 lb is the lowest lb edge; 9.07 kg would be under it, so it becomes the lowest kg edge.
    const { bottom } = convertRangeEdges({ bottom: '20', top: '', unit: 'lbs' }, 'kg');
    expect(Number(bottom)).toBeGreaterThanOrEqual(9.08);
  });
});

describe('ageYearOld', () => {
  it('is true from the first anniversary on', () => {
    expect(ageYearOld('2025-12-30', '2026-12-29')).toBe(false);
    expect(ageYearOld('2025-12-30', '2026-12-30')).toBe(true);
  });
});
