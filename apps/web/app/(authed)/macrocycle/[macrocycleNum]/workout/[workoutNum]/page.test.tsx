import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import type { LiftData } from './types';

jest.mock('@/lib/api', () => ({
  fetchWorkout: jest.fn(),
  fetchProgramSpec: jest.fn(),
  fetchTrainingMaxes: jest.fn(),
  // No modification has a max of its own unless a test says otherwise (#1153).
  fetchModificationMaxes: jest.fn().mockResolvedValue([]),
  fetchLiftModificationsByLift: jest.fn().mockResolvedValue({}),
  // No weigh-in on the workout's date unless a test says otherwise.
  fetchBodyWeights: jest.fn().mockResolvedValue([]),
  // Never read: not to recover set ids (issue #978), nor for a `double` lift's last session, which
  // the workout carries (#1252). The assertions below prove both.
  fetchLiftRecords: jest.fn().mockResolvedValue([]),
  // No active focus block unless a test says otherwise.
  fetchFocusPlan: jest.fn().mockResolvedValue({ groups: [] }),
  // No progression settings of the lifter's own unless a test says otherwise, so a lift
  // follows its row, then the catalog's default (#1211).
  fetchCustomLifts: jest.fn().mockResolvedValue([]),
  fetchAllLiftMetadata: jest.fn().mockResolvedValue([]),
  fetchBarbellComplexes: jest.fn().mockResolvedValue([]),
}));

jest.mock('@/lib/active-program', () => ({
  getActiveProgram: jest.fn().mockResolvedValue('5-3-1'),
  getUserSettings: jest.fn().mockResolvedValue({ defaultProgression: null, defaultWeightIncrement: null }),
}));

jest.mock('@/lib/preferences', () => ({
  getPreferredUnit: jest.fn().mockResolvedValue('lbs'),
}));

jest.mock('@/lib/userToday', () => ({
  getUserToday: jest.fn().mockResolvedValue('2026-10-30'),
}));

jest.mock('next/navigation', () => ({
  notFound: jest.fn(() => {
    throw new Error('NOT_FOUND');
  }),
  redirect: jest.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));

// The logger is the one child whose props this test cares about. Echo them.
jest.mock('./WorkoutLogger', () => ({
  __esModule: true,
  default: ({
    lifts,
    isReadOnly,
    macrocycleId,
    ownMaxes,
    modifications,
    complexes,
    initialBodyWeight,
    customLifts,
    offset,
    dayNumber,
    openLift,
    date,
    timerPositions,
    askMaxesOnOpen,
  }: {
    askMaxesOnOpen?: boolean;
    timerPositions?: Record<string, number>;
    openLift?: string;
    date: string;
    lifts: LiftData[];
    isReadOnly: boolean;
    macrocycleId?: string;
    ownMaxes: Record<string, number> | null;
    modifications?: unknown;
    complexes?: unknown[];
    initialBodyWeight: number | null;
    customLifts?: unknown[];
    offset?: number;
    dayNumber?: number;
  }) => (
    <div
      data-open-lift={JSON.stringify(openLift ?? null)}
      data-ask-maxes={String(askMaxesOnOpen === true)}
      data-date={JSON.stringify(date)}
      data-day={JSON.stringify({ offset: offset ?? null, dayNumber: dayNumber ?? null })}
      data-custom-lifts={JSON.stringify(customLifts ?? [])}
      data-initial-body-weight={JSON.stringify(initialBodyWeight)}
      data-complexes={JSON.stringify(complexes ?? [])}
      data-lifts={JSON.stringify(lifts)}
      data-readonly={String(isReadOnly)}
      data-timer-positions={JSON.stringify(timerPositions ?? null)}
      data-macrocycle-id={macrocycleId ?? ''}
      data-own-maxes={JSON.stringify(ownMaxes)}
      data-modifications={JSON.stringify(modifications)}
    />
  ),
}));

// The timer's provider, standing in for the client component: what it was handed (#2709).
jest.mock('@/components/timer/WorkoutTimerProvider', () => ({
  __esModule: true,
  default: ({
    lifts,
    workoutNum,
    startable,
    children,
  }: {
    lifts: { lift: string; sets: { setLabel: string }[] }[];
    workoutNum: number;
    startable?: boolean;
    children: ReactElement;
  }) => (
    <section
      data-timer-lifts={JSON.stringify(lifts.map((l) => [l.lift, l.sets.map((s) => s.setLabel)]))}
      data-timer-workout={workoutNum}
      data-timer-startable={JSON.stringify(startable ?? null)}
    >
      {children}
    </section>
  ),
}));

import { emptyFocusDayState } from '@lifting-logbook/types/values';
import type {
  BarbellComplexResponse,
  GroupTiming,
  LiftingProgramSpecResponse,
} from '@lifting-logbook/types';
import {
  DEFAULT_WEIGHT_INCREMENT,
} from '@lifting-logbook/types/values';
import { validateTrainingMaxImport, type TrainingMax } from '@lifting-logbook/core';
import {
  fetchWorkout,
  fetchProgramSpec,
  fetchTrainingMaxes,
  fetchLiftRecords,
  fetchFocusPlan,
  fetchModificationMaxes,
  fetchLiftModificationsByLift,
  fetchAllLiftMetadata,
  fetchCustomLifts,
  fetchBarbellComplexes,
  fetchBodyWeights,
} from '@/lib/api';
import { getUserSettings } from '@/lib/active-program';
import { getUserToday } from '@/lib/userToday';
import { focusPlan, planGroup, planItem } from '@lifting-logbook/view-models/test-support/focusPlanFixture';
import WorkoutLoggingPage from './page';

const mockedWorkout = fetchWorkout as unknown as jest.Mock;
const mockedSpec = fetchProgramSpec as unknown as jest.Mock;
const mockedMaxes = fetchTrainingMaxes as unknown as jest.Mock;
const mockedLiftRecords = fetchLiftRecords as unknown as jest.Mock;
const mockedFocusPlan = fetchFocusPlan as unknown as jest.Mock;
const mockedModificationMaxes = fetchModificationMaxes as unknown as jest.Mock;
const mockedLiftMetadata = fetchAllLiftMetadata as unknown as jest.Mock;
const mockedCustomLifts = fetchCustomLifts as unknown as jest.Mock;
const mockedUserSettings = getUserSettings as unknown as jest.Mock;
const mockedUserToday = getUserToday as unknown as jest.Mock;
const mockedBodyWeights = fetchBodyWeights as unknown as jest.Mock;

function spec(lift: string) {
  return {
    week: 1,
    lift,
    order: 1,
    offset: 0,
    increment: 5,
    sets: 1,
    reps: 5,
    amrap: false,
    warmUpPct: '40,50,60',
    wtDecrementPct: 0,
    activation: '',
  };
}

const LOGGED_SET = { id: '5-3-1-1-1-20260106-Squat-1', setNum: 1, weight: 200, reps: 5, amrap: false, notes: 'belt' };

// `sets` is loosely typed on purpose: one case feeds a planned lift id-less,
// spec-shaped sets, which the real API never sends.
function seedWorkout(
  lifts: {
    lift: string;
    planned: boolean;
    sets: Record<string, unknown>[];
    occurrence?: number;
    lastSession?: { date: string; reps: number[] };
    group?: string;
    groupTiming?: GroupTiming;
    dayGroupId?: string;
    complexSlot?: number;
  }[],
  { skipped = false, specOverrides = {} }: { skipped?: boolean; specOverrides?: Partial<LiftingProgramSpecResponse> } = {},
) {
  mockedWorkout.mockResolvedValue({
    program: '5-3-1',
    macrocycleNum: 1,
    workoutNum: 1,
    week: 1,
    date: '2026-01-06',
    skipped,
    lifts,
  });
  mockedSpec.mockResolvedValue(lifts.map((l) => ({ ...spec(l.lift), ...specOverrides })));
  mockedMaxes.mockResolvedValue(lifts.map((l) => ({ lift: l.lift, weight: 200 })));
}

async function renderPage(): Promise<{
  lifts: LiftData[];
  readOnly: boolean;
  ownMaxes: Record<string, number> | null;
}> {
  const element = (await WorkoutLoggingPage({
    params: Promise.resolve({ macrocycleNum: '1', workoutNum: '1' }),
  })) as ReactElement;
  const html = renderToStaticMarkup(element);
  const readOnly = html.match(/data-readonly="([^"]*)"/)?.[1] === 'true';
  return { lifts: attrOf(html, 'data-lifts'), readOnly, ownMaxes: attrOf(html, 'data-own-maxes') };
}

/** A JSON attribute the mocked logger rendered; throws when the page rendered none. */
function attrOf(html: string, name: string) {
  const encoded = html.match(new RegExp(`${name}="([^"]*)"`))?.[1];
  if (encoded === undefined) throw new Error(`${name} attribute not found in rendered output`);
  return JSON.parse(encoded.replace(/&quot;/g, '"'));
}

