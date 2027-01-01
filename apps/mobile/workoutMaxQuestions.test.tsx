import type { BarbellComplexResponse, MissingTrainingMaxResponse } from '@lifting-logbook/types';
import type { ApiClient } from '@lifting-logbook/api-client';
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react-native';
import { Alert, AppState, type AlertButton, type AppStateStatus } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import WorkoutScreen from './app/(authed)/(tabs)/workout';
import { MISSING_MAX_READ_TIMEOUT_MS, useFinishQuestions } from './lib/useFinishQuestions';
import { ThemeProvider } from './theme';
import { install, row, type WorkoutApi } from './workoutApi.stub';

// Finish workout's training-max questions on the Workout tab (#3543): the resets, then the missing maxes.
// spec: requirement-357

jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('expo-router', () => ({ ...jest.requireActual('expo-router'), usePathname: () => '/workout' }));
jest.mock('expo-crypto', () => ({ randomUUID: () => globalThis.crypto.randomUUID() }));

const realFetch = global.fetch;
let api: WorkoutApi;

beforeEach(() => {
  api = install();
  // Workout 1 is Squat alone, at 300 for 3 × 5, so the phone logs all of it.
  api.pullUp = false;
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
  jest.useRealTimers();
});

const done = (n: number, weight = 300) => ({ id: `s${n}`, setNum: n, weight, reps: 5, amrap: false, notes: '', plannedWeight: 300 });
const COMPLEX: BarbellComplexResponse = {
  id: 'c1',
  name: 'Bear',
  components: [
    { lift: 'Squat', reps: 3, name: 'Squat' },
    { lift: 'Deadlift', reps: 2, name: 'Deadlift' },
  ],
  interval: null,
  trainingMax: 200,
  createdAt: '2026-12-01T00:00:00.000Z',
};
/** One round of the Bear complex saved at 250. */
const BEAR_ROUND = [
  { id: 'x1', setNum: 100, weight: 250, reps: 3, amrap: false, notes: '', lift: 'Squat', complexRound: 1 },
  { id: 'x2', setNum: 101, weight: 250, reps: 2, amrap: false, notes: '', lift: 'Deadlift', complexRound: 1 },
];

async function show() {
  // The sheets take their insets from the provider the app's root gives them.
  render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <ThemeProvider>
        <WorkoutScreen />
      </ThemeProvider>
    </SafeAreaProvider>,
  );
  await screen.findByRole('header', { name: 'Workout 1 · Week 1' });
}

const squatSet = (n: number) => within(screen.getByTestId(`set-row-Squat-Set ${n}`));

/** Logs Squat set 3 at `weight` on the phone, after sets 1 and 2 logged at their plan. */
async function logLastSetAt(weight: string) {
  api.squatSets = [done(1), done(2)];
  await show();
  fireEvent.changeText(squatSet(3).getByLabelText('Squat set 3 weight (lbs)'), weight);
  fireEvent.press(squatSet(3).getByRole('button', { name: 'Log Squat set 3' }));
  return screen.findByRole('button', { name: 'Finish workout' });
}

const sheet = () => within(screen.getByTestId('max-reset-sheet'));
const next = () => screen.findByRole('header', { name: 'Workout 2 · Week 1' });

/** Presses the button named `text` in the last confirmation asked. */
function confirm(text: string) {
  const call = jest.mocked(Alert.alert).mock.calls.at(-1);
  const button = ((call?.[2] ?? []) as AlertButton[]).find((b) => b.text === text);
  if (!button) throw new Error(`No ${text} in the last confirmation`);
  act(() => button.onPress?.());
}

const MISSING: MissingTrainingMaxResponse = {
  lift: 'Squat',
  name: 'Squat',
  liftId: 'squat',
  lastLoggedDate: '2026-12-31',
  setCount: 3,
  estimate: { weight: 280, unit: 'lbs', from: { date: '2026-12-31', weight: 300, reps: 5 } },
  dismissed: false,
};

