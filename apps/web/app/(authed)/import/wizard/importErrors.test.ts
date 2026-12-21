import { ApiClientError } from '@lifting-logbook/api-client';
import { rowErrorsFrom } from './importErrors';

const rows = [
  { row: 2, code: 'weight-invalid', message: 'bad weight' },
  { row: 3, code: 'weight-invalid', message: 'bad weight' },
  { row: 4, code: 'lift-empty', message: 'no lift' },
];
const refused = (body: Record<string, unknown>) => new ApiClientError('Validation failed', 400, undefined, body);

describe('rowErrorsFrom (#928)', () => {
  it('keeps the total and codes the server sent', () => {
    expect(rowErrorsFrom(refused({ errors: rows, errorTotal: 40, errorCodes: ['weight-invalid', 'unrecognized-lift'] }))).toEqual({
      errors: rows,
      errorTotal: 40,
      errorCodes: ['weight-invalid', 'unrecognized-lift'],
    });
  });

  // A server from before #928 sent every error with no total or codes.
  it('counts the total and codes from the rows when the server sends neither', () => {
    expect(rowErrorsFrom(refused({ errors: rows }))).toEqual({
      errors: rows,
      errorTotal: 3,
      errorCodes: ['weight-invalid', 'lift-empty'],
    });
  });

  it('returns null for a refusal with no rows', () => {
    expect(rowErrorsFrom(refused({ message: 'no' }))).toBeNull();
    expect(rowErrorsFrom(new Error('network'))).toBeNull();
  });
});
