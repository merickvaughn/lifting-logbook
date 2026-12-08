import type { ImportError } from '@lifting-logbook/types';
import { isLiftNameError } from './import-error-codes';

function err(overrides: Partial<ImportError> = {}): ImportError {
  return { row: 1, code: 'weight-invalid', message: 'weight is not a number', ...overrides };
}

describe('isLiftNameError', () => {
  it('is true for unrecognized-lift', () => {
    expect(isLiftNameError(err({ code: 'unrecognized-lift', field: 'lift' }))).toBe(true);
  });

  it('is true for lift-empty', () => {
    expect(isLiftNameError(err({ code: 'lift-empty', field: 'lift' }))).toBe(true);
  });

  it('is false for every other code', () => {
    expect(isLiftNameError(err({ code: 'weight-invalid', field: 'weight' }))).toBe(false);
    expect(isLiftNameError(err({ code: 'date-invalid', field: 'date' }))).toBe(false);
    expect(isLiftNameError(err({ code: 'row-limit-exceeded' }))).toBe(false);
  });
});
