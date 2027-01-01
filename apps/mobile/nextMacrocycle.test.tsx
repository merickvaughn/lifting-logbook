import type {
  FocusBlockResponse,
  LiftingProgramSpecResponse,
  NextMacrocycleResponse,
  PhaseStretchResponse,
  StrengthGoalResponse,
} from '@lifting-logbook/types';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { ScrollView } from 'react-native';
import { renderRouter } from 'expo-router/testing-library';

import AuthedLayout, { unstable_settings } from './app/(authed)/_layout';
import TabsLayout from './app/(authed)/(tabs)/_layout';
import NextMacrocycleScreen from './app/(authed)/next-macrocycle';
import RootLayout from './app/_layout';

jest.mock('expo-crypto', () => ({ randomUUID: () => globalThis.crypto.randomUUID() }));

// spec: requirement-348, requirement-349
// The web's next-macrocycle form on the phone (#3450, from #2315 and #2317).

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('@lifting-logbook/core', () => ({ ...jest.requireActual('@lifting-logbook/core'), localToday: () => '2026-12-14' }));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { resetClerk } = require('@clerk/expo') as typeof import('./__mocks__/@clerk/expo');

/** A custom program of 2-week mesocycles, so its length is typed in mesocycles. */
const PROGRAM = '0b9f6a4e-3c1d-4f7a-9e2b-1a2b3c4d5e6f';
const RPT = 'Reverse Pyramid Training (Lyle/Eric Helms)';
const row = (week: number): LiftingProgramSpecResponse => ({
  week,
  lift: 'Squat',
  order: 1,
  offset: 0,
  increment: 5,
  sets: 3,
  reps: 5,
  amrap: false,
  warmUpPct: '0.4,0.5',
  wtDecrementPct: 0,
  activation: '',
});

/** The preview of the next macrocycle on `program`, ending Macrocycle 2 unless none is in progress. */
const previewFor = (program: string): NextMacrocycleResponse => ({
  program,
  ending: noMacrocycle ? null : { program: PROGRAM, macrocycleNum: 2 },
  alsoEnding: program === 'rpt' ? { program: 'rpt', macrocycleNum: 4 } : null,
  maxes: [
    {
      lift: 'Squat',
      name: 'Squat',
      stored: 300,
      suggested: { weight: 315, source: { kind: 'recalculated', program: PROGRAM, macrocycleNum: 2 } },
      unit: 'lbs',
    },
    {
      lift: 'Deadlift',
      name: 'Deadlift',
      stored: 380,
      suggested: { weight: 400, source: { kind: 'stored', program: 'rpt', date: '2026-10-01' } },
      unit: 'lbs',
    },
  ],
});

/** No macrocycle is in progress. */
let noMacrocycle: boolean;
/** The lifter's phases, focus blocks and Squat goal as the API holds them (#3451). */
let phaseList: PhaseStretchResponse[];
let focusList: FocusBlockResponse[];
let goalList: StrengthGoalResponse[];
/** A save that is stored but whose answer is lost on the way back. */
let loseAnswer: 'phase' | 'focus' | null;
/** Holds the equipment read or the phase save until it is let go. */
let holdEquipment: Promise<void> | null;
let holdPhase: Promise<void> | null;
let holdGoal: Promise<void> | null;
const stretch = (phase: string, startDate: string, endDate: string | null): PhaseStretchResponse =>
  ({ id: `training-${phase}-${startDate}`, setting: 'training', phase, startDate, endDate, createdAt: '2026-11-01T00:00:00.000Z' }) as PhaseStretchResponse;
/** What the start answers: a refusal when a code is given. */
let startAnswer: { code: string; status: number } | null;
const realFetch = global.fetch;
const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

/** The start requests sent, by their bodies. */
const startRequests = () =>
  jest
    .mocked(global.fetch)
    .mock.calls.filter(([url, init]) => String(url).endsWith('/macrocycles/next') && init?.method === 'POST')
    .map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>);