describe('WorkoutLoggingPage — a complex slot (#1495)', () => {
  it('keeps the complex out of the lifts to log and hands it to the logger with its planned weights and logged sets', async () => {
    seedWorkout([
      { lift: 'Squat', planned: true, sets: [] },
      {
        lift: 'complex:c-bear',
        planned: true,
        // A set the API listed under the slot, and one with no round, which isn't the complex's.
        sets: [
          { ...LOGGED_SET, id: 'bear-1', setNum: 2, weight: 150, reps: 1, lift: 'Front Squat', complexRound: 1 },
          { ...LOGGED_SET, id: 'stray', setNum: 3 },
        ],
      },
    ]);
    mockedMaxes.mockResolvedValue([
      { lift: 'Squat', weight: 200 },
      { lift: 'Deadlift', weight: 300 },
      { lift: 'Front Squat', weight: 150 },
    ]);
    jest.mocked(fetchBarbellComplexes).mockResolvedValue([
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

    const element = (await WorkoutLoggingPage({
      params: Promise.resolve({ macrocycleNum: '1', workoutNum: '1' }),
    })) as ReactElement;
    const html = renderToStaticMarkup(element);
    const attr = (name: string): unknown =>
      JSON.parse((html.match(new RegExp(`${name}="([^"]*)"`))?.[1] ?? 'null').replace(/&quot;/g, '"'));

    expect((attr('data-lifts') as LiftData[]).map((l) => l.lift)).toEqual(['Squat']);
    expect(attr('data-complexes')).toEqual([
      {
        complex: {
          found: true,
          name: 'Bear',
          components: [
            { lift: 'Deadlift', reps: 1, name: 'Deadlift' },
            { lift: 'Front Squat', reps: 1, name: 'Front Squat' },
          ],
          limitingLift: 'Front Squat',
          missing: [],
        },
        tm: 150,
        workWeights: [150],
        ordinal: 0,
        logged: [{ id: 'bear-1', setNum: 2, weight: 150, reps: 1, lift: 'Front Squat', complexRound: 1 }],
        timerAvailable: true,
        // Its place in the timer's plan, second after Squat, so its ▶ starts its rounds (#2709).
        timerIndex: 1,
      },
    ]);
  });

  it('stores a slot’s rounds where the API says, clear of a removed slot’s rows (#1790)', async () => {
    seedWorkout([{ lift: 'complex:c-bear', planned: true, sets: [], complexSlot: 2 }]);
    mockedMaxes.mockResolvedValue([{ lift: 'Deadlift', weight: 300 }]);
    jest.mocked(fetchBarbellComplexes).mockResolvedValue([
      {
        id: 'c-bear',
        name: 'Bear',
        components: [{ lift: 'Deadlift', reps: 1, name: 'Deadlift' }],
        interval: null,
        trainingMax: null,
        createdAt: '2026-11-27T00:00:00.000Z',
      },
    ]);

    const element = (await WorkoutLoggingPage({
      params: Promise.resolve({ macrocycleNum: '1', workoutNum: '1' }),
    })) as ReactElement;
    const html = renderToStaticMarkup(element);
    const complexes = JSON.parse(
      (html.match(/data-complexes="([^"]*)"/)?.[1] ?? '[]').replace(/&quot;/g, '"'),
    ) as { ordinal: number }[];
    expect(complexes.map((c) => c.ordinal)).toEqual([2]);
  });
});

describe('WorkoutLoggingPage — two records with one set number (#1135)', () => {
  it('shows both, so the record updateMaxes also reads can be seen and edited', async () => {
    // The API keeps the stored-id row as its own lift when its set number is taken.
    seedWorkout([
      { lift: 'Bench Press', planned: false, sets: [{ ...LOGGED_SET, id: 'name-row', weight: 190 }] },
      { lift: 'bench-press', planned: false, sets: [{ ...LOGGED_SET, id: 'id-row', weight: 200 }] },
    ]);
    mockedSpec.mockResolvedValue([spec('Bench Press')]);

    const { lifts } = await renderPage();

    expect(lifts.map((l) => l.workingSets.map((s) => s.existing?.id))).toEqual([['name-row'], ['id-row']]);
  });
});

describe('WorkoutLoggingPage — the Day N + Group names (#1744)', () => {
  async function dayOf(offset: number | undefined) {
    seedWorkout([{ lift: 'Squat', planned: true, sets: [] }]);
    mockedWorkout.mockResolvedValue({ ...(await mockedWorkout()), ...(offset !== undefined && { offset }) });
    // Leangains' days: offsets 0, 2 and 4.
    mockedSpec.mockResolvedValue([0, 2, 4].map((o) => ({ ...spec('Squat'), offset: o })));
    const element = (await WorkoutLoggingPage({
      params: Promise.resolve({ macrocycleNum: '1', workoutNum: '1' }),
    })) as ReactElement;
    return attrOf(renderToStaticMarkup(element), 'data-day');
  }

  it('numbers the day as the program editor does, by its place among the days, not by its offset', async () => {
    expect(await dayOf(2)).toEqual({ offset: 2, dayNumber: 2 });
    expect(await dayOf(4)).toEqual({ offset: 4, dayNumber: 3 });
  });

  it('gives no day number to a workout with no program day', async () => {
    expect(await dayOf(undefined)).toEqual({ offset: null, dayNumber: null });
  });
});

describe('WorkoutLoggingPage — a training max stored under another spelling (#1118)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  function seedBench(maxes: { lift: string; weight: number; dateUpdated: string }[]) {
    seedWorkout([{ lift: 'Bench Press', planned: true, sets: [] }]);
    mockedMaxes.mockResolvedValue(maxes);
  }

  it('computes the plan from a max imported as Bench P.', async () => {
    const rows: TrainingMax[] = [
      { lift: 'Bench P.' as TrainingMax['lift'], weight: 200, dateUpdated: new Date('2025-12-29') },
    ];
    const { valid, errors } = validateTrainingMaxImport(rows);
    expect(errors).toEqual([]);
    seedBench(valid.map((m) => ({ lift: m.lift, weight: m.weight, dateUpdated: '2025-12-29' })));

    const { lifts } = await renderPage();

    expect(lifts[0]?.workingSets[0]?.totalLoad).toBe(200);
  });

  it('computes from the same weight whichever spelling the max is stored under', async () => {
    seedBench([{ lift: 'bench-press', weight: 200, dateUpdated: '2025-12-29' }]);
    const byId = (await renderPage()).lifts[0]?.workingSets;
    seedBench([{ lift: 'Bench Press', weight: 200, dateUpdated: '2025-12-29' }]);
    const byName = (await renderPage()).lifts[0]?.workingSets;

    expect(byId).toEqual(byName);
  });

  it('lets a newly imported max take over from an older one under the program’s name', async () => {
    seedBench([
      { lift: 'Bench Press', weight: 100, dateUpdated: '2025-01-01' },
      { lift: 'bench-press', weight: 200, dateUpdated: '2025-12-29' },
    ]);

    const { lifts } = await renderPage();

    expect(lifts[0]?.workingSets[0]?.totalLoad).toBe(200);
  });
});

describe('WorkoutLoggingPage — logged sets come from the workout itself (issue #978)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('pre-populates a logged lift’s sets with the record id, weight, reps and notes', async () => {
    seedWorkout([{ lift: 'Squat', planned: false, sets: [LOGGED_SET] }]);

    const { lifts, readOnly } = await renderPage();

    expect(lifts[0]?.workingSets[0]?.existing).toEqual({
      id: '5-3-1-1-1-20260106-Squat-1',
      weight: 200,
      reps: 5,
      notes: 'belt',
    });
    // Every working set is logged, so the page is read-only.
    expect(readOnly).toBe(true);
  });

  it('passes a logged set’s modifications to the logger (#1152)', async () => {
    const modifications = [{ id: 'm-paused', name: 'Paused' }];
    seedWorkout([{ lift: 'Squat', planned: false, sets: [{ ...LOGGED_SET, modifications }] }]);

    const { lifts } = await renderPage();

    expect(lifts[0]?.workingSets[0]?.existing).toEqual(expect.objectContaining({ modifications }));
  });

  it('leaves a planned lift’s sets unlogged, even when the response carries spec-shaped sets', async () => {
    // The real API sends `planned: true` lifts with no sets; a planned lift is
    // never logged, whatever the response carries.
    seedWorkout([{ lift: 'Squat', planned: true, sets: [{ setNum: 1, weight: 200, reps: 5, amrap: false }] }]);

    const { lifts, readOnly } = await renderPage();

    expect(lifts[0]?.workingSets).toHaveLength(1);
    expect(lifts[0]?.workingSets[0]?.existing).toBeUndefined();
    expect(readOnly).toBe(false);
  });

  it('no longer fetches the macrocycle’s lift records to recover set ids', async () => {
    seedWorkout([{ lift: 'Squat', planned: false, sets: [LOGGED_SET] }]);

    await renderPage();

    expect(mockedLiftRecords).not.toHaveBeenCalled();
    expect(mockedWorkout).toHaveBeenCalledWith('5-3-1', 1);
  });
});

