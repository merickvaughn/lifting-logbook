import type { ApiClient } from '@lifting-logbook/api-client';
import type { TimerLiftPlan, TimerWorkoutKey } from '@lifting-logbook/core';
import { toTimerLiftPlans } from '@lifting-logbook/view-models/timer';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react-native';
import type React from 'react';
import { AppState, PermissionsAndroid, Platform, Vibration } from 'react-native';

import { TIMER_SOUND_RECIPES, cueSeconds } from '@lifting-logbook/view-models/timer';
import * as Speech from 'expo-speech';

import {
  KEEP_BEEP_LABEL,
  MUSIC_HINT,
  MUSIC_LABEL,
  NOTIFICATION_LABEL,
  OPEN_ANDROID_SETTINGS,
  SOUNDS_ON_THE_WEB_BUTTON,
  TimerSettingsView,
} from './components/timer/TimerSettingsView';
import { WorkoutTimer } from './modules/workout-timer';
import { cancelSpeech, resetTimerVoices } from './lib/timerSpeech';
import { useTimerNotification } from './lib/useTimerNotification';
import { useWorkoutTimer } from './lib/useWorkoutTimer';
import { ThemeProvider } from './theme';

// The app's document folder, in memory: the timer keeps its run, settings and asked mark there.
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
// The native module, as the Android build has it: what it was last told, and its two events.
jest.mock('./modules/workout-timer', () => {
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  return {
    WorkoutTimer: {
      show: jest.fn(),
      stop: jest.fn(),
      alert: jest.fn(),
      play: jest.fn(),
      notificationsEnabled: jest.fn(() => true),
      addListener: jest.fn((name: string, listener: (event: unknown) => void) => {
        if (!listeners.has(name)) listeners.set(name, new Set());
        listeners.get(name)?.add(listener);
        return { remove: () => listeners.get(name)?.delete(listener) };
      }),
      emit: (name: string, event?: unknown) => listeners.get(name)?.forEach((listener) => listener(event)),
    },
  };
});
// eslint-disable-next-line @typescript-eslint/no-require-imports -- the mock's own handle, typed
const { files } = require('expo-file-system') as { files: Map<string, string> };

const native = WorkoutTimer as unknown as {
  show: jest.Mock;
  stop: jest.Mock;
  alert: jest.Mock;
  play: jest.Mock;
  notificationsEnabled: jest.Mock;
  emit: (name: string, event?: unknown) => void;
};

/** What the notification was last told to show. */
function shown(): { title: string; body: string; endsAt: number | null; actions: { id: string; label: string }[] } {
  const calls = native.show.mock.calls;
  if (calls.length === 0) throw new Error('nothing shown');
  return calls[calls.length - 1][0];
}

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
  await waitFor(() => expect(hook.result.current.settingsReady).toBe(true));
  // Android's answer, read once on mount.
  await act(async () => {});
  return hook;
}

/** Renders, then lets Android's answer, read on mount, settle. */
async function renderSettled(element: React.ReactElement) {
  render(element);
  await act(async () => {});
}

/** Runs the timer on to the first rest, by its Skip. */
function toRest(result: { current: ReturnType<typeof useWorkoutTimer> }) {
  act(() => result.current.next());
  for (let i = 0; i < 10 && result.current.phase?.kind !== 'rest'; i += 1) act(() => result.current.skipStayPaused());
  expect(result.current.phase?.kind).toBe('rest');
}

/** The app's state as the hook reads it; React Native's mock has none of its own. */
function setAppState(state: string) {
  (AppState as unknown as { currentState: string }).currentState = state;
}

beforeEach(() => {
  files.clear();
  native.show.mockClear();
  native.stop.mockClear();
  native.alert.mockClear();
  // A reset, not a clear: a test that makes the phone refuse sounds can't leak that into the next.
  native.play.mockReset();
  native.notificationsEnabled.mockReset().mockReturnValue(true);
  setAppState('active');
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.spyOn(Platform, 'Version', 'get').mockReturnValue(34);
  jest.spyOn(PermissionsAndroid, 'check').mockResolvedValue(true);
  jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue('granted');
  jest.mocked(Vibration.vibrate).mockClear?.();
});

