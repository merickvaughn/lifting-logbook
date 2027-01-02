import { renderToStaticMarkup } from 'react-dom/server';
import { screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import type { TimerLiftPlan } from '@lifting-logbook/core';
import type { FocusDayPlanResponse, SkipReason } from '@lifting-logbook/types';
import { emptyFocusDayState } from '@lifting-logbook/types/values';
import { focusPlan } from '@lifting-logbook/view-models/test-support/focusPlanFixture';

jest.mock('@/lib/api', () => ({
  fetchWorkout: jest.fn(),
  fetchProgramSpec: jest.fn(),
  fetchTrainingMaxes: jest.fn(),
  fetchCustomLifts: jest.fn(),
  fetchEquipment: jest.fn().mockResolvedValue({ equipment: null }),
  fetchFocusPlan: jest.fn(),
  fetchBodyWeights: jest.fn().mockResolvedValue([]),
  // A lift with no spec row reads the progression settings (#1249); none of the lifter's own.
  fetchAllLiftMetadata: jest.fn().mockResolvedValue([]),
  // The phase tag's read (#1564); no stretches unless a test seeds some.
  fetchPhaseStretches: jest.fn().mockResolvedValue([]),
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
  useRouter: () => ({ refresh: jest.fn() }),
}));

jest.mock('@/lib/client-api', () => ({ patchLiftMetadata: jest.fn() }));

// The provider is what carries the timed plan to the docked mini-timer, so it is
// the one child whose props this test cares about. Echo them; render children so
// the rest of the page still exercises its own code path.
jest.mock('@/components/timer/WorkoutTimerProvider', () => ({
  __esModule: true,
  default: ({ lifts, children }: { lifts: TimerLiftPlan[]; children: React.ReactNode }) => (
    <div data-lifts={JSON.stringify(lifts.map((l) => [l.lift, l.classification]))}>{children}</div>
  ),
}));

// Stubbed only to keep this test about the page's own fetch-and-classify path;
// each has (or warrants) its own coverage.
// Both echo the data they were handed, so the focus fallback test below can
// assert on what reached the page rather than on a stub having rendered.
jest.mock('./CollapsibleLiftList', () => ({
  __esModule: true,
  default: ({
    liftDetails,
    customLifts = [],
  }: {
    liftDetails: { lift: string }[];
    customLifts?: { id: string; name: string }[];
  }) => (
    <div>
      collapsible-lift-list: {liftDetails.map((d) => d.lift).join(', ')} | custom lifts:{' '}
      {customLifts.map((c) => `${c.id}=${c.name}`).join(', ')}
    </div>
  ),
}));
jest.mock('./FocusWorkout', () => ({
  __esModule: true,
  default: ({ plan, liftDetails }: { plan: FocusDayPlanResponse; liftDetails: { lift: string }[] }) => (
    <div>
      focus-workout: {plan.groups.map((g) => g.items.map((i) => i.lift).join(', ')).join('; ')} | planned:{' '}
      {liftDetails.map((d) => d.lift).join(', ')}
    </div>
  ),
}));
jest.mock('./DuplicateLiftAdvisory', () => ({
  __esModule: true,
  default: ({ lifts }: { lifts: { lift: string; name: string }[] }) => (
    <div>duplicate-advisory: {lifts.map((l) => `${l.lift}=${l.name}`).join(', ')}</div>
  ),
}));
jest.mock('@/components/timer/StartTimedWorkout', () => ({
  __esModule: true,
  default: () => <div>start-timed-workout</div>,
}));
jest.mock('./RescheduleForm', () => ({
  __esModule: true,
  default: ({ currentDate }: { currentDate: string }) => <div>{`reschedule-form from ${currentDate}`}</div>,
}));
jest.mock('./SkipForm', () => ({ __esModule: true, default: () => <div>skip-form</div> }));
jest.mock('./loggedWorkouts', () => ({ loadLoggedWorkouts: jest.fn().mockResolvedValue([]) }));
jest.mock('./UseLoggedWorkout', () => ({
  __esModule: true,
  default: ({ workouts }: { workouts: { belongsTo: string }[] }) => (
    <div>{`use-logged-workout: ${workouts.map((w) => w.belongsTo).join(', ')}`}</div>
  ),
}));
// Reads the timer's state, which the provider stub above doesn't supply; covered in CollapsibleLiftList.timer.test.tsx.
jest.mock('./SetPlayHint', () => ({ __esModule: true, default: () => null }));

import {
  fetchWorkout,
  fetchProgramSpec,
  fetchTrainingMaxes,
  fetchCustomLifts,
  fetchFocusPlan,
  fetchPhaseStretches,
} from '@/lib/api';
import WorkoutDetailPage from './page';
import { loadLoggedWorkouts } from './loggedWorkouts';

const mockedWorkout = fetchWorkout as unknown as jest.Mock;
const mockedSpec = fetchProgramSpec as unknown as jest.Mock;
const mockedMaxes = fetchTrainingMaxes as unknown as jest.Mock;
const mockedCustomLifts = fetchCustomLifts as unknown as jest.Mock;
const mockedFocusPlan = fetchFocusPlan as unknown as jest.Mock;
const mockedStretches = fetchPhaseStretches as unknown as jest.Mock;

// Each row names its type, as every built-in preset's does, so nothing reads the progression
// settings (#1249); the loader's own tests cover a row that names none.
function spec(lift: string) {
  return {
    week: 1,
    lift,
    order: 1,
    offset: 0,
    increment: 5,
    sets: 3,
    reps: 5,
    amrap: false,
    warmUpPct: '40,50,60',
    wtDecrementPct: 0,
    activation: '',
    progression: 'amrap_gated' as const,
  };
}

/** A future-dated, unlogged workout — the state in which the timer is offered. */
function seedWorkout(lifts: string[]) {
  mockedWorkout.mockResolvedValue({
    program: '5-3-1',
    macrocycleNum: 1,
    workoutNum: 1,
    week: 1,
    date: '2999-01-01',
    skipped: false,
    lifts: lifts.map((lift) => ({ lift, sets: [], planned: true })),
  });
  mockedSpec.mockResolvedValue(lifts.map(spec));
  mockedMaxes.mockResolvedValue(lifts.map((lift) => ({ lift, weight: 200 })));
}

function passedLifts(html: string): [string, string | null][] {
  const encoded = html.match(/data-lifts="([^"]*)"/)?.[1];
  if (encoded === undefined) throw new Error('data-lifts attribute not found in rendered output');
  return JSON.parse(encoded.replace(/&quot;/g, '"'));
}