describe('WorkoutLoggingPage — working sets come from the plan (issue #1080)', () => {
  // The real API's shapes (`toWorkoutResponse`): an unlogged planned lift has
  // `sets: []`, and a partly logged lift carries only the sets logged so far.
  const THREE_SETS = { sets: 3, reps: 5, amrap: true };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('lists an unlogged planned lift’s working sets from the plan', async () => {
    seedWorkout([{ lift: 'Squat', planned: true, sets: [] }], { specOverrides: THREE_SETS });

    const { lifts, readOnly } = await renderPage();

    expect(lifts[0]?.workingSets).toEqual([
      { setNum: 1, totalLoad: 200, reps: 5, amrap: false },
      { setNum: 2, totalLoad: 200, reps: 5, amrap: false },
      { setNum: 3, totalLoad: 200, reps: 5, amrap: true },
    ]);
    expect(readOnly).toBe(false);
  });

  it('hands the logger the activation the timer counts down, and none for a placeholder (#3067)', async () => {
    seedWorkout([{ lift: 'Squat', planned: true, sets: [] }], { specOverrides: { ...THREE_SETS, activation: 'Banded walk' } });
    expect((await renderPage()).lifts[0]?.activation).toBe('Banded walk');

    seedWorkout([{ lift: 'Squat', planned: true, sets: [] }], { specOverrides: { ...THREE_SETS, activation: 'none' } });
    expect((await renderPage()).lifts[0]).not.toHaveProperty('activation');
  });

  it('marks the top set of a descending lift as its AMRAP set, not the last (issue #1086)', async () => {
    seedWorkout([{ lift: 'Squat', planned: true, sets: [] }], {
      specOverrides: { ...THREE_SETS, wtDecrementPct: 0.1 },
    });

    const { lifts } = await renderPage();

    expect(lifts[0]?.workingSets.map((s) => [s.setNum, s.totalLoad, s.amrap])).toEqual([
      [1, 200, true],
      [2, 180, false],
      [3, 160, false],
    ]);
  });

  it('keeps the planned sets still to do on a partly logged lift', async () => {
    seedWorkout([{ lift: 'Squat', planned: false, sets: [LOGGED_SET] }], { specOverrides: THREE_SETS });

    const { lifts, readOnly } = await renderPage();

    expect(lifts[0]?.workingSets.map((s) => [s.setNum, s.existing?.id])).toEqual([
      [1, LOGGED_SET.id],
      [2, undefined],
      [3, undefined],
    ]);
    expect(readOnly).toBe(false);
  });

  it('is not read-only while another lift still has planned sets to log', async () => {
    seedWorkout([
      { lift: 'Squat', planned: false, sets: [LOGGED_SET] },
      { lift: 'Deadlift', planned: true, sets: [] },
    ]);

    const { lifts, readOnly } = await renderPage();

    expect(lifts[1]?.workingSets).toHaveLength(1);
    expect(readOnly).toBe(false);
  });

  it('passes each occurrence of a lift planned twice to the logger, logged apart (issue #1027)', async () => {
    seedWorkout([
      { lift: 'Squat', planned: false, sets: [LOGGED_SET] },
      { lift: 'Squat', planned: true, sets: [], occurrence: 1 },
    ]);

    const { lifts, readOnly } = await renderPage();

    expect(lifts.map((l) => [l.lift, l.occurrence, l.workingSets.map((s) => Boolean(s.existing))])).toEqual([
      ['Squat', undefined, [true]],
      ['Squat', 1, [false]],
    ]);
    expect(readOnly).toBe(false);
  });

  it("hands the logger each lift's group, and the group a logged set was done in (#1744)", async () => {
    seedWorkout([
      { lift: 'Squat', planned: false, sets: [{ ...LOGGED_SET, setGroup: 'B' }], group: 'A', dayGroupId: 'dg-1' },
      { lift: 'Deadlift', planned: true, sets: [] },
    ]);

    const { lifts } = await renderPage();

    expect(lifts.map((l) => [l.lift, l.group, l.dayGroupId])).toEqual([
      ['Squat', 'A', 'dg-1'],
      ['Deadlift', undefined, undefined],
    ]);
    expect(lifts[0]?.workingSets[0]?.existing?.setGroup).toBe('B');
  });

  it('keeps a logged set the plan has no slot for', async () => {
    const extra = { ...LOGGED_SET, id: 'extra', setNum: 2, weight: 180, reps: 8 };
    seedWorkout([{ lift: 'Squat', planned: false, sets: [LOGGED_SET, extra] }]);

    const { lifts, readOnly } = await renderPage();

    expect(lifts[0]?.workingSets.map((s) => [s.setNum, s.totalLoad, s.existing?.id])).toEqual([
      [1, 200, LOGGED_SET.id],
      [2, 180, 'extra'],
    ]);
    expect(readOnly).toBe(true);
  });
});

describe('WorkoutLoggingPage — warm-ups resolve through the workout’s day (issue #1014)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  // Week 2, day 0 of a 1-week repeating block (Leangains-shaped). The spec
  // endpoint serves only the stored block, so its rows all say week 1. Squat
  // also trains on day 2 with a single warm-up, listed first, so a lookup that
  // ignored the workout's day would find that row instead.
  function seedWeekTwo(
    lifts: { lift: string; replaces?: string }[],
    maxes: { lift: string; weight: number }[],
  ) {
    mockedWorkout.mockResolvedValue({
      program: 'leangains',
      macrocycleNum: 1,
      workoutNum: 4,
      week: 2,
      offset: 0,
      date: '2026-01-13',
      skipped: false,
      lifts: lifts.map((l) => ({ ...l, planned: true, sets: [] })),
    });
    mockedSpec.mockResolvedValue([
      { ...spec('Squat'), offset: 2, warmUpPct: '0.5' },
      { ...spec('Squat'), warmUpPct: '0.4,0.5,0.6' },
    ]);
    mockedMaxes.mockResolvedValue(maxes);
  }

  it('plans warm-ups for a week-2 workout of a repeating 1-week block', async () => {
    // Pre-#1014 the page matched `s.week === workout.week` against the stored
    // block, found nothing from week 2 on, and showed no warm-ups.
    seedWeekTwo([{ lift: 'Squat' }], [{ lift: 'Squat', weight: 200 }]);

    const { lifts } = await renderPage();

    expect(lifts[0]?.warmUpSets).toEqual([
      { reps: 5, totalLoad: 80 },
      { reps: 4, totalLoad: 100 },
      { reps: 3, totalLoad: 120 },
    ]);
  });

  it('gives a replacement the warm-ups of the slot it replaced, priced from its own training max', async () => {
    seedWeekTwo(
      [{ lift: 'Front Squat', replaces: 'Squat' }],
      [
        { lift: 'Squat', weight: 300 },
        { lift: 'Front Squat', weight: 200 },
      ],
    );

    const { lifts } = await renderPage();

    expect(lifts[0]?.lift).toBe('Front Squat');
    expect(lifts[0]?.warmUpSets.map((s) => s.totalLoad)).toEqual([80, 100, 120]);
  });

  it("hands the logger the slot's start-on modifications, and none after a replace (#1155)", async () => {
    seedWeekTwo([{ lift: 'Squat' }, { lift: 'Front Squat', replaces: 'Squat' }], []);
    mockedSpec.mockResolvedValue([{ ...spec('Squat'), modifications: ['m-wide'] }]);

    const { lifts } = await renderPage();

    expect(lifts[0]?.startOn).toEqual(['m-wide']);
    expect(lifts[1]?.startOn).toBeUndefined();
  });
});

