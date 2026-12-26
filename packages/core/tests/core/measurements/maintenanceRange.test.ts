import { convertWeight } from '../../../src/utils/weightUnit';
import { findMaintenanceRangeProblem, maintenanceRangeLimits } from '../../../src/measurements';

describe('findMaintenanceRangeProblem (#2874)', () => {
  it('accepts a bottom below the top inside the weigh-in bounds, in lb or kg', () => {
    expect(findMaintenanceRangeProblem({ bottom: 160, top: 175, unit: 'lbs' })).toBeNull();
    expect(findMaintenanceRangeProblem({ bottom: 72.5, top: 79.4, unit: 'kg' })).toBeNull();
    // The bounds themselves are inside.
    expect(findMaintenanceRangeProblem({ bottom: 20, top: 1000, unit: 'lbs' })).toBeNull();
    expect(findMaintenanceRangeProblem({ bottom: 9.08, top: 453.59, unit: 'kg' })).toBeNull();
  });

  it('refuses a bottom that is not below the top', () => {
    const problem = { message: 'The bottom must be below the top.', edge: 'bottom' };
    expect(findMaintenanceRangeProblem({ bottom: 175, top: 160, unit: 'lbs' })).toEqual(problem);
    expect(findMaintenanceRangeProblem({ bottom: 170, top: 170, unit: 'lbs' })).toEqual(problem);
  });

  it('refuses an edge outside the weigh-in bounds, naming the bounds in the range unit', () => {
    expect(findMaintenanceRangeProblem({ bottom: 19, top: 175, unit: 'lbs' })).toEqual({
      message: 'The bottom must be a weight from 20 lbs to 1000 lbs.',
      edge: 'bottom',
    });
    expect(findMaintenanceRangeProblem({ bottom: 160, top: 1001, unit: 'lbs' })).toEqual({
      message: 'The top must be a weight from 20 lbs to 1000 lbs.',
      edge: 'top',
    });
    // 500 kg is about 1102 lb: inside 1000 as a number, outside once converted.
    expect(findMaintenanceRangeProblem({ bottom: 70, top: 500, unit: 'kg' })).toEqual({
      message: 'The top must be a weight from 9.08 kg to 453.59 kg.',
      edge: 'top',
    });
  });

  it('refuses 9.07 kg, which is under 20 lb, so the kg bounds it names are ones it accepts', () => {
    expect(convertWeight(9.07, 'kg', 'lbs')).toBeLessThan(20);
    expect(findMaintenanceRangeProblem({ bottom: 9.07, top: 80, unit: 'kg' })?.message).toBe(
      'The bottom must be a weight from 9.08 kg to 453.59 kg.',
    );
    for (const unit of ['lbs', 'kg'] as const) {
      const { min, max } = maintenanceRangeLimits(unit);
      expect(convertWeight(min, unit, 'lbs')).toBeGreaterThanOrEqual(20);
      expect(convertWeight(max, unit, 'lbs')).toBeLessThanOrEqual(1000);
      expect(findMaintenanceRangeProblem({ bottom: min, top: max, unit })).toBeNull();
    }
  });

  it('refuses a value that is not a number', () => {
    expect(findMaintenanceRangeProblem({ bottom: Number.NaN, top: 175, unit: 'lbs' })?.message).toMatch(/^The bottom must be/);
  });
});