describe('the training-max reset at Finish workout (#3543)', () => {
  it('asks whether the max follows a heavier set, and Yes holds the sets and writes the max', async () => {
    fireEvent.press(await logLastSetAt('320'));
    expect(await screen.findByText('Reset training maxes?')).toBeTruthy();
    // The end mark went when Finish started, while the question is open.
    expect(api.ends).toEqual([{ workoutNum: 1, macrocycleId: 'mc-1' }]);
    expect(sheet().getByText(/^You changed these lifts today\./)).toBeTruthy();
    const yes = sheet().getByRole('button', { name: /^Squat: yes, set / });
    fireEvent.press(yes);
    expect(await next()).toBeTruthy();
    expect(api.edits.map((e) => e.body)).toEqual([{ holdsMax: true }, { holdsMax: true }, { holdsMax: true }]);
    expect(api.edits.map((e) => e.id).sort()).toEqual(['rec-1', 's1', 's2']);
    expect(api.maxWrites).toEqual([{ maxes: [expect.objectContaining({ lift: 'Squat', unit: 'lbs' })] }]);
    expect(screen.getByText('Workout 1 finished. Here’s your next one.')).toBeTruthy();
  });

  it('No, keep holds the sets and leaves the max', async () => {
    fireEvent.press(await logLastSetAt('320'));
    fireEvent.press(await screen.findByRole('button', { name: 'Squat: no, keep 300 lbs' }));
    expect(await next()).toBeTruthy();
    expect(api.edits).toHaveLength(3);
    expect(api.maxWrites).toEqual([]);
  });

  it('asks nothing for sets logged as planned', async () => {
    fireEvent.press(await logLastSetAt('300'));
    expect(await next()).toBeTruthy();
    expect(screen.queryByText('Reset training maxes?')).toBeNull();
    expect(api.edits).toEqual([]);
  });

  it('asks nothing in a deload week', async () => {
    api.specs = [row('Squat', 0, { amrap: true, weekType: 'deload' }), row('Deadlift', 2)];
    fireEvent.press(await logLastSetAt('320'));
    expect(await next()).toBeTruthy();
    expect(screen.queryByText('Reset training maxes?')).toBeNull();
    expect(api.edits).toEqual([]);
  });

  it('asks after End workout too, once the lifter confirms', async () => {
    api.squatSets = [done(1, 320)];
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'End workout' }));
    confirm('End workout');
    fireEvent.press(await screen.findByRole('button', { name: 'Not now' }));
    expect(await next()).toBeTruthy();
    // Not now answers nothing.
    expect(api.edits).toEqual([]);
  });

  it("asks about a complex with its own max, and Yes writes the complex's max", async () => {
    api.specs = [row('Squat', 0, { amrap: true }), row('complex:c1', 0, { order: 2, sets: 2, reps: 1, warmUpPct: '' }), row('Deadlift', 2)];
    api.complexes = [COMPLEX];
    api.extraLifts = [{ lift: 'complex:c1', sets: BEAR_ROUND as never, planned: false, complexSlot: 0 }];
    api.squatSets = [done(1)];
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'End workout' }));
    confirm('End workout');
    expect(await screen.findByText(/^You changed these lifts and complexes today\./)).toBeTruthy();
    fireEvent.press(sheet().getByRole('button', { name: /^Bear: yes, set / }));
    expect(await next()).toBeTruthy();
    expect(api.complexWrites).toEqual([{ id: 'c1', body: { trainingMax: expect.any(Number) } }]);
    // One set of the heaviest round marks the complex answered for.
    expect(api.edits).toEqual([{ id: 'x1', body: { holdsMax: true } }]);
  });

  it('asks about the complex of a workout of complexes alone, as the web does', async () => {
    // The web opens a workout with no sets as loggable, which is when it asks about a complex.
    api.specs = [row('complex:c1', 0, { sets: 2, reps: 1, warmUpPct: '' }), row('Deadlift', 2)];
    api.complexes = [COMPLEX];
    api.extraLifts = [{ lift: 'complex:c1', sets: BEAR_ROUND as never, planned: false, complexSlot: 0 }];
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'End workout' }));
    confirm('End workout');
    expect(await screen.findByText(/^You changed these lifts and complexes today\./)).toBeTruthy();
  });

  it('keeps the question and the workout on screen when the app comes back meanwhile', async () => {
    let onChange: ((state: AppStateStatus) => void) | undefined;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
      onChange = listener;
      return { remove: () => undefined } as ReturnType<typeof AppState.addEventListener>;
    });
    fireEvent.press(await logLastSetAt('320'));
    expect(await screen.findByText('Reset training maxes?')).toBeTruthy();
    // The end mark has landed, so a read now would show workout 2 under the question.
    await waitFor(() => expect(api.ended).toEqual([1]));
    act(() => onChange?.('background'));
    act(() => onChange?.('active'));
    await act(async () => undefined);
    expect(screen.getByRole('header', { name: 'Workout 1 · Week 1' })).toBeTruthy();
    fireEvent.press(sheet().getByRole('button', { name: /^Squat: yes, set / }));
    expect(await next()).toBeTruthy();
    expect(screen.getByText('Workout 1 finished. Here’s your next one.')).toBeTruthy();
  });

  it('reads the workout again when the end mark fails, so Finish again asks nothing answered', async () => {
    api.endAnswer = 'offline';
    fireEvent.press(await logLastSetAt('320'));
    // Yes holds the sets; the read after the failed end mark shows them held.
    api.squatSets = [done(1), done(2), done(3, 320)].map((s) => ({ ...s, holdsMax: true as const }));
    fireEvent.press(await screen.findByRole('button', { name: /^Squat: yes, set / }));
    expect(await screen.findByText('Couldn’t finish the workout. Check your connection and try again.')).toBeTruthy();
    api.endAnswer = 'ok';
    const edits = api.edits.length;
    fireEvent.press(await screen.findByRole('button', { name: 'Finish workout' }));
    expect(await next()).toBeTruthy();
    expect(api.edits).toHaveLength(edits);
  });

  it('holds Finish workout and End workout while a set is on its way', async () => {
    api.squatSets = [done(1)];
    let release = () => undefined as void;
    api.logGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await show();
    fireEvent.changeText(squatSet(2).getByLabelText('Squat set 2 weight (lbs)'), '300');
    fireEvent.press(squatSet(2).getByRole('button', { name: 'Log Squat set 2' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'End workout' })).toBeDisabled());
    act(() => release());
    await waitFor(() => expect(screen.getByRole('button', { name: 'End workout' })).toBeEnabled());
  });
});