describe('WorkoutLoggingPage — focus work (#1060)', () => {
  const PLANNED = { lift: 'Squat', planned: true, sets: [] };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  function loggedRaise(setNum: number) {
    return { id: `raise-${setNum}`, setNum, weight: 25, reps: 12, amrap: false, notes: '' };
  }

  it('lists the day’s focus lifts after the planned lifts, prescribed from their focus block', async () => {
    seedWorkout([PLANNED]);
    mockedFocusPlan.mockResolvedValueOnce(focusPlan());

    const { lifts, readOnly } = await renderPage();

    expect(lifts.map((l) => l.lift)).toEqual(['Squat', 'Lateral Raise', 'Face Pull']);
    expect(lifts[1]).toEqual({
      lift: 'Lateral Raise',
      isBodyweightComponent: false,
      warmUpSets: [],
      workingSets: [1, 2, 3].map((setNum) => ({ setNum, totalLoad: 25, reps: 12, amrap: false })),
      focus: { area: 'Shoulders', summary: '3 × 10–12' },
    });
    expect(readOnly).toBe(false);
    // The workout's own date, which a wave lift plans its week for (#2581).
    expect(mockedFocusPlan).toHaveBeenCalledWith('5-3-1', 1, expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), { date: '2026-01-06' });
  });

  it('follows the day’s placement', async () => {
    seedWorkout([PLANNED]);
    mockedFocusPlan.mockResolvedValueOnce(focusPlan({ dayState: { ...emptyFocusDayState(), placement: 'before' } }));

    const { lifts } = await renderPage();

    expect(lifts.map((l) => l.lift)).toEqual(['Lateral Raise', 'Face Pull', 'Squat']);
  });

  it('folds a focus lift’s logged sets back into it, once, with the sets still to do', async () => {
    // A logged focus set comes back on the workout as an extra lift not in the plan.
    seedWorkout([PLANNED, { lift: 'Lateral Raise', planned: false, sets: [loggedRaise(1)] }]);
    mockedFocusPlan.mockResolvedValueOnce(focusPlan());

    const { lifts } = await renderPage();

    expect(lifts.map((l) => l.lift)).toEqual(['Squat', 'Lateral Raise', 'Face Pull']);
    expect(lifts[1]?.workingSets.map((s) => s.existing?.id)).toEqual(['raise-1', undefined, undefined]);
  });

  it('keeps offering focus work once it is under way, even with every planned set logged', async () => {
    seedWorkout([
      { lift: 'Squat', planned: false, sets: [LOGGED_SET] },
      { lift: 'Lateral Raise', planned: false, sets: [loggedRaise(1)] },
    ]);
    mockedFocusPlan.mockResolvedValueOnce(focusPlan({ groups: [planGroup({ items: [planItem('Lateral Raise', 2)] })] }));

    const { lifts, readOnly } = await renderPage();

    expect(lifts.map((l) => [l.lift, l.workingSets.length])).toEqual([
      ['Squat', 1],
      ['Lateral Raise', 2],
    ]);
    expect(readOnly).toBe(false);
  });

  it('keeps offering focus work on the workout’s own day after its planned sets are logged', async () => {
    // The usual order with focus work placed after: every planned set, then focus work.
    seedWorkout([{ lift: 'Squat', planned: false, sets: [LOGGED_SET] }]);
    mockedFocusPlan.mockResolvedValueOnce(focusPlan({ today: '2026-01-06' }));

    const { lifts, readOnly } = await renderPage();

    expect(lifts.map((l) => l.lift)).toEqual(['Squat', 'Lateral Raise', 'Face Pull']);
    expect(readOnly).toBe(false);
  });

  it('offers no focus work on a skipped workout', async () => {
    seedWorkout([PLANNED], { skipped: true });
    mockedFocusPlan.mockResolvedValueOnce(focusPlan());

    const { lifts } = await renderPage();

    expect(lifts.map((l) => l.lift)).toEqual(['Squat']);
  });

  it('leaves an older workout, logged on its own day, as it was', async () => {
    seedWorkout([{ lift: 'Squat', planned: false, sets: [LOGGED_SET] }]);
    mockedFocusPlan.mockResolvedValueOnce(focusPlan());

    const { lifts, readOnly } = await renderPage();

    expect(lifts.map((l) => l.lift)).toEqual(['Squat']);
    expect(readOnly).toBe(true);
  });

  it('skips a focus lift the workout already lists, so the two never share records', async () => {
    seedWorkout([{ lift: 'Face Pull', planned: true, sets: [] }]);
    mockedFocusPlan.mockResolvedValueOnce(focusPlan({ plannedLifts: ['Face Pull'] }));

    const { lifts } = await renderPage();

    expect(lifts.map((l) => [l.lift, l.focus?.area])).toEqual([
      ['Face Pull', undefined],
      ['Lateral Raise', 'Shoulders'],
    ]);
  });

  it('logs the planned lifts alone when the focus plan fails to load', async () => {
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    seedWorkout([PLANNED]);
    mockedFocusPlan.mockRejectedValueOnce(new Error('API down'));

    const { lifts } = await renderPage();

    expect(lifts.map((l) => l.lift)).toEqual(['Squat']);
    expect(errSpy).toHaveBeenCalledWith(
      '[WorkoutLoggingPage] focus plan fetch failed, showing planned lifts only',
      expect.any(Error),
    );
    errSpy.mockRestore();
  });
});

describe('WorkoutLoggingPage — a renumbered macrocycle (#1198)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('redirects an old URL to the number the workout was read from', async () => {
    seedWorkout([{ lift: 'Squat', planned: true, sets: [] }]);
    mockedWorkout.mockResolvedValue({ ...(await mockedWorkout()), macrocycleNum: 2, macrocycleId: 'mc-a' });

    await expect(renderPage()).rejects.toThrow('REDIRECT:/macrocycle/2/workout/1');
  });

  it.each([
    { lift: 'Front Squat', url: '/macrocycle/2/workout/1?lift=Front%20Squat' },
    { lift: ['Squat', 'Deadlift'], url: '/macrocycle/2/workout/1' },
  ])('redirects to $url for lift=$lift (#2293)', async ({ lift, url }) => {
    seedWorkout([{ lift: 'Squat', planned: true, sets: [] }]);
    mockedWorkout.mockResolvedValue({ ...(await mockedWorkout()), macrocycleNum: 2, macrocycleId: 'mc-a' });

    const page = WorkoutLoggingPage({
      params: Promise.resolve({ macrocycleNum: '1', workoutNum: '1' }),
      searchParams: Promise.resolve({ lift }),
    });
    await expect(page).rejects.toThrow(new Error(`REDIRECT:${url}`));
  });

  // The old timer page's links come through here (#3067): their ask must survive the move.
  it.each([
    { query: { timer: 'settings' }, url: '/macrocycle/2/workout/1?timer=settings' },
    { query: { timer: 'start', lift: 'Front Squat' }, url: '/macrocycle/2/workout/1?lift=Front%20Squat&timer=start' },
    { query: { timer: 'other' }, url: '/macrocycle/2/workout/1' },
  ])('keeps the timer ask in $url (#3067)', async ({ query, url }) => {
    seedWorkout([{ lift: 'Squat', planned: true, sets: [] }]);
    mockedWorkout.mockResolvedValue({ ...(await mockedWorkout()), macrocycleNum: 2, macrocycleId: 'mc-a' });

    const page = WorkoutLoggingPage({
      params: Promise.resolve({ macrocycleNum: '1', workoutNum: '1' }),
      searchParams: Promise.resolve(query),
    });
    await expect(page).rejects.toThrow(new Error(`REDIRECT:${url}`));
  });

  it('renders at the current number, with no redirect, and hands the id to the logger', async () => {
    seedWorkout([{ lift: 'Squat', planned: true, sets: [] }]);
    mockedWorkout.mockResolvedValue({ ...(await mockedWorkout()), macrocycleId: 'mc-a' });

    const element = (await WorkoutLoggingPage({
      params: Promise.resolve({ macrocycleNum: '1', workoutNum: '1' }),
    })) as ReactElement;

    expect(renderToStaticMarkup(element)).toContain('data-macrocycle-id="mc-a"');
  });
});

describe('WorkoutLoggingPage — the lifts’ modifications come with the page (#2484)', () => {
  const read = jest.mocked(fetchLiftModificationsByLift);
  const open = async () =>
    attrOf(
      renderToStaticMarkup(
        (await WorkoutLoggingPage({ params: Promise.resolve({ macrocycleNum: '1', workoutNum: '1' }) })) as ReactElement,
      ),
      'data-modifications',
    );

  it('hands the logger the planned and focus lifts’ lists, from one read', async () => {
    read.mockClear();
    seedWorkout([{ lift: 'Squat', planned: true, sets: [] }]);
    mockedFocusPlan.mockResolvedValueOnce(focusPlan({ groups: [planGroup({ items: [planItem('Cable Curl')] })] }));
    read.mockResolvedValueOnce({ Squat: [], 'Cable Curl': [] });

    expect(await open()).toEqual({ Squat: [], 'Cable Curl': [] });
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith(['Squat', 'Cable Curl']);
  });

  it('doesn’t wait for them on a read-only workout, which shows no toggles', async () => {
    seedWorkout([{ lift: 'Squat', planned: false, sets: [LOGGED_SET] }]);
    let answer: (byLift: Record<string, never[]>) => void = () => undefined;
    read.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const warned = jest.spyOn(console, 'warn');

    expect(await open()).toBeNull();
    // The read's time limit warns when it runs out: the page opened before it did.
    expect(warned).not.toHaveBeenCalled();
    warned.mockRestore();
    answer({});
  });

  it('opens without them when the read fails, leaving the logger to ask', async () => {
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    seedWorkout([{ lift: 'Squat', planned: true, sets: [] }]);
    read.mockRejectedValueOnce(new Error('boom'));

    expect(await open()).toBeNull();
    errSpy.mockRestore();
  });
});

describe('WorkoutLoggingPage — what an own-max toggle re-plans from (#1153)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("hands the logger each modification's own max, and each planned lift's spec row and max", async () => {
    seedWorkout([{ lift: 'Squat', planned: true, sets: [] }]);
    mockedModificationMaxes.mockResolvedValueOnce([
      { modificationId: 'm-wide', weight: 150, unit: 'lbs', dateUpdated: '2026-11-01T00:00:00.000Z' },
    ]);

    const { lifts, ownMaxes } = await renderPage();

    expect(mockedModificationMaxes).toHaveBeenCalledWith('5-3-1');
    expect(ownMaxes).toEqual({ 'm-wide': 150 });
    // The row names no type, so Squat follows the catalog's linear 5 (#1211).
    expect(lifts[0]?.plan).toEqual({
      spec: spec('Squat'),
      liftMax: 200,
      // The lifter's unit, so a re-plan keeps to the same empty bar (#2094).
      unit: 'lbs',
      progression: { rule: { type: 'linear', repsLow: null, repsHigh: 5, increment: 5 } },
    });
  });

  it('gives a lift with no spec row nothing to re-plan from', async () => {
    seedWorkout([{ lift: 'Squat', planned: false, sets: [LOGGED_SET] }]);
    mockedSpec.mockResolvedValue([]);

    const { lifts } = await renderPage();

    expect(lifts[0]).not.toHaveProperty('plan');
  });

  it('still renders, planning from the lifts’ maxes, when the own maxes fail to load', async () => {
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    seedWorkout([{ lift: 'Squat', planned: true, sets: [] }]);
    mockedModificationMaxes.mockRejectedValueOnce(new Error('boom'));

    const { lifts, ownMaxes } = await renderPage();

    expect(ownMaxes).toBeNull();
    expect(lifts[0]?.workingSets.map((s) => s.totalLoad)).toEqual([200]);
    expect(errSpy).toHaveBeenCalledWith(
      '[WorkoutLoggingPage] own max fetch failed, planning from the lifts’ maxes',
      expect.any(Error),
    );
    errSpy.mockRestore();
  });
});