beforeEach(() => {
  resetClerk();
  noMacrocycle = false;
  startAnswer = null;
  phaseList = [stretch('hypertrophy', '2026-11-02', null)];
  focusList = [];
  goalList = [{ lift: 'Squat', goalType: 'relative', ratio: 2, unit: 'lbs', updatedAt: '2026-11-01T00:00:00.000Z' }];
  loseAnswer = null;
  holdEquipment = null;
  holdPhase = null;
  holdGoal = null;
  global.fetch = jest.fn((input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/users/me/settings')) {
      return json({ activeProgram: PROGRAM, unit: 'lbs', workoutSchedule: { type: 'fixed', days: [0, 2, 4] } });
    }
    if (url.endsWith('/programs/custom')) return json([{ id: PROGRAM, name: 'My Strength' }]);
    if (url.endsWith(`/programs/${PROGRAM}/macrocycles/current`)) {
      if (noMacrocycle) return json({ statusCode: 404, message: 'Not Found' }, 404);
      return json({
        program: PROGRAM,
        macrocycleNum: 2,
        macrocycleStartDate: '2026-11-30',
        weeks: [],
        dateOverrides: {},
        loggedDates: { 1: '2026-12-01', 2: '2026-12-15' },
        skippedWorkoutNums: [],
        completedWorkoutNums: [1, 2],
      });
    }
    if (url.endsWith('/spec')) return json([row(1), row(2)]);
    if (url.endsWith('/phases') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { phase: string; startDate: string };
      phaseList = [
        ...phaseList.map((p) => (p.endDate === null ? { ...p, endDate: '2026-12-13' } : p)),
        stretch(body.phase, body.startDate, null),
      ];
      if (loseAnswer === 'phase') return Promise.reject(new TypeError('Network request failed'));
      const created = phaseList[phaseList.length - 1];
      return (holdPhase ?? Promise.resolve()).then(() => json(created, 201));
    }
    if (url.endsWith('/phases')) return json(phaseList);
    if (url.includes('/focus/blocks?') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as Pick<FocusBlockResponse, 'area' | 'start' | 'period' | 'end'>;
      // The fields the screen reads; the rest of a stored block doesn't matter here.
      const stored: Partial<FocusBlockResponse> = {
        ...body,
        id: `block-${focusList.length + 1}`,
        align: 'custom',
        status: 'active',
        rangeStart: body.start,
        rangeEnd: body.end ?? '2027-03-13',
        priority: 1,
      };
      const block = stored as FocusBlockResponse;
      focusList = [...focusList, block];
      if (loseAnswer === 'focus') return Promise.reject(new TypeError('Network request failed'));
      return json(block, 201);
    }
    if (url.includes('/focus/blocks?')) return json(focusList);
    if (url.endsWith('/equipment')) return (holdEquipment ?? Promise.resolve()).then(() => json({ equipment: null }));
    if (url.endsWith('/body-weight/latest')) return json({ code: 'not-found', message: 'none' }, 404);
    if (url.includes('/strength-goals/') && init?.method === 'PUT') {
      const lift = decodeURIComponent(url.slice(url.lastIndexOf('/') + 1));
      const goal = { ...(JSON.parse(String(init.body)) as object), lift, updatedAt: '2026-12-14T00:00:00.000Z' } as StrengthGoalResponse;
      goalList = [...goalList.filter((g) => g.lift !== lift), goal];
      return (holdGoal ?? Promise.resolve()).then(() => json(goal));
    }
    if (url.endsWith('/strength-goals')) return json(goalList);
    if (url.endsWith('/training-maxes')) {
      return json(['Squat', 'Deadlift'].map((lift) => ({ lift, weight: lift === 'Squat' ? 315 : 400, dateUpdated: '2026-12-14', unit: 'lbs' })));
    }
    if (url.includes('/macrocycles/next?')) return json(previewFor(new URL(url).searchParams.get('program') ?? ''));
    if (url.endsWith('/macrocycles/next') && init?.method === 'POST') {
      if (startAnswer) return json({ code: startAnswer.code, message: 'refused' }, startAnswer.status);
      const body = JSON.parse(String(init.body)) as { program: string };
      return json({ activeProgram: body.program, dashboard: { macrocycleNum: 3 }, endedStatus: noMacrocycle ? null : 'completed' });
    }
    return json({ code: 'not-found', message: url }, 404);
  }) as typeof fetch;
});
afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

