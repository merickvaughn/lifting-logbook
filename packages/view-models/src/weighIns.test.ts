import { bodyWeightError, weighInSave, weighInSavedMessage, weightChartLabel } from './measurements';

describe('weightChartLabel (#3366)', () => {
  const chart = { min: 180, max: 182, flat: false, first: '2026-12-01', last: '2026-12-15' };
  it('gives the dates, the range, how many weigh-ins and the latest', () => {
    const points = [
      { date: '2026-12-01', value: 182 },
      { date: '2026-12-15', value: 180.5 },
    ];
    expect(weightChartLabel(points, chart, 'lbs')).toBe(
      'Body weight from 2026-12-01 to 2026-12-15, between 180 and 182 lbs: 2 weigh-ins, the latest 180.5 lbs',
    );
  });
  it('says a flat line is steady, and counts one weigh-in as one', () => {
    expect(weightChartLabel([{ date: '2026-12-01', value: 80 }], { ...chart, min: 80, max: 80, flat: true, last: '2026-12-01' }, 'kg')).toBe(
      'Body weight from 2026-12-01 to 2026-12-01, steady at 80 kg: 1 weigh-in, the latest 80 kg',
    );
  });
});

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
