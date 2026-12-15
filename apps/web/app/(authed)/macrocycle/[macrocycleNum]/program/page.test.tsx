import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';

jest.mock('@/lib/api', () => ({
  fetchMacrocycleDashboard: jest.fn().mockResolvedValue({ macrocycleNum: 1, currentWeekType: 'training' }),
  fetchProgramSpec: jest.fn().mockResolvedValue([
    { week: 1, offset: 0, lift: 'Bench Press', order: 1, sets: 3, reps: 5, amrap: false, warmUpPct: '', wtDecrementPct: 0, activation: '' },
    { week: 2, offset: 0, lift: 'Bench Press', order: 1, sets: 3, reps: 5, amrap: false, warmUpPct: '', wtDecrementPct: 0, activation: '' },
  ]),
  fetchAllLiftMetadata: jest.fn(),
  fetchCustomLifts: jest.fn().mockResolvedValue([]),
}));

jest.mock('@/lib/active-program', () => ({
  getActiveProgram: jest.fn().mockResolvedValue('leangains'),
}));

jest.mock('@/lib/loadWorkoutPlan', () => ({
  loadComplexes: jest.fn().mockResolvedValue([]),
}));

jest.mock('next/navigation', () => ({
  notFound: jest.fn(() => {
    throw new Error('NOT_FOUND');
  }),
  redirect: jest.fn(() => {
    throw new Error('REDIRECT');
  }),
}));

// Not under test; it imports the client API.
jest.mock('./LiftRecordsImportForm', () => ({
  __esModule: true,
  default: () => null,
}));

import { fetchAllLiftMetadata, fetchProgramSpec } from '@/lib/api';
import { loadComplexes } from '@/lib/loadWorkoutPlan';
import MacrocycleProgramPage from './page';

const mockedMetadata = fetchAllLiftMetadata as unknown as jest.Mock;

async function render() {
  const page = await MacrocycleProgramPage({ params: Promise.resolve({ macrocycleNum: '1' }) });
  return renderToStaticMarkup(page as ReactElement);
}

describe('MacrocycleProgramPage — heading levels (#2230)', () => {
  it('puts its section headings one level below the h1', async () => {
    mockedMetadata.mockResolvedValue([]);
    const html = await render();
    expect(html).toMatch(/<h2[^>]*>\s*Lifts\b/);
    expect(html).toMatch(/<h2[^>]*>Sets per week<\/h2>/);
    expect(html).toMatch(/<h2[^>]*>Focus work<\/h2>/);
    expect(html).not.toMatch(/<h3/);
  });
});

describe('MacrocycleProgramPage — weekly sets (#1018)', () => {
  it("counts the program's weekly sets per muscle", async () => {
    mockedMetadata.mockResolvedValue([]);
    const html = await render();
    expect(html).toContain('Weekly working sets by muscle group');
    expect(html).toMatch(/<th scope="row"[^>]*>Chest<\/th><td[^>]*>3<\/td>/);
    expect(html).not.toContain('muscle settings didn’t load');
  });

  it('still counts, by built-in muscles, and says so, when the muscle settings fail to load', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockedMetadata.mockRejectedValue(new Error('API down'));
    const html = await render();
    // A data-level check: the fallback still yields the counts, not an empty table.
    expect(html).toMatch(/<th scope="row"[^>]*>Chest<\/th><td[^>]*>3<\/td>/);
    expect(html).toContain('Your muscle settings didn’t load');
    expect(error).toHaveBeenCalledWith(
      '[MacrocycleProgramPage] lift metadata fetch failed; counting sets by built-in muscle defaults',
      expect.any(Error),
    );
    error.mockRestore();
  });

  it("counts a round of the lifter's own complex as a set of each of its lifts (#2082)", async () => {
    mockedMetadata.mockResolvedValue([]);
    jest.mocked(fetchProgramSpec).mockResolvedValueOnce([
      { week: 1, offset: 0, lift: 'complex:c-bear', order: 1, sets: 4, reps: 1, amrap: false, warmUpPct: '', wtDecrementPct: 0, activation: '' },
    ] as never);
    jest.mocked(loadComplexes).mockResolvedValueOnce([
      {
        id: 'c-bear',
        name: 'Bear',
        components: [
          { lift: 'Deadlift', reps: 1, name: 'Deadlift' },
          { lift: 'Front Squat', reps: 1, name: 'Front Squat' },
        ],
        interval: null,
        trainingMax: null,
        createdAt: '2026-11-27T00:00:00.000Z',
      },
    ]);
    const html = await render();
    expect(html).not.toContain('complex:');
    expect(html).not.toContain('No muscle assigned, so not in the totals above');
    // Quads: 4 sets of Front Squat (primary) and half credit for 4 of Deadlift (secondary).
    expect(html).toMatch(/<th scope="row"[^>]*>Quads<\/th><td[^>]*>6<\/td>/);
  });
});