async function renderPage(): Promise<string> {
  const element = (await WorkoutDetailPage({
    params: Promise.resolve({ macrocycleNum: '1', workoutNum: '1' }),
  })) as ReactElement;
  return renderToStaticMarkup(element);
}

describe('WorkoutDetailPage — accessory classification', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    seedWorkout(['Squat', 'Cable Curls']);
    mockedFocusPlan.mockResolvedValue(focusPlan({ groups: [] }));
  });

  it('classifies each lift and hands it to the timer provider', async () => {
    mockedCustomLifts.mockResolvedValue([]);

    // The dock must resolve the same durations as the logger's, so this page
    // has to classify too — not just the logger.
    expect(passedLifts(await renderPage())).toEqual([
      ['Squat', 'compound'],
      ['Cable Curls', 'accessory'],
    ]);
  });

  it('names the day of the program, numbered among the program’s day offsets (#1848)', async () => {
    mockedCustomLifts.mockResolvedValue([]);
    seedWorkout(['Squat', 'Cable Curls']);
    mockedWorkout.mockResolvedValue({
      program: '5-3-1',
      macrocycleNum: 1,
      workoutNum: 1,
      week: 1,
      offset: 4,
      date: '2999-01-01',
      skipped: false,
      lifts: [{ lift: 'Cable Curls', sets: [], planned: true }],
    });
    // Offsets 0 and 4: the workout on 4 is Day 2.
    mockedSpec.mockResolvedValue([spec('Squat'), { ...spec('Cable Curls'), offset: 4 }]);

    document.body.innerHTML = await renderPage();

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Workout 1 · Week 1, Day 2');
    expect(screen.getByText('Week 1, Day 2', { exact: false, selector: 'span' })).toBeInTheDocument();
  });

  it('hands the timer every lift in plan order, including one the spec does not plan', async () => {
    // Position is a lift's identity for the timer (issue #980): the plan the
    // provider receives must line up index-for-index with the list this page
    // renders, so a lift with nothing planned is passed through (empty), not
    // filtered out. A `liftDetails.filter(...)` here would compile and silently
    // point every ▶ and every persisted run at the wrong lift.
    mockedCustomLifts.mockResolvedValue([]);
    mockedSpec.mockResolvedValue([spec('Cable Curls')]);

    expect(passedLifts(await renderPage()).map(([lift]) => lift)).toEqual(['Squat', 'Cable Curls']);
  });

  it('mounts no timer, and never awaits the custom-lift fetch, for a logged workout', async () => {
    // The other side of `timerAvailable`, and the property the deferred await
    // exists for: a completed workout is most detail-page traffic, and it must
    // not pay for the optional enrichment. `fetchCustomLifts` never settles here,
    // so collapsing the page to an unconditional `await plan.timerLifts()` hangs
    // this test instead of quietly putting the round-trip back on the hot path.
    mockedCustomLifts.mockReturnValue(new Promise(() => undefined));
    mockedWorkout.mockResolvedValue({
      program: '5-3-1',
      macrocycleNum: 1,
      workoutNum: 1,
      week: 1,
      date: '2020-01-01',
      skipped: false,
      lifts: [{ lift: 'Squat', sets: [{ setNum: 1, weight: 225, reps: 5, notes: '' }], planned: false }],
    });

    const html = await renderPage();

    expect(html).toContain('Planned Lifts');
    expect(html).toContain('✓ Done');
    // #1838: one page title for a heading outline.
    document.body.innerHTML = html;
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Workout 1 · Week 1');
    // The provider is the timer's mount point; its absence is the assertion.
    expect(html).not.toContain('data-lifts');
  });

  it('says how many of the planned sets were logged when some weren’t (#2486)', async () => {
    const logged = (count: number) => ({
      program: '5-3-1',
      macrocycleNum: 1,
      workoutNum: 1,
      week: 1,
      date: '2020-01-01',
      skipped: false,
      lifts: ['Squat', 'Cable Curls'].map((lift, i) => ({
        lift,
        sets: Array.from({ length: i === 0 ? count : 0 }, (_, n) => ({ setNum: n + 1, weight: 225, reps: 5, notes: '' })),
        planned: false,
      })),
    });
    const shown = async () => {
      document.body.innerHTML = await renderPage();
      return screen.getByText('Sets Logged').nextSibling?.textContent;
    };
    mockedCustomLifts.mockResolvedValue([]);

    // Two lifts of three working sets; the warm-ups aren't logged, so they don't count.
    mockedWorkout.mockResolvedValue(logged(1));
    expect(await shown()).toBe('1 of 6');
    // Every planned set, and one added on the day.
    mockedWorkout.mockResolvedValue(logged(7));
    expect(await shown()).toBe('7');
  });

  // The classification matrix (custom lifts, slow fetch, deferred await) lives
  // in apps/web/lib/__tests__/loadWorkoutPlan.test.ts now; this page test keeps
  // one success, the plan/list alignment pin, and one failure case to prove the
  // page → loader → provider wiring.
  it('still renders, and still classifies built-ins, when the custom-lift fetch fails', async () => {
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockedCustomLifts.mockRejectedValue(new Error('API down'));

    const html = await renderPage();

    // Paired with the success path above: asserting only that the page rendered
    // would pass equally against one that had stopped classifying entirely.
    expect(passedLifts(html)).toEqual([
      ['Squat', 'compound'],
      ['Cable Curls', 'accessory'],
    ]);
    expect(html).toContain('Planned Lifts');

    expect(errSpy).toHaveBeenCalledWith(
      '[WorkoutDetailPage] custom lifts fetch failed, classifying built-ins only and showing custom lifts by id',
      expect.any(Error),
    );
    errSpy.mockRestore();
  });
});

