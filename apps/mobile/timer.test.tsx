import type { ApiClient } from '@lifting-logbook/api-client';
import { defaultTimerSettings, formatDuration, phaseSpeech, type TimerLiftPlan, type TimerWorkoutKey } from '@lifting-logbook/core';
import { toTimerLiftPlans } from '@lifting-logbook/view-models/timer';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react-native';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import * as Speech from 'expo-speech';
import type { ComponentProps } from 'react';
import { Vibration } from 'react-native';

import { TIMER_PLAN_STUCK, WorkoutTimerEntry, type LoggedSetRef, type SetLogState } from './components/timer/WorkoutTimerEntry';
import { WorkoutTimerSheet } from './components/timer/WorkoutTimerSheet';
import { loadTimerPlan, type TimerWorkoutRef } from './lib/timerPlan';
import { loadTimerVoices, resetTimerVoices } from './lib/timerSpeech';
import { syncTimerSettings, timerStorage } from './lib/timerStorage';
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
const { resetSpeech } = require('expo-speech') as typeof import('./__mocks__/expo-speech');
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

// spec: requirement-293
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

  it('starts another workout from nothing, not on the last one’s Done', async () => {
    const hook = renderHook(({ key }: { key: TimerWorkoutKey }) => useWorkoutTimer(client, LIFTS, key), { initialProps: { key: WORKOUT } });
    await waitFor(() => expect(hook.result.current.hydrated).toBe(true));
    act(() => hook.result.current.next());
    for (let i = 0; i < 20 && hook.result.current.running; i += 1) act(() => hook.result.current.skipStayPaused());
    expect(hook.result.current.finished).toBe(true);

    hook.rerender({ key: { ...WORKOUT, workoutNum: 2 } });
    expect(hook.result.current.finished).toBe(false);
    expect(hook.result.current.run).toBeNull();
  });

  it('uploads settings the phone is still saving when the server has none', async () => {
    const putTimerSettings = jest.fn(() => Promise.resolve());
    const server = { fetchTimerSettings: () => Promise.resolve({ settings: null }), putTimerSettings } as unknown as ApiClient;
    void timerStorage.saveSettings(defaultTimerSettings());
    await syncTimerSettings(server);
    expect(putTimerSettings).toHaveBeenCalled();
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

// spec: requirement-337
describe('the phase said aloud (#3396)', () => {
  beforeEach(() => {
    resetSpeech();
    resetTimerVoices();
  });

  /** The hook, once the phone's voices and the account's settings are read. */
  async function ready() {
    const hook = await hydrated();
    await waitFor(() => expect(hook.result.current.settingsReady).toBe(true));
    await act(async () => {
      await loadTimerVoices();
    });
    return hook;
  }

  it('says each phase as it starts, in the web’s words, in a male voice by default', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-27T10:00:00Z'), doNotFake: ['setImmediate', 'nextTick'] });
    try {
      const { result } = await ready();
      act(() => result.current.next());
      const first = result.current.queue[0];
      const second = result.current.queue[1];
      if (!first || !second) throw new Error('no first phases');
      expect(Speech.speak).toHaveBeenLastCalledWith(
        phaseSpeech(first, 'full'),
        expect.objectContaining({ voice: 'en-us-x-iom-local', volume: 1 }),
      );

      // The clock moving on says the next phase too.
      await act(async () => {
        jest.advanceTimersByTime((first.dur + 1) * 1000);
      });
      expect(Speech.speak).toHaveBeenLastCalledWith(phaseSpeech(second, 'full'), expect.anything());
    } finally {
      jest.useRealTimers();
    }
  });

  // Coming back after phases ran out settles them one per tick; saying each would be a run of
  // cut-off, out-of-date words, so it says nothing, as the web's hidden tab does.
  it('says nothing for phases that ended while the app was away', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-27T10:00:00Z'), doNotFake: ['setImmediate', 'nextTick'] });
    try {
      const { result } = await ready();
      act(() => result.current.next());
      const first = result.current.phase;
      if (!first) throw new Error('no first phase');
      jest.mocked(Speech.speak).mockClear();
      // The clock jumps past the first phases at once, as after the app slept.
      jest.setSystemTime(Date.now() + (first.dur + 120) * 1000);
      await act(async () => {
        jest.advanceTimersByTime(2000);
      });
      expect(result.current.phase).not.toBe(first);
      expect(Speech.speak).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('speaks in the voice chosen on the phone', async () => {
    const { result } = await ready();
    const settings = defaultTimerSettings();
    act(() => {
      result.current.updateSettings({
        ...settings,
        behavior: { ...settings.behavior, voice: { web: 'Microsoft Guy', phone: 'en-us-x-sfg-local' } },
      });
    });
    act(() => result.current.next());
    expect(Speech.speak).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining({ voice: 'en-us-x-sfg-local' }));
  });

  it('says nothing with the voice off, or with the alert mode on Vibrate', async () => {
    const { result } = await ready();
    const settings = defaultTimerSettings();
    act(() => {
      result.current.updateSettings({ ...settings, behavior: { ...settings.behavior, speak: false } });
    });
    act(() => result.current.next());
    act(() => result.current.end());
    act(() => {
      result.current.updateSettings({ ...settings, behavior: { ...settings.behavior, alert: 'Vibrate' } });
    });
    act(() => result.current.next());
    expect(Speech.speak).not.toHaveBeenCalled();
  });

  // TextToSpeech lists no voices until its engine has started: that empty answer isn't kept.
  it('reads the voices again when the phone first had none, then speaks in the male one', async () => {
    jest.mocked(Speech.getAvailableVoicesAsync).mockResolvedValueOnce([]);
    const { result } = await hydrated();
    await waitFor(() => expect(Speech.getAvailableVoicesAsync).toHaveBeenCalled());
    await act(async () => {
      await loadTimerVoices();
    });
    act(() => result.current.next());
    expect(Speech.speak).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining({ voice: 'en-us-x-iom-local' }));
  });

  it('stops speaking when the run ends', async () => {
    const { result } = await ready();
    act(() => result.current.next());
    jest.mocked(Speech.stop).mockClear();
    act(() => result.current.end());
    expect(Speech.stop).toHaveBeenCalled();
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

  it('names, before Start, the lift Start begins at', async () => {
    const lifts = toTimerLiftPlans(
      [
        { lift: 'Bench Press', tm: 200, activationMovement: undefined, plannedSets: [{ type: 'work', setLabel: 'Set 1', weight: 150, reps: 5 }] },
        { lift: 'Squat', tm: 300, activationMovement: undefined, plannedSets: [{ type: 'work', setLabel: 'Set 1', weight: 225, reps: 5 }] },
      ],
      'lbs',
      [],
      null,
    );
    function Later() {
      const timer = useWorkoutTimer(client, lifts, WORKOUT);
      return (
        <WorkoutTimerSheet
          visible
          timer={timer}
          plan="ready"
          startSet={timer.setIndexOf(1, 'Set 1')}
          onRetry={() => {}}
          onClose={() => {}}
          onOpenSettings={() => {}}
        />
      );
    }
    render(
      <ThemeProvider>
        <Later />
      </ThemeProvider>,
    );
    await screen.findByText('Ready');
    expect(screen.getByText('Squat')).toBeTruthy();
    expect(screen.queryByText('Bench Press')).toBeNull();
  });

  it('previews, before Start, the set Start begins at, not the lead-in Start skips', async () => {
    const lifts = toTimerLiftPlans(
      [
        { lift: 'Bench Press', tm: 200, activationMovement: undefined, plannedSets: [{ type: 'work', setLabel: 'Set 1', weight: 150, reps: 5 }] },
        { lift: 'Squat', tm: 300, activationMovement: 'Hip Airplane', plannedSets: [{ type: 'work', setLabel: 'Set 1', weight: 225, reps: 5 }] },
      ],
      'lbs',
      [],
      null,
    );
    let queue: readonly { kind: string; setIndex: number; dur: number }[] = [];
    let start: number | null = null;
    function Later() {
      const timer = useWorkoutTimer(client, lifts, WORKOUT);
      queue = timer.queue;
      start = timer.setIndexOf(1, 'Set 1');
      return (
        <WorkoutTimerSheet
          visible
          timer={timer}
          plan="ready"
          startSet={timer.setIndexOf(1, 'Set 1')}
          onRetry={() => {}}
          onClose={() => {}}
          onOpenSettings={() => {}}
        />
      );
    }
    render(
      <ThemeProvider>
        <Later />
      </ThemeProvider>,
    );
    await screen.findByText('Ready');
    // Squat's set has an activation and a lift change before it, which Start at that set skips:
    // the preview shows the time of the Prepare it begins with.
    const activation = queue.find((p) => p.setIndex === start && p.kind === 'activation');
    const prep = queue.find((p) => p.setIndex === start && p.kind === 'prep');
    if (!activation || !prep) throw new Error('the plan has no activation or Prepare for Squat');
    expect(screen.getByText(formatDuration(prep.dur))).toBeTruthy();
    expect(screen.queryByText(formatDuration(activation.dur))).toBeNull();
    // And it names the set, weight and reps Start begins at.
    expect(screen.getByText('Starts at Set 1 · 225 lbs × 5')).toBeTruthy();
    expect(screen.getByText('Tap start to begin')).toBeTruthy();
  });

  it('says so on Ready when every set is logged', async () => {
    const lifts = toTimerLiftPlans(
      [{ lift: 'Bench Press', tm: 200, activationMovement: undefined, plannedSets: [{ type: 'work', setLabel: 'Set 1', weight: 150, reps: 5 }] }],
      'lbs',
      [],
      null,
    );
    function Done() {
      const timer = useWorkoutTimer(client, lifts, WORKOUT);
      return <WorkoutTimerSheet visible timer={timer} plan="ready" allLogged onRetry={() => {}} onClose={() => {}} onOpenSettings={() => {}} />;
    }
    render(
      <ThemeProvider>
        <Done />
      </ThemeProvider>,
    );
    await screen.findByText('Ready');
    expect(screen.getByText('Every set is logged')).toBeTruthy();
    expect(screen.queryByText('Tap start to begin')).toBeNull();
    // Start still times the workout from the top.
    expect(screen.getByText('Starts at Set 1 · 150 lbs × 5')).toBeTruthy();
  });

  it('ends the Starts at line with the drill when the workout opens on an activation (#3567)', async () => {
    const lifts = toTimerLiftPlans(
      [{ lift: 'Squat', tm: 300, activationMovement: 'Hip Airplane', plannedSets: [{ type: 'work', setLabel: 'Set 1', weight: 225, reps: 5 }] }],
      'lbs',
      [],
      null,
    );
    let firstLabel = '';
    function Opens() {
      const timer = useWorkoutTimer(client, lifts, WORKOUT);
      firstLabel = timer.queue[0]?.set.setLabel ?? '';
      return <WorkoutTimerSheet visible timer={timer} plan="ready" onRetry={() => {}} onClose={() => {}} onOpenSettings={() => {}} />;
    }
    render(
      <ThemeProvider>
        <Opens />
      </ThemeProvider>,
    );
    await screen.findByText('Ready');
    expect(firstLabel).toBe('Hip Airplane');
    expect(screen.getByText('Starts at Hip Airplane')).toBeTruthy();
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

  type Extra = Partial<
    Pick<ComponentProps<typeof WorkoutTimerEntry>, 'onLogSet' | 'logStateOf' | 'entryOf' | 'canLog' | 'stagedOf' | 'client' | 'workout' | 'onRepsDue' | 'onRunEnded'>
  >;
  function show(loggedSets: LoggedSetRef[], log: Extra = {}) {
    return (
      <ThemeProvider>
        <WorkoutTimerEntry
          client={planClient}
          workout={REF}
          webPath="/macrocycle/1/workout/1"
          loggedSets={loggedSets}
          onLogSet={() => {}}
          logStateOf={() => ({ status: 'idle' })}
          entryOf={() => undefined}
          canLog={() => true}
          stagedOf={() => false}
          {...log}
        />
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
    const log = { onLogSet, logStateOf: () => state, entryOf: () => '6 × 150 lbs' };
    const view = render(show([], log));
    fireEvent.press(screen.getByRole('button', { name: 'Open the timer' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Start' }));
    // No Log before the set itself.
    expect(screen.queryByRole('button', { name: /^Log Set/ })).toBeNull();
    for (let i = 0; i < 5 && !screen.queryByRole('header', { name: 'Working set' }); i += 1) {
      fireEvent.press(screen.getByRole('button', { name: /^Skip [a-z ]+$/ }));
    }
    // The Log says what it records, the typed values rather than the plan, and what End set does.
    expect(screen.getByText('End set moves on without recording the set.')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Log Set 1: 6 × 150 lbs' }));
    expect(onLogSet).toHaveBeenCalledWith({ lift: 'Bench Press', setNum: 1 });

    state = { status: 'failed', message: 'Couldn’t log this set. Check your connection and try again.' };
    view.rerender(show([], log));
    expect(screen.getByRole('alert')).toHaveTextContent(/Couldn’t log this set/);

    // Once logged, the timer moves on to the rest and offers no Log.
    state = { status: 'idle' };
    view.rerender(show([{ lift: 'Bench Press', setNum: 1 }], log));
    expect(screen.getByRole('header', { name: 'Rest' })).toBeTruthy();
    // Said once it shows logged, so the lifter knows it was recorded.
    expect(screen.getByText('✓ Bench Press Set 1 logged: 6 × 150 lbs')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Log Set/ })).toBeNull();
  });

  it('still says the last set was logged on the Done screen the run ends on', async () => {
    const log = { onLogSet: jest.fn(), entryOf: () => '5 × 160 lbs' };
    const view = render(show([], log));
    fireEvent.press(screen.getByRole('button', { name: 'Open the timer' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Start' }));
    // On to the last set: its working set is the workout's last timed set.
    for (let i = 0; i < 40 && !(screen.queryByRole('header', { name: 'Working set' }) && screen.queryByText(/^Workout set (\d+) of \1$/)); i += 1) {
      fireEvent.press(screen.getByRole('button', { name: /^(Skip [a-z ]+|End set|Start next set)$/ }));
    }
    const last = screen.getByRole('button', { name: /^Log Set \d+: 5 × 160 lbs$/ });
    const setNum = Number(/Set (\d+)/.exec(String(last.props.accessibilityLabel ?? ''))?.[1] ?? 0);
    fireEvent.press(last);
    view.rerender(show([{ lift: 'Bench Press', setNum }], log));
    expect(screen.getByRole('header', { name: 'Done' })).toBeTruthy();
    expect(screen.getByText(`✓ Bench Press Set ${setNum} logged: 5 × 160 lbs`)).toBeTruthy();

    // The sets timed past without a Log are still to log, so Start again begins at the first.
    fireEvent.press(screen.getByRole('button', { name: 'Start again' }));
    expect(screen.getByText(/^Get ready: Set 1/)).toBeTruthy();
  });

  describe('a set’s reps falling due (#3409)', () => {
    // spec: requirement-331
    async function toWorkingSet() {
      fireEvent.press(screen.getByRole('button', { name: 'Open the timer' }));
      fireEvent.press(await screen.findByRole('button', { name: 'Start' }));
      for (let i = 0; i < 5 && !screen.queryByRole('header', { name: 'Working set' }); i += 1) {
        fireEvent.press(screen.getByRole('button', { name: /^Skip [a-z ]+$/ }));
      }
      expect(screen.getByRole('header', { name: 'Working set' })).toBeTruthy();
    }

    it('waits behind the open sheet after End set, and says so once it closes', async () => {
      const onRepsDue = jest.fn();
      render(show([], { onRepsDue }));
      await toWorkingSet();
      fireEvent.press(screen.getByRole('button', { name: 'End set' }));
      expect(screen.getByRole('header', { name: 'Rest' })).toBeTruthy();
      expect(onRepsDue).not.toHaveBeenCalled();
      fireEvent.press(screen.getByRole('button', { name: 'Back to workout' }));
      expect(onRepsDue).toHaveBeenCalledTimes(1);
      expect(onRepsDue).toHaveBeenCalledWith({ lift: 'Bench Press', setNum: 1 });
    });

    it('drops the reps when the timer goes back to the set before the sheet closes', async () => {
      const onRepsDue = jest.fn();
      render(show([], { onRepsDue }));
      await toWorkingSet();
      fireEvent.press(screen.getByRole('button', { name: 'End set' }));
      fireEvent.press(screen.getByRole('button', { name: 'Previous' }));
      expect(screen.getByRole('header', { name: 'Working set' })).toBeTruthy();
      fireEvent.press(screen.getByRole('button', { name: 'Back to workout' }));
      expect(onRepsDue).not.toHaveBeenCalled();
    });

    it('says so at once when the timer moves off the set with the sheet closed', async () => {
      const onRepsDue = jest.fn();
      const view = render(show([], { onRepsDue }));
      await toWorkingSet();
      fireEvent.press(screen.getByRole('button', { name: 'Back to workout' }));
      expect(onRepsDue).not.toHaveBeenCalled();
      // The tab's Log moves the timer on; that set's row is logged, so it has no field to focus.
      view.rerender(show([{ lift: 'Bench Press', setNum: 1 }], { onRepsDue }));
      expect(onRepsDue).toHaveBeenCalledWith({ lift: 'Bench Press', setNum: 1 });
    });
  });

  describe('the run’s end, for the finish question (#3416)', () => {
    // spec: requirement-333
    async function start() {
      fireEvent.press(screen.getByRole('button', { name: 'Open the timer' }));
      fireEvent.press(await screen.findByRole('button', { name: 'Start' }));
    }

    it('says End timer ended it once the sheet closes, not behind it', async () => {
      const onRunEnded = jest.fn();
      render(show([], { onRunEnded }));
      await start();
      onRunEnded.mockClear();
      fireEvent.press(screen.getByRole('button', { name: 'End timer' }));
      expect(onRunEnded).not.toHaveBeenCalled();
      fireEvent.press(screen.getByRole('button', { name: 'Back to workout' }));
      expect(onRunEnded).toHaveBeenCalledTimes(1);
      expect(onRunEnded).toHaveBeenCalledWith('ended');
    });

    it('says the run ran out once it passes its last phase', async () => {
      const onRunEnded = jest.fn();
      render(show([], { onRunEnded }));
      await start();
      for (let i = 0; i < 60 && !screen.queryByRole('header', { name: 'Done' }); i += 1) {
        fireEvent.press(screen.getByRole('button', { name: /^(Skip [a-z ]+|End set|Start next set)$/ }));
      }
      expect(screen.getByRole('header', { name: 'Done' })).toBeTruthy();
      fireEvent.press(screen.getByRole('button', { name: 'Back to workout' }));
      expect(onRunEnded).toHaveBeenLastCalledWith('ran-out');
      expect(onRunEnded.mock.calls.filter(([how]) => how !== null)).toEqual([['ran-out']]);
    });

    it('drops an end held behind the sheet when a new run starts, and says a new run began', async () => {
      const onRunEnded = jest.fn();
      render(show([], { onRunEnded }));
      await start();
      expect(onRunEnded).toHaveBeenLastCalledWith(null);
      fireEvent.press(screen.getByRole('button', { name: 'End timer' }));
      fireEvent.press(screen.getByRole('button', { name: 'Start' }));
      fireEvent.press(screen.getByRole('button', { name: 'Back to workout' }));
      expect(onRunEnded).not.toHaveBeenCalledWith('ended');
    });
  });

  it('starts at the first set not yet logged, for a lifter who opens the timer mid-workout', async () => {
    render(show([{ lift: 'Bench Press', setNum: 1 }]));
    fireEvent.press(screen.getByRole('button', { name: 'Open the timer' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Start' }));
    expect(screen.getByText(/^Get ready: Set 2/)).toBeTruthy();
  });

  it('says every set is logged, and Start times the workout from the top', async () => {
    const plan = await loadTimerPlan(planClient, REF);
    const logged = plan.lifts.flatMap((l) =>
      l.sets.filter((s) => s.type === 'work').map((s) => ({ lift: l.lift, setNum: Number(s.setLabel.replace(/^Set /, '')) })),
    );
    render(show(logged));
    fireEvent.press(screen.getByRole('button', { name: 'Open the timer' }));
    expect(await screen.findByText('Every set is logged')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Start' }));
    expect(screen.getByText('Before workout set 1 of 3')).toBeTruthy();
  });

  it('offers no Log for a set the Workout tab sends to the web', async () => {
    render(show([], { onLogSet: jest.fn(), entryOf: () => '5 × 150 lbs', canLog: () => false }));
    fireEvent.press(screen.getByRole('button', { name: 'Open the timer' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Start' }));
    for (let i = 0; i < 5 && !screen.queryByRole('header', { name: 'Working set' }); i += 1) {
      fireEvent.press(screen.getByRole('button', { name: /^Skip [a-z ]+$/ }));
    }
    expect(screen.getByRole('header', { name: 'Working set' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Log Set/ })).toBeNull();
  });

  it('leaves a set with drop or rest-pause stages to its row on the Workout tab', async () => {
    render(show([], { onLogSet: jest.fn(), entryOf: () => '5 × 150 lbs', stagedOf: () => true }));
    fireEvent.press(screen.getByRole('button', { name: 'Open the timer' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Start' }));
    for (let i = 0; i < 5 && !screen.queryByRole('header', { name: 'Working set' }); i += 1) {
      fireEvent.press(screen.getByRole('button', { name: /^Skip [a-z ]+$/ }));
    }
    expect(screen.queryByRole('button', { name: /^Log Set/ })).toBeNull();
    expect(screen.getByText('Log this set and its stages on the Workout tab.')).toBeTruthy();
  });

  it('names, on Ready, what the set Start begins at sends, as the tab’s fields show it', async () => {
    render(show([{ lift: 'Bench Press', setNum: 1 }], { entryOf: () => '6 × 150 lbs' }));
    fireEvent.press(screen.getByRole('button', { name: 'Open the timer' }));
    expect(await screen.findByText('Starts at Set 2 · 6 × 150 lbs')).toBeTruthy();
  });

  it('starts past a lift the Workout tab can’t log, at the first set it can', async () => {
    const twoLifts = {
      ...planClient,
      fetchWorkout: jest.fn(() =>
        Promise.resolve({
          week: 1,
          macrocycleNum: 1,
          lifts: [
            { lift: 'Bench Press', planned: true, sets: [] },
            { lift: 'Squat', planned: true, sets: [] },
          ],
        }),
      ),
      fetchTrainingMaxes: jest.fn(() =>
        Promise.resolve([
          { lift: 'Bench Press', weight: 200, dateUpdated: '2026-12-01' },
          { lift: 'Squat', weight: 300, dateUpdated: '2026-12-01' },
        ]),
      ),
    } as unknown as ApiClient;
    render(show([{ lift: 'Squat', setNum: 1 }], { client: twoLifts, canLog: (set) => set.lift === 'Squat' }));
    fireEvent.press(screen.getByRole('button', { name: 'Open the timer' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Start' }));
    expect(screen.getByText(/^Get ready: Set 2/)).toBeTruthy();
    expect(screen.getByText('Squat')).toBeTruthy();
  });

  describe('around lifts the Workout tab sends to the web', () => {
    const threeLifts = {
      ...planClient,
      fetchWorkout: jest.fn(() =>
        Promise.resolve({
          week: 1,
          macrocycleNum: 1,
          lifts: [
            { lift: 'Bench Press', planned: true, sets: [] },
            { lift: 'Squat', planned: true, sets: [] },
            { lift: 'Deadlift', planned: true, sets: [] },
          ],
        }),
      ),
      fetchTrainingMaxes: jest.fn(() =>
        Promise.resolve([
          { lift: 'Bench Press', weight: 200, dateUpdated: '2026-12-01' },
          { lift: 'Squat', weight: 300, dateUpdated: '2026-12-01' },
          { lift: 'Deadlift', weight: 350, dateUpdated: '2026-12-01' },
        ]),
      ),
    } as unknown as ApiClient;
    // Every work set of these lifts, logged on the tab; how many that is comes from the plan.
    async function allSetsOf(...names: string[]): Promise<LoggedSetRef[]> {
      const plan = await loadTimerPlan(threeLifts, REF);
      return plan.lifts
        .filter((l) => names.includes(l.lift))
        .flatMap((l) => l.sets.filter((s) => s.type === 'work').map((s) => ({ lift: l.lift, setNum: Number(s.setLabel.replace(/^Set /, '')) })));
    }

    it('starts at a web lift after the last lift logged, not at the top', async () => {
      const logged = await allSetsOf('Bench Press', 'Squat');
      render(show(logged, { client: threeLifts, canLog: (set) => set.lift !== 'Deadlift' }));
      fireEvent.press(screen.getByRole('button', { name: 'Open the timer' }));
      await screen.findByRole('button', { name: 'Start' });
      expect(screen.getByText('Deadlift')).toBeTruthy();
      expect(screen.queryByText('Bench Press')).toBeNull();
    });

    it('starts at the web lift, not the untouched lift after it', async () => {
      const logged = await allSetsOf('Bench Press');
      render(show(logged, { client: threeLifts, canLog: (set) => set.lift !== 'Squat' }));
      fireEvent.press(screen.getByRole('button', { name: 'Open the timer' }));
      await screen.findByRole('button', { name: 'Start' });
      expect(screen.getByText('Squat')).toBeTruthy();
      expect(screen.queryByText('Deadlift')).toBeNull();
    });

    it('doesn’t say every set is logged while a web lift may still be open', async () => {
      const logged = await allSetsOf('Squat', 'Deadlift');
      render(show(logged, { client: threeLifts, canLog: (set) => set.lift !== 'Bench Press' }));
      fireEvent.press(screen.getByRole('button', { name: 'Open the timer' }));
      expect(await screen.findByText('Tap start to begin')).toBeTruthy();
      expect(screen.queryByText('Every set is logged')).toBeNull();
    });
  });

  it('reads a running timer’s plan again when it couldn’t, and says so meanwhile', async () => {
    const first = render(show([]));
    fireEvent.press(screen.getByRole('button', { name: 'Open the timer' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Start' }));
    first.unmount();

    // The app opened again offline: the stored run's plan can't be read.
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchWorkout = jest.fn((): Promise<unknown> => Promise.reject(new Error('offline')));
    const offline = { ...planClient, fetchWorkout } as unknown as ApiClient;
    jest.useFakeTimers();
    try {
      render(show([], { client: offline }));
      expect(await screen.findByText(TIMER_PLAN_STUCK)).toBeTruthy();

      // Back online: the next try reads it, and the tab shows the run again.
      fetchWorkout.mockImplementation(() =>
        Promise.resolve({ week: 1, macrocycleNum: 1, lifts: [{ lift: 'Bench Press', planned: true, sets: [] }] }),
      );
      await act(async () => {
        jest.advanceTimersByTime(30_000);
      });
      await waitFor(() => expect(screen.queryByText(TIMER_PLAN_STUCK) === null).toBe(true));
      expect(fetchWorkout.mock.calls.length).toBeGreaterThan(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('moves on for a set logged while the plan is read again', async () => {
    let release: () => void = () => {};
    const fetchWorkout = jest.fn(() => Promise.resolve({ week: 1, macrocycleNum: 1, lifts: [{ lift: 'Bench Press', planned: true, sets: [] }] }));
    const slow = { ...planClient, fetchWorkout } as unknown as ApiClient;
    const view = render(show([], { client: slow }));
    fireEvent.press(screen.getByRole('button', { name: 'Open the timer' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Start' }));
    for (let i = 0; i < 5 && !screen.queryByRole('header', { name: 'Working set' }); i += 1) {
      fireEvent.press(screen.getByRole('button', { name: /^Skip [a-z ]+$/ }));
    }
    // A weigh-in recorded: the plan is read again, and this read waits.
    fetchWorkout.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ week: 1, macrocycleNum: 1, lifts: [{ lift: 'Bench Press', planned: true, sets: [] }] });
        }),
    );
    view.rerender(show([], { client: slow, workout: { ...REF, bodyWeight: 180 } }));
    view.rerender(show([{ lift: 'Bench Press', setNum: 1 }], { client: slow, workout: { ...REF, bodyWeight: 180 } }));
    await act(async () => release());
    expect(await screen.findByRole('header', { name: 'Rest' })).toBeTruthy();
  });

  it('plans the workout when the complexes can’t be read, and says so', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const withComplex = {
      ...planClient,
      fetchWorkout: jest.fn(() =>
        Promise.resolve({ week: 1, macrocycleNum: 1, lifts: [{ lift: 'Bench Press', planned: true, sets: [] }, { lift: 'complex:c1', planned: true, sets: [] }] }),
      ),
      fetchBarbellComplexes: jest.fn(() => Promise.reject(new Error('offline'))),
    } as unknown as ApiClient;
    const plan = await loadTimerPlan(withComplex, REF);
    expect(plan.lifts.map((l) => l.lift)).toContain('Bench Press');
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^\[timer\] complexes read failed/), expect.any(Error));
  });

  it('plans the workout when the focus work can’t be read', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const plan = await loadTimerPlan(planClient, REF);
    expect(plan.lifts.map((l) => l.lift)).toEqual(['Bench Press']);
    expect(plan.positions).toEqual({ '0:Bench Press': 0 });
  });
});
