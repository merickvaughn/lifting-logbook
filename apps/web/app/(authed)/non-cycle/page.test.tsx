import type { ReactElement } from 'react';
import type { NonCycleWorkoutResponse } from '@lifting-logbook/types';

jest.mock('@/lib/api', () => ({
  fetchAllLiftMetadata: jest.fn(),
  fetchBarbellComplexes: jest.fn(),
  fetchCustomLifts: jest.fn(),
  fetchLiftCatalog: jest.fn(),
  fetchMacrocycleDashboard: jest.fn(),
  fetchMacrocycles: jest.fn(),
  fetchNonCycleWorkout: jest.fn(),
  fetchPhaseStretches: jest.fn(),
  fetchProgramSpec: jest.fn(),
}));
jest.mock('@/lib/active-program', () => ({
  getActiveProgram: jest.fn().mockResolvedValue('5-3-1'),
}));
jest.mock('@/lib/preferences', () => ({
  getPreferredUnit: jest.fn().mockResolvedValue('kg'),
}));
jest.mock('next/navigation', () => ({
  notFound: jest.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
}));
jest.mock('./NonCycleWorkout', () => ({ __esModule: true, default: () => null }));

import {
  fetchAllLiftMetadata,
  fetchBarbellComplexes,
  fetchCustomLifts,
  fetchLiftCatalog,
  fetchMacrocycleDashboard,
  fetchMacrocycles,
  fetchNonCycleWorkout,
  fetchPhaseStretches,
  fetchProgramSpec,
} from '@/lib/api';
import NewNonCycleWorkoutPage from './new/page';
import NonCycleWorkoutPage from './[workoutNum]/page';

const WORKOUT: NonCycleWorkoutResponse = { workoutNum: 2, date: '2026-11-10', macrocycleId: 'mc', records: [] };
const props = (element: unknown) => (element as ReactElement<Record<string, unknown>>).props;