async function show() {
  const rendered = renderRouter(
    {
      _layout: RootLayout,
      '(authed)/_layout': { default: AuthedLayout, unstable_settings },
      '(authed)/(tabs)/_layout': TabsLayout,
      '(authed)/(tabs)/index': () => null,
      '(authed)/next-macrocycle': NextMacrocycleScreen,
      '(authed)/settings/schedule': () => null,
      '(authed)/settings/phases': () => null,
      '(authed)/settings/strength-goals': () => null,
      '(authed)/programs/focus': () => null,
    },
    { initialUrl: '/next-macrocycle' },
  );
  // Review is ready once the maxes and the plan have loaded.
  await screen.findByText(/^Squat: 315/);
  await screen.findByText(/^1 mesocycle \(2 weeks\)/);
  return rendered;
}

const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));

describe('Start the next macrocycle on the phone (#3450)', () => {
  it('ends the macrocycle in progress and starts the next with the web’s request', async () => {
    await show();
    expect(screen.getByText('Next macrocycle')).toBeTruthy();
    expect(screen.getByText(/^This ends Macrocycle 2, with \d+ of \d+ workouts logged, and recalculates your training maxes/)).toBeTruthy();
    expect(screen.getByText(/^Squat: 315 lbs/)).toBeTruthy();
    press('End Macrocycle 2 and start the next');
    expect(await screen.findByText('Macrocycle 3 has started')).toBeTruthy();
    // Squat starts from the recalculation the end stores anyway; Deadlift's newer max is sent.
    expect(startRequests()).toEqual([
      {
        fromProgram: PROGRAM,
        program: PROGRAM,
        macrocycleDate: '2026-12-14',
        expectedMacrocycleNum: 2,
        trainingMaxes: [{ lift: 'Deadlift', weight: 400, unit: 'lbs' }],
      },
    ]);
    expect(screen.getByText('The macrocycle you ended is listed in History as “Completed”.')).toBeTruthy();
    expect(screen.getByText('Squat: 300 lbs → 315 lbs')).toBeTruthy();
  });

  it('starts one with none in progress, expecting none to end', async () => {
    noMacrocycle = true;
    await show();
    expect(screen.getByText('Start your next macrocycle')).toBeTruthy();
    expect(screen.getByText(/^My Strength is your active program, and it has no macrocycle in progress\. You have 2 training maxes/)).toBeTruthy();
    press('Start My Strength macrocycle');
    expect(await screen.findByText('Macrocycle 3 has started')).toBeTruthy();
    expect(startRequests()).toEqual([
      {
        fromProgram: PROGRAM,
        program: PROGRAM,
        macrocycleDate: '2026-12-14',
        trainingMaxes: [{ lift: 'Deadlift', weight: 400, unit: 'lbs' }],
      },
    ]);
  });

  it('says so when the macrocycle was already ended somewhere else', async () => {
    startAnswer = { code: 'macrocycle-not-current', status: 409 };
    await show();
    press('End Macrocycle 2 and start the next');
    expect(await screen.findByText('Macrocycle 2 has already ended')).toBeTruthy();
    expect(screen.getByText('The next one was started somewhere else, so nothing was changed here.')).toBeTruthy();
  });

  it('shows a failed start and lets the lifter try again', async () => {
    startAnswer = { code: 'internal-error', status: 500 };
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await show();
    press('End Macrocycle 2 and start the next');
    expect(await screen.findByText('Failed to start the next macrocycle. Please try again.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'End Macrocycle 2 and start the next' })).toBeTruthy();
  });
});

describe('each row opens its step and comes back (#3450)', () => {
  it('Program: switching asks first, then starts the chosen program', async () => {
    await show();
    press('Change program');
    expect(await screen.findByText('Choose the program for the next macrocycle')).toBeTruthy();
    expect(await screen.findByRole('radio', { name: 'My Strength (your active program)' })).toBeTruthy();
    fireEvent.press(screen.getByRole('radio', { name: RPT }));
    press('Back to review');
    expect(await screen.findByText(/\(instead of My Strength\)/)).toBeTruthy();
    await screen.findByText(/^Squat: 315/);
    press(`Start ${RPT} macrocycle`);
    expect(await screen.findByText(`Switch to ${RPT}?`)).toBeTruthy();
    expect(
      screen.getByText(`${RPT} still has Macrocycle 4 in progress from when you last trained it. That ends too, and the new one follows it.`),
    ).toBeTruthy();
    press(`Switch and start ${RPT}`);
    expect(await screen.findByText(`${RPT} Macrocycle 3 has started`)).toBeTruthy();
    expect(startRequests()).toEqual([
      {
        fromProgram: PROGRAM,
        program: 'rpt',
        macrocycleDate: '2026-12-14',
        expectedMacrocycleNum: 2,
        expectedTargetMacrocycleNum: 4,
        trainingMaxes: [
          { lift: 'Squat', weight: 315, unit: 'lbs' },
          { lift: 'Deadlift', weight: 400, unit: 'lbs' },
        ],
      },
    ]);
  });

  it('Length: a changed length shows on Review and is sent', async () => {
    await show();
    press('Change length');
    expect(await screen.findByText('Length of the macrocycle')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('Mesocycles (2 weeks each)'), '3');
    expect(screen.getByTestId('length-hint')).toHaveTextContent(/^6 weeks, last workout/);
    press('Back to review');
    expect(await screen.findByText(/^3 mesocycles \(6 weeks\)/)).toBeTruthy();
    press('End Macrocycle 2 and start the next');
    await screen.findByText('Macrocycle 3 has started');
    expect(startRequests()[0]).toMatchObject({ lengthWeeks: 6 });
  });

  it('Length: a length the program can’t run blocks Start until fixed', async () => {
    await show();
    press('Change length');
    fireEvent.changeText(await screen.findByLabelText('Mesocycles (2 weeks each)'), '40');
    press('Back to review');
    expect(await screen.findByText('Fix the length before you start.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'End Macrocycle 2 and start the next' })).toBeDisabled();
  });

  it('Training maxes: a typed max shows on Review and is sent; one that isn’t a number blocks Start', async () => {
    await show();
    press('Change training maxes');
    expect(await screen.findByText('Training maxes for My Strength')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('Squat (lbs)'), 'abc');
    expect(screen.getByText('Enter a positive number')).toBeTruthy();
    press('Back to review');
    expect(await screen.findByText('Fix the training max for Squat before you start.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'End Macrocycle 2 and start the next' })).toBeDisabled();
    press('Change training maxes');
    fireEvent.changeText(await screen.findByLabelText('Squat (lbs)'), '330');
    press('Back to review');
    expect(await screen.findByText('(now 300 lbs; your change)')).toBeTruthy();
    press('End Macrocycle 2 and start the next');
    await screen.findByText('Macrocycle 3 has started');
    expect(startRequests()[0]).toMatchObject({
      trainingMaxes: [
        { lift: 'Squat', weight: 330, unit: 'lbs' },
        { lift: 'Deadlift', weight: 400, unit: 'lbs' },
      ],
    });
  });

  it('Start date: a new date shows on Review with the overlap notice and is sent; a cleared one blocks Start', async () => {
    await show();
    press('Change start date and training days');
    const field = await screen.findByLabelText('Start date');
    fireEvent.changeText(field, '');
    expect(screen.getByText('Choose a start date. The macrocycle’s workouts are dated from it.')).toBeTruthy();
    press('Back to review');
    expect(await screen.findByText('Choose a start date before you start.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'End Macrocycle 2 and start the next' })).toBeDisabled();
    press('Change start date and training days');
    fireEvent.changeText(await screen.findByLabelText('Start date'), '2026-12-10');
    // Workout 2 was logged on Dec 15, after the new start.
    expect(screen.getByText(/^1 workout of Macrocycle 2 is on or after this date\./)).toBeTruthy();
    expect(screen.getByText('Training days: Mon / Wed / Fri')).toBeTruthy();
    press('Back to review');
    expect(await screen.findByText('Dec 10, 2026 · Mon / Wed / Fri')).toBeTruthy();
    press('End Macrocycle 2 and start the next');
    await screen.findByText('Macrocycle 3 has started');
    expect(startRequests()[0]).toMatchObject({ macrocycleDate: '2026-12-10' });
  });

  it('Start date: Change training days opens Settings → Schedule', async () => {
    const rendered = await show();
    press('Change start date and training days');
    fireEvent.press(await screen.findByRole('button', { name: 'Change training days' }));
    await waitFor(() => expect(rendered.getPathname()).toBe('/settings/schedule'));
  });

  it('Back from a step returns to Review rather than leaving', async () => {
    const rendered = await show();
    press('Change length');
    await screen.findByText('Length of the macrocycle');
    act(() => {
      // Android's back, through the stack.
      router.back();
    });
    expect(await screen.findByText('Next macrocycle')).toBeTruthy();
    expect(rendered.getPathname()).toBe('/next-macrocycle');
  });

  it('opens each step, and Review coming back, at its top rather than where Review was scrolled to', async () => {
    const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo');
    await show();
    scrollTo.mockClear();
    press('Change training maxes');
    await screen.findByText(/^Training maxes for /);
    // A frame later, once the step is laid out.
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith({ y: 0, animated: false }));
    scrollTo.mockClear();
    press('Back to review');
    await screen.findByRole('button', { name: 'Change training maxes' });
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith({ y: 0, animated: false }));
  });
});

describe('reads (#3450)', () => {
  /** Answers the URLs `fails` matches with a server error, and the rest as before. */
  function failing(fails: (url: string) => boolean) {
    const base = global.fetch;
    global.fetch = jest.fn((input: unknown, init?: RequestInit) =>
      fails(String(input)) ? json({ code: 'internal-error', message: 'down' }, 500) : base(input as RequestInfo, init),
    ) as typeof fetch;
    return jest.mocked(base);
  }
  const callsTo = (fetchMock: jest.Mock, end: string) => fetchMock.mock.calls.filter(([url]) => String(url).endsWith(end)).length;

  it('reads the plan and the custom programs once, not again when Review or Program opens', async () => {
    await show();
    press('Change program');
    expect(await screen.findByRole('radio', { name: 'My Strength (your active program)' })).toBeTruthy();
    const fetchMock = jest.mocked(global.fetch);
    expect(callsTo(fetchMock, `/programs/${PROGRAM}/spec`)).toBe(1);
    expect(callsTo(fetchMock, '/programs/custom')).toBe(1);
  });

  it('starts when the custom programs can’t be read, calling the program “Custom program”', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    failing((url) => url.endsWith('/programs/custom'));
    await show();
    expect(screen.getByText('Custom program')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'End Macrocycle 2 and start the next' })).toBeTruthy();
  });

  it('says the training days may be out of date when they can’t be read again, and reads them on Try again', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    let settingsDown = false;
    failing((url) => settingsDown && url.endsWith('/users/me/settings'));
    const rendered = await show();
    press('Change start date and training days');
    fireEvent.press(await screen.findByRole('button', { name: 'Change training days' }));
    await waitFor(() => expect(rendered.getPathname()).toBe('/settings/schedule'));
    settingsDown = true;
    act(() => {
      router.back();
    });
    const notice = 'Your training days couldn’t be read again, so the ones shown may be out of date.';
    expect(await screen.findByText(notice)).toBeTruthy();
    settingsDown = false;
    press('Try again');
    await waitFor(() => expect(screen.queryByText(notice) === null).toBe(true));
  });
});

describe('training phase, focus blocks and strength goals (#3451)', () => {
  const writes = (end: string, method: string) =>
    jest
      .mocked(global.fetch)
      .mock.calls.filter(([url, init]) => String(url).includes(end) && init?.method === method)
      .map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>);

  it('shows each on Review', async () => {
    await show();
    expect(await screen.findByText('Hypertrophy, since Nov 2, 2026')).toBeTruthy();
    expect(screen.getByText('None during this macrocycle')).toBeTruthy();
    expect(await screen.findByText(/^Squat: 2× BW/)).toBeTruthy();
    expect(screen.queryByText(/on the web for now/) === null).toBe(true);
  });

  it('Training phase: Begin phase saves it at the start date and Review shows it', async () => {
    await show();
    await screen.findByText('Hypertrophy, since Nov 2, 2026');
    press('Change training phase');
    fireEvent.press(await screen.findByRole('radio', { name: 'Strength' }));
    press('Begin phase');
    expect(await screen.findByText('Saved. Strength begins Dec 14, 2026. Hypertrophy now ends Dec 13, 2026.')).toBeTruthy();
    expect(writes('/phases', 'POST')).toEqual([{ setting: 'training', phase: 'strength', startDate: '2026-12-14', endDate: null }]);
    press('Back to review');
    expect(await screen.findByText('Strength, since Dec 14, 2026')).toBeTruthy();
  });

  it('Training phase: a lost answer is read back rather than called a failure', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    loseAnswer = 'phase';
    await show();
    press('Change training phase');
    fireEvent.press(await screen.findByRole('radio', { name: 'Strength' }));
    press('Begin phase');
    expect(await screen.findByText(/^Saved\. Strength begins Dec 14, 2026\./)).toBeTruthy();
    expect(screen.queryByText(/Couldn’t/) === null).toBe(true);
  });

  it('Focus blocks: a new block for the macrocycle is saved once and Review lists it', async () => {
    await show();
    await screen.findByText('None during this macrocycle');
    press('Change focus blocks');
    fireEvent.press(await screen.findByRole('button', { name: 'Add a focus block' }));
    fireEvent.press(screen.getByRole('radio', { name: /^For the program’s duration/ }));
    press('Save focus block');
    expect(await screen.findByText(/^Saved the .+ focus block, starting Dec 14, 2026\./)).toBeTruthy();
    const sent = writes('/focus/blocks', 'POST');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ start: '2026-12-14', period: 'macrocycle', macrocycleStart: '2026-12-14', end: '2026-12-16' });
    press('Back to review');
    expect(await screen.findByText(/, Dec 14 – Dec 16 \(active at the start\)$/)).toBeTruthy();
  });

  it('Focus blocks: a lost answer finds the stored block and doesn’t save it twice', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    loseAnswer = 'focus';
    await show();
    press('Change focus blocks');
    fireEvent.press(await screen.findByRole('button', { name: 'Add a focus block' }));
    press('Save focus block');
    expect(await screen.findByText(/^Saved the .+ focus block, starting Dec 14, 2026\./)).toBeTruthy();
    expect(writes('/focus/blocks', 'POST')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Add a focus block' })).toBeTruthy();
  });

  it('Strength goals: a saved goal is sent for the program and Review shows it', async () => {
    await show();
    press('Change strength goals');
    const deadlift = await screen.findByTestId('goal-card-Deadlift');
    fireEvent.changeText(within(deadlift).getByLabelText('Body weight ratio for Deadlift'), '2.5');
    fireEvent.press(within(deadlift).getByRole('button', { name: 'Save goal for Deadlift' }));
    await waitFor(() => expect(writes(`/programs/${PROGRAM}/strength-goals/Deadlift`, 'PUT')).toEqual([{ goalType: 'relative', ratio: 2.5, unit: 'lbs' }]));
    press('Back to review');
    expect(await screen.findByText(/^Deadlift: 2\.5× BW/)).toBeTruthy();
  });
});