// spec: rule-327
describe('WorkoutDetailPage — partly logged (#2851)', () => {
  // Squat and Cable Curls plan six working sets; one Squat set is logged.
  const oneOfSix = (ended: boolean | undefined) => ({
    program: '5-3-1',
    macrocycleNum: 1,
    workoutNum: 1,
    week: 1,
    date: '2020-01-01',
    skipped: false,
    ...(ended !== undefined && { ended }),
    lifts: ['Squat', 'Cable Curls'].map((lift, i) => ({
      lift,
      sets: i === 0 ? [{ setNum: 1, weight: 225, reps: 5, notes: '' }] : [],
      planned: false,
    })),
  });
  beforeEach(() => {
    jest.clearAllMocks();
    seedWorkout(['Squat', 'Cable Curls']);
    mockedFocusPlan.mockResolvedValue(focusPlan({ groups: [] }));
    mockedCustomLifts.mockResolvedValue([]);
  });

  it('reads Partly logged, and still offers the logger and the timer, when it wasn’t ended', async () => {
    mockedWorkout.mockResolvedValue(oneOfSix(false));
    const html = await renderPage();
    document.body.innerHTML = html;

    expect(screen.getByText('Partly logged')).toBeInTheDocument();
    expect(screen.queryByText('✓ Done')).not.toBeInTheDocument();
    expect(screen.getByText('Sets Logged').nextSibling?.textContent).toBe('1 of 6');
    // Named for picking up where the lifter stopped, not starting over.
    expect(screen.getByRole('link', { name: 'Continue Logging' })).toHaveAttribute('href', '/macrocycle/1/workout/1');
    expect(screen.queryByRole('link', { name: 'Start Logging' })).not.toBeInTheDocument();
    // The timer's provider is mounted, which is what Start timed workout and each set's ▶ need.
    expect(html).toContain('data-lifts');
  });

  it('reads Done when the lifter ended it with sets unlogged (#2051)', async () => {
    mockedWorkout.mockResolvedValue(oneOfSix(true));
    const html = await renderPage();
    document.body.innerHTML = html;

    expect(screen.getByText('✓ Done')).toBeInTheDocument();
    expect(screen.queryByText('Partly logged')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^(Start|Continue) Logging$/ })).not.toBeInTheDocument();
    expect(html).not.toContain('data-lifts');
  });

  it('reads Done from an API that predates the end mark', async () => {
    mockedWorkout.mockResolvedValue(oneOfSix(undefined));
    document.body.innerHTML = await renderPage();

    expect(screen.getByText('✓ Done')).toBeInTheDocument();
  });
});