describe('the missing-max question at Finish workout (#3543)', () => {
  it('offers a logged lift with no max a training max, and Set up saves it', async () => {
    api.missing = [MISSING];
    fireEvent.press(await logLastSetAt('300'));
    expect(await screen.findByText('New lifts need a training max')).toBeTruthy();
    expect(api.missingReads).toEqual([['Squat']]);
    // Still asking: the next workout waits.
    expect(screen.queryByRole('header', { name: 'Workout 2 · Week 1' })).toBeNull();
    fireEvent.press(within(screen.getByTestId('missing-max-sheet')).getByRole('button', { name: 'Set up Squat' }));
    expect(await next()).toBeTruthy();
    expect(api.maxWrites).toEqual([{ maxes: [{ lift: 'Squat', weight: 280, unit: 'lbs' }] }]);
  });

  it('Not now leaves without saving', async () => {
    api.missing = [MISSING];
    fireEvent.press(await logLastSetAt('300'));
    fireEvent.press(await screen.findByRole('button', { name: 'Not now' }));
    expect(await next()).toBeTruthy();
    expect(api.maxWrites).toEqual([]);
  });

  it('asks nothing about a lift answered "Don\'t ask again"', async () => {
    api.missing = [{ ...MISSING, dismissed: true }];
    fireEvent.press(await logLastSetAt('300'));
    expect(await next()).toBeTruthy();
    expect(screen.queryByText('New lifts need a training max')).toBeNull();
  });

  it('finishes when the read fails, and logs it', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    api.missing = 'fails';
    fireEvent.press(await logLastSetAt('300'));
    expect(await next()).toBeTruthy();
    expect(api.missingReads).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith('[workout] fetchMissingTrainingMaxes failed', { lifts: 1 }, expect.anything());
  });

  it('finishes without it when the read is slow', async () => {
    api.missing = 'hangs';
    const finish = await logLastSetAt('300');
    jest.useFakeTimers();
    fireEvent.press(finish);
    await waitFor(() => expect(api.missingReads).toHaveLength(1));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    act(() => jest.advanceTimersByTime(MISSING_MAX_READ_TIMEOUT_MS));
    jest.useRealTimers();
    expect(await next()).toBeTruthy();
    expect(screen.queryByText('New lifts need a training max')).toBeNull();
    expect(warn).toHaveBeenCalledWith('[workout] fetchMissingTrainingMaxes failed', { lifts: 1 }, expect.objectContaining({ message: 'Timed out after 5000 ms' }));
  });
});

describe('useFinishQuestions (#3543)', () => {
  it('sends one end mark for two presses before the button re-renders', () => {
    const endWorkout = jest.fn(() => new Promise<void>(() => {}));
    const client = { endWorkout } as unknown as ApiClient;
    const { result } = renderHook(() => useFinishQuestions(client));
    const start = {
      workout: { program: 'p', macrocycleNum: 1, workoutNum: 1 },
      resets: [],
      lifts: [],
      loggedSets: new Map(),
      after: () => undefined,
      answered: () => undefined,
    };
    act(() => {
      result.current.start(start);
      result.current.start(start);
    });
    expect(endWorkout).toHaveBeenCalledTimes(1);
  });
});