describe('non-cycle workout pages (#1184)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (fetchAllLiftMetadata as jest.Mock).mockResolvedValue([]);
    (fetchBarbellComplexes as jest.Mock).mockResolvedValue([]);
    (fetchCustomLifts as jest.Mock).mockResolvedValue([]);
    (fetchPhaseStretches as jest.Mock).mockResolvedValue([]);
    (fetchMacrocycleDashboard as jest.Mock).mockResolvedValue(null);
    (fetchMacrocycles as jest.Mock).mockResolvedValue([]);
    (fetchProgramSpec as jest.Mock).mockResolvedValue([]);
  });

  it('offers the current macrocycle’s empty workouts to add the workout to, and none when they can’t be read (#2790)', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    (fetchLiftCatalog as jest.Mock).mockResolvedValue([]);
    (fetchNonCycleWorkout as jest.Mock).mockResolvedValue(WORKOUT);
    // One spec day a week for 5/3/1's 12 weeks: workout 1 is logged, workout 2 skipped.
    (fetchProgramSpec as jest.Mock).mockResolvedValue([
      { program: '5-3-1', week: 1, offset: 0, lift: 'Squat', order: 1, sets: 3, reps: 5, amrap: false, warmUpPct: '', wtDecrementPct: 0, activation: '', increment: 5 },
    ]);
    (fetchMacrocycleDashboard as jest.Mock).mockResolvedValue({
      program: '5-3-1', macrocycleNum: 3, macrocycleStartDate: '2026-11-02', weeks: [], currentWeekType: 'training',
      dateOverrides: {}, loggedDates: { 1: '2026-11-02' }, skippedWorkoutNums: [2], completedWorkoutNums: [1],
      liftOverrides: {}, loggedSetCounts: [],
    });
    (fetchMacrocycles as jest.Mock).mockResolvedValue([
      { id: 'old', macrocycleNum: 2, current: false },
      { id: 'mc-3', macrocycleNum: 3, current: true },
    ]);
    const { attachOffer } = props(await NonCycleWorkoutPage({ params: Promise.resolve({ workoutNum: '2' }) })) as {
      attachOffer: { macrocycleId: string; macrocycleNum: number; startDate: string; targets: { workoutNum: number; date: string; skipped: boolean }[] };
    };
    expect(attachOffer).toMatchObject({ program: '5-3-1', macrocycleNum: 3, macrocycleId: 'mc-3', startDate: '2026-11-02' });
    expect(attachOffer.targets[0]).toEqual({ workoutNum: 2, week: 2, date: '2026-11-09', skipped: true });
    expect(attachOffer.targets.map((t) => t.workoutNum)).not.toContain(1);

    (fetchMacrocycleDashboard as jest.Mock).mockRejectedValue(new Error('API unavailable'));
    expect(props(await NonCycleWorkoutPage({ params: Promise.resolve({ workoutNum: '2' }) }))).toMatchObject({
      attachOffer: null,
      workout: WORKOUT,
    });
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('offering no Add to macrocycle'), expect.any(Error));
    errorSpy.mockRestore();
  });

  it('tags the workout with the phases of its date, and with none when they can’t be loaded (#1564)', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    (fetchLiftCatalog as jest.Mock).mockResolvedValue([]);
    (fetchNonCycleWorkout as jest.Mock).mockResolvedValue(WORKOUT);
    (fetchPhaseStretches as jest.Mock).mockResolvedValue([
      { id: 'd', setting: 'diet', phase: 'cut', startDate: '2026-11-01', endDate: '2026-11-30', createdAt: '' },
      { id: 't', setting: 'training', phase: 'strength', startDate: '2026-10-01', endDate: null, createdAt: '' },
    ]);
    expect(props(await NonCycleWorkoutPage({ params: Promise.resolve({ workoutNum: '2' }) }))).toMatchObject({
      phaseTag: { text: 'Cut · Strength' },
    });

    (fetchPhaseStretches as jest.Mock).mockResolvedValue([
      { id: 'd', setting: 'diet', phase: 'cut', startDate: '2026-12-01', endDate: null, createdAt: '' },
    ]);
    expect(props(await NonCycleWorkoutPage({ params: Promise.resolve({ workoutNum: '2' }) }))).toMatchObject({
      phaseTag: null,
    });

    (fetchPhaseStretches as jest.Mock).mockRejectedValue(new Error('API unavailable'));
    expect(props(await NonCycleWorkoutPage({ params: Promise.resolve({ workoutNum: '2' }) }))).toMatchObject({
      phaseTag: null,
      workout: WORKOUT,
    });
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('phase stretches fetch failed'), expect.any(Error));
    errorSpy.mockRestore();
  });

  it('passes the active program’s lifts and the preferred unit to a new workout', async () => {
    (fetchLiftCatalog as jest.Mock).mockResolvedValue(['Squat']);
    expect(props(await NewNonCycleWorkoutPage())).toEqual({
      program: '5-3-1',
      catalog: ['Squat'],
      complexes: [],
      customLifts: [],
      demoLinks: [],
      unit: 'kg',
      workout: null,
    });
    expect(fetchLiftCatalog).toHaveBeenCalledWith('5-3-1');
  });

  it('passes the custom lifts’ names, and opens with none when they can’t be loaded (#1718)', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    (fetchLiftCatalog as jest.Mock).mockResolvedValue([]);
    (fetchNonCycleWorkout as jest.Mock).mockResolvedValue(WORKOUT);
    (fetchCustomLifts as jest.Mock).mockResolvedValue([
      { id: 'custom-lift-7', name: 'Banded Pull-Apart', classification: 'accessory', isCustom: true },
    ]);
    expect(props(await NonCycleWorkoutPage({ params: Promise.resolve({ workoutNum: '2' }) }))).toMatchObject({
      customLifts: [{ id: 'custom-lift-7', name: 'Banded Pull-Apart' }],
    });

    (fetchCustomLifts as jest.Mock).mockRejectedValue(new Error('API unavailable'));
    expect(props(await NonCycleWorkoutPage({ params: Promise.resolve({ workoutNum: '2' }) }))).toMatchObject({
      customLifts: [],
      workout: WORKOUT,
    });
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('custom lifts fetch failed'), expect.any(Error));

    // A new workout takes them too, for + Group (#1745), and opens without them.
    expect(props(await NewNonCycleWorkoutPage())).toMatchObject({ customLifts: [] });
    (fetchCustomLifts as jest.Mock).mockResolvedValue([{ id: 'custom-lift-7', name: 'Banded Pull-Apart' }]);
    expect(props(await NewNonCycleWorkoutPage())).toMatchObject({
      customLifts: [{ id: 'custom-lift-7', name: 'Banded Pull-Apart' }],
    });
    errorSpy.mockRestore();
  });

  it('passes the lifter’s own how-to links, in one read, and opens with none when they can’t be loaded (#2293)', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const link = { lift: 'Squat', demoUrl: 'https://www.instagram.com/p/squat-form/' };
    const open = () => [NewNonCycleWorkoutPage(), NonCycleWorkoutPage({ params: Promise.resolve({ workoutNum: '2' }) })];
    (fetchLiftCatalog as jest.Mock).mockResolvedValue([]);
    (fetchNonCycleWorkout as jest.Mock).mockResolvedValue(WORKOUT);
    (fetchAllLiftMetadata as jest.Mock).mockResolvedValue([{ ...link, foundational: false }]);
    for (const page of await Promise.all(open())) expect(props(page)).toMatchObject({ demoLinks: [link] });
    // One read per page.
    expect(fetchAllLiftMetadata).toHaveBeenCalledTimes(2);

    (fetchAllLiftMetadata as jest.Mock).mockRejectedValue(new Error('API unavailable'));
    for (const page of await Promise.all(open())) expect(props(page)).toMatchObject({ demoLinks: [], program: '5-3-1' });
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('[NonCycleWorkoutPage] lift metadata fetch failed'),
      expect.any(Error),
    );
    errorSpy.mockRestore();
  });

  it('still opens with no suggestions when the lift list can’t be loaded', async () => {
    (fetchLiftCatalog as jest.Mock).mockRejectedValue(new Error('API unavailable'));
    expect(props(await NewNonCycleWorkoutPage())).toMatchObject({ catalog: [], workout: null });
    (fetchNonCycleWorkout as jest.Mock).mockResolvedValue(WORKOUT);
    expect(props(await NonCycleWorkoutPage({ params: Promise.resolve({ workoutNum: '2' }) }))).toMatchObject({
      catalog: [],
      workout: WORKOUT,
    });
  });

  it('passes the lifter’s complexes, and opens with none when they can’t be loaded (#1571)', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    (fetchLiftCatalog as jest.Mock).mockResolvedValue([]);
    const bear = { id: 'c-bear', name: 'Bear' };
    (fetchBarbellComplexes as jest.Mock).mockResolvedValue([bear]);
    expect(props(await NewNonCycleWorkoutPage())).toMatchObject({ complexes: [bear] });
    (fetchNonCycleWorkout as jest.Mock).mockResolvedValue(WORKOUT);
    expect(props(await NonCycleWorkoutPage({ params: Promise.resolve({ workoutNum: '2' }) }))).toMatchObject({ complexes: [bear] });

    (fetchBarbellComplexes as jest.Mock).mockRejectedValue(new Error('API unavailable'));
    expect(props(await NewNonCycleWorkoutPage())).toMatchObject({ complexes: [], catalog: [] });
    expect(props(await NonCycleWorkoutPage({ params: Promise.resolve({ workoutNum: '2' }) }))).toMatchObject({
      complexes: [],
      workout: WORKOUT,
    });
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('complexes fetch failed'), expect.any(Error));
    errorSpy.mockRestore();
  });

  it('names a deleted custom lift\'s sets, marking it so + Group doesn\'t offer it (#1293)', async () => {
    (fetchLiftCatalog as jest.Mock).mockResolvedValue([]);
    (fetchNonCycleWorkout as jest.Mock).mockResolvedValue(WORKOUT);
    (fetchCustomLifts as jest.Mock).mockResolvedValue([
      { id: 'custom-lift-7', name: 'Banded Pull-Apart', classification: 'accessory', isCustom: true },
      { id: 'custom-lift-8', name: 'Zercher Hold', classification: 'accessory', isCustom: true, archivedAt: '2026-12-01T00:00:00.000Z' },
    ]);
    expect(props(await NonCycleWorkoutPage({ params: Promise.resolve({ workoutNum: '2' }) }))).toMatchObject({
      customLifts: [
        { id: 'custom-lift-7', name: 'Banded Pull-Apart' },
        { id: 'custom-lift-8', name: 'Zercher Hold', archived: true },
      ],
    });
    expect(fetchCustomLifts).toHaveBeenCalledWith({ includeArchived: true });
  });

  it('reads the workout by its number, and is a 404 when there is none', async () => {
    (fetchLiftCatalog as jest.Mock).mockResolvedValue([]);
    (fetchNonCycleWorkout as jest.Mock).mockResolvedValue(WORKOUT);
    expect(props(await NonCycleWorkoutPage({ params: Promise.resolve({ workoutNum: '2' }) }))).toMatchObject({ workout: WORKOUT });
    expect(fetchNonCycleWorkout).toHaveBeenCalledWith(2);

    (fetchNonCycleWorkout as jest.Mock).mockResolvedValue(null);
    await expect(NonCycleWorkoutPage({ params: Promise.resolve({ workoutNum: '9' }) })).rejects.toThrow('NEXT_NOT_FOUND');
    await expect(NonCycleWorkoutPage({ params: Promise.resolve({ workoutNum: 'x' }) })).rejects.toThrow('NEXT_NOT_FOUND');
  });
});