// The logger plans by each lift's progression type (#1211). Cable Curl on double, range 8–12:
// 12,12,12 at 30 moved its max to 32.5, so the next plan is 3×8 at 32.5; before that move it
// repeats last session's reps at 30.
describe('WorkoutLoggingPage — the plan follows the lift’s progression type (#1211)', () => {
  const curl = { sets: 3, reps: 12, repsLow: 8, progression: 'double' as const, increment: 2.5, warmUpPct: '' };
  // The workout carries the lift's last session (#1252): workout 4's, on 2026-01-05.
  const curlWith = (reps: number[]) => [
    { lift: 'Cable Curl', planned: true, sets: [], lastSession: { date: '2026-01-05', reps } },
  ];
  const planned = (lift: LiftData | undefined) => lift?.workingSets.map((s) => `${s.reps}@${s.totalLoad}`);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('plans the Cable Curl double at 3×8 after the bump, and last session’s reps before it', async () => {
    seedWorkout(curlWith([12, 12, 12]), { specOverrides: curl });
    mockedMaxes.mockResolvedValueOnce([{ lift: 'Cable Curl', weight: 32.5, dateUpdated: '2026-01-05T00:00:00.000Z' }]);
    const after = await renderPage();
    expect(planned(after.lifts[0])).toEqual(['8@32.5', '8@32.5', '8@32.5']);

    seedWorkout(curlWith([12, 11, 10]), { specOverrides: curl });
    mockedMaxes.mockResolvedValueOnce([{ lift: 'Cable Curl', weight: 30, dateUpdated: '2026-01-01T00:00:00.000Z' }]);
    const before = await renderPage();
    expect(planned(before.lifts[0])).toEqual(['12@30', '11@30', '10@30']);
    // The last session comes with the workout, not from the macrocycle's records (#1252).
    expect(mockedLiftRecords).not.toHaveBeenCalled();
  });

  const hammerCurl = { progression: 'linear', progressionIncrement: 2.5, repsLow: null, repsHigh: 10 };

  it('plans an off-program linear lift at its repsHigh', async () => {
    seedWorkout([{ lift: 'Hammer Curl', planned: true, sets: [] }]);
    mockedSpec.mockResolvedValue([]);
    mockedLiftMetadata.mockResolvedValueOnce([{ lift: 'Hammer Curl', ...hammerCurl }]);

    const { lifts } = await renderPage();

    expect(planned(lifts[0])).toEqual(['10@200', '10@200', '10@200']);
    // Nothing reads its last session: it isn't on double.
    expect(mockedLiftRecords).not.toHaveBeenCalled();
    expect(lifts[0]).not.toHaveProperty('plan');
    // With no spec row, Finish workout still knows how it progresses (#1272).
    expect(lifts[0]?.progressionRule).toEqual({ type: 'linear', increment: 2.5 });
  });

  it("passes each lift's resolved type on, so Finish workout can leave out a manual lift (#1272)", async () => {
    seedWorkout([{ lift: 'Cable Curl', planned: true, sets: [] }], {
      specOverrides: { ...curl, progression: 'manual' as const },
    });

    const { lifts } = await renderPage();

    expect(lifts[0]?.progressionRule).toEqual({ type: 'manual', increment: 2.5 });
  });

  it("finds a lift's settings under another spelling, as updateMaxes does", async () => {
    seedWorkout([{ lift: 'Bench P.', planned: true, sets: [] }]);
    mockedSpec.mockResolvedValue([]);
    mockedLiftMetadata.mockResolvedValueOnce([{ lift: 'Bench Press', ...hammerCurl, repsHigh: 8 }]);

    const { lifts } = await renderPage();

    expect(planned(lifts[0])).toEqual(['8@200', '8@200', '8@200']);
  });

  it('keeps a finished workout read-only when it logged an off-program lift', async () => {
    const set = (setNum: number) => ({ ...LOGGED_SET, id: `hammer-${setNum}`, setNum, reps: 10 });
    seedWorkout([{ lift: 'Hammer Curl', planned: false, sets: [set(1), set(2)] }]);
    mockedSpec.mockResolvedValue([]);
    mockedLiftMetadata.mockResolvedValueOnce([{ lift: 'Hammer Curl', ...hammerCurl }]);

    const { lifts, readOnly } = await renderPage();

    expect(lifts[0]?.workingSets.map((s) => s.setNum)).toEqual([1, 2]);
    expect(readOnly).toBe(true);
  });

  it("still plans the sets left of an off-program lift logged partway through today's workout", async () => {
    seedWorkout([{ lift: 'Hammer Curl', planned: false, sets: [{ ...LOGGED_SET, id: 'hammer-1', reps: 10 }] }]);
    mockedSpec.mockResolvedValue([]);
    mockedLiftMetadata.mockResolvedValueOnce([{ lift: 'Hammer Curl', ...hammerCurl }]);
    // The workout is dated today.
    mockedUserToday.mockResolvedValue('2026-01-06');
    const { lifts, readOnly } = await renderPage().finally(() => mockedUserToday.mockResolvedValue('2026-10-30'));

    expect(lifts[0]?.workingSets.map((s) => [s.setNum, Boolean(s.existing)])).toEqual([
      [1, true],
      [2, false],
      [3, false],
    ]);
    expect(readOnly).toBe(false);
  });

  it('plans by each row and the catalog, and says why, when the settings read fails', async () => {
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    seedWorkout([{ lift: 'Cable Curl', planned: true, sets: [] }], { specOverrides: { ...curl, progression: undefined } });
    mockedUserSettings.mockRejectedValueOnce(new Error('boom'));

    const { lifts } = await renderPage();

    // The row names no type, so Cable Curl follows the catalog's double: the bottom of its range.
    expect(planned(lifts[0])).toEqual(['8@200', '8@200', '8@200']);
    expect(errSpy).toHaveBeenCalledWith(
      '[WorkoutLoggingPage] progression settings read failed, planning each lift by its row and the catalog',
      expect.any(Error),
    );
    errSpy.mockRestore();
  });

  // The API leaves `lastSession` off when the lift has none.
  it('plans a double lift as right after a bump when the workout carries no last session', async () => {
    seedWorkout([{ lift: 'Cable Curl', planned: true, sets: [] }], { specOverrides: curl });
    mockedMaxes.mockResolvedValueOnce([{ lift: 'Cable Curl', weight: 30, dateUpdated: '2026-01-01T00:00:00.000Z' }]);

    const { lifts } = await renderPage();

    expect(planned(lifts[0])).toEqual(['8@30', '8@30', '8@30']);
    expect(mockedLiftRecords).not.toHaveBeenCalled();
  });
});

describe('WorkoutLoggingPage — bodyweight-component lifts by any of their names (#1015)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("treats Leangains' and RPT's Weighted Pull-ups as a bodyweight lift, with its warm-up implement", async () => {
    seedWorkout([
      { lift: 'Weighted Pull-ups', planned: true, sets: [] },
      // The catalog name a custom program's picker stores: bodyweight too, by the same entry.
      { lift: 'Pull-up', planned: true, sets: [] },
      { lift: 'Dips', planned: true, sets: [] },
      { lift: 'Dip', planned: true, sets: [] },
      { lift: 'Chin-up', planned: true, sets: [] },
      { lift: 'Squat', planned: true, sets: [] },
    ]);

    const { lifts } = await renderPage();

    expect(lifts.map((l) => [l.lift, l.isBodyweightComponent, l.warmUpImplement])).toEqual([
      ['Weighted Pull-ups', true, 'lat pulldown'],
      ['Pull-up', true, 'lat pulldown'],
      ['Dips', true, 'dips (unweighted)'],
      ['Dip', true, 'dips (unweighted)'],
      ['Chin-up', true, 'lat pulldown'],
      ['Squat', false, undefined],
    ]);
  });
});

describe('WorkoutLoggingPage — a rescheduled workout (#2456)', () => {
  beforeEach(() => jest.clearAllMocks());

  /** The date the logger opens on, for a workout planned for 2026-01-06 and moved to 2026-01-09. */
  async function openedOn(lift: { planned: boolean; sets: Record<string, unknown>[] }) {
    seedWorkout([{ lift: 'Squat', ...lift }]);
    mockedWorkout.mockResolvedValue({ ...(await mockedWorkout()), overrideDate: '2026-01-09' });
    const element = (await WorkoutLoggingPage({
      params: Promise.resolve({ macrocycleNum: '1', workoutNum: '1' }),
    })) as ReactElement;
    return attrOf(renderToStaticMarkup(element), 'data-date');
  }

  it('opens on the new day, with that day’s weigh-in, while nothing is logged', async () => {
    expect(await openedOn({ planned: true, sets: [] })).toBe('2026-01-09');
    expect(mockedBodyWeights).toHaveBeenCalledWith({ from: '2026-01-09', to: '2026-01-09' });
  });

  // The API dates a logged workout by its sets, which may be on a day other than the one it was moved to.
  it('opens on the day its sets were logged, with that day’s weigh-in, once one is', async () => {
    expect(await openedOn({ planned: false, sets: [LOGGED_SET] })).toBe('2026-01-06');
    expect(mockedBodyWeights).toHaveBeenCalledWith({ from: '2026-01-06', to: '2026-01-06' });
  });
});

