import { findPairs, parseBackup, parsePlan } from './repair-duplicate-training-maxes';

const max = (id: string, lift: string, weight: number, date: string, program = 'p1') => ({
  id, program, lift, weight, dateUpdated: new Date(date),
});

describe('findPairs (#3558)', () => {
  it('lists two spellings of one catalog lift in one program, oldest first, with an empty keep', () => {
    const pairs = findPairs([
      max('b', 'Back Squat', 305, '2026-11-02'),
      max('a', 'Squat', 325, '2026-10-01'),
      max('c', 'Bench Press', 225, '2026-10-01'),
    ]);
    expect(pairs).toEqual([
      {
        program: 'p1',
        catalogLift: 'back-squat',
        keep: '',
        maxes: [
          { id: 'a', lift: 'Squat', weight: 325, dateUpdated: '2026-10-01T00:00:00.000Z' },
          { id: 'b', lift: 'Back Squat', weight: 305, dateUpdated: '2026-11-02T00:00:00.000Z' },
        ],
      },
    ]);
  });

  it('pairs no spellings across programs, and no custom lifts', () => {
    expect(
      findPairs([
        max('a', 'Squat', 325, '2026-10-01', 'p1'),
        max('b', 'Back Squat', 305, '2026-10-01', 'p2'),
        max('c', 'My Lift', 100, '2026-10-01'),
        max('d', 'my lift', 90, '2026-10-01'),
      ]),
    ).toEqual([]);
  });
});

describe('parsePlan (#3558)', () => {
  const pair = {
    program: 'p1',
    catalogLift: 'back-squat',
    keep: 'a',
    maxes: [
      { id: 'a', lift: 'Squat', weight: 325, dateUpdated: '2026-10-01T00:00:00.000Z' },
      { id: 'b', lift: 'Back Squat', weight: 305, dateUpdated: '2026-11-02T00:00:00.000Z' },
    ],
  };
  const plan = { userId: 'u', madeAt: '2027-01-01T00:00:00Z', pairs: [pair] };

  it('accepts a plan with a keep for every pair', () => {
    expect(parsePlan(plan)).toEqual(plan);
  });

  it.each([
    ['an empty keep', { ...plan, pairs: [{ ...pair, keep: '' }] }, 'keep is empty'],
    ['a keep from outside the pair', { ...plan, pairs: [{ ...pair, keep: 'z' }] }, "keep z isn't one of this pair's maxes"],
    ['a pair of one', { ...plan, pairs: [{ ...pair, maxes: [pair.maxes[0]] }] }, 'at least two maxes'],
    ['a max with no date', { ...plan, pairs: [{ ...pair, maxes: [pair.maxes[0], { ...pair.maxes[1], dateUpdated: 'never' }] }] }, 'dateUpdated'],
    ['a max in two pairs', { ...plan, pairs: [pair, { ...pair, program: 'p2' }] }, 'listed twice'],
    ['no user', { ...plan, userId: '' }, 'userId'],
  ])('refuses a plan with %s', (_, bad, message) => {
    expect(() => parsePlan(bad)).toThrow(message);
  });

  it('names every unfilled pair at once', () => {
    const blank = { ...plan, pairs: [{ ...pair, keep: '' }, { ...pair, program: 'p2', keep: '', maxes: [{ ...pair.maxes[0], id: 'c' }, { ...pair.maxes[1], id: 'd' }] }] };
    expect(() => parsePlan(blank)).toThrow(/pair 1 .*keep is empty[\s\S]*pair 2 .*keep is empty/);
  });
});

describe('parseBackup (#3558)', () => {
  const backup = {
    userId: 'u',
    capturedAt: '2027-01-01T00:00:00Z',
    deleted: [{ id: 'b', userId: 'u', program: 'p1', lift: 'Back Squat', weight: 305, dateUpdated: '2026-11-02T00:00:00.000Z' }],
  };

  it('accepts a backup the repair wrote', () => {
    expect(parseBackup(backup)).toEqual(backup);
  });

  it.each([
    ['no deleted rows', { ...backup, deleted: undefined }],
    ['a row of another user', { ...backup, deleted: [{ ...backup.deleted[0], userId: 'v' }] }],
    ['a row with no weight', { ...backup, deleted: [{ ...backup.deleted[0], weight: undefined }] }],
  ])('refuses a backup with %s', (_, bad) => {
    expect(() => parseBackup(bad)).toThrow();
  });
});
