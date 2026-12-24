import type { WeightUnit } from '@lifting-logbook/types';
import { findMaintenanceRangeProblem } from '../../../src/measurements';

describe('findMaintenanceRangeProblem (#2874)', () => {
  it('accepts a bottom below the top inside the weigh-in bounds, in lb or kg', () => {
    expect(findMaintenanceRangeProblem({ bottom: 160, top: 175, unit: 'lbs' })).toBeNull();
    expect(findMaintenanceRangeProblem({ bottom: 72.5, top: 79.4, unit: 'kg' })).toBeNull();
    // The bounds themselves are inside.
    expect(findMaintenanceRangeProblem({ bottom: 20, top: 1000, unit: 'lbs' })).toBeNull();
  });

  it('refuses a bottom that is not below the top', () => {
    expect(findMaintenanceRangeProblem({ bottom: 175, top: 160, unit: 'lbs' })).toBe('The bottom must be below the top.');
    expect(findMaintenanceRangeProblem({ bottom: 170, top: 170, unit: 'lbs' })).toBe('The bottom must be below the top.');
  });

  it('refuses an edge outside the weigh-in bounds, naming the bounds in the range unit', () => {
    expect(findMaintenanceRangeProblem({ bottom: 19, top: 175, unit: 'lbs' })).toBe(
      'The bottom must be a weight from 20 lbs to 1000 lbs.',
    );
    expect(findMaintenanceRangeProblem({ bottom: 160, top: 1001, unit: 'lbs' })).toBe(
      'The top must be a weight from 20 lbs to 1000 lbs.',
    );
    // 500 kg is about 1102 lb: inside 1000 as a number, outside once converted.
    expect(findMaintenanceRangeProblem({ bottom: 70, top: 500, unit: 'kg' })).toBe(
      'The top must be a weight from 9.07 kg to 453.59 kg.',
    );
  });

  it('refuses a value that is not a number, and a unit that is not a weight unit', () => {
    expect(findMaintenanceRangeProblem({ bottom: Number.NaN, top: 175, unit: 'lbs' })).toMatch(/^The bottom must be/);
    expect(findMaintenanceRangeProblem({ bottom: 160, top: 175, unit: 'st' as WeightUnit })).toBe('The unit must be lbs or kg.');
  });
});