describe("WorkoutLoggingPage — the workout day's weigh-in (#1627)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    seedWorkout([{ lift: 'Weighted Pull-ups', planned: true, sets: [] }]);
  });

  async function initialBodyWeight(): Promise<number | null> {
    const element = (await WorkoutLoggingPage({
      params: Promise.resolve({ macrocycleNum: '1', workoutNum: '1' }),
    })) as ReactElement;
    return attrOf(renderToStaticMarkup(element), 'data-initial-body-weight');
  }

  // "Latest" is the latest date, so a past workout's weigh-in is never the latest once a later
  // one exists; the page reads the workout's own date instead.
  it("reads the weigh-in for the workout's own date, in lbs", async () => {
    mockedBodyWeights.mockResolvedValueOnce([{ date: '2026-01-06', weight: 80, unit: 'kg' }]);

    expect(await initialBodyWeight()).toBeCloseTo(176.37, 2);
    expect(mockedBodyWeights).toHaveBeenCalledWith({ from: '2026-01-06', to: '2026-01-06' });
  });

  it('leaves the gate to ask when the day has no weigh-in', async () => {
    expect(await initialBodyWeight()).toBeNull();
  });

  it('logs a failed read and leaves the gate to ask, rather than failing the page', async () => {
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockedBodyWeights.mockRejectedValueOnce(new Error('boom'));

    expect(await initialBodyWeight()).toBeNull();
    expect(errSpy).toHaveBeenCalledWith(
      expect.stringContaining('[WorkoutLoggingPage] body weight read failed'),
      expect.any(Error),
    );
    errSpy.mockRestore();
  });
});

describe("WorkoutLoggingPage — a custom lift's own bodyweight flag (#1319)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  function customLift(name: string, isBodyweightComponent: boolean) {
    return {
      id: `id-${name}`,
      name,
      classification: 'accessory',
      movementProfile: 'compound',
      isBodyweightComponent,
      isCustom: true,
      createdAt: '2026-01-01T00:00:00.000Z',
    };
  }

  it('reads a custom lift flagged bodyweight as bodyweight, and lets a same-named custom lift flagged false override a built-in alias', async () => {
    seedWorkout([
      { lift: 'Ring Dip', planned: true, sets: [] },
      { lift: 'Weighted Pull-ups', planned: true, sets: [] },
      { lift: 'Chin-up', planned: true, sets: [] },
    ]);
    mockedCustomLifts.mockResolvedValueOnce([customLift('Ring Dip', true), customLift('Weighted Pull-ups', false)]);

    const { lifts } = await renderPage();

    expect(lifts.map((l) => [l.lift, l.isBodyweightComponent, l.warmUpImplement])).toEqual([
      ['Ring Dip', true, undefined],
      ['Weighted Pull-ups', false, undefined],
      ['Chin-up', true, 'lat pulldown'],
    ]);
  });

  it("keeps a built-in's warm-up implement for a same-named custom lift flagged bodyweight", async () => {
    seedWorkout([{ lift: 'Weighted Pull-ups', planned: true, sets: [] }]);
    mockedCustomLifts.mockResolvedValueOnce([customLift('Weighted Pull-ups', true)]);

    const { lifts } = await renderPage();

    expect(lifts.map((l) => [l.lift, l.isBodyweightComponent, l.warmUpImplement])).toEqual([
      ['Weighted Pull-ups', true, 'lat pulldown'],
    ]);
  });

  it('reads bodyweight from the built-ins alone, and says why, when the custom lift read fails', async () => {
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    seedWorkout([
      { lift: 'Ring Dip', planned: true, sets: [] },
      { lift: 'Weighted Pull-ups', planned: true, sets: [] },
    ]);
    mockedCustomLifts.mockRejectedValueOnce(new Error('API down'));

    const { lifts } = await renderPage();

    expect(lifts.map((l) => [l.lift, l.isBodyweightComponent, l.warmUpImplement])).toEqual([
      ['Ring Dip', false, undefined],
      ['Weighted Pull-ups', true, 'lat pulldown'],
    ]);
    expect(errSpy).toHaveBeenCalledWith(
      '[WorkoutLoggingPage] custom lift read failed, reading bodyweight from built-ins only',
      expect.any(Error),
    );
    errSpy.mockRestore();
  });

  it("hands the logger each custom lift's id and name, so Finish names a lift stored under its id (#1758)", async () => {
    seedWorkout([{ lift: 'id-Landmine Press', planned: true, sets: [] }]);
    mockedCustomLifts.mockResolvedValueOnce([customLift('Landmine Press', false)]);

    const element = (await WorkoutLoggingPage({
      params: Promise.resolve({ macrocycleNum: '1', workoutNum: '1' }),
    })) as ReactElement;

    expect(attrOf(renderToStaticMarkup(element), 'data-custom-lifts')).toEqual([
      { id: 'id-Landmine Press', name: 'Landmine Press' },
    ]);
  });
});

describe('WorkoutLoggingPage — what Finish workout’s max reset reads (#1580)', () => {
  const THREE_SETS = { sets: 3, reps: 5 };
  const hammerCurl = { progression: 'linear', progressionIncrement: 2.5, repsLow: null, repsHigh: 10 };

  function seed(lifts: Record<string, unknown>[], specs: Partial<LiftingProgramSpecResponse>[] = []) {
    mockedWorkout.mockResolvedValue({
      program: '5-3-1',
      macrocycleNum: 1,
      workoutNum: 1,
      week: 1,
      date: '2026-01-06',
      skipped: false,
      lifts: lifts.map((l) => ({ planned: true, sets: [], ...l })),
    });
    mockedSpec.mockResolvedValue(specs.map((s) => ({ ...spec(String(s.lift)), ...THREE_SETS, ...s })));
    mockedMaxes.mockResolvedValue([
      { lift: 'Squat', weight: 200 },
      { lift: 'Front Squat', weight: 150 },
      { lift: 'Hammer Curl', weight: 30 },
      { lift: 'Dips', weight: 20 },
    ]);
  }

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('gives a planned lift its rule, target, max and the weight each planned set is at', async () => {
    seed([{ lift: 'Squat' }], [{ lift: 'Squat' }]);

    const { lifts } = await renderPage();

    expect(lifts[0]?.resetBasis).toEqual({
      type: lifts[0]?.progressionRule?.type,
      target: 5,
      increment: 5,
      // The row's own increment, which its last-set plan's drops round to (#1741).
      lastSetIncrement: 5,
      loadShare: 1,
      trainingMax: 200,
      planned: [1, 2, 3].map((setNum) => ({ setNum, weight: 200 })),
    });
  });

  it('reads a stored max of 0 as no max, which the missing-max offer asks about instead', async () => {
    seed([{ lift: 'Squat' }], [{ lift: 'Squat' }]);
    mockedMaxes.mockResolvedValue([{ lift: 'Squat', weight: 0 }]);

    const { lifts } = await renderPage();

    expect(lifts[0]?.resetBasis?.trainingMax).toBeNull();
  });

  it('keeps a set logged past the plan out of the planned sets, so it still reads as changed', async () => {
    const extra = { ...LOGGED_SET, id: 'extra', setNum: 4, weight: 220, reps: 3 };
    seed([{ lift: 'Squat', planned: false, sets: [LOGGED_SET, extra] }], [{ lift: 'Squat' }]);

    const { lifts } = await renderPage();

    expect(lifts[0]?.workingSets.map((s) => s.setNum)).toEqual([1, 2, 3, 4]);
    expect(lifts[0]?.resetBasis?.planned.map((p) => p.setNum)).toEqual([1, 2, 3]);
  });

  it('gives a lift added for the day, which has no row, its repsHigh as the target', async () => {
    seed([{ lift: 'Squat' }, { lift: 'Hammer Curl', added: true }], [{ lift: 'Squat' }]);
    mockedLiftMetadata.mockResolvedValueOnce([{ lift: 'Hammer Curl', ...hammerCurl }]);

    const { lifts } = await renderPage();

    expect(lifts[1]?.resetBasis).toMatchObject({ type: 'linear', target: 10, increment: 2.5, trainingMax: 30 });
    // With no row there is no row increment: the reset falls back to the progression's (#1741).
    expect(lifts[1]?.resetBasis).not.toHaveProperty('lastSetIncrement');
  });

  it('gives one to a bodyweight lift and a swap, but none to a second occurrence or a row that holds the max', async () => {
    seed(
      [
        { lift: 'Squat' },
        { lift: 'Squat', occurrence: 1 },
        { lift: 'Dips' },
        { lift: 'Front Squat', replaces: 'Squat' },
      ],
      [{ lift: 'Squat' }, { lift: 'Dips' }],
    );

    const { lifts } = await renderPage();

    expect(lifts.map((l) => [l.lift, l.occurrence, Boolean(l.resetBasis)])).toEqual([
      ['Squat', undefined, true],
      ['Squat', 1, false],
      ['Dips', undefined, true],
      ['Front Squat', undefined, true],
    ]);

    seed([{ lift: 'Squat' }], [{ lift: 'Squat', holdsMax: true }]);
    expect((await renderPage()).lifts[0]?.resetBasis).toBeUndefined();
  });

  it('gives a bodyweight lift its plan in total load (#1608)', async () => {
    seed([{ lift: 'Dips' }], [{ lift: 'Dips' }]);

    const { lifts } = await renderPage();

    // The max is the total load, and so is each planned set; the logger subtracts the body weight.
    expect(lifts[0]?.resetBasis).toMatchObject({
      trainingMax: 20,
      planned: [1, 2, 3].map((setNum) => ({ setNum, weight: 20 })),
    });
  });

  it('gives a swap the slot’s row priced from its own max, and marks a set stored under the slot’s lift (#1608)', async () => {
    const before = { ...LOGGED_SET, id: 'squat-1', weight: 210, storedLift: 'Squat' };
    seed([{ lift: 'Front Squat', replaces: 'Squat', planned: false, sets: [before] }], [{ lift: 'Squat' }]);

    const { lifts } = await renderPage();

    expect(lifts[0]?.resetBasis).toMatchObject({
      target: 5,
      trainingMax: 150,
      planned: [1, 2, 3].map((setNum) => ({ setNum, weight: 150 })),
    });
    expect(lifts[0]?.workingSets[0]?.existing?.storedLift).toBe('Squat');
  });

  it('gives none in a deload or test week, even to a lift added for the day', async () => {
    for (const weekType of ['deload', 'test'] as const) {
      seed([{ lift: 'Squat' }, { lift: 'Hammer Curl', added: true }], [{ lift: 'Squat', weekType }]);
      mockedLiftMetadata.mockResolvedValueOnce([{ lift: 'Hammer Curl', ...hammerCurl }]);

      const { lifts } = await renderPage();

      expect(lifts.map((l) => l.resetBasis)).toEqual([undefined, undefined]);
    }
  });
});

