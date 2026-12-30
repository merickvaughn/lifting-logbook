import { bodyWeightError, weighInSave, weighInSavedMessage } from './measurements';

describe('weighInSave (#3284)', () => {
  it('refuses an empty weight, 0 or less, or a non-number', () => {
    for (const raw of ['', '  ', '0', '-3', 'abc']) {
      expect(weighInSave(raw)).toEqual({ kind: 'invalid', message: 'Enter a weight above 0.' });
    }
  });

  it('saves nothing when an edit keeps the weight it was filled with', () => {
    expect(weighInSave('180.0', '180')).toEqual({ kind: 'unchanged' });
  });

  it('saves a new weight', () => {
    expect(weighInSave('181.5', '180')).toEqual({ kind: 'save', value: 181.5 });
    expect(weighInSave('181.5')).toEqual({ kind: 'save', value: 181.5 });
  });
});

describe('weighInSavedMessage (#2872)', () => {
  const entries = [{ date: '2026-12-01', weight: 180, unit: 'lbs' as const }];

  it('names what it replaced', () => {
    expect(weighInSavedMessage(entries, '2026-12-01', 181, 'lbs')).toBe('Saved 181 lbs for 2026-12-01, replacing 180 lbs.');
    expect(weighInSavedMessage(entries, '2026-12-01', 180, 'lbs')).toBe('Saved 180 lbs for 2026-12-01, the weight it already had.');
    expect(weighInSavedMessage(entries, '2026-12-02', 179, 'lbs')).toBe('Saved 179 lbs for 2026-12-02.');
  });
});

describe('bodyWeightError', () => {
  it('shows the API reason for a rejected request', () => {
    const err = Object.assign(new Error('Weight must be under 1500.'), { status: 422, body: { message: 'Weight must be under 1500.' } });
    expect(bodyWeightError(err, 'fallback')).toBe('Weight must be under 1500.');
  });

  it('falls back for anything else', () => {
    expect(bodyWeightError(Object.assign(new Error('x'), { status: 401, body: { message: 'x' } }), 'fallback')).toBe('fallback');
    expect(bodyWeightError(Object.assign(new Error('x'), { status: 400 }), 'fallback')).toBe('fallback');
    expect(bodyWeightError('nope', 'fallback')).toBe('fallback');
  });
});
