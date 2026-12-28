import type { ApiClient } from '@lifting-logbook/api-client';
import type { TimerLiftPlan, TimerWorkoutKey } from '@lifting-logbook/core';
import { toTimerLiftPlans } from '@lifting-logbook/view-models/timer';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react-native';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import type { ComponentProps } from 'react';
import { Vibration } from 'react-native';

import { WorkoutTimerEntry, type LoggedSetRef, type SetLogState } from './components/timer/WorkoutTimerEntry';
import { WorkoutTimerSheet } from './components/timer/WorkoutTimerSheet';
import { loadTimerPlan, type TimerWorkoutRef } from './lib/timerPlan';
import { useWorkoutTimer } from './lib/useWorkoutTimer';
import { ThemeProvider } from './theme';

// The app's document folder, in memory: the timer keeps its run and settings there.
jest.mock('expo-file-system', () => {
  const mockFiles = new Map<string, string>();
  class MockFile {
    name: string;
    constructor(_dir: unknown, name: string) {
      this.name = name;
    }
    get exists() {
      return mockFiles.has(this.name);
    }
    async text() {
      return mockFiles.get(this.name) ?? '';
    }
    write(value: string) {
      mockFiles.set(this.name, value);
    }
    create() {
      mockFiles.set(this.name, '');
    }
    delete() {
      mockFiles.delete(this.name);
    }
  }
  return { File: MockFile, Paths: { document: 'document' }, files: mockFiles };
});
jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(() => Promise.resolve()),
  deactivateKeepAwake: jest.fn(() => Promise.resolve()),
}));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { files } = require('expo-file-system') as { files: Map<string, string> };

/** A client with no server copy of the settings, so the phone's stand. */
const client = {
  fetchTimerSettings: () => Promise.reject(new Error('offline')),
  putTimerSettings: jest.fn(() => Promise.resolve()),
} as unknown as ApiClient;

const WORKOUT: TimerWorkoutKey = { program: '5-3-1', macrocycleNum: 1, workoutNum: 1 };

const LIFTS: TimerLiftPlan[] = toTimerLiftPlans(
  [
    {
      lift: 'Bench Press',
      tm: 200,
      activationMovement: undefined,
      plannedSets: [
        { type: 'work', setLabel: 'Set 1', weight: 150, reps: 5 },
        { type: 'work', setLabel: 'Set 2', weight: 160, reps: 5 },
      ],
    },
  ],
  'lbs',
  [],
  null,
);

async function hydrated() {
  const hook = renderHook(() => useWorkoutTimer(client, LIFTS, WORKOUT));
  await waitFor(() => expect(hook.result.current.hydrated).toBe(true));
  return hook;
}

beforeEach(() => {
  files.clear();
  jest.mocked(activateKeepAwakeAsync).mockClear();
  jest.mocked(deactivateKeepAwake).mockClear();
  jest.mocked(Vibration.vibrate).mockClear?.();
});

// spec: requirement-286
describe('useWorkoutTimer (#3110)', () => {
  it('starts at the first phase and ends', async () => {
    const { result } = await hydrated();
    expect(result.current.running).toBe(false);

    act(() => result.current.next());
    expect(result.current.running).toBe(true);
    expect(result.current.phase).toBe(result.current.queue[0]);

    act(() => result.current.end());
    expect(result.current.running).toBe(false);
    expect(result.current.finished).toBe(false);
  });

  it('goes on to the rest when the set it is on is logged, and not for another set', async () => {
    const { result } = await hydrated();
    const set1 = result.current.setIndexOf(0, 'Set 1');
    const set2 = result.current.setIndexOf(0, 'Set 2');
    if (set1 === null || set2 === null) throw new Error('the plan has no Set 1 or Set 2');
    act(() => result.current.next());
    // Through the lead-in to Set 1 itself.
    for (let i = 0; i < 5 && result.current.phase?.kind !== 'set'; i += 1) act(() => result.current.skipStayPaused());
    expect(result.current.phase?.kind).toBe('set');

    act(() => result.current.finishSet(set2));
    expect(result.current.phase?.kind).toBe('set');

    act(() => result.current.finishSet(set1));
    expect(result.current.phase?.kind).toBe('rest');
  });

  it('keeps the screen on while a run is going, and lets it go when the run ends', async () => {
    const { result } = await hydrated();
    expect(activateKeepAwakeAsync).not.toHaveBeenCalled();

    act(() => result.current.next());
    expect(activateKeepAwakeAsync).toHaveBeenCalledWith('workout-timer');

    act(() => result.current.end());
    expect(deactivateKeepAwake).toHaveBeenCalledWith('workout-timer');
  });

  it('pauses and resumes', async () => {
    const { result } = await hydrated();
    act(() => result.current.next());
    act(() => result.current.togglePause());
    expect(result.current.paused).toBe(true);
    act(() => result.current.togglePause());
    expect(result.current.paused).toBe(false);
  });

  it('keeps a run on the phone, so the timer carries on after the app closes', async () => {
    const first = await hydrated();
    act(() => first.result.current.next());
    const on = first.result.current.phase;
    await waitFor(() => expect([...files.values()].some((v) => v.includes('"run"'))).toBe(true));
    first.unmount();

    const { result } = await hydrated();
    expect(result.current.running).toBe(true);
    expect(result.current.phase?.label).toBe(on?.label);
  });

  it('moves on when a phase runs out, and vibrates its countdown', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-27T10:00:00Z') });
    try {
      const { result } = await hydrated();
      act(() => result.current.next());
      const first = result.current.phase;
      if (!first) throw new Error('no first phase');
      await act(async () => {
        jest.advanceTimersByTime((first.dur + 1) * 1000);
      });
      expect(result.current.phase).not.toBe(first);
      expect(Vibration.vibrate).toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });
});