describe('WorkoutLoggingPage — lifts and complexes added for the day (#1579)', () => {
  /** A workout with Squat planned and `added` after it, from the program's row for Squat alone. */
  function seedWithAdded(added: string) {
    mockedWorkout.mockResolvedValue({
      program: '5-3-1',
      macrocycleNum: 1,
      workoutNum: 1,
      week: 1,
      date: '2026-01-06',
      skipped: false,
      lifts: [
        { lift: 'Squat', planned: true, sets: [] },
        { lift: added, planned: true, added: true, sets: [] },
      ],
    });
    mockedSpec.mockResolvedValue([spec('Squat')]);
    mockedMaxes.mockResolvedValue([
      { lift: 'Squat', weight: 200 },
      { lift: 'Deadlift', weight: 300 },
    ]);
  }

  it('marks a lift added for the day, so the logger logs its sets held', async () => {
    seedWithAdded('Face Pulls');

    const { lifts } = await renderPage();

    expect(lifts.map((l) => [l.lift, l.added])).toEqual([
      ['Squat', undefined],
      ['Face Pulls', true],
    ]);
  });

  it('hands a complex added for the day to the logger, which shows it on its card', async () => {
    seedWithAdded('complex:c-snatch');
    jest.mocked(fetchBarbellComplexes).mockResolvedValue([
      {
        id: 'c-snatch',
        name: 'Snatch complex',
        components: [{ lift: 'Deadlift', reps: 1, name: 'Deadlift' }],
        interval: null,
        trainingMax: null,
        createdAt: '2026-11-27T00:00:00.000Z',
      },
    ]);

    const element = (await WorkoutLoggingPage({
      params: Promise.resolve({ macrocycleNum: '1', workoutNum: '1' }),
    })) as ReactElement;
    const html = renderToStaticMarkup(element);
    const attr = (name: string): unknown =>
      JSON.parse((html.match(new RegExp(`${name}="([^"]*)"`))?.[1] ?? 'null').replace(/&quot;/g, '"'));

    expect((attr('data-lifts') as LiftData[]).map((l) => l.lift)).toEqual(['Squat']);
    expect(attr('data-complexes')).toEqual([
      expect.objectContaining({ complex: expect.objectContaining({ found: true, name: 'Snatch complex' }), tm: 300 }),
    ]);
  });
});

describe('WorkoutLoggingPage — what Finish workout’s complex-max reset reads (#1594)', () => {
  const BEAR: BarbellComplexResponse = {
    id: 'c-bear',
    name: 'Bear',
    components: [{ lift: 'Deadlift', reps: 1, name: 'Deadlift' }],
    interval: null,
    trainingMax: 100,
    createdAt: '2026-11-27T00:00:00.000Z',
  };
  const ROW = { ...spec('complex:c-bear'), sets: 2, loadPct: 0.7 };

  /** Each complex slot's reset basis, for a workout of Squat then `slots`, planned by `rows`. */
  async function bases(
    slots: { lift: string; added?: true }[],
    rows: Partial<LiftingProgramSpecResponse>[] = [ROW],
    complex: Partial<BarbellComplexResponse> = {},
  ): Promise<unknown[]> {
    mockedWorkout.mockResolvedValue({
      program: '5-3-1',
      macrocycleNum: 1,
      workoutNum: 1,
      week: 1,
      date: '2026-01-06',
      skipped: false,
      lifts: [{ lift: 'Squat', planned: true, sets: [] }, ...slots.map((s) => ({ ...s, planned: true, sets: [] }))],
    });
    mockedSpec.mockResolvedValue([spec('Squat'), ...rows.map((r) => ({ ...spec('complex:c-bear'), ...r }))]);
    mockedMaxes.mockResolvedValue([
      { lift: 'Squat', weight: 200 },
      { lift: 'Deadlift', weight: 300 },
    ]);
    jest.mocked(fetchBarbellComplexes).mockResolvedValue([{ ...BEAR, ...complex }]);
    const html = renderToStaticMarkup(
      (await WorkoutLoggingPage({ params: Promise.resolve({ macrocycleNum: '1', workoutNum: '1' }) })) as ReactElement,
    );
    return (attrOf(html, 'data-complexes') as { resetBasis?: unknown }[]).map((c) => c.resetBasis);
  }

  it('gives a planned complex with its own max its id, max, row load share and increment, and working weights', async () => {
    // 70% of 100 plans each working set at 70.
    expect(await bases([{ lift: 'complex:c-bear' }])).toEqual([
      { complexId: 'c-bear', trainingMax: 100, loadShare: 0.7, increment: 5, added: false, planned: [70, 70] },
    ]);
  });

  it('gives a complex added for the day, which has no row, the whole max and no planned weights', async () => {
    expect(await bases([{ lift: 'complex:c-bear', added: true }], [])).toEqual([
      {
        complexId: 'c-bear',
        trainingMax: 100,
        loadShare: 1,
        increment: DEFAULT_WEIGHT_INCREMENT,
        added: true,
        planned: [],
      },
    ]);
  });

  it('gives none to a complex with no max of its own, whose lifts’ maxes plan it', async () => {
    expect(await bases([{ lift: 'complex:c-bear' }], [ROW], { trainingMax: null })).toEqual([undefined]);
  });

  it('gives each slot of a complex planned twice the same complex id, for the logger to ask once', async () => {
    expect(await bases([{ lift: 'complex:c-bear' }, { lift: 'complex:c-bear' }], [ROW, ROW])).toEqual([
      expect.objectContaining({ complexId: 'c-bear' }),
      expect.objectContaining({ complexId: 'c-bear' }),
    ]);
  });

  it('gives none to a row that holds the max', async () => {
    expect(await bases([{ lift: 'complex:c-bear' }], [{ ...ROW, holdsMax: true }])).toEqual([undefined]);
  });

  it('gives none in a deload or test week', async () => {
    for (const weekType of ['deload', 'test'] as const) {
      expect(await bases([{ lift: 'complex:c-bear' }], [{ ...ROW, weekType }])).toEqual([undefined]);
    }
  });
});

// #2150: a work/rest lift shows one set row per round, all at one weight, each opening at last
// time's reps for that round when last time had as many rounds.
describe('WorkoutLoggingPage — a work/rest lift (#2150)', () => {
  const tabata: GroupTiming = { kind: 'workrest', workSeconds: 20, restSeconds: 10, rounds: 4 };
  const thruster = (lastSession?: { date: string; reps: number[] }) => [
    { lift: 'Thruster', planned: true, sets: [], group: 'A', groupTiming: tabata, ...(lastSession && { lastSession }) },
  ];

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('plans one set per round at the row’s weight and reps, opening at last time’s reps', async () => {
    seedWorkout(thruster({ date: '2026-01-05', reps: [12, 11, 10, 9] }), {
      specOverrides: { sets: 3, reps: 10, progression: 'linear' },
    });
    const { lifts } = await renderPage();
    const sets = lifts[0]?.workingSets ?? [];
    expect(sets.map((s) => [s.setNum, s.totalLoad, s.reps, s.prefillReps])).toEqual([
      [1, 200, 10, 12],
      [2, 200, 10, 11],
      [3, 200, 10, 10],
      [4, 200, 10, 9],
    ]);
  });

  it('opens each round at the plan after a last session with another number of sets', async () => {
    seedWorkout(thruster({ date: '2026-01-05', reps: [5, 5, 5] }), {
      specOverrides: { sets: 3, reps: 10, progression: 'linear' },
    });
    const { lifts } = await renderPage();
    expect(lifts[0]?.workingSets.map((s) => s.prefillReps)).toEqual([undefined, undefined, undefined, undefined]);
  });

  // The logger's timer times a work/rest lift's rounds (#2709), on a workout that isn't skipped.
  it.each([
    [false, true],
    [true, false],
  ])('hands the timer the lift’s rounds (skipped: %p)', async (skipped, timed) => {
    seedWorkout(thruster(), { skipped, specOverrides: { sets: 3, reps: 10, progression: 'linear' } });
    const element = (await WorkoutLoggingPage({
      params: Promise.resolve({ macrocycleNum: '1', workoutNum: '1' }),
    })) as ReactElement;
    const html = renderToStaticMarkup(element);
    if (timed) expect(attrOf(html, 'data-timer-lifts')[0][1]).toEqual(expect.arrayContaining(['Round 1', 'Round 4']));
    else expect(html).not.toContain('data-timer-lifts');
  });
});

