import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement, ReactNode } from 'react';
import type { WeekRow } from '@lifting-logbook/view-models';
import { buildMuscleTargetResolver, weeklySetsByMuscleGroup } from '@lifting-logbook/core';

jest.mock('@/lib/api', () => ({
  fetchMacrocycleDashboard: jest.fn(),
  fetchProgramSpec: jest.fn(),
  fetchTrainingMaxes: jest.fn(),
  fetchBarbellComplexes: jest.fn(),
  fetchAllLiftMetadata: jest.fn().mockResolvedValue([]),
  fetchCustomLifts: jest.fn().mockResolvedValue([]),
  fetchCustomPrograms: jest.fn().mockResolvedValue([]),
  fetchCompliance: jest.fn().mockResolvedValue({
    windowStart: '2025-10-07',
    windowEnd: '2026-01-05',
    due: 7,
    done: 6,
    missed: 1,
    legitimateMisses: 0,
    percent: 86,
    goal: 90,
    reasons: [],
  }),
}));

jest.mock('@/lib/active-program', () => ({
  getActiveProgram: jest.fn().mockResolvedValue('p'),
  getUserSettings: jest.fn().mockResolvedValue({ workoutSchedule: { type: 'fixed', days: [0, 2, 4] } }),
}));

// The next-macrocycle card, reduced to what the page hands it (#2317). The grid is its child.
jest.mock('./EndMacrocycle', () => ({
  __esModule: true,
  default: ({
    schedule,
    programs,
    loggedDates,
    children,
  }: {
    schedule: unknown;
    programs: unknown;
    loggedDates: unknown;
    children?: ReactNode;
  }) => (
    <div
      data-schedule={JSON.stringify(schedule)}
      data-programs={JSON.stringify(programs)}
      data-logged-dates={JSON.stringify(loggedDates)}
    >
      {children}
    </div>
  ),
}));

jest.mock('@/lib/preferences', () => ({
  getPreferredUnit: jest.fn().mockResolvedValue('lbs'),
}));

jest.mock('@/lib/userToday', () => ({
  getUserToday: jest.fn().mockResolvedValue('2026-01-05'),
}));

jest.mock('next/navigation', () => ({
  notFound: jest.fn(() => {
    throw new Error('NOT_FOUND');
  }),
}));

jest.mock('./MacrocycleDashboardGrid', () => ({
  __esModule: true,
  default: ({ weeks, unlistedLogged, compliance }: { weeks: WeekRow[]; unlistedLogged?: unknown; compliance?: unknown }) => (
    <div
      data-weeks={JSON.stringify(weeks)}
      data-unlisted={JSON.stringify(unlistedLogged ?? [])}
      data-compliance={JSON.stringify(compliance ?? null)}
    />
  ),
}));

import {
  fetchBarbellComplexes,
  fetchCompliance,
  fetchCustomLifts,
  fetchCustomPrograms,
  fetchMacrocycleDashboard,
  fetchProgramSpec,
  fetchTrainingMaxes,
} from '@/lib/api';
import { getUserSettings } from '@/lib/active-program';
import MacrocycleDashboardPage from './page';

