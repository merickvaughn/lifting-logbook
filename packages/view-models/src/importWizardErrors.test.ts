import { changedCounts, regroupFor, rowErrorsFrom } from './importWizardErrors';

const rows = [
  { row: 2, code: 'weight-invalid', message: 'bad weight' },
  { row: 3, code: 'weight-invalid', message: 'bad weight' },
  { row: 4, code: 'lift-empty', message: 'no lift' },
];
const refused = (body: Record<string, unknown>, code?: string) => ({ status: 400, code, body, withMessage: (m: string) => new Error(m) });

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
    // An error that isn't the API's reads as null.
    expect(rowErrorsFrom(null)).toBeNull();
  });
});

describe('regroupFor and changedCounts (#1254, #1182)', () => {
  it('regroups a breakdown the server refused, and nothing else', () => {
    expect(regroupFor(refused({}, 'breakdown-mismatch'))?.code).toBe('breakdown-mismatch');
    expect(regroupFor(refused({}, 'continue-refused'))?.code).toBe('continue-refused');
    expect(regroupFor(refused({}, 'other'))).toBeNull();
    expect(regroupFor(null)).toBeNull();
  });

  it('reads the counts a changed-counts refusal sends, and only whole ones', () => {
    const counts = { sets: 4, macrocycles: 1, current: 0, shortened: 2 };
    expect(changedCounts(refused({ counts }, 'overwrite-counts-changed'))).toEqual(counts);
    expect(changedCounts(refused({ counts: { sets: 4 } }, 'overwrite-counts-changed'))).toBeNull();
    expect(changedCounts(refused({ counts }, 'breakdown-mismatch'))).toBeNull();
  });
});