describe('WorkoutLoggingPage — the lifter’s own how-to video links (#2293)', () => {
  const OWN = 'https://www.instagram.com/p/form/';

  beforeEach(() => mockedLiftMetadata.mockClear());

  it('gives each lift its own link, by another spelling or a custom lift’s id, in one read', async () => {
    seedWorkout([
      { lift: 'Bench P.', planned: true, sets: [] },
      { lift: 'custom-7', planned: true, sets: [] },
      { lift: 'Deadlift', planned: true, sets: [] },
    ]);
    mockedCustomLifts.mockResolvedValueOnce([{ id: 'custom-7', name: 'Landmine Press' }]);
    const row = { progression: null, progressionIncrement: null, repsLow: null, repsHigh: null };
    mockedLiftMetadata.mockResolvedValueOnce([
      { ...row, lift: 'Bench Press', demoUrl: OWN },
      { ...row, lift: 'Landmine Press', demoUrl: `${OWN}landmine` },
      { ...row, lift: 'Deadlift', demoUrl: null },
    ]);

    const { lifts } = await renderPage();

    expect(lifts.map((l) => l.demoUrl)).toEqual([OWN, `${OWN}landmine`, undefined]);
    // Shared with the progression plans, which read it too: no row names a type here.
    expect(mockedLiftMetadata).toHaveBeenCalledTimes(1);
  });

  it('gives a focus lift its own link too', async () => {
    seedWorkout([{ lift: 'Squat', planned: true, sets: [] }]);
    mockedFocusPlan.mockResolvedValueOnce(focusPlan({ groups: [planGroup({ items: [planItem('Lateral Raise')] })] }));
    mockedLiftMetadata.mockResolvedValueOnce([{ lift: 'Lateral Raise', demoUrl: OWN }]);

    const { lifts } = await renderPage();

    expect(lifts.find((l) => l.focus)).toMatchObject({ lift: 'Lateral Raise', demoUrl: OWN });
  });

  it('still opens, with no link of the lifter’s own, when the metadata read fails', async () => {
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    seedWorkout([{ lift: 'Squat', planned: true, sets: [] }]);
    mockedLiftMetadata.mockRejectedValueOnce(new Error('API down'));

    const { lifts } = await renderPage();

    expect(lifts.map((l) => l.lift)).toEqual(['Squat']);
    expect(lifts[0]).not.toHaveProperty('demoUrl');
    expect(errSpy).toHaveBeenCalledWith(
      expect.stringContaining('[WorkoutLoggingPage] lift metadata fetch failed'),
      expect.any(Error),
    );
    errSpy.mockRestore();
  });
});

describe('WorkoutLoggingPage — coming back from a lift’s settings (#2293)', () => {
  it.each([
    { query: { lift: 'Front Squat' }, opens: 'Front Squat' },
    { query: { lift: ['Front Squat', 'Squat'] }, opens: null },
    { query: {}, opens: null },
  ])('opens on $opens for $query', async ({ query, opens }) => {
    seedWorkout([{ lift: 'Squat', planned: true, sets: [] }]);
    const element = (await WorkoutLoggingPage({
      params: Promise.resolve({ macrocycleNum: '1', workoutNum: '1' }),
      searchParams: Promise.resolve(query),
    })) as ReactElement;
    expect(attrOf(renderToStaticMarkup(element), 'data-open-lift')).toBe(opens);
  });
});

describe('WorkoutLoggingPage — a logged workout just moved in (#2790)', () => {
  it.each([
    { query: { moved: '1' }, asks: 'true', notice: true },
    { query: {}, asks: 'false', notice: false },
  ])('asks about maxes: $asks for $query', async ({ query, asks, notice }) => {
    seedWorkout([{ lift: 'Squat', planned: true, sets: [] }]);
    const element = (await WorkoutLoggingPage({
      params: Promise.resolve({ macrocycleNum: '1', workoutNum: '1' }),
      searchParams: Promise.resolve(query),
    })) as ReactElement;
    const html = renderToStaticMarkup(element);
    expect(html).toContain(`data-ask-maxes="${asks}"`);
    expect(html.includes('Moved the logged workout into workout 1 of macrocycle 1.')).toBe(notice);
  });
});

describe('WorkoutLoggingPage — the timer runs in the logger (#2709)', () => {
  const THREE_SETS = { sets: 3, reps: 5, amrap: false };

  async function render() {
    const element = (await WorkoutLoggingPage({
      params: Promise.resolve({ macrocycleNum: '1', workoutNum: '1' }),
    })) as ReactElement;
    return renderToStaticMarkup(element);
  }

  it('hands the timer the same plan the details page counts down, and the logger each lift’s place in it', async () => {
    seedWorkout(
      [
        { lift: 'Squat', planned: true, sets: [] },
        { lift: 'Bench Press', planned: true, sets: [] },
      ],
      { specOverrides: THREE_SETS },
    );

    const html = await render();

    expect(attrOf(html, 'data-timer-lifts')).toEqual([
      ['Squat', ['Warm-up 1', 'Warm-up 2', 'Warm-up 3', 'Set 1', 'Set 2', 'Set 3']],
      ['Bench Press', ['Warm-up 1', 'Warm-up 2', 'Warm-up 3', 'Set 1', 'Set 2', 'Set 3']],
    ]);
    expect(attrOf(html, 'data-timer-positions')).toEqual({ '0:Squat': 0, '0:Bench Press': 1 });
  });

  // The details page stops timing once a set is logged; the logger keeps its timer through every
  // Log, and a Log that took it away would remount the logger and lose its place. The API marks a
  // lift with a set logged `planned: false`, on the plan or not.
  // A link's timed start (#3067) is refused only where every set is logged, as the logger's own
  // start is.
  it.each([
    ['partly', [{ lift: 'Squat', planned: false, sets: [LOGGED_SET] }, { lift: 'Bench Press', planned: true, sets: [] }], true],
    ['fully', [{ lift: 'Squat', planned: false, sets: [LOGGED_SET] }], false],
  ])('keeps the timer on a %s logged workout', async (_, lifts, startable) => {
    seedWorkout(lifts);

    const html = await render();

    expect(attrOf(html, 'data-timer-lifts')[0]).toEqual(['Squat', expect.arrayContaining(['Set 1'])]);
    expect(attrOf(html, 'data-timer-positions')).toMatchObject({ '0:Squat': 0 });
    expect(attrOf(html, 'data-timer-startable')).toBe(startable);
  });

  // A logged focus set comes back as an extra unplanned lift. The run is anchored on its lift's
  // place in the plan, and a plan that reorders ends it, so a Log must leave the plan as it was.
  it.each(['before', 'after'] as const)(
    'leaves the timer’s plan as it was when a focus set is logged, with focus work %s',
    async (placement) => {
      const plan = () => focusPlan({ dayState: { ...emptyFocusDayState(), placement } });
      const squat = { lift: 'Squat', planned: true, sets: [] };
      seedWorkout([squat]);
      mockedFocusPlan.mockResolvedValueOnce(plan());
      const before = await render();
      const raise = { id: 'raise-1', setNum: 1, weight: 25, reps: 12, amrap: false, notes: '' };
      // Squat logged too: a planned lift with a set comes back `planned: false` and stays in the plan.
      const squatLogged = { lift: 'Squat', planned: false, sets: [LOGGED_SET] };
      seedWorkout([squatLogged, { lift: 'Lateral Raise', planned: false, sets: [raise] }]);
      mockedFocusPlan.mockResolvedValueOnce(plan());

      const after = await render();

      expect(attrOf(after, 'data-timer-lifts')).toEqual(attrOf(before, 'data-timer-lifts'));
      expect(attrOf(after, 'data-timer-positions')).toEqual(attrOf(before, 'data-timer-positions'));
      expect(attrOf(after, 'data-timer-positions')).toHaveProperty(['0:Lateral Raise']);
    },
  );

  it('runs no timer on a skipped workout', async () => {
    seedWorkout([{ lift: 'Squat', planned: true, sets: [] }], { skipped: true });

    const html = await render();

    expect(html).not.toContain('data-timer-lifts');
    expect(attrOf(html, 'data-timer-positions')).toBeNull();
  });
});