describe('MacrocycleDashboardPage: the next-macrocycle card (#2317)', () => {
  const attr = (html: string, name: string) => {
    const encoded = html.match(new RegExp(`${name}="([^"]*)"`))?.[1];
    if (encoded === undefined) throw new Error(`${name} attribute not found`);
    return JSON.parse(encoded.replace(/&quot;/g, '"')) as unknown;
  };
  const renderCard = async (dashboard: Record<string, unknown> = {}) => {
    (fetchMacrocycleDashboard as unknown as jest.Mock).mockResolvedValue({
      program: 'p',
      macrocycleNum: 1,
      macrocycleStartDate: '2026-01-05',
      weeks: [],
      ...dashboard,
    });
    (fetchProgramSpec as unknown as jest.Mock).mockResolvedValue([]);
    (fetchTrainingMaxes as unknown as jest.Mock).mockResolvedValue([]);
    (fetchBarbellComplexes as unknown as jest.Mock).mockResolvedValue([]);
    const element = (await MacrocycleDashboardPage({
      params: Promise.resolve({ macrocycleNum: '1' }),
    })) as ReactElement;
    return renderToStaticMarkup(element);
  };

  afterEach(() => jest.restoreAllMocks());

  it('hands the card the saved schedule and the programs it can start', async () => {
    const html = await renderCard();
    expect(attr(html, 'data-schedule')).toEqual({ type: 'fixed', days: [0, 2, 4] });
    expect((attr(html, 'data-programs') as { id: string }[])[0]?.id).toBe('p');
  });

  it('hands the card the day each workout was logged, for the overlap notice (#2807)', async () => {
    const html = await renderCard({ loggedDates: { 1: '2026-01-05', 2: '2026-01-08' } });
    expect(attr(html, 'data-logged-dates')).toEqual(['2026-01-05', '2026-01-08']);
  });

  it('hands the card no logged days when the dashboard sends none, as an older API may', async () => {
    const html = await renderCard();
    expect(attr(html, 'data-logged-dates')).toEqual([]);
  });

  it('leaves the custom programs to the form, reading none on render (#2368)', async () => {
    await renderCard();
    expect(fetchCustomPrograms).not.toHaveBeenCalled();
  });

  it('still renders, with no schedule, when the settings cannot be read', async () => {
    (getUserSettings as unknown as jest.Mock).mockRejectedValueOnce(new Error('down'));
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});

    const html = await renderCard();

    // A value the success path can't produce: the saved schedule above is not null.
    expect(attr(html, 'data-schedule')).toBeNull();
    expect(error).toHaveBeenCalledWith(
      '[MacrocycleDashboardPage] settings fetch failed, showing no schedule',
      expect.any(Error),
    );
  });

  // spec: requirement-322
  it("hands the grid the quarter's compliance line, read for the lifter's day (#3339)", async () => {
    const html = await renderCard();
    expect(fetchCompliance).toHaveBeenCalledWith('2026-01-05');
    expect(attr(html, 'data-compliance')).toEqual({
      text: '86% of workouts done · goal 90%',
      meetsGoal: false,
      verdict: 'Below your goal',
    });
  });

  it('still renders, with no compliance line, when compliance cannot be read', async () => {
    (fetchCompliance as unknown as jest.Mock).mockRejectedValueOnce(new Error('down'));
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});

    const html = await renderCard();

    // A value the success path above can't produce.
    expect(attr(html, 'data-compliance')).toBeNull();
    expect(error).toHaveBeenCalledWith(
      '[MacrocycleDashboardPage] compliance fetch failed, showing no compliance line',
      expect.any(Error),
    );
  });
});

