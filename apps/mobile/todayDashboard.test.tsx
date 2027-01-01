import {
  addDaysUTC,
  buildMuscleTargetResolver,
  formatSetCount,
  localToday,
  movementPatternsFor,
  parseIsoDate,
  toIsoDate,
  weeklySetsByMuscleGroup,
  weeklySetsByPattern,
  type VolumeSlot,
  type WeeklyVolume,
} from '@lifting-logbook/core';
import type { ComplianceResponse, LiftingProgramSpecResponse, LoggedSetCountResponse } from '@lifting-logbook/types';
import type { WeekRow } from '@lifting-logbook/view-models/dashboard';
import { formatDay } from '@lifting-logbook/view-models/scheduleSettings';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { AppState, Linking } from 'react-native';

import HomeScreen from './app/(authed)/(tabs)/index';
import { MacrocycleGrid } from './components/MacrocycleGrid';
import { programsChanged } from './lib/programsChanged';
import { ThemeProvider } from './theme';

// spec: requirement-294, requirement-330
// The Today tab's Up next card and macrocycle grid (#3195), its weekly volume counts and its quick
// links (#3198).

// Home reads only while its path is shown; outside a router, say it is, and let a test leave and
// come back.
let mockPathname = '/';
jest.mock('expo-router', () => ({ usePathname: () => mockPathname, router: { navigate: jest.fn(), push: jest.fn() } }));
// One calendar day for the whole run, so a run across midnight can't split the fixture's dates from
// the loader's.
jest.mock('@lifting-logbook/core', () => ({ ...jest.requireActual('@lifting-logbook/core'), localToday: () => '2026-06-17' }));
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));

const PROGRAM = '0b9f6a4e-3c1d-4f7a-9e2b-1a2b3c4d5e6f';
const today = localToday();
const day = (n: number) => toIsoDate(addDaysUTC(parseIsoDate(today), n));

const row = (week: number, offset: number, lift: string): LiftingProgramSpecResponse => ({
  week,
  lift,
  order: 1,
  offset,
  increment: 5,
  sets: 3,
  reps: 5,
  amrap: false,
  warmUpPct: '0.4,0.5',
  wtDecrementPct: 0,
  activation: '',
});

// Two weeks of two days, the first day yesterday: workout 1 yesterday, 2 tomorrow, 3 and 4 the next week.
const SPECS = [1, 2].flatMap((week) => [row(week, 0, 'Squat'), row(week, 2, 'Deadlift')]);

interface Api {
  /** The lifter's active program; a test switches it (#3476). */
  program: string;
  noMacrocycle: boolean;
  /** The lifter has no training maxes: a new account, not yet through Get Started. */
  noMaxes: boolean;
  maxesFail: boolean;
  dashboardFails: boolean;
  customLiftsFail: boolean;
  /** The lifter's muscle settings: the lifts whose muscles they changed. */
  metadata: { lift: string; muscleGroups: string[]; secondaryMuscleGroups: string[] }[];
  metadataFails: boolean;
  /** Sets logged, per workout and lift. */
  logged: LoggedSetCountResponse[];
  complexesFail: boolean;
  workoutFails: boolean;
  completed: number[];
  skipped: number[];
  ended: number[];
  specs: LiftingProgramSpecResponse[];
  macrocycleNum: number;
  /** `GET /compliance` (#3489): by default nothing due, so no line. */
  compliance: ComplianceResponse | 'fail';
}

const NOTHING_DUE: ComplianceResponse = {
  windowStart: '2026-03-19',
  windowEnd: '2026-06-17',
  due: 0,
  done: 0,
  missed: 0,
  legitimateMisses: 0,
  percent: null,
  goal: 90,
  reasons: [],
};

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