afterEach(() => {
  jest.restoreAllMocks();
  // A phase still waiting for its end sound mustn't speak during the next test.
  cancelSpeech();
});

// spec: requirement-350
describe('the timer’s Android notification (#3082)', () => {
  it('shows the phase while a run is going, with a live countdown, and goes when the run ends', async () => {
    const { result } = await hydrated();
    expect(native.show).not.toHaveBeenCalled();

    act(() => result.current.next());
    const phase = result.current.phase;
    if (!phase) throw new Error('no phase');
    expect(shown().title).toContain(phase.label);
    expect(shown().endsAt).toEqual(expect.any(Number));
    expect(shown().actions.map((action) => action.id).slice(0, 2)).toEqual(['pause', 'skip']);

    act(() => result.current.end());
    expect(native.stop).toHaveBeenCalledTimes(1);
  });

  it('offers +30s on a rest, and Resume with no countdown while paused', async () => {
    const { result } = await hydrated();
    toRest(result);
    expect(shown().actions.map((action) => action.label)).toEqual(['Pause', 'Skip', '+30s']);

    act(() => result.current.togglePause());
    expect(shown().endsAt).toBeNull();
    expect(shown().title).toMatch(/^Paused/);
    expect(shown().actions[0]).toEqual({ id: 'resume', label: 'Resume' });
  });

  it('applies its buttons to the run: Pause, Resume, Skip and +30s', async () => {
    const { result } = await hydrated();
    toRest(result);
    const rest = result.current.phase;

    act(() => native.emit('onButton', { button: 'add30', at: Date.now() }));
    expect(result.current.run?.bonus).toBe(30);

    act(() => native.emit('onButton', { button: 'pause', at: Date.now() }));
    expect(result.current.paused).toBe(true);
    // A Pause tapped on a notification that was out of date does nothing.
    act(() => native.emit('onButton', { button: 'pause', at: Date.now() }));
    expect(result.current.paused).toBe(true);
    act(() => native.emit('onButton', { button: 'resume', at: Date.now() }));
    expect(result.current.paused).toBe(false);

    act(() => native.emit('onButton', { button: 'skip', at: Date.now() }));
    expect(result.current.phase).not.toBe(rest);
    // A button it doesn't know does nothing.
    const run = result.current.run;
    act(() => native.emit('onButton', { button: 'explode', at: Date.now() }));
    expect(result.current.run).toBe(run);
  });

  it('ignores a +30s tapped on a notification not yet redrawn after the run moved onto a set', async () => {
    const { result } = await hydrated();
    act(() => result.current.next());
    for (let i = 0; i < 10 && result.current.phase?.kind !== 'set'; i += 1) act(() => result.current.skipStayPaused());
    expect(result.current.phase?.kind).toBe('set');
    const run = result.current.run;
    act(() => native.emit('onButton', { button: 'add30', at: Date.now() }));
    expect(result.current.run?.bonus ?? 0).toBe(run?.bonus ?? 0);
  });

  it('shows the run as it is after a button, not as it was before the tap', async () => {
    const { result } = await hydrated();
    toRest(result);
    act(() => native.emit('onButton', { button: 'pause', at: Date.now() }));
    expect(shown().title).toMatch(/^Paused/);
    // Every show after the tap is the paused one: none went out for the run before it.
    const last = native.show.mock.calls.slice(-1)[0][0];
    expect(last.actions[0]).toEqual({ id: 'resume', label: 'Resume' });
  });

  it('moves the run on and vibrates from its heartbeat in the background, not in front', async () => {
    const start = Date.parse('2026-12-31T10:00:00Z');
    let now = start;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    const { result } = await hydrated();
    act(() => result.current.next());
    const first = result.current.phase;
    if (!first) throw new Error('no first phase');

    // Past the phase's end, but in front: the screen's own tick moves it on, not the heartbeat.
    now = start + (first.dur + 1) * 1000;
    act(() => native.emit('onHeartbeat'));
    expect(result.current.phase).toBe(first);

    setAppState('background');
    act(() => native.emit('onHeartbeat'));
    expect(result.current.phase).not.toBe(first);
    expect(Vibration.vibrate).toHaveBeenCalled();
    expect(shown().title).toContain(result.current.phase?.label);
  });

  describe('the heads-up when a phase ends in the background (#3391)', () => {
    // spec: requirement-336
    /** Started, with the clock held at `now()`; the first phase and the time it ends. */
    async function running() {
      const start = Date.parse('2026-12-31T10:00:00Z');
      const clock = { now: start };
      jest.spyOn(Date, 'now').mockImplementation(() => clock.now);
      const hook = await hydrated();
      act(() => hook.result.current.next());
      const first = hook.result.current.phase;
      if (!first) throw new Error('no first phase');
      return { ...hook, clock, first, endsAt: start + first.dur * 1000 };
    }

    it('names the phase that ended and the one that starts, at its own end', async () => {
      const { result, clock, first, endsAt } = await running();
      setAppState('background');
      clock.now = endsAt + 500;
      act(() => native.emit('onHeartbeat'));
      const started = result.current.phase;
      expect(started).not.toBe(first);
      expect(native.alert).toHaveBeenCalledTimes(1);
      expect(native.alert).toHaveBeenCalledWith(`${first.label} ended`, expect.stringMatching(new RegExp(`^Now: ${started?.label} · `)));
      // The next heartbeat, mid-phase, says nothing more.
      clock.now += 1000;
      act(() => native.emit('onHeartbeat'));
      expect(native.alert).toHaveBeenCalledTimes(1);
    });

    it('says nothing with the app in front, where the screen shows it', async () => {
      const { result, clock, first, endsAt } = await running();
      clock.now = endsAt + 500;
      // The screen's own tick, every 200 ms, moves the run on in front.
      await act(() => new Promise((resolve) => setTimeout(resolve, 450)));
      expect(result.current.phase).not.toBe(first);
      expect(native.alert).not.toHaveBeenCalled();
    });

    it('says nothing for a Skip tapped on the notification', async () => {
      const { result, first } = await running();
      setAppState('background');
      act(() => native.emit('onButton', { button: 'skip', at: Date.now() }));
      expect(result.current.phase).not.toBe(first);
      expect(native.alert).not.toHaveBeenCalled();
    });

    it('says nothing for a phase caught up on long after its end', async () => {
      const { clock, first, endsAt } = await running();
      setAppState('background');
      clock.now = endsAt + 60_000 + first.dur * 1000;
      act(() => native.emit('onHeartbeat'));
      expect(native.alert).not.toHaveBeenCalled();
    });

    it('says nothing with the Notification setting off', async () => {
      const { result, clock, endsAt } = await running();
      act(() => {
        result.current.updateSettings({ ...result.current.settings, behavior: { ...result.current.settings.behavior, notify: false } });
      });
      setAppState('background');
      clock.now = endsAt + 500;
      act(() => native.emit('onHeartbeat'));
      expect(native.alert).not.toHaveBeenCalled();
    });
  });

  it('shows nothing with the Notification setting off', async () => {
    const { result } = await hydrated();
    act(() => {
      result.current.updateSettings({ ...result.current.settings, behavior: { ...result.current.settings.behavior, notify: false } });
    });
    act(() => result.current.next());
    expect(native.show).not.toHaveBeenCalled();
  });

  it('asks Android’s permission at the first Start only, and a refusal leaves the timer working', async () => {
    jest.mocked(PermissionsAndroid.check).mockResolvedValue(false);
    jest.mocked(PermissionsAndroid.request).mockResolvedValue('denied');
    const { result } = await hydrated();
    expect(PermissionsAndroid.request).not.toHaveBeenCalled();

    act(() => result.current.next());
    expect(PermissionsAndroid.request).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(result.current.notification.permission).toBe('denied'));
    expect(result.current.running).toBe(true);
    // The service still runs, for the heartbeat; Android only hides its notification.
    expect(native.show).toHaveBeenCalled();

    act(() => result.current.end());
    act(() => result.current.next());
    expect(PermissionsAndroid.request).toHaveBeenCalledTimes(1);
  });

  it('reads as blocked when Android’s settings turn the app’s notifications off, though allowed', async () => {
    native.notificationsEnabled.mockReturnValue(false);
    const { result } = await hydrated();
    await waitFor(() => expect(result.current.notification.permission).toBe('denied'));
  });

  it('keeps the service going while a live run is between phases for a render (its queue rebuilt)', async () => {
    const { result } = await hydrated();
    toRest(result);
    const { run, phase } = result.current;
    const props = { enabled: true, run, phase, apply: () => {}, onHeartbeat: () => {} };
    const hook = renderHook((p: typeof props) => useTimerNotification(p), { initialProps: props });
    await act(async () => {});
    hook.rerender({ ...props, phase: null });
    expect(native.stop).not.toHaveBeenCalled();
    hook.rerender({ ...props, run: null, phase: null });
    expect(native.stop).toHaveBeenCalledTimes(1);
  });

  it('stops the notification when the timer’s screen goes', async () => {
    const hook = await hydrated();
    act(() => hook.result.current.next());
    hook.unmount();
    expect(native.stop).toHaveBeenCalledTimes(1);
  });
});