function Harness() {
  const timer = useWorkoutTimer(client, LIFTS, WORKOUT);
  return (
    <WorkoutTimerSheet visible timer={timer} plan="ready" onRetry={() => {}} onClose={() => {}} onOpenSettings={() => {}} />
  );
}

describe('WorkoutTimerSheet (#3110)', () => {
  it('starts from Ready, says the phase, and pauses', async () => {
    render(
      <ThemeProvider>
        <Harness />
      </ThemeProvider>,
    );
    await screen.findByText('Ready');
    expect(screen.getByText('Tap start to begin')).toBeTruthy();

    fireEvent.press(screen.getByRole('button', { name: 'Start' }));
    expect(screen.queryByText('Ready')).toBeNull();

    fireEvent.press(screen.getByRole('button', { name: 'Pause' }));
    expect(screen.getByRole('header', { name: /^Paused · / })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Resume' })).toBeTruthy();
  });

  it('says why the plan is missing, with a retry', () => {
    const onRetry = jest.fn();
    function Failed() {
      const timer = useWorkoutTimer(client, null, WORKOUT);
      return <WorkoutTimerSheet visible timer={timer} plan="error" onRetry={onRetry} onClose={() => {}} onOpenSettings={() => {}} />;
    }
    render(
      <ThemeProvider>
        <Failed />
      </ThemeProvider>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(/Couldn’t load the timer’s plan/);
    fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalled();
  });
});

describe('WorkoutTimerEntry (#3110)', () => {
  const REF: TimerWorkoutRef = { ...WORKOUT, unit: 'lbs', bodyWeight: null };
  const planClient = {
    ...client,
    fetchWorkout: jest.fn(() =>
      Promise.resolve({ week: 1, macrocycleNum: 1, lifts: [{ lift: 'Bench Press', planned: true, sets: [] }] }),
    ),
    fetchProgramSpec: jest.fn(() => Promise.resolve([])),
    fetchTrainingMaxes: jest.fn(() => Promise.resolve([{ lift: 'Bench Press', weight: 200, dateUpdated: '2026-12-01' }])),
    fetchCustomLifts: jest.fn(() => Promise.resolve([])),
    fetchFocusPlan: jest.fn(() => Promise.reject(new Error('offline'))),
    fetchUserSettings: jest.fn(() => Promise.resolve({})),
    fetchAllLiftMetadata: jest.fn(() => Promise.resolve([])),
  } as unknown as ApiClient;

  function show(loggedSets: LoggedSetRef[], log: Partial<Pick<ComponentProps<typeof WorkoutTimerEntry>, 'onLogSet' | 'logStateOf'>> = {}) {
    return (
      <ThemeProvider>
        <WorkoutTimerEntry client={planClient} workout={REF} webPath="/macrocycle/1/workout/1" loggedSets={loggedSets} {...log} />
      </ThemeProvider>
    );
  }

  it('reads the plan when opened, and goes on to the rest when the set it is on is logged', async () => {
    const view = render(show([]));
    fireEvent.press(screen.getByRole('button', { name: 'Open the timer' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Start' }));
    // Through the lead-in to the first set.
    for (let i = 0; i < 5 && !screen.queryByRole('header', { name: 'Working set' }); i += 1) {
      fireEvent.press(screen.getByRole('button', { name: /^Skip [a-z ]+$/ }));
    }
    expect(screen.getByRole('header', { name: 'Working set' })).toBeTruthy();

    view.rerender(show([{ lift: 'Bench Press', setNum: 1 }]));
    expect(screen.getByRole('header', { name: 'Rest' })).toBeTruthy();
  });

  it('logs the work set it is on, as the Workout tab would, and shows why a Log failed', async () => {
    const onLogSet = jest.fn();
    let state: SetLogState = { status: 'idle' };
    const view = render(show([], { onLogSet, logStateOf: () => state }));
    fireEvent.press(screen.getByRole('button', { name: 'Open the timer' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Start' }));
    // No Log before the set itself.
    expect(screen.queryByRole('button', { name: /^Log Set/ })).toBeNull();
    for (let i = 0; i < 5 && !screen.queryByRole('header', { name: 'Working set' }); i += 1) {
      fireEvent.press(screen.getByRole('button', { name: /^Skip [a-z ]+$/ }));
    }
    fireEvent.press(screen.getByRole('button', { name: 'Log Set 1' }));
    expect(onLogSet).toHaveBeenCalledWith({ lift: 'Bench Press', setNum: 1 });

    state = { status: 'failed', message: 'Couldn’t log this set. Check your connection and try again.' };
    view.rerender(show([], { onLogSet, logStateOf: () => state }));
    expect(screen.getByRole('alert')).toHaveTextContent(/Couldn’t log this set/);

    // Once logged, the timer moves on to the rest and offers no Log.
    view.rerender(show([{ lift: 'Bench Press', setNum: 1 }], { onLogSet, logStateOf: () => state }));
    expect(screen.getByRole('header', { name: 'Rest' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Log Set/ })).toBeNull();
  });

  it('starts at the first set not yet logged, for a lifter who opens the timer mid-workout', async () => {
    render(show([{ lift: 'Bench Press', setNum: 1 }]));
    fireEvent.press(screen.getByRole('button', { name: 'Open the timer' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Start' }));
    expect(screen.getByText(/^Get ready: Set 2/)).toBeTruthy();
  });

  it('plans the workout when the focus work can’t be read', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const plan = await loadTimerPlan(planClient, REF);
    expect(plan.lifts.map((l) => l.lift)).toEqual(['Bench Press']);
    expect(plan.positions).toEqual({ '0:Bench Press': 0 });
  });
});