function install(overrides: Partial<Api> = {}): Api {
  const api: Api = {
    program: PROGRAM,
    noMacrocycle: false,
    noMaxes: false,
    maxesFail: false,
    dashboardFails: false,
    customLiftsFail: false,
    metadata: [],
    metadataFails: false,
    logged: [],
    complexesFail: false,
    workoutFails: false,
    completed: [],
    skipped: [],
    ended: [],
    specs: SPECS,
    macrocycleNum: 2,
    compliance: NOTHING_DUE,
    ...overrides,
  };
  global.fetch = jest.fn((input: unknown) => {
    const url = String(input);
    if (url.endsWith('/users/me/settings')) return json({ activeProgram: api.program, unit: 'lbs' });
    if (url.includes('/compliance?today=')) return api.compliance === 'fail' ? json({ code: 'internal-error', message: 'x' }, 500) : json(api.compliance);
    if (url.endsWith('/body-weight/latest')) return Promise.resolve(new Response(null, { status: 204 }));
    if (url.includes('/body-weight?')) return json([]);
    if (url.endsWith(`/programs/${api.program}/macrocycles/current`)) {
      if (api.dashboardFails) return json({ code: 'internal-error', message: 'x' }, 500);
      if (api.noMacrocycle) return json({ statusCode: 404, message: 'Not Found' }, 404);
      return json({
        program: api.program,
        macrocycleNum: api.macrocycleNum,
        macrocycleStartDate: day(-1),
        weeks: [],
        dateOverrides: {},
        loggedDates: {},
        skippedWorkoutNums: api.skipped,
        completedWorkoutNums: api.completed,
        loggedSetCounts: api.logged,
      });
    }
    if (url.endsWith(`/programs/${api.program}/spec`)) return json(api.specs);
    if (url.endsWith(`/programs/${api.program}/training-maxes`)) {
      if (api.maxesFail) return json({ code: 'internal-error', message: 'x' }, 500);
      if (api.noMaxes) return json([]);
      return json(['Squat', 'Deadlift'].map((lift) => ({ lift, weight: 300, dateUpdated: '2026-12-01', unit: 'lbs' })));
    }
    if (url.endsWith('/lifts/complexes')) return api.complexesFail ? json({ code: 'internal-error', message: 'x' }, 500) : json([]);
    if (url.endsWith('/lifts/metadata')) return api.metadataFails ? json({ code: 'internal-error', message: 'x' }, 500) : json(api.metadata);
    if (url.includes('/lifts/custom')) return api.customLiftsFail ? json({ code: 'internal-error', message: 'x' }, 500) : json([]);
    if (url.includes(`/programs/${api.program}/workouts/`)) {
      if (api.workoutFails) return json({ code: 'internal-error', message: 'x' }, 500);
      const workoutNum = Number(url.split('/').pop());
      return json({
        program: api.program,
        macrocycleNum: api.macrocycleNum,
        workoutNum,
        week: 1,
        offset: 0,
        date: day(-1),
        skipped: false,
        ended: api.ended.includes(workoutNum),
        lifts: [{ lift: 'Squat', sets: [], planned: true }],
      });
    }
    return Promise.reject(new Error(`No stub for ${url}`));
  }) as typeof fetch;
  return api;
}

const realFetch = global.fetch;
beforeEach(() => {
  jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
});
afterEach(() => {
  global.fetch = realFetch;
  mockPathname = '/';
  jest.clearAllMocks();
});

function renderHome() {
  return render(
    <ThemeProvider>
      <HomeScreen />
    </ThemeProvider>,
  );
}

describe('the Today tab’s Up next card (#3195)', () => {
  it('offers the next workout to log, past a missed one, and opens the Workout tab to log it', async () => {
    install();
    renderHome();
    const card = within(await screen.findByTestId('up-next-card'));
    expect(card.getByText(`Day 2 · ${day(1)}`)).toBeTruthy();
    expect(card.getByText('Deadlift')).toBeTruthy();
    expect(card.getByText('Upcoming')).toBeTruthy();
    fireEvent.press(card.getByRole('button', { name: `Start Logging, up next, Day 2 · ${day(1)}` }));
    expect(router.navigate).toHaveBeenCalledWith('/workout');
    // Details opens the workout's detail screen (#3420).
    fireEvent.press(card.getByRole('button', { name: `Details, up next, Day 2 · ${day(1)}` }));
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/macrocycle/[macrocycleNum]/workout/[workoutNum]',
      params: { macrocycleNum: '2', workoutNum: '2' },
    });
    expect(Linking.openURL).not.toHaveBeenCalled();
  });

  it('says Today when the workout is today’s', async () => {
    install({ specs: [row(1, 1, 'Squat')] });
    renderHome();
    expect(await within(await screen.findByTestId('up-next-card')).findByText(`Day 1 · Today · ${today}`)).toBeTruthy();
  });

  it('carries on with a workout under way, as the Workout tab does', async () => {
    // Workout 1 has a set logged but isn't ended: the Workout tab opens it, so the card offers it.
    install({ completed: [1] });
    renderHome();
    const card = within(await screen.findByTestId('up-next-card'));
    expect(card.getByText('In progress')).toBeTruthy();
    expect(card.getByText(`Day 1 · ${day(-1)}`)).toBeTruthy();
    expect(card.getByRole('button', { name: `Continue logging, up next, Day 1 · ${day(-1)}` })).toBeTruthy();
    // The grid says the same of that workout, not "Completed" beside a button to log more.
    const cell = within(screen.getByTestId('workout-1'));
    expect(cell.getByText('In progress')).toBeTruthy();
    expect(cell.queryByText('Completed')).toBeNull();
    expect(cell.getByRole('button', { name: `Continue logging, Day 1 · ${day(-1)}` })).toBeTruthy();
    // Nor does the progress count it done.
    expect(screen.getByText('Macrocycle progress: 0 of 4 workouts')).toBeTruthy();
  });

  it('moves on once the workout under way is ended', async () => {
    install({ completed: [1], ended: [1] });
    renderHome();
    expect(within(await screen.findByTestId('up-next-card')).getByText(`Day 2 · ${day(1)}`)).toBeTruthy();
  });
});