describe('WorkoutDetailPage — use a workout already logged (#2790)', () => {
  const mockedLogged = loadLoggedWorkouts as unknown as jest.Mock;
  const offered = [{ macrocycleId: 'mc-n', workoutNum: 3, date: '2026-10-28', sets: 4, belongsTo: 'a non-cycle workout, in no macrocycle' }];

  beforeEach(() => {
    jest.clearAllMocks();
    mockedCustomLifts.mockResolvedValue([]);
    mockedFocusPlan.mockResolvedValue(focusPlan({ groups: [] }));
    mockedLogged.mockResolvedValue(offered);
  });

  it('offers the logged workouts on an empty workout of the current macrocycle', async () => {
    seedWorkout(['Squat']);
    mockedWorkout.mockResolvedValue({ ...(await mockedWorkout()), macrocycleId: 'mc-1' });
    expect(await renderPage()).toContain('use-logged-workout: a non-cycle workout, in no macrocycle');
    expect(mockedLogged).toHaveBeenCalledWith('5-3-1', 1, 'WorkoutDetailPage');
  });

  it('offers none, and reads none, once the workout has sets', async () => {
    seedWorkout(['Squat']);
    const workout = await mockedWorkout();
    mockedWorkout.mockResolvedValue({
      ...workout,
      macrocycleId: 'mc-1',
      lifts: [{ lift: 'Squat', planned: true, sets: [{ setNum: 1, weight: 200, reps: 5 }] }],
    });
    expect(await renderPage()).not.toContain('use-logged-workout');
    expect(mockedLogged).not.toHaveBeenCalled();
  });

  it('offers nothing when there is nothing to move in', async () => {
    seedWorkout(['Squat']);
    mockedWorkout.mockResolvedValue({ ...(await mockedWorkout()), macrocycleId: 'mc-1' });
    mockedLogged.mockResolvedValue([]);
    expect(await renderPage()).not.toContain('use-logged-workout');
  });
});