describe('the Notification setting on the phone (#3082)', () => {
  function Settings({ permission }: { permission: 'granted' | 'denied' | 'default' | 'unsupported' }) {
    const timer = useWorkoutTimer(client, LIFTS, WORKOUT);
    return (
      <ThemeProvider>
        <TimerSettingsView
          settings={timer.settings}
          effectiveLifts={timer.effectiveLifts}
          updateSettings={timer.updateSettings}
          settingsReady={timer.settingsReady}
          notificationPermission={permission}
          askNotificationPermission={timer.notification.askPermission}
          onBack={() => {}}
          onOpenWebSettings={() => {}}
        />
      </ThemeProvider>
    );
  }

  it('turns the notification off and on, asking Android when turned on', async () => {
    jest.mocked(PermissionsAndroid.check).mockResolvedValue(false);
    await renderSettled(<Settings permission="default" />);
    const toggle = await screen.findByRole('switch', { name: NOTIFICATION_LABEL });
    expect(toggle).toBeChecked();

    fireEvent.press(toggle);
    expect(screen.getByRole('switch', { name: NOTIFICATION_LABEL })).not.toBeChecked();
    expect(PermissionsAndroid.request).not.toHaveBeenCalled();

    fireEvent.press(screen.getByRole('switch', { name: NOTIFICATION_LABEL }));
    expect(screen.getByRole('switch', { name: NOTIFICATION_LABEL })).toBeChecked();
    expect(PermissionsAndroid.request).toHaveBeenCalledTimes(1);
  });

  it('says when Android blocks it, with a way to its settings', async () => {
    await renderSettled(<Settings permission="denied" />);
    expect(await screen.findByRole('switch', { name: NOTIFICATION_LABEL })).toHaveProp('accessibilityHint', expect.stringMatching(/^Blocked/));
    expect(screen.getByRole('button', { name: OPEN_ANDROID_SETTINGS })).toBeTruthy();
  });

  it('has no Notification row where the phone can’t show one', async () => {
    await renderSettled(<Settings permission="unsupported" />);
    await screen.findByText('Alerts and behavior');
    expect(screen.queryByRole('switch', { name: NOTIFICATION_LABEL })).toBeNull();
  });
});