// spec: requirement-347
describe('the Today tab’s Length card (#3449)', () => {
  it('says how long the macrocycle runs and when it ends, and opens Change length', async () => {
    install();
    renderHome();
    const card = within(await screen.findByTestId('length-card'));
    expect(card.getByText(`Macrocycle 2 runs 1 mesocycle (2 weeks), last workout ${formatDay(day(8))}.`)).toBeTruthy();
    fireEvent.press(card.getByRole('button', { name: 'Change length…' }));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/macrocycle/[macrocycleNum]/length', params: { macrocycleNum: '2' } });
  });
});

describe('the Today tab’s macrocycle grid (#3195)', () => {
  it('lists the open week’s workouts with their statuses and planned sets, and opens another week on a tap', async () => {
    install({ completed: [1], ended: [1] });
    renderHome();
    const grid = within(await screen.findByTestId('macrocycle-grid'));
    expect(grid.getByText('Macrocycle 2')).toBeTruthy();
    expect(grid.getByText('Macrocycle progress: 1 of 4 workouts')).toBeTruthy();
    const week1 = grid.getByRole('button', { name: 'Week 1, current week' });
    expect(week1.props.accessibilityState).toMatchObject({ expanded: true });
    const first = within(grid.getByTestId('workout-1'));
    expect(first.getByText('Completed')).toBeTruthy();
    expect(first.getByText('Squat')).toBeTruthy();
    expect(first.getAllByText(/: \d+ lbs × 5$/).length).toBeGreaterThan(0);
    // The Up next card's workout opens the Workout tab; every card's Details opens its detail
    // screen (#3420).
    expect(within(grid.getByTestId('workout-2')).getByRole('button', { name: `Start Logging, Day 2 · ${day(1)}` })).toBeTruthy();
    expect(first.queryByRole('button', { name: /^Start Logging/ })).toBeNull();
    fireEvent.press(first.getByRole('button', { name: `Details, Day 1 · ${day(-1)}` }));
    expect(router.push).toHaveBeenLastCalledWith({
      pathname: '/macrocycle/[macrocycleNum]/workout/[workoutNum]',
      params: { macrocycleNum: '2', workoutNum: '1' },
    });
    fireEvent.press(within(grid.getByTestId('workout-2')).getByRole('button', { name: `Details, Day 2 · ${day(1)}` }));
    expect(router.push).toHaveBeenLastCalledWith({
      pathname: '/macrocycle/[macrocycleNum]/workout/[workoutNum]',
      params: { macrocycleNum: '2', workoutNum: '2' },
    });
    expect(Linking.openURL).not.toHaveBeenCalled();
    // Week 2 is closed until tapped.
    expect(grid.queryByTestId('workout-3')).toBeNull();
    fireEvent.press(grid.getByRole('button', { name: 'Week 2' }));
    expect(grid.getByRole('button', { name: 'Week 2' }).props.accessibilityState).toMatchObject({ expanded: true });
    expect(grid.getByTestId('workout-3')).toBeTruthy();
    fireEvent.press(week1);
    expect(grid.queryByTestId('workout-1')).toBeNull();
  });

  it('says a missed workout can still be logged', async () => {
    install();
    renderHome();
    const grid = within(await screen.findByTestId('macrocycle-grid'));
    expect(within(grid.getByTestId('workout-1')).getByText('Missed')).toBeTruthy();
    expect(grid.getByText(/A missed workout doesn’t change your training maxes/)).toBeTruthy();
  });

  // The custom-lift read's fallback: the grid still shows, and says why a lift has no name.
  it('offers the next workout when the workout under way can’t be read', async () => {
    install({ completed: [1], workoutFails: true });
    renderHome();
    const card = within(await screen.findByTestId('up-next-card'));
    expect(card.getByRole('button', { name: `Start Logging, up next, Day 2 · ${day(1)}` })).toBeTruthy();
    // The grid still shows: only the under-way check needed that read.
    expect(screen.getByText('Macrocycle progress: 1 of 4 workouts')).toBeTruthy();
  });

  it('still shows the grid when the complexes don’t load', async () => {
    install({ specs: [row(1, 0, 'complex:5d1e'), row(1, 2, 'Deadlift')], complexesFail: true });
    renderHome();
    // On its card, and among the week's lifts the counts can't place.
    expect((await screen.findAllByText('Unknown complex')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Deadlift').length).toBeGreaterThan(0);
  });

  it('keeps what it showed and says so when a read on coming back fails, and reads again on Retry', async () => {
    const api = install();
    const view = renderHome();
    await screen.findByTestId('up-next-card');
    api.dashboardFails = true;
    mockPathname = '/workout';
    view.rerender(
      <ThemeProvider>
        <HomeScreen />
      </ThemeProvider>,
    );
    mockPathname = '/';
    view.rerender(
      <ThemeProvider>
        <HomeScreen />
      </ThemeProvider>,
    );
    const stale = within(await screen.findByTestId('dashboard-stale'));
    expect(stale.getByText('Couldn’t refresh your macrocycle, so this may be out of date.')).toBeTruthy();
    expect(screen.getByTestId('up-next-card')).toBeTruthy();
    api.dashboardFails = false;
    fireEvent.press(stale.getByRole('button', { name: 'Retry' }));
    // The read behind what is shown takes the loader's few round trips; under a full run that can pass a second.
    await waitFor(() => expect(screen.queryByTestId('dashboard-stale') === null).toBe(true), { timeout: 5000 });
    expect(screen.getByTestId('up-next-card')).toBeTruthy();
  });

  // spec: requirement-357
  describe('after a program switch (#3476)', () => {
    const OTHER = '531-bbb';
    const OTHER_SPECS = [1, 2].flatMap((week) => [row(week, 0, 'Bench Press'), row(week, 2, 'Overhead Press')]);
    const showAt = (view: ReturnType<typeof renderHome>, path: string) => {
      mockPathname = path;
      view.rerender(
        <ThemeProvider>
          <HomeScreen />
        </ThemeProvider>,
      );
    };
    const switchTo = (api: Api) => {
      api.program = OTHER;
      api.specs = OTHER_SPECS;
      act(() => programsChanged());
    };

    it('shows the new program’s Up next when the switch is made with Today shown', async () => {
      const api = install();
      renderHome();
      expect(within(await screen.findByTestId('up-next-card')).getByText('Deadlift')).toBeTruthy();
      switchTo(api);
      const card = within(await screen.findByTestId('up-next-card', {}, { timeout: 5000 }));
      expect(await card.findByText('Overhead Press')).toBeTruthy();
      expect(card.queryByText('Deadlift')).toBeNull();
    });

    it('shows the new program’s Up next on coming back from Programs', async () => {
      const api = install();
      const view = renderHome();
      await screen.findByTestId('up-next-card');
      showAt(view, '/programs');
      switchTo(api);
      showAt(view, '/');
      const card = within(await screen.findByTestId('up-next-card', {}, { timeout: 5000 }));
      expect(await card.findByText('Overhead Press')).toBeTruthy();
      expect(card.queryByText('Deadlift')).toBeNull();
    });

    it('shows no workout from the old program when the read after the switch fails', async () => {
      const api = install();
      const view = renderHome();
      expect(within(await screen.findByTestId('up-next-card')).getByText('Deadlift')).toBeTruthy();
      showAt(view, '/programs');
      switchTo(api);
      api.dashboardFails = true;
      showAt(view, '/');
      expect(await screen.findByText('Couldn’t load your macrocycle. Check your connection and try again.')).toBeTruthy();
      expect(screen.queryByTestId('up-next-card')).toBeNull();
      expect(screen.queryByTestId('dashboard-stale')).toBeNull();
      api.dashboardFails = false;
      fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
      const card = within(await screen.findByTestId('up-next-card', {}, { timeout: 5000 }));
      expect(card.getByText('Overhead Press')).toBeTruthy();
    });
  });

  it('shows the grid and says so when the custom lifts don’t load', async () => {
    install({ customLiftsFail: true });
    renderHome();
    expect(await screen.findByText('Your custom lifts didn’t load, so a custom lift shows by its id and isn’t counted.')).toBeTruthy();
    expect(screen.getByTestId('macrocycle-grid')).toBeTruthy();
  });

  it('opens the week of the workout under way when it is the last of its week', () => {
    // The dashboard counts the workout under way (2) as completed; the grid treats it as still to do,
    // so week 1 is the current week and opens, not week 2.
    const weeks: WeekRow[] = [
      {
        week: 1,
        workouts: [
          { workoutNum: 1, date: day(-3), status: 'completed', lifts: [] },
          { workoutNum: 2, date: day(-1), status: 'completed', lifts: [] },
        ],
      },
      { week: 2, workouts: [{ workoutNum: 3, date: day(4), status: 'upcoming', lifts: [] }] },
    ];
    render(
      <ThemeProvider>
        <MacrocycleGrid
          macrocycleNum={1}
          weeks={weeks}
          unit="lbs"
          mesocycleWeeks={1}
          upNextWorkoutNum={2}
          upNextUnderWay
          onStart={() => undefined}
        />
      </ThemeProvider>,
    );
    expect(screen.getByRole('button', { name: 'Week 1, current week' }).props.accessibilityState).toMatchObject({ expanded: true });
    expect(screen.getByTestId('workout-2')).toBeTruthy();
    expect(screen.queryByTestId('workout-3')).toBeNull();
    expect(screen.getByText('Macrocycle progress: 1 of 3 workouts')).toBeTruthy();
  });

  it('marks the week of the workout under way as current, past a workout still to do in an earlier week (#3493)', () => {
    // Workout 2 in week 1 was passed over, and workout 4 in week 2 is under way: the lifter is
    // logging week 2, so that week is the current one and opens.
    const weeks: WeekRow[] = [
      {
        week: 1,
        workouts: [
          { workoutNum: 1, date: day(-6), status: 'completed', lifts: [] },
          { workoutNum: 2, date: day(1), status: 'upcoming', lifts: [] },
        ],
      },
      {
        week: 2,
        workouts: [
          { workoutNum: 3, date: day(-2), status: 'completed', lifts: [] },
          { workoutNum: 4, date: day(-1), status: 'completed', lifts: [] },
        ],
      },
    ];
    render(
      <ThemeProvider>
        <MacrocycleGrid
          macrocycleNum={1}
          weeks={weeks}
          unit="lbs"
          mesocycleWeeks={1}
          upNextWorkoutNum={4}
          upNextUnderWay
          onStart={() => undefined}
        />
      </ThemeProvider>,
    );
    expect(screen.getByRole('button', { name: 'Week 2, current week' }).props.accessibilityState).toMatchObject({ expanded: true });
    expect(screen.getByRole('button', { name: 'Week 1' })).toBeTruthy();
    expect(screen.getAllByText(/Current week/)).toHaveLength(1);
    expect(screen.getByTestId('workout-4')).toBeTruthy();
  });

  it('says why a lift with no training max reads 0 (#3493)', () => {
    const weeks: WeekRow[] = [
      {
        week: 1,
        workouts: [
          {
            workoutNum: 1,
            date: day(1),
            status: 'upcoming',
            lifts: [
              { name: 'Squat', noMax: true, sets: [{ setLabel: 'Set 1', type: 'work', weight: 0, reps: 5 }] },
              { name: 'Deadlift', sets: [{ setLabel: 'Set 1', type: 'work', weight: 300, reps: 5 }] },
              // A bodyweight lift's 0 reads as body weight, so it gets no line.
              { name: 'Dip', bodyweight: true, noMax: true, sets: [{ setLabel: 'Set 1', type: 'work', weight: 0, reps: 8 }] },
            ],
          },
        ],
      },
    ];
    render(
      <ThemeProvider>
        <MacrocycleGrid macrocycleNum={1} weeks={weeks} unit="lbs" mesocycleWeeks={1} upNextWorkoutNum={1} onStart={() => undefined} />
      </ThemeProvider>,
    );
    expect(screen.getAllByText(/^No training max in this program yet, so its weights show 0 lbs\./)).toHaveLength(1);
  });

  it('opens the new macrocycle’s week, not the weeks left open or closed in the last one', async () => {
    const api = install({ completed: [1], ended: [1] });
    const view = renderHome();
    const grid = within(await screen.findByTestId('macrocycle-grid'));
    // Close the current week of Macrocycle 2.
    fireEvent.press(grid.getByRole('button', { name: 'Week 1, current week' }));
    expect(screen.queryByTestId('workout-2')).toBeNull();
    // The lifter starts Macrocycle 3 and comes back to the tab.
    api.macrocycleNum = 3;
    mockPathname = '/workout';
    view.rerender(
      <ThemeProvider>
        <HomeScreen />
      </ThemeProvider>,
    );
    mockPathname = '/';
    view.rerender(
      <ThemeProvider>
        <HomeScreen />
      </ThemeProvider>,
    );
    expect(await screen.findByText('Macrocycle 3', {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Week 1, current week' }).props.accessibilityState).toMatchObject({ expanded: true });
    expect(screen.getByTestId('workout-2')).toBeTruthy();
  });

  it('reads again when the lifter comes back from the browser', async () => {
    jest.spyOn(AppState, 'addEventListener');
    const api = install({ completed: [1, 2, 3, 4], ended: [1, 2, 3, 4] });
    renderHome();
    expect(await screen.findByText('Every workout in Macrocycle 2 is logged or skipped.')).toBeTruthy();
    // While the app is in the background (a quick link or Details opened the browser), the next
    // macrocycle starts elsewhere, so none is left to finish here.
    api.completed = [];
    api.ended = [];
    api.macrocycleNum = 3;
    const tell = (state: string) =>
      jest.mocked(AppState.addEventListener).mock.calls.forEach(([event, listener]) => event === 'change' && (listener as (s: string) => void)(state));
    act(() => tell('background'));
    act(() => tell('active'));
    expect(await screen.findByTestId('up-next-card', {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.queryByText('Every workout in Macrocycle 2 is logged or skipped.')).toBeNull();
  });

  it('groups a mesocycle program’s weeks under their mesocycles', () => {
    const weeks: WeekRow[] = Array.from({ length: 6 }, (_, i) => ({
      week: i + 1,
      workouts: [{ workoutNum: i + 1, date: day(i * 7), status: 'upcoming', lifts: [] }],
    }));
    render(
      <ThemeProvider>
        <MacrocycleGrid macrocycleNum={1} weeks={weeks} unit="lbs" mesocycleWeeks={3} onStart={() => undefined} />
      </ThemeProvider>,
    );
    expect(screen.getByText('Mesocycle 1 · Weeks 1–3')).toBeTruthy();
    expect(screen.getByText('Mesocycle 2 · Weeks 4–6')).toBeTruthy();
  });
});

describe('the Today tab without a macrocycle to show (#3195)', () => {
  it('offers the next macrocycle or a program when none is under way and the lifter has training maxes', async () => {
    install({ noMacrocycle: true });
    renderHome();
    // As the web's start page offers the next macrocycle (#3450).
    fireEvent.press(await screen.findByRole('button', { name: 'Start your next macrocycle' }));
    expect(router.push).toHaveBeenCalledWith('/next-macrocycle');
    fireEvent.press(screen.getByRole('button', { name: 'Choose a program' }));
    expect(router.push).toHaveBeenCalledWith('/programs');
    expect(screen.queryByTestId('up-next-card')).toBeNull();
  });

  it('offers Get started to a lifter with no training maxes (#3280)', async () => {
    install({ noMacrocycle: true, noMaxes: true });
    renderHome();
    fireEvent.press(await screen.findByRole('button', { name: 'Get started' }));
    expect(router.push).toHaveBeenCalledWith('/onboarding');
    expect(screen.getByText('You haven’t set up a program yet. Get started to choose one and enter your lifts.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Choose a program' })).toBeNull();
  });

  it('offers neither when the training maxes can’t be read, and reads again on Retry (#1550)', async () => {
    const api = install({ noMacrocycle: true, noMaxes: true, maxesFail: true });
    renderHome();
    expect(await screen.findByText('Couldn’t load your macrocycle. Check your connection and try again.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Get started' })).toBeNull();
    api.maxesFail = false;
    fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('button', { name: 'Get started' })).toBeTruthy();
  });

  it('offers the next macrocycle while one runs, as the web dashboard does (#3450)', async () => {
    install({});
    renderHome();
    expect(await screen.findByTestId('up-next-card')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Start next macrocycle…' }));
    expect(router.push).toHaveBeenCalledWith('/next-macrocycle');
  });

  it('says so when every workout is done, and offers the next macrocycle on the phone (#3450)', async () => {
    install({ completed: [1, 2, 3, 4], ended: [1, 2, 3, 4] });
    renderHome();
    expect(await screen.findByText('Every workout in Macrocycle 2 is logged or skipped.')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Start the next macrocycle' }));
    expect(router.push).toHaveBeenCalledWith('/next-macrocycle');
    expect(screen.queryByTestId('up-next-card')).toBeNull();
  });

  it('says the read failed and reads again on Retry', async () => {
    const api = install({ dashboardFails: true });
    renderHome();
    expect(await screen.findByText('Couldn’t load your macrocycle. Check your connection and try again.')).toBeTruthy();
    api.dashboardFails = false;
    fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('up-next-card')).toBeTruthy();
  });
});

/** Each row a screen reader hears from a week's table: "<row>, Planned: N; Done: N". */
function expectedLines(planned: WeeklyVolume | undefined, done: WeeklyVolume | undefined): string[] {
  const keys = [...new Set([...(planned?.counts ?? []), ...(done?.counts ?? [])].map((c) => c.key))];
  const setsOf = (v: WeeklyVolume | undefined, key: string) => v?.counts.find((c) => c.key === key)?.sets ?? 0;
  return keys.map((key) => `${key}, Planned: ${formatSetCount(setsOf(planned, key))}; Done: ${formatSetCount(setsOf(done, key))}`);
}

describe('the Today tab’s weekly volume counts (#3198)', () => {
  // Week 1 plans 3 sets of Squat and 3 of Deadlift; 2 sets of Squat are logged in workout 1.
  const PLANNED: VolumeSlot[] = [
    { week: 1, lift: 'Squat', sets: 3 },
    { week: 1, lift: 'Deadlift', sets: 3 },
  ];
  const DONE: VolumeSlot[] = [{ week: 1, lift: 'Squat', sets: 2 }];
  const LOGGED: LoggedSetCountResponse[] = [{ workoutNum: 1, lift: 'Squat', occurrence: 0, inComplex: false, sets: 2 }];

  it('lists the open week’s Planned and Done working sets per muscle group and per pattern', async () => {
    install({ completed: [1], ended: [1], logged: LOGGED });
    renderHome();
    const summary = within(await screen.findByTestId('volume-summary'));
    expect(summary.getByText('Week 1 working sets by muscle group')).toBeTruthy();
    const targetsFor = buildMuscleTargetResolver([]);
    const muscles = expectedLines(weeklySetsByMuscleGroup(PLANNED, targetsFor)[0], weeklySetsByMuscleGroup(DONE, targetsFor)[0]);
    expect(muscles.length).toBeGreaterThan(0);
    for (const line of muscles) expect(summary.getByLabelText(line)).toBeTruthy();

    fireEvent.press(summary.getByRole('tab', { name: 'Patterns' }));
    expect(summary.getByText('Week 1 working sets by movement pattern')).toBeTruthy();
    const patternsFor = (lift: string) => movementPatternsFor(lift, []);
    const patterns = expectedLines(weeklySetsByPattern(PLANNED, patternsFor)[0], weeklySetsByPattern(DONE, patternsFor)[0]);
    expect(patterns.length).toBeGreaterThan(0);
    for (const line of patterns) expect(summary.getByLabelText(line)).toBeTruthy();
  });

  it('counts with the lifter’s muscle settings', async () => {
    install({ metadata: [{ lift: 'Deadlift', muscleGroups: ['Chest'], secondaryMuscleGroups: [] }] });
    renderHome();
    const summary = within(await screen.findByTestId('volume-summary'));
    expect(summary.getByLabelText('Chest, Planned: 3; Done: 0')).toBeTruthy();
  });

  it('counts by built-in muscles and says so when the muscle settings don’t load', async () => {
    install({ metadataFails: true, metadata: [{ lift: 'Deadlift', muscleGroups: ['Chest'], secondaryMuscleGroups: [] }] });
    renderHome();
    expect(
      await screen.findByText('Your muscle settings didn’t load, so lifts are counted by their built-in muscles.'),
    ).toBeTruthy();
    const summary = within(screen.getByTestId('volume-summary'));
    expect(summary.queryByLabelText(/^Chest, /)).toBeNull();
    const targetsFor = buildMuscleTargetResolver([]);
    for (const line of expectedLines(weeklySetsByMuscleGroup(PLANNED, targetsFor)[0], undefined)) {
      expect(summary.getByLabelText(line)).toBeTruthy();
    }
  });

  it('says nothing about the muscle settings when they load', async () => {
    install();
    renderHome();
    await screen.findByTestId('volume-summary');
    expect(screen.queryByText(/muscle settings didn’t load/)).toBeNull();
  });

  it('notes sets logged in a workout no week lists', async () => {
    install({ logged: [{ workoutNum: 9, lift: 'Squat', occurrence: 0, inComplex: false, sets: 4 }] });
    renderHome();
    expect(await screen.findByText('Not in any week above, so not counted: workout 9 (4 sets logged).')).toBeTruthy();
  });
});

describe('the Today tab’s quick links (#3198)', () => {
  it('no longer sends the lifter to the web for the weekly volume', async () => {
    install();
    renderHome();
    await screen.findByTestId('quick-links');
    expect(screen.queryByRole('link', { name: 'Weekly volume on the web' })).toBeNull();
  });

  it('lists them above the weeks, as the web does', async () => {
    install();
    renderHome();
    await screen.findByTestId('macrocycle-grid');
    const tree = JSON.stringify(screen.toJSON());
    const links = tree.indexOf('"testID":"quick-links"');
    const grid = tree.indexOf('"testID":"macrocycle-grid"');
    expect(links).toBeGreaterThan(-1);
    expect(grid).toBeGreaterThan(links);
  });

  it.each([
    ['Training Maxes', '/settings/training-maxes'],
    ['Strength Goals', '/settings/strength-goals'],
    ['Lift History', '/history'],
    ['Non-cycle Workout', '/non-cycle/new'],
    ['Program Catalog', '/programs'],
  ])('opens %s in the app', async (label, href) => {
    install();
    renderHome();
    const links = within(await screen.findByTestId('quick-links'));
    fireEvent.press(links.getByRole('button', { name: label }));
    expect(router.push).toHaveBeenCalledWith(href);
    expect(Linking.openURL).not.toHaveBeenCalled();
  });

  // spec: requirement-354
  it.each([
    ['Current Program', '/macrocycle/[macrocycleNum]/program'],
    ['Macrocycle Plan', '/macrocycle/[macrocycleNum]/plan'],
  ])('opens %s in the app, for the macrocycle in progress (#3422)', async (label, pathname) => {
    install();
    renderHome();
    const links = within(await screen.findByTestId('quick-links'));
    fireEvent.press(links.getByRole('button', { name: label }));
    expect(router.push).toHaveBeenCalledWith({ pathname, params: { macrocycleNum: '2' } });
    expect(Linking.openURL).not.toHaveBeenCalled();
  });

  it.each([['Focus Work', '/programs/focus']])('opens %s on the web, as it says before the tap', async (label, path) => {
    install();
    renderHome();
    const links = within(await screen.findByTestId('quick-links'));
    fireEvent.press(links.getByRole('link', { name: `${label}, On the web` }));
    expect(String(jest.mocked(Linking.openURL).mock.calls.at(-1)?.[0]).endsWith(path)).toBe(true);
    expect(router.push).not.toHaveBeenCalled();
  });
});

// spec: requirement-322
describe('the Today tab’s compliance line (#3489)', () => {
  const quarter = (percent: number, goal: number): ComplianceResponse => ({
    ...NOTHING_DUE,
    due: 14,
    done: Math.round((14 * percent) / 100),
    missed: 14 - Math.round((14 * percent) / 100),
    percent,
    goal,
  });

  it('shows the figure against the goal, says it’s below it in words, and opens History', async () => {
    install({ compliance: quarter(86, 90) });
    renderHome();
    const line = await screen.findByRole('button', { name: '86% of workouts done · goal 90%. Below your goal' });
    expect(within(line).getByText('86% of workouts done · goal 90%')).toBeTruthy();
    expect(within(line).getByText('Below your goal')).toBeTruthy();
    fireEvent.press(line);
    expect(router.navigate).toHaveBeenCalledWith('/history');
  });

  it('says a figure at the goal meets it', async () => {
    install({ compliance: quarter(100, 90) });
    renderHome();
    expect(await screen.findByRole('button', { name: '100% of workouts done · goal 90%. Meets your goal' })).toBeTruthy();
  });

  // spec: rule-331
  it('shows no line when nothing was due, or when the read fails', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    install();
    const view = renderHome();
    await screen.findByTestId('quick-links');
    expect(screen.queryByTestId('compliance-line')).toBeNull();
    view.unmount();
    install({ compliance: 'fail' });
    renderHome();
    await screen.findByTestId('quick-links');
    await waitFor(() => expect(console.warn).toHaveBeenCalledWith('[compliance] read failed', expect.anything()));
    expect(screen.queryByTestId('compliance-line')).toBeNull();
  });

  it('reads it again on coming back to the tab, so a goal saved elsewhere shows', async () => {
    const api = install({ compliance: quarter(86, 90) });
    const view = renderHome();
    await screen.findByText('86% of workouts done · goal 90%');
    api.compliance = quarter(86, 80);
    mockPathname = '/settings/schedule';
    view.rerender(
      <ThemeProvider>
        <HomeScreen />
      </ThemeProvider>,
    );
    mockPathname = '/';
    view.rerender(
      <ThemeProvider>
        <HomeScreen />
      </ThemeProvider>,
    );
    expect(await screen.findByText('86% of workouts done · goal 80%')).toBeTruthy();
    expect(screen.getByText('Meets your goal')).toBeTruthy();
  });

  it('reads it again on coming back from the browser, where a workout may have been skipped', async () => {
    jest.spyOn(AppState, 'addEventListener');
    const api = install({ compliance: quarter(93, 90) });
    renderHome();
    await screen.findByText('93% of workouts done · goal 90%');
    api.compliance = quarter(86, 90);
    const tell = (state: string) =>
      jest.mocked(AppState.addEventListener).mock.calls.forEach(([event, listener]) => event === 'change' && (listener as (s: string) => void)(state));
    act(() => tell('background'));
    act(() => tell('active'));
    expect(await screen.findByText('86% of workouts done · goal 90%')).toBeTruthy();
    expect(screen.getByText('Below your goal')).toBeTruthy();
  });
});