describe('MacrocycleDashboardPage (#1118)', () => {
  it('plans a lift from a max stored by catalog id, as import stores it', async () => {
    (fetchMacrocycleDashboard as unknown as jest.Mock).mockResolvedValue({
      program: 'p',
      macrocycleNum: 1,
      macrocycleStartDate: '2026-01-05',
      weeks: [],
    });
    (fetchProgramSpec as unknown as jest.Mock).mockResolvedValue([
      {
        week: 1,
        offset: 0,
        lift: 'Bench Press',
        order: 1,
        increment: 5,
        sets: 1,
        reps: 5,
        amrap: false,
        warmUpPct: '',
        wtDecrementPct: 0,
        activation: '',
      },
    ]);
    (fetchTrainingMaxes as unknown as jest.Mock).mockResolvedValue([
      { lift: 'bench-press', weight: 200, unit: 'lbs', dateUpdated: '2025-12-29' },
    ]);

    const element = (await MacrocycleDashboardPage({
      params: Promise.resolve({ macrocycleNum: '1' }),
    })) as ReactElement;
    const encoded = renderToStaticMarkup(element).match(/data-weeks="([^"]*)"/)?.[1];
    if (encoded === undefined) throw new Error('data-weeks attribute not found');
    const weeks = JSON.parse(encoded.replace(/&quot;/g, '"')) as WeekRow[];

    const bench = weeks[0]?.workouts[0]?.lifts[0];
    expect(bench?.name).toBe('Bench Press');
    expect(bench?.sets.filter((s) => s.type === 'work').map((s) => s.weight)).toEqual([200]);
  });

  // #2935: the card reads a bodyweight lift's unloaded set as body weight, so it marks the lift.
  it('marks a bodyweight lift on the card, and not a barbell lift', async () => {
    (fetchMacrocycleDashboard as unknown as jest.Mock).mockResolvedValue({
      program: 'p',
      macrocycleNum: 1,
      macrocycleStartDate: '2026-01-05',
      weeks: [],
    });
    const row = (lift: string, order: number) => ({
      week: 1,
      offset: 0,
      lift,
      order,
      increment: 5,
      sets: 1,
      reps: 5,
      amrap: false,
      warmUpPct: '',
      wtDecrementPct: 0,
      activation: '',
    });
    (fetchProgramSpec as unknown as jest.Mock).mockResolvedValue([row('Chin-up', 1), row('Bench Press', 2)]);
    (fetchTrainingMaxes as unknown as jest.Mock).mockResolvedValue([]);

    const element = (await MacrocycleDashboardPage({
      params: Promise.resolve({ macrocycleNum: '1' }),
    })) as ReactElement;
    const encoded = renderToStaticMarkup(element).match(/data-weeks="([^"]*)"/)?.[1];
    if (encoded === undefined) throw new Error('data-weeks attribute not found');
    const weeks = JSON.parse(encoded.replace(/&quot;/g, '"')) as WeekRow[];

    expect(weeks[0]?.workouts[0]?.lifts.map((l) => [l.name, l.bodyweight])).toEqual([
      ['Chin-up', true],
      ['Bench Press', undefined],
    ]);
  });

  it('names a complex row by the complex and plans it from its weakest lift (#1495)', async () => {
    (fetchMacrocycleDashboard as unknown as jest.Mock).mockResolvedValue({
      program: 'p',
      macrocycleNum: 1,
      macrocycleStartDate: '2026-01-05',
      weeks: [],
    });
    (fetchProgramSpec as unknown as jest.Mock).mockResolvedValue([
      {
        week: 1,
        offset: 0,
        lift: 'complex:c-bear',
        order: 1,
        increment: 5,
        sets: 1,
        reps: 1,
        amrap: false,
        warmUpPct: '',
        wtDecrementPct: 0,
        activation: '',
      },
    ]);
    (fetchTrainingMaxes as unknown as jest.Mock).mockResolvedValue([
      { lift: 'Deadlift', weight: 300, unit: 'lbs', dateUpdated: '2025-12-29' },
      { lift: 'Front Squat', weight: 150, unit: 'lbs', dateUpdated: '2025-12-29' },
    ]);
    (fetchBarbellComplexes as unknown as jest.Mock).mockResolvedValue([
      {
        id: 'c-bear',
        name: 'Bear',
        components: [
          { lift: 'Deadlift', reps: 1 },
          { lift: 'Front Squat', reps: 1 },
        ],
        createdAt: '2026-11-27T00:00:00.000Z',
      },
    ]);

    const element = (await MacrocycleDashboardPage({
      params: Promise.resolve({ macrocycleNum: '1' }),
    })) as ReactElement;
    const encoded = renderToStaticMarkup(element).match(/data-weeks="([^"]*)"/)?.[1];
    if (encoded === undefined) throw new Error('data-weeks attribute not found');
    const weeks = JSON.parse(encoded.replace(/&quot;/g, '"')) as WeekRow[];

    const bear = weeks[0]?.workouts[0]?.lifts[0];
    expect(bear?.name).toBe('Bear');
    expect(bear?.sets.filter((s) => s.type === 'work').map((s) => s.weight)).toEqual([150]);
  });

  describe('weekly working sets (#1019)', () => {
    const row = (offset: number, lift: string, sets: number) => ({
      week: 1,
      offset,
      lift,
      order: 1,
      increment: 5,
      sets,
      reps: 5,
      amrap: false,
      warmUpPct: '',
      wtDecrementPct: 0,
      activation: '',
    });
    const render = async () => {
      const element = (await MacrocycleDashboardPage({
        params: Promise.resolve({ macrocycleNum: '1' }),
      })) as ReactElement;
      const html = renderToStaticMarkup(element);
      const attr = (name: string) => {
        const encoded = html.match(new RegExp(`${name}="([^"]*)"`))?.[1];
        if (encoded === undefined) throw new Error(`${name} attribute not found`);
        return JSON.parse(encoded.replace(/&quot;/g, '"')) as unknown;
      };
      return { weeks: attr('data-weeks') as WeekRow[], unlisted: attr('data-unlisted') };
    };
    const musclesOf = (slots: { lift: string; sets: number }[]) =>
      weeklySetsByMuscleGroup(
        slots.map((s) => ({ week: 1, ...s })),
        buildMuscleTargetResolver([], []),
      )[0]?.counts;

    beforeEach(() => {
      // Workout 1 benches 3 sets, workout 2 squats 2.
      (fetchProgramSpec as unknown as jest.Mock).mockResolvedValue([row(0, 'Bench Press', 3), row(2, 'Squat', 2)]);
      (fetchTrainingMaxes as unknown as jest.Mock).mockResolvedValue([]);
      (fetchBarbellComplexes as unknown as jest.Mock).mockResolvedValue([]);
    });

    it('applies a swap to the card and both counts, leaves out a skipped workout, and notes an unlisted one', async () => {
      (fetchMacrocycleDashboard as unknown as jest.Mock).mockResolvedValue({
        program: 'p',
        macrocycleNum: 1,
        macrocycleStartDate: '2026-01-05',
        weeks: [],
        skippedWorkoutNums: [2],
        completedWorkoutNums: [1, 9],
        liftOverrides: { 1: [{ lift: 'Bench Press', action: 'replace', replacedBy: 'Dip' }] },
        loggedSetCounts: [
          { workoutNum: 1, lift: 'Bench Press', occurrence: 0, inComplex: false, sets: 2 },
          { workoutNum: 9, lift: 'Squat', occurrence: 0, inComplex: false, sets: 1 },
        ],
      });

      const { weeks, unlisted } = await render();
      const week = weeks[0];

      // The swap takes the bench's slot on the card, and its 3 planned sets.
      expect(week?.workouts[0]?.lifts.map((l) => l.name)).toEqual(['Dip']);
      // Planned: the dip's 3 sets; the skipped squat day plans none.
      expect(week?.volume?.planned.muscles.counts).toEqual(musclesOf([{ lift: 'Dip', sets: 3 }]));
      // Done: the 2 bench sets logged before the swap count as the dip's.
      expect(week?.volume?.done.muscles.counts).toEqual(musclesOf([{ lift: 'Dip', sets: 2 }]));
      // Workout 9 is past this two-workout program, so it is noted rather than counted.
      expect(unlisted).toEqual([{ workoutNum: 9, sets: 1 }]);
    });

    it('numbers each workout by its day of the program, offsets 0 and 2 being Days 1 and 2 (#1848)', async () => {
      (fetchMacrocycleDashboard as unknown as jest.Mock).mockResolvedValue({
        program: 'p',
        macrocycleNum: 1,
        macrocycleStartDate: '2026-01-05',
        weeks: [],
        skippedWorkoutNums: [],
        completedWorkoutNums: [],
        liftOverrides: {},
        loggedSetCounts: [],
      });

      const { weeks } = await render();

      expect(weeks[0]?.workouts.map((w) => [w.workoutNum, w.dayNumber])).toEqual([
        [1, 1],
        [2, 2],
      ]);
    });

    it('applies an override to a complex row as stored, on the card and in the counts', async () => {
      // The workout page stores a complex row's override under `complex:<id>`.
      (fetchProgramSpec as unknown as jest.Mock).mockResolvedValue([row(0, 'complex:c-bear', 2), row(0, 'Bench Press', 3)]);
      (fetchBarbellComplexes as unknown as jest.Mock).mockResolvedValue([
        { id: 'c-bear', name: 'Bear', components: [{ lift: 'Deadlift', reps: 1 }], createdAt: '2026-11-27T00:00:00.000Z' },
      ]);
      (fetchMacrocycleDashboard as unknown as jest.Mock).mockResolvedValue({
        program: 'p',
        macrocycleNum: 1,
        macrocycleStartDate: '2026-01-05',
        weeks: [],
        liftOverrides: { 1: [{ lift: 'complex:c-bear', action: 'replace', replacedBy: 'Dip' }] },
      });

      const { weeks } = await render();

      expect(weeks[0]?.workouts[0]?.lifts.map((l) => l.name)).toEqual(['Dip', 'Bench Press']);
      // The dip takes the complex's 2 sets; nothing is left under the complex's name.
      expect(weeks[0]?.volume?.planned.muscles.uncounted).toEqual([]);
      expect(weeks[0]?.volume?.planned.muscles.counts).toEqual(
        musclesOf([
          { lift: 'Dip', sets: 2 },
          { lift: 'Bench Press', sets: 3 },
        ]),
      );
    });

    it("counts a planned round of the lifter's own complex as a set of each of its lifts (#2082)", async () => {
      (fetchProgramSpec as unknown as jest.Mock).mockResolvedValue([row(0, 'complex:c-bear', 2)]);
      (fetchBarbellComplexes as unknown as jest.Mock).mockResolvedValue([
        {
          id: 'c-bear',
          name: 'Bear',
          components: [
            { lift: 'Deadlift', reps: 1 },
            { lift: 'Front Squat', reps: 1 },
          ],
          createdAt: '2026-11-27T00:00:00.000Z',
        },
      ]);
      (fetchMacrocycleDashboard as unknown as jest.Mock).mockResolvedValue({
        program: 'p',
        macrocycleNum: 1,
        macrocycleStartDate: '2026-01-05',
        weeks: [],
      });

      const { weeks } = await render();

      expect(weeks[0]?.workouts[0]?.lifts.map((l) => l.name)).toEqual(['Bear']);
      expect(weeks[0]?.volume?.planned.muscles.uncounted).toEqual([]);
      expect(weeks[0]?.volume?.planned.muscles.counts).toEqual(
        musclesOf([
          { lift: 'Deadlift', sets: 2 },
          { lift: 'Front Squat', sets: 2 },
        ]),
      );
    });

    it('names a lift stored by its id, on the card and in the counts (#1963)', async () => {
      (fetchCustomLifts as unknown as jest.Mock).mockResolvedValueOnce([
        { id: 'cl-1', name: 'Sled Drag', classification: 'accessory', muscles: [], createdAt: '2026-12-01T00:00:00.000Z' },
      ]);
      (fetchProgramSpec as unknown as jest.Mock).mockResolvedValue([row(0, 'bench-press', 3), row(0, 'cl-1', 2)]);
      (fetchMacrocycleDashboard as unknown as jest.Mock).mockResolvedValue({
        program: 'p',
        macrocycleNum: 1,
        macrocycleStartDate: '2026-01-05',
        weeks: [],
      });

      const { weeks } = await render();

      expect(weeks[0]?.workouts[0]?.lifts.map((l) => l.name)).toEqual(['Bench Press', 'Sled Drag']);
      expect(weeks[0]?.volume?.planned.muscles.uncounted).toEqual([{ lift: 'Sled Drag', sets: 2 }]);
    });

    it("leaves a complex that didn't load as not counted, under its name", async () => {
      (fetchProgramSpec as unknown as jest.Mock).mockResolvedValue([row(0, 'complex:c-gone', 2)]);
      (fetchMacrocycleDashboard as unknown as jest.Mock).mockResolvedValue({
        program: 'p',
        macrocycleNum: 1,
        macrocycleStartDate: '2026-01-05',
        weeks: [],
      });

      const { weeks } = await render();

      expect(weeks[0]?.volume?.planned.muscles.uncounted.map((u) => u.lift)).toEqual([
        weeks[0]?.workouts[0]?.lifts[0]?.name,
      ]);
      expect(JSON.stringify(weeks[0]?.volume)).not.toContain('complex:');
    });

    it('counts the plan unchanged and nothing done from an API without the fields', async () => {
      (fetchMacrocycleDashboard as unknown as jest.Mock).mockResolvedValue({
        program: 'p',
        macrocycleNum: 1,
        macrocycleStartDate: '2026-01-05',
        weeks: [],
      });

      const { weeks, unlisted } = await render();

      expect(weeks[0]?.volume?.planned.muscles.counts).toEqual(
        musclesOf([
          { lift: 'Bench Press', sets: 3 },
          { lift: 'Squat', sets: 2 },
        ]),
      );
      expect(weeks[0]?.volume?.done.muscles.counts).toEqual([]);
      expect(unlisted).toEqual([]);
    });
  });
});