/** The cues played, by their tones, as the recipes name them. */
function played(): string[] {
  const names = Object.entries(TIMER_SOUND_RECIPES);
  return native.play.mock.calls.map(([tones]) => names.find(([, recipe]) => recipe === tones)?.[0] ?? 'unknown');
}

// spec: requirement-361
describe('the timer’s sounds on Android (#3082)', () => {
  it('plays the start chime on Start, then a phase’s end sound from the heartbeat in the background', async () => {
    const start = Date.parse('2026-12-31T10:00:00Z');
    let now = start;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    const { result } = await hydrated();
    act(() => result.current.next());
    expect(played()).toEqual(['start']);
    const first = result.current.phase;
    if (!first) throw new Error('no first phase');
    const { volume, audioSession, sounds } = result.current.settings.behavior;
    expect(native.play).toHaveBeenLastCalledWith(TIMER_SOUND_RECIPES.start, volume / 100, audioSession);

    // Just past the phase's end, with the app in the background and its screen tick asleep.
    setAppState('background');
    now = start + first.dur * 1000 + 200;
    native.play.mockClear();
    act(() => native.emit('onHeartbeat'));
    expect(played()).toEqual([sounds[first.kind].end]);
    expect(result.current.phase).not.toBe(first);
  });

  it('ticks through a phase’s countdown, one sound a second', async () => {
    const start = Date.parse('2026-12-31T10:00:00Z');
    let now = start;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    const { result } = await hydrated();
    act(() => result.current.next());
    const first = result.current.phase;
    if (!first) throw new Error('no first phase');
    const { countdown, tick } = result.current.settings.behavior.sounds[first.kind];
    expect(countdown).toBeGreaterThan(1);
    setAppState('background');
    native.play.mockClear();
    now = start + (first.dur - 1.5) * 1000;
    act(() => native.emit('onHeartbeat'));
    act(() => native.emit('onHeartbeat'));
    now += 1000;
    act(() => native.emit('onHeartbeat'));
    expect(played()).toEqual([tick, tick]);
  });

  it('plays nothing when the Alert setting is Vibrate or Silent, or the volume is 0', async () => {
    const { result } = await hydrated();
    // Each case on its own, from the defaults (Both, a volume above 0), so volume 0 is tested alone.
    const base = result.current.settings;
    expect(base.behavior.alert).toBe('Both');
    expect(base.behavior.volume).toBeGreaterThan(0);
    for (const patch of [{ alert: 'Vibrate' }, { alert: 'Silent' }, { volume: 0 }] as const) {
      act(() => {
        result.current.updateSettings({ ...base, behavior: { ...base.behavior, ...patch } });
      });
      act(() => result.current.next());
      act(() => result.current.end());
    }
    expect(native.play).not.toHaveBeenCalled();
  });

  // The voice after the end sound, or in its place, as on the web (#2712, #3396).
  it('says the next phase after the end sound, and in its place with Keep the beep off', async () => {
    const start = Date.parse('2026-12-31T10:00:00Z');
    let now = start;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    const { result } = await hydrated();
    act(() => result.current.next());
    const first = result.current.phase;
    if (!first) throw new Error('no first phase');
    const end = result.current.settings.behavior.sounds[first.kind].end;
    expect(cueSeconds(end)).toBeGreaterThan(0);
    setAppState('background');
    jest.useFakeTimers({ doNotFake: ['Date'] });
    try {
      // Keep the beep on: the bell, then the voice once it has rung.
      now = start + first.dur * 1000 + 200;
      native.play.mockClear();
      jest.mocked(Speech.speak).mockClear();
      act(() => native.emit('onHeartbeat'));
      expect(played()).toEqual([end]);
      expect(Speech.speak).not.toHaveBeenCalled();
      act(() => jest.advanceTimersByTime(cueSeconds(end) * 1000));
      expect(Speech.speak).toHaveBeenCalledTimes(1);

      // Keep the beep off: the voice at once, and no end sound.
      act(() => {
        const settings = result.current.settings;
        result.current.updateSettings({ ...settings, behavior: { ...settings.behavior, keepBeep: false } });
      });
      const second = result.current.phase;
      if (!second) throw new Error('no second phase');
      now += second.dur * 1000;
      native.play.mockClear();
      jest.mocked(Speech.speak).mockClear();
      act(() => native.emit('onHeartbeat'));
      expect(played()).toEqual([]);
      expect(Speech.speak).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  // The web's `willSpeak`: with no voice to say it, Keep the beep off still plays the end sound.
  it('keeps the end sound with Keep the beep off when the phone has no voices', async () => {
    resetTimerVoices();
    jest.mocked(Speech.getAvailableVoicesAsync).mockResolvedValueOnce([]);
    const start = Date.parse('2026-12-31T10:00:00Z');
    let now = start;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    const { result } = await hydrated();
    act(() => {
      const settings = result.current.settings;
      result.current.updateSettings({ ...settings, behavior: { ...settings.behavior, keepBeep: false } });
    });
    act(() => result.current.next());
    const first = result.current.phase;
    if (!first) throw new Error('no first phase');
    setAppState('background');
    now = start + first.dur * 1000 + 200;
    native.play.mockClear();
    act(() => native.emit('onHeartbeat'));
    expect(played()).toEqual([result.current.settings.behavior.sounds[first.kind].end]);
    resetTimerVoices();
  });

  it('keeps the timer going when the phone refuses a sound', async () => {
    native.play.mockImplementation(() => {
      throw new Error('no audio');
    });
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const { result } = await hydrated();
    act(() => result.current.next());
    expect(result.current.running).toBe(true);
    expect(warn).toHaveBeenCalledWith('[timer] sound failed', expect.any(Error));
  });
});

// spec: requirement-361
describe('the Sounds settings on the phone (#3082)', () => {
  function Settings() {
    const timer = useWorkoutTimer(client, LIFTS, WORKOUT);
    return (
      <ThemeProvider>
        <TimerSettingsView
          settings={timer.settings}
          effectiveLifts={timer.effectiveLifts}
          updateSettings={timer.updateSettings}
          settingsReady={timer.settingsReady}
          notificationPermission="granted"
          askNotificationPermission={timer.notification.askPermission}
          onBack={() => {}}
          onOpenWebSettings={() => {}}
        />
      </ThemeProvider>
    );
  }

  it('steps the volume and previews it, whatever the Alert setting says', async () => {
    await renderSettled(<Settings />);
    await screen.findByText('Sounds');
    expect(screen.queryByRole('link', { name: SOUNDS_ON_THE_WEB_BUTTON })).toBeNull();
    const before = Number(screen.getByLabelText(/^Volume \d+%$/).props.children.replace('%', ''));

    fireEvent.press(screen.getByRole('button', { name: 'Decrease volume' }));
    expect(screen.getByLabelText(`Volume ${before - 10}%`)).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Preview volume' }));
    expect(native.play).toHaveBeenLastCalledWith(expect.any(Array), (before - 10) / 100, expect.any(String));
  });

  it('chooses how sounds meet music', async () => {
    await renderSettled(<Settings />);
    await screen.findByText(MUSIC_LABEL);
    expect(screen.getByText(MUSIC_HINT)).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('radio', { name: 'Lower the music' }));
    expect(screen.getByRole('radio', { name: 'Lower the music' })).toBeChecked();
  });

  it('opens a phase, plays a sound as it is chosen, and steps its countdown', async () => {
    await renderSettled(<Settings />);
    fireEvent.press(await screen.findByRole('button', { name: /^Rest sounds, / }));
    fireEvent.press(screen.getByRole('radio', { name: 'Rest end sound: Whistle' }));
    expect(played()).toEqual(['whistle']);
    expect(screen.getByRole('radio', { name: 'Rest end sound: Whistle' })).toBeChecked();
    expect(screen.getByRole('button', { name: /^Rest sounds, .*ends Whistle$/ })).toBeTruthy();

    fireEvent.press(screen.getByRole('button', { name: 'Increase Rest countdown' }));
    expect(screen.getByRole('button', { name: /^Rest sounds, / }).props.accessibilityLabel).toMatch(/Countdown \d+ s/);
  });

  it('offers Keep the beep beside the voice, and saves it', async () => {
    await renderSettled(<Settings />);
    const keep = await screen.findByRole('switch', { name: KEEP_BEEP_LABEL });
    expect(keep).toBeChecked();
    fireEvent.press(keep);
    expect(screen.getByRole('switch', { name: KEEP_BEEP_LABEL })).not.toBeChecked();
  });
});