describe('WorkoutDetailPage — skip reason (#2492)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    seedWorkout(['Squat']);
    mockedCustomLifts.mockResolvedValue([]);
    mockedFocusPlan.mockResolvedValue(focusPlan({ groups: [] }));
  });

  const skippedWith = async (extra: { skipReason?: string; skipReasonCode?: SkipReason }) => {
    mockedWorkout.mockResolvedValue({ ...(await mockedWorkout()), skipped: true, ...extra });
    document.body.innerHTML = await renderPage();
  };

  it('shows why the workout was skipped', async () => {
    await skippedWith({ skipReason: 'Travel' });
    expect(screen.getByText('⊘ Skipped')).toBeInTheDocument();
    expect(screen.getByText('Reason for skipping: Travel')).toBeInTheDocument();
  });

  // spec: requirement-320
  it('shows the reason from the list beside the note, or alone (#3339)', async () => {
    await skippedWith({ skipReasonCode: 'schedule_conflict' });
    expect(screen.getByText('Reason for skipping: Schedule conflict')).toBeInTheDocument();
    await skippedWith({ skipReason: 'Tweaked a knee', skipReasonCode: 'injury' });
    expect(screen.getByText('Reason for skipping: Injury: Tweaked a knee')).toBeInTheDocument();
  });

  it('shows nothing extra when no reason was given', async () => {
    await skippedWith({});
    expect(screen.getByText('⊘ Skipped')).toBeInTheDocument();
    expect(screen.queryByText(/Reason for skipping/)).toBeNull();
  });
});

describe('WorkoutDetailPage — focus work (#1058)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    seedWorkout(['Squat', 'Cable Curls']);
    mockedCustomLifts.mockResolvedValue([]);
  });

  it('hands the focus plan and the planned lifts to the focus module', async () => {
    mockedFocusPlan.mockResolvedValue(focusPlan());

    const html = await renderPage();

    expect(html).toContain('focus-workout: Lateral Raise, Face Pull | planned: Squat, Cable Curls');
    expect(html).not.toContain('collapsible-lift-list');
    // The workout's own date, which a wave lift plans its week for (#2581).
    expect(mockedFocusPlan).toHaveBeenCalledWith('5-3-1', 1, expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), { date: '2999-01-01' });
  });

  it('queues the focus lifts for the timer in placement order (#1060)', async () => {
    mockedFocusPlan.mockResolvedValue(focusPlan({ dayState: { ...emptyFocusDayState(), placement: 'before' } }));

    expect(passedLifts(await renderPage())).toEqual([
      ['Lateral Raise', 'accessory'],
      ['Face Pull', 'accessory'],
      ['Squat', 'compound'],
      ['Cable Curls', 'accessory'],
    ]);
  });

  it('keeps the plain layout, with no notice, when no focus block is active', async () => {
    mockedFocusPlan.mockResolvedValue(focusPlan({ groups: [] }));

    const html = await renderPage();

    expect(html).toContain('collapsible-lift-list: Squat, Cable Curls');
    expect(html).not.toContain('focus-workout');
    expect(html).not.toContain('Focus work couldn’t load');
  });

  it('falls back to the planned lifts, with a notice, when the focus plan fails to load', async () => {
    // The skewed-test rule: assert on the data the fallback renders (the
    // planned lifts and their count), paired with the success test above, so a
    // page that swallowed the error and rendered nothing would fail here.
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockedFocusPlan.mockRejectedValue(new Error('API down'));

    const html = await renderPage();

    expect(html).toContain('collapsible-lift-list: Squat, Cable Curls');
    expect(html).toContain('Focus work couldn’t load, so only the planned lifts are shown.');
    expect(html).not.toContain('focus-workout');
    // The timer is still offered: the focus failure must not take it down too.
    expect(passedLifts(html)).toEqual([
      ['Squat', 'compound'],
      ['Cable Curls', 'accessory'],
    ]);
    expect(errSpy).toHaveBeenCalledWith(
      '[WorkoutDetailPage] focus plan fetch failed, showing planned lifts only',
      expect.any(Error),
    );
    errSpy.mockRestore();
  });

  it('does not fetch focus work for a logged workout', async () => {
    mockedWorkout.mockResolvedValue({
      program: '5-3-1',
      macrocycleNum: 1,
      workoutNum: 1,
      week: 1,
      date: '2020-01-01',
      skipped: false,
      lifts: [{ lift: 'Squat', sets: [{ setNum: 1, weight: 225, reps: 5, notes: '' }], planned: false }],
    });

    await renderPage();

    expect(mockedFocusPlan).not.toHaveBeenCalled();
  });
});

