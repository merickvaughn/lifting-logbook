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

import { fetchAllLiftMetadata } from '@/lib/api';
import MacrocycleProgramPage from './page';

const mockedMetadata = fetchAllLiftMetadata as unknown as jest.Mock;

async function render() {
  const page = await MacrocycleProgramPage({ params: Promise.resolve({ macrocycleNum: '1' }) });
  return renderToStaticMarkup(page as ReactElement);
}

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
});