describe('the steps after review (#3451)', () => {
  /** Lets a held answer go. */
  const gate = () => {
    let release = () => undefined as void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { held, release: () => release() };
  };

  it('Focus blocks: waits for the equipment before a block can be added', async () => {
    const equipment = gate();
    holdEquipment = equipment.held;
    await show();
    press('Change focus blocks');
    expect(await screen.findByText('Loading your equipment…')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add a focus block' }) === null).toBe(true);
    await act(async () => equipment.release());
    expect(await screen.findByRole('button', { name: 'Add a focus block' })).toBeTruthy();
  });

  it('Training phase: Back waits while Begin phase is saving', async () => {
    const save = gate();
    holdPhase = save.held;
    await show();
    press('Change training phase');
    fireEvent.press(await screen.findByRole('radio', { name: 'Strength' }));
    press('Begin phase');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Back to review' })).toBeDisabled());
    expect(screen.getByRole('button', { name: 'Open Settings → Phases' })).toBeDisabled();
    act(() => {
      router.back();
    });
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeTruthy();
    await act(async () => save.release());
    expect(await screen.findByText(/^Saved\. Strength begins/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Back to review' })).toBeEnabled();
  });

  it('Training phase: coming back from Settings → Phases reads the phases again', async () => {
    const rendered = await show();
    press('Change training phase');
    fireEvent.press(await screen.findByRole('button', { name: 'Open Settings → Phases' }));
    await waitFor(() => expect(rendered.getPathname()).toBe('/settings/phases'));
    phaseList = [stretch('strength', '2026-11-02', null)];
    act(() => {
      router.back();
    });
    expect(await screen.findByText('Strength, since Nov 2, 2026')).toBeTruthy();
  });

  it('Focus blocks: a block found stored after a lost answer doesn’t lend its key to the next save', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    loseAnswer = 'focus';
    await show();
    press('Change focus blocks');
    fireEvent.press(await screen.findByRole('button', { name: 'Add a focus block' }));
    press('Save focus block');
    expect(await screen.findByText(/^Saved the .+ focus block/)).toBeTruthy();
    loseAnswer = null;
    const posts = () =>
      jest
        .mocked(global.fetch)
        .mock.calls.filter(([url, init]) => String(url).includes('/focus/blocks?') && init?.method === 'POST')
        .map(([, init]) => ({
          body: JSON.parse(String(init?.body)) as { area: string },
          key: new Headers(init?.headers).get('Idempotency-Key'),
        }));
    const first = posts()[0];
    expect(first.key).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Add a focus block' }));
    fireEvent.press(screen.getByRole('button', { name: /^Area or quality: / }));
    fireEvent.press(await screen.findByRole('radio', { name: first.body.area }));
    press('Save focus block');
    await waitFor(() => expect(posts()).toHaveLength(2));
    expect(posts()[1].body).toEqual(first.body);
    expect(posts()[1].key).not.toBe(first.key);
  });

  it('Strength goals: Back and the Settings link wait while a goal saves', async () => {
    const save = gate();
    holdGoal = save.held;
    await show();
    press('Change strength goals');
    const deadlift = await screen.findByTestId('goal-card-Deadlift');
    fireEvent.changeText(within(deadlift).getByLabelText('Body weight ratio for Deadlift'), '2.5');
    fireEvent.press(within(deadlift).getByRole('button', { name: 'Save goal for Deadlift' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Back to review' })).toBeDisabled());
    expect(screen.getByRole('button', { name: 'Open Settings → Strength Goals' })).toBeDisabled();
    await act(async () => save.release());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Back to review' })).toBeEnabled());
    expect(screen.getByRole('button', { name: 'Open Settings → Strength Goals' })).toBeEnabled();
  });

  it('Strength goals: coming back from Settings → Strength Goals reads the goals and the weigh-in again', async () => {
    const rendered = await show();
    press('Change strength goals');
    await screen.findByTestId('goal-card-Deadlift');
    const reads = (path: string) => jest.mocked(global.fetch).mock.calls.filter(([url, init]) => String(url).endsWith(path) && (init?.method ?? 'GET') === 'GET').length;
    const goalReads = reads('/strength-goals');
    const weighInReads = reads('/body-weight/latest');
    fireEvent.press(screen.getByRole('button', { name: 'Open Settings → Strength Goals' }));
    await waitFor(() => expect(rendered.getPathname()).toBe('/settings/strength-goals'));
    goalList = [...goalList, { lift: 'Deadlift', goalType: 'relative', ratio: 3, unit: 'lbs', updatedAt: '2026-12-14T00:00:00.000Z' }];
    act(() => {
      router.back();
    });
    await waitFor(() => expect(reads('/strength-goals')).toBe(goalReads + 1));
    expect(reads('/body-weight/latest')).toBe(weighInReads + 1);
    const deadlift = await screen.findByTestId('goal-card-Deadlift');
    await waitFor(() => expect(within(deadlift).getByLabelText('Body weight ratio for Deadlift').props.value).toBe('3'));
  });


  it('Focus blocks: Programs → Focus opens in the app, and coming back reads the blocks again', async () => {
    const rendered = await show();
    press('Change focus blocks');
    await screen.findByRole('button', { name: 'Add a focus block' });
    const reads = () => jest.mocked(global.fetch).mock.calls.filter(([url, init]) => String(url).includes('/focus/blocks?') && (init?.method ?? 'GET') === 'GET').length;
    const before = reads();
    fireEvent.press(screen.getByRole('button', { name: 'Open Programs → Focus' }));
    await waitFor(() => expect(rendered.getPathname()).toBe('/programs/focus'));
    act(() => {
      router.back();
    });
    await waitFor(() => expect(reads()).toBe(before + 1));
  });

});