describe('WorkoutDetailPage — duplicate lift advisory (#1109)', () => {
  beforeEach(() => {
    mockedFocusPlan.mockResolvedValue(focusPlan({ groups: [] }));
  });

  it('shows the advisory for the lifts the API reports as duplicated', async () => {
    seedWorkout(['Squat', 'Squat']);
    mockedWorkout.mockResolvedValue({ ...(await mockedWorkout()), duplicateLifts: ['Squat'] });

    expect(await renderPage()).toContain('duplicate-advisory: Squat=Squat');
  });

  it('shows it on a logged workout too, as Manage Lifts is offered there', async () => {
    mockedCustomLifts.mockResolvedValue([]);
    mockedWorkout.mockResolvedValue({
      program: '5-3-1',
      macrocycleNum: 1,
      workoutNum: 1,
      week: 1,
      date: '2020-01-01',
      skipped: false,
      lifts: [
        { lift: 'Squat', sets: [{ setNum: 1, weight: 225, reps: 5, notes: '' }], planned: true },
        { lift: 'Squat', sets: [], planned: true },
      ],
      duplicateLifts: ['Squat'],
    });

    expect(await renderPage()).toContain('duplicate-advisory: Squat=Squat');
  });

  it('shows none when the workout has no unanswered duplicate', async () => {
    seedWorkout(['Squat', 'Cable Curls']);

    expect(await renderPage()).not.toContain('duplicate-advisory');
  });

  it('names a duplicated lift stored under a custom lift’s id, and hands the list the custom lifts (#1780)', async () => {
    seedWorkout(['custom-lift-7f3a', 'custom-lift-7f3a']);
    mockedWorkout.mockResolvedValue({ ...(await mockedWorkout()), duplicateLifts: ['custom-lift-7f3a'] });
    mockedCustomLifts.mockResolvedValue([{ id: 'custom-lift-7f3a', name: 'Landmine Press', bodyweight: false }]);

    const html = await renderPage();

    expect(html).toContain('duplicate-advisory: custom-lift-7f3a=Landmine Press');
    expect(html).toContain('custom lifts: custom-lift-7f3a=Landmine Press');
  });
});

