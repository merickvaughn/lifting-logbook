/**
 * A past workout's bodyweight sets read the weigh-in on the workout's own date (#1628), rendered
 * through the real logger: `page.test.tsx` stubs the logger to read its props, so this file
 * renders what the lifter sees.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';

jest.mock('@/lib/api', () => ({
  fetchWorkout: jest.fn(),
  fetchProgramSpec: jest.fn(),
  fetchTrainingMaxes: jest.fn(),
  fetchModificationMaxes: jest.fn().mockResolvedValue([]),
  fetchLiftModificationsByLift: jest.fn().mockResolvedValue({}),
  fetchBodyWeights: jest.fn(),
  fetchLiftRecords: jest.fn().mockResolvedValue([]),
  fetchFocusPlan: jest.fn().mockResolvedValue({ groups: [] }),
  fetchCustomLifts: jest.fn().mockResolvedValue([]),
  fetchAllLiftMetadata: jest.fn().mockResolvedValue([]),
  fetchBarbellComplexes: jest.fn().mockResolvedValue([]),
}));
jest.mock('@/lib/active-program', () => ({
  getActiveProgram: jest.fn().mockResolvedValue('5-3-1'),
  getUserSettings: jest.fn().mockResolvedValue({ defaultProgression: null, defaultWeightIncrement: null }),
}));
jest.mock('@/lib/preferences', () => ({ getPreferredUnit: jest.fn().mockResolvedValue('lbs') }));
jest.mock('@/lib/userToday', () => ({ getUserToday: jest.fn().mockResolvedValue('2026-01-10') }));
jest.mock('next/navigation', () => ({
  notFound: jest.fn(() => {
    throw new Error('NOT_FOUND');
  }),
  redirect: jest.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
  useRouter: () => ({ push: jest.fn() }),
}));
// A static render runs no effects, so the logger never calls these.
jest.mock('@/lib/client-api', () => ({
  endWorkout: jest.fn(() => Promise.resolve()),}));

import type { BodyWeightResponse } from '@lifting-logbook/types';
import { fetchBodyWeights, fetchProgramSpec, fetchTrainingMaxes, fetchWorkout } from '@/lib/api';
import WorkoutLoggingPage from './page';

const LOGGED_ON = '2025-12-18';

/** The API's range read: the weigh-ins dated from `from` to `to`. */
function weighIns(entries: BodyWeightResponse[]) {
  jest
    .mocked(fetchBodyWeights)
    .mockImplementation(async ({ from, to } = {}) =>
      entries.filter((e) => (!from || e.date >= from) && (!to || e.date <= to)),
    );
}

/** A Chin-up workout logged on Dec 18, its one set stored as `set`. */
function seedChinUps(set: { weight: number; loggedBodyWeight?: number }) {
  jest.mocked(fetchWorkout).mockResolvedValue({
    program: '5-3-1',
    macrocycleNum: 1,
    workoutNum: 1,
    week: 1,
    // The first logged set's date, as the API dates a logged workout.
    date: LOGGED_ON,
    skipped: false,
    lifts: [
      {
        lift: 'Chin-up',
        // The API's contract for "these sets are logged records".
        planned: false,
        sets: [{ id: `5-3-1-1-1-20251218-Chin-up-1`, setNum: 1, reps: 5, amrap: false, notes: '', ...set }],
      },
    ],
  });
  jest.mocked(fetchProgramSpec).mockResolvedValue([
    { week: 1, lift: 'Chin-up', order: 1, offset: 0, increment: 5, sets: 1, reps: 5, amrap: false, warmUpPct: '', wtDecrementPct: 0, activation: '' },
  ]);
  jest
    .mocked(fetchTrainingMaxes)
    .mockResolvedValue([{ lift: 'Chin-up', weight: 245, unit: 'lbs', dateUpdated: '2025-12-01' }]);
}

async function renderPage(): Promise<string> {
  const element = (await WorkoutLoggingPage({
    params: Promise.resolve({ macrocycleNum: '1', workoutNum: '1' }),
  })) as ReactElement;
  return renderToStaticMarkup(element);
}

describe("WorkoutLoggingPage — a past workout reads its own date's weigh-in (#1628)", () => {
  beforeEach(() => jest.clearAllMocks());

  it('shows an imported total-load set as added weight, less that date’s weigh-in', async () => {
    seedChinUps({ weight: 245 });
    weighIns([
      { date: LOGGED_ON, weight: 178.6, unit: 'lbs' },
      { date: '2026-01-05', weight: 181, unit: 'lbs' },
    ]);

    const html = await renderPage();

    expect(html).toContain('+66.4 lbs × 5');
    expect(fetchBodyWeights).toHaveBeenCalledWith({ from: LOGGED_ON, to: LOGGED_ON });
  });

  it('says the body weight is not logged when only a later date has a weigh-in', async () => {
    seedChinUps({ weight: 245 });
    weighIns([{ date: '2026-01-05', weight: 181, unit: 'lbs' }]);

    const html = await renderPage();

    expect(html).toContain('245 lbs total, body weight not logged × 5');
    expect(html).not.toContain('+64');
  });

  it('shows a set the logger stored as added load as it was logged, whatever the weigh-ins', async () => {
    seedChinUps({ weight: 66.4, loggedBodyWeight: 178.6 });
    weighIns([{ date: '2026-01-05', weight: 181, unit: 'lbs' }]);

    expect(await renderPage()).toContain('+66.4 lbs × 5');
  });
});