describe('WorkoutDetailPage — phase tag (#1564)', () => {
  const cut = {
    id: 'cut-1',
    setting: 'diet',
    phase: 'cut',
    startDate: '2026-01-05',
    endDate: '2026-03-30',
    createdAt: '2026-01-05T00:00:00.000Z',
  };
  const strength = {
    id: 'strength-1',
    setting: 'training',
    phase: 'strength',
    startDate: '2026-02-01',
    endDate: null,
    createdAt: '2026-02-01T00:00:00.000Z',
  };

  /** A workout on `date`, with its Squat sets logged or still planned. */
  function seedDated(date: string, logged: boolean) {
    mockedWorkout.mockResolvedValue({
      program: '5-3-1',
      macrocycleNum: 1,
      workoutNum: 1,
      week: 1,
      date,
      skipped: false,
      lifts: [
        logged ?
          { lift: 'Squat', sets: [{ setNum: 1, weight: 225, reps: 5, notes: '' }], planned: false }
        : { lift: 'Squat', sets: [], planned: true },
      ],
    });
    mockedSpec.mockResolvedValue([spec('Squat')]);
    mockedMaxes.mockResolvedValue([{ lift: 'Squat', weight: 200 }]);
  }

  async function renderTag(): Promise<string | null> {
    document.body.innerHTML = await renderPage();
    // The shown text; the spoken form beside it is covered by phases.test.ts.
    return screen.queryByTestId('phase-tag')?.querySelector('[aria-hidden="true"]')?.textContent ?? null;
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockedCustomLifts.mockResolvedValue([]);
    mockedFocusPlan.mockResolvedValue(focusPlan({ groups: [] }));
  });

  afterEach(() => {
    mockedStretches.mockResolvedValue([]);
  });

  it('shows "Cut · Strength" under the date when both stretches hold it', async () => {
    seedDated('2026-03-01', false);
    mockedStretches.mockResolvedValue([strength, cut]);

    expect(await renderTag()).toBe('Cut · Strength');
  });

  it('shows "Cut" alone when only a diet phase holds the date', async () => {
    seedDated('2026-01-20', false);
    mockedStretches.mockResolvedValue([strength, cut]);

    expect(await renderTag()).toBe('Cut');
  });

  it('shows no tag when neither phase holds the date', async () => {
    seedDated('2026-01-01', false);
    mockedStretches.mockResolvedValue([strength, cut]);

    expect(await renderTag()).toBeNull();
  });

  it('counts a workout on the day its sets were logged, not its scheduled day', async () => {
    // Scheduled 2026-03-30, the Cut's last day (here by a reschedule, so the page still knows
    // that day); logged 2026-03-31, so the API dates it then.
    seedDated('2026-03-31', true);
    mockedWorkout.mockResolvedValue({ ...(await mockedWorkout()), overrideDate: '2026-03-30' });
    mockedStretches.mockResolvedValue([cut]);

    expect(await renderTag()).toBeNull();
  });

  it('counts a workout with no logged sets on its scheduled day', async () => {
    seedDated('2026-03-30', false);
    mockedStretches.mockResolvedValue([cut]);

    expect(await renderTag()).toBe('Cut');
  });

  it('counts a rescheduled, unlogged workout on its new day', async () => {
    seedDated('2026-03-30', false);
    mockedWorkout.mockResolvedValue({ ...(await mockedWorkout()), overrideDate: '2026-04-02' });
    mockedStretches.mockResolvedValue([cut]);

    expect(await renderTag()).toBeNull();
  });

  it('dates a workout logged on the day it was moved to by that day, as rescheduled (#2464)', async () => {
    seedDated('2026-04-02', true);
    mockedWorkout.mockResolvedValue({ ...(await mockedWorkout()), overrideDate: '2026-04-02' });

    document.body.innerHTML = await renderPage();

    expect(document.querySelector('time')?.textContent).toBe('2026-04-02 (rescheduled)');
  });

  it('dates a workout logged on another day than it was moved to by its sets’ day (#2464)', async () => {
    seedDated('2026-04-03', true);
    mockedWorkout.mockResolvedValue({ ...(await mockedWorkout()), overrideDate: '2026-04-02' });

    const html = await renderPage();
    document.body.innerHTML = html;

    expect(document.querySelector('time')?.textContent).toBe('2026-04-03');
    expect(html).toContain('reschedule-form from 2026-04-03');
  });

  it('dates a moved workout with nothing logged by its new day (#2464)', async () => {
    seedDated('2026-03-30', false);
    mockedWorkout.mockResolvedValue({ ...(await mockedWorkout()), overrideDate: '2026-04-02' });

    document.body.innerHTML = await renderPage();

    expect(document.querySelector('time')?.textContent).toBe('2026-04-02 (rescheduled)');
  });

  it('shows no tag, and still renders, when the phases read fails', async () => {
    // Paired with the success tests above: the page still shows its date and lifts.
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    seedDated('2026-03-01', false);
    mockedStretches.mockRejectedValue(new Error('API down'));

    const html = await renderPage();
    document.body.innerHTML = html;

    expect(screen.queryByTestId('phase-tag')).toBeNull();
    expect(html).toContain('2026-03-01');
    expect(html).toContain('collapsible-lift-list: Squat');
    expect(errSpy).toHaveBeenCalledWith(
      '[WorkoutDetailPage] phase stretches fetch failed, showing no phase tag',
      expect.any(Error),
    );
    errSpy.mockRestore();
  });
});
