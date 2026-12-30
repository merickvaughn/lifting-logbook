import { act, renderHook } from '@testing-library/react';
import type { RenderHookOptions } from '@testing-library/react';
import type {
  TimerLiftPlan,
  TimerPresetDurations,
  TimerSettings,
  TimerWorkoutKey,
} from '@lifting-logbook/core';
import { useWorkoutTimer } from '../useWorkoutTimer';
import { TIMER_RUN_SHAPE, TIMER_STORAGE_KEY, provisionalWorkoutKey } from '@lifting-logbook/core';
import { timerStorage } from '../timerSettings';
import { settleTimerStorage } from './support/settleTimerStorage';
import { makeRun } from '@lifting-logbook/view-models/test-support/timerRunFixture';
import { TIMER_ACTION_MESSAGE } from '@lifting-logbook/view-models/timer';

// The alert wrappers reach for AudioContext / navigator.vibrate / wakeLock, none of
// which jsdom implements. Mocked at the module boundary so the tests assert on the
// timer's decisions rather than on Web Audio plumbing.
// Browser-shaped sentinels. The browser flips `released` when the document
// hides and leaves the object in place, so a mock resolving `null` leaves the
// hook's ref permanently empty and never exercises its liveness guard — which
// is exactly how "the wake lock is never re-acquired after the first hide"
// shipped with two green tests over it.
const mockSentinels: { released: boolean }[] = [];

jest.mock('../timerAlerts', () => ({
  playSound: jest.fn(),
  // A cue's length, so the voice waits for it (#2712): one per sound, so a test can tell which
  // sound the voice waited for.
  cueSeconds: jest.fn((cue: string) => ({ none: 0, bell: 1.6, 'bell-2': 2, 'bell-3': 2.4 })[cue] ?? 0.4),
  buzz: jest.fn(),
  requestWakeLock: jest.fn(async () => {
    const sentinel = { released: false, release: jest.fn(async () => undefined) };
    mockSentinels.push(sentinel);
    return sentinel;
  }),
  releaseWakeLock: jest.fn(async (sentinel: { released: boolean } | null) => {
    if (sentinel) sentinel.released = true;
  }),
}));

import { buzz, playSound, requestWakeLock } from '../timerAlerts';

// The voice (#2712). `willSpeak` is false by default, as in a browser with no voice; a test that
// wants one says so.
jest.mock('../timerSpeech', () => ({
  speak: jest.fn(() => true),
  cancelSpeech: jest.fn(),
  willSpeak: jest.fn(() => false),
}));

import { cancelSpeech, speak, willSpeak } from '../timerSpeech';

// The server copy of the settings (#962). Null by default: the local settings stand.
jest.mock('../client-api', () => ({
  fetchTimerSettings: jest.fn(async () => ({ settings: null })),
  putTimerSettings: jest.fn(async (body: { settings: unknown }) => body),
}));
jest.mock('../log-client-error', () => ({ logClientError: jest.fn() }));

import { fetchTimerSettings, putTimerSettings } from '../client-api';
import { seedSettingsWithoutLiftChange, settingsWithoutLiftChange } from './support/seedSettingsWithoutLiftChange';

/** Drives `document.visibilityState` and fires the matching event. */
function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}

const WORKOUT: TimerWorkoutKey = { program: '531', macrocycleNum: 1, workoutNum: 1 };

const LIFTS: TimerLiftPlan[] = [
  {
    lift: 'Bench Press',
    tm: 'TM: 285 lbs',
    sets: [
      { type: 'warmup', setLabel: 'Warm-up 1', spec: '5 × 135 lbs' },
      { type: 'work', setLabel: 'Set 1', spec: '5 × 200 lbs' },
    ],
  },
];

/**
 * Advances the wall clock *and* fires the interval, the way real time does.
 *
 * Modern fake timers move `Date.now()` as part of `advanceTimersByTime`, so this
 * must not also call `setSystemTime` — that would advance the clock twice.
 * `setSystemTime` on its own is used below to model the opposite case: a clock
 * that moves while the interval is throttled.
 */
function advance(ms: number) {
  // In `act`, because each tick sets state.
  act(() => {
    jest.advanceTimersByTime(ms);
  });
}

/** `renderHook`, then the mount's async read of storage. */
async function mount<Result, Props>(
  callback: (props: Props) => Result,
  options?: RenderHookOptions<Props>,
) {
  const rendered = renderHook(callback, options);
  await settleTimerStorage();
  return rendered;
}

function render() {
  return mount(() => useWorkoutTimer(LIFTS, WORKOUT));
}

/** `settings` with the active preset's durations patched. */
function withPreset(
  settings: TimerSettings,
  patch: Partial<TimerPresetDurations>,
): TimerSettings {
  const preset = settings.presets[settings.preset];
  if (!preset) throw new Error(`no preset named ${settings.preset}`);
  return {
    ...settings,
    presets: { ...settings.presets, [settings.preset]: { ...preset, ...patch } },
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  window.localStorage.clear();
  // Setup time off: these tests pin the queue's shape for other behaviour (#3064).
  seedSettingsWithoutLiftChange();
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-08-28T10:00:00Z'));
});

afterEach(() => {
  jest.useRealTimers();
});

describe('the lift change, with shipped settings (#3064)', () => {
  // The other suites here run with it off (see beforeEach); this one runs the shipped defaults.
  beforeEach(() => window.localStorage.clear());

  it('opens the workout, then moves on to the first set’s Prepare by itself', async () => {
    const { result } = await render();
    expect(result.current.queue.slice(0, 2).map((p) => p.kind)).toEqual(['liftChange', 'prep']);
    act(() => result.current.startAt(0));
    expect(result.current.phase?.kind).toBe('liftChange');
    act(() => {
      jest.advanceTimersByTime(61_000);
    });
    expect(result.current.phase?.kind).toBe('prep');
  });

  it('moves on to a full Prepare at once when the wait is turned off past 0:00', async () => {
    const { result } = await render();
    const waiting = result.current.settings;
    act(() => {
      result.current.updateSettings({ ...waiting, behavior: { ...waiting.behavior, liftChangeWaits: true } });
    });
    act(() => result.current.startAt(0));
    // Five minutes in, it is still waiting for the lifter.
    act(() => {
      jest.advanceTimersByTime(300_000);
    });
    expect(result.current.phase?.kind).toBe('liftChange');
    expect(result.current.overrun).toBe(true);

    const on = result.current.settings;
    act(() => {
      result.current.updateSettings({ ...on, behavior: { ...on.behavior, liftChangeWaits: false } });
    });
    act(() => {
      jest.advanceTimersByTime(400);
    });
    // On Prepare with its whole clock, not dated from 1:00 and counted through with the warm-up.
    expect(result.current.phase?.kind).toBe('prep');
    expect(result.current.phase?.set.setLabel).toBe('Warm-up 1');
    expect(result.current.remaining).toBeGreaterThanOrEqual(result.current.duration - 1);
  });
});

describe('queue and startup', () => {
  it('builds prep -> set -> rest per set, with the trailing rest dropped', async () => {
    const { result } = await render();
    expect(result.current.queue.map((p) => p.kind)).toEqual([
      'prep',
      'set',
      'rest',
      'prep',
      'set',
    ]);
  });

  it('is idle until started', async () => {
    const { result } = await render();
    expect(result.current.running).toBe(false);
    expect(result.current.phase).toBeNull();
  });

  it('starts at a chosen set rather than always at the top', async () => {
    const { result } = await render();
    act(() => result.current.startAtSet(1));
    expect(result.current.phase?.set.setLabel).toBe('Set 1');
  });
});

describe('a start tapped before the saved run is read (#2900)', () => {
  it('keeps the saved run', async () => {
    const first = await render();
    act(() => first.result.current.startAt(2));
    expect(first.result.current.phase?.kind).toBe('rest');
    first.unmount();

    // A reload: the saved run is still being read when the lifter taps ▶ at Set 1.
    const { result } = renderHook(() => useWorkoutTimer(LIFTS, WORKOUT));
    expect(result.current.hydrated).toBe(false);
    act(() => result.current.startAtSet(1));
    await settleTimerStorage();

    expect(result.current.phase?.kind).toBe('rest');
    expect(result.current.phase?.set.setLabel).toBe('Warm-up 1');
  });

  it('starts once the read settles when there is no saved run', async () => {
    const { result } = renderHook(() => useWorkoutTimer(LIFTS, WORKOUT));
    act(() => result.current.startAtSet(1));
    await settleTimerStorage();

    expect(result.current.running).toBe(true);
    expect(result.current.phase?.set.setLabel).toBe('Set 1');
  });
});

describe('activation', () => {
  const WITH_ACTIVATION: TimerLiftPlan[] = LIFTS.map((lift) => ({
    ...lift,
    activation: 'Hip Airplane',
  }));

  function renderWithActivation() {
    return mount(() => useWorkoutTimer(WITH_ACTIVATION, WORKOUT));
  }

  it('opens the queue with the activation phase', async () => {
    const { result } = await renderWithActivation();
    expect(result.current.queue.map((p) => p.kind)).toEqual([
      'activation',
      'prep',
      'set',
      'rest',
      'prep',
      'set',
    ]);
  });

  it('starts the whole session on the activation', async () => {
    const { result } = await renderWithActivation();
    act(() => result.current.startAt(0));
    expect(result.current.phase?.kind).toBe('activation');
    expect(result.current.phase?.set.setLabel).toBe('Hip Airplane');
  });

  it('starts a per-set ▶ on that set, not on the lift activation', async () => {
    // The activation shares setIndex 0 with the lift's first timed set (as a prep
    // does), so a plain `setIndex` match would land the ▶ labelled "Start timer at
    // Bench Press Warm-up 1" on a hip-airplane countdown instead.
    const { result } = await renderWithActivation();
    act(() => result.current.startAtSet(0));

    expect(result.current.phase?.kind).toBe('prep');
    expect(result.current.phase?.set.setLabel).toBe('Warm-up 1');
  });

  it('auto-advances out of the activation into the first prep', async () => {
    const { result } = await renderWithActivation();
    act(() => result.current.startAt(0));

    const dur = result.current.duration;
    expect(dur).toBeGreaterThan(0);
    act(() => advance(dur * 1000 + 200));

    expect(result.current.phase?.kind).toBe('prep');
  });
});

describe('wall-clock timekeeping', () => {
  it('counts down from the clock even when the interval never fires', async () => {
    const { result, rerender } = await render();
    act(() => result.current.startAt(1)); // the 60s working... (warm-up set, 30s)

    const duration = result.current.duration;

    // Move the clock WITHOUT running timers: this is a throttled background tab,
    // or a locked phone. The countdown must still be correct on return.
    act(() => {
      jest.setSystemTime(Date.now() + 10_000);
    });
    rerender();

    expect(result.current.remaining).toBeCloseTo(duration - 10, 1);
  });

  it('freezes while paused and resumes without losing the paused span', async () => {
    const { result, rerender } = await render();
    act(() => result.current.startAt(1));
    const duration = result.current.duration;

    advance(5_000);
    act(() => result.current.togglePause());

    // 60s pass while paused; the countdown must not move.
    act(() => {
      jest.setSystemTime(Date.now() + 60_000);
    });
    rerender();
    expect(result.current.remaining).toBeCloseTo(duration - 5, 1);

    act(() => result.current.togglePause());
    act(() => {
      jest.setSystemTime(Date.now() + 5_000);
    });
    rerender();
    expect(result.current.remaining).toBeCloseTo(duration - 10, 1);
  });

  it('reports overrun as negative remaining rather than clamping', async () => {
    const settings = await timerStorage.loadSettings();
    settings.behavior.countUp = true;
    await timerStorage.saveSettings(settings);

    const { result, rerender } = await render();
    // Index 2 is the rest phase, which counts up past zero.
    act(() => result.current.startAt(2));
    const duration = result.current.duration;

    act(() => {
      jest.setSystemTime(Date.now() + (duration + 7) * 1000);
    });
    rerender();

    expect(result.current.overrun).toBe(true);
    expect(result.current.remaining).toBeCloseTo(-7, 1);
    expect(result.current.progress).toBe(1);
  });
});

describe('advancing', () => {
  it('auto-advances when a set phase ends', async () => {
    const { result } = await render();
    act(() => result.current.startAt(1));
    expect(result.current.phase?.kind).toBe('set');

    act(() => advance((result.current.duration + 1) * 1000));

    expect(result.current.phase?.kind).toBe('rest');
  });

  it('holds on a rest phase past zero when countUp is on', async () => {
    const { result } = await render();
    act(() => result.current.startAt(2));
    expect(result.current.phase?.kind).toBe('rest');

    act(() => advance((result.current.duration + 5) * 1000));

    expect(result.current.phase?.kind).toBe('rest');
    expect(result.current.overrun).toBe(true);
  });

  it('moves on from a rest between interval rounds even when countUp is on (#1556)', async () => {
    const lifts: TimerLiftPlan[] = [
      {
        lift: 'Bear',
        intervals: true,
        durations: { prep: 0, workSet: 60, restWork: 30 },
        sets: [
          { type: 'work', setLabel: 'Round 1', spec: '1 × 65 lbs' },
          { type: 'work', setLabel: 'Round 2', spec: '1 × 65 lbs' },
        ],
      },
    ];
    expect((await timerStorage.loadSettings()).behavior.countUp).toBe(true);

    const { result } = await mount(() => useWorkoutTimer(lifts, WORKOUT));
    act(() => result.current.startAt(1));
    expect(result.current.phase?.kind).toBe('rest');

    act(() => advance(31_000));

    expect(result.current.phase?.kind).toBe('set');
    expect(result.current.phase?.set.setLabel).toBe('Round 2');
  });

  it('auto-advances past rest when countUp is off', async () => {
    const settings = await timerStorage.loadSettings();
    settings.behavior.countUp = false;
    await timerStorage.saveSettings(settings);

    const { result } = await render();
    act(() => result.current.startAt(2));
    const duration = result.current.duration;

    act(() => advance((duration + 1) * 1000));

    expect(result.current.phase?.kind).not.toBe('rest');
  });

  it('ends the session past the last phase', async () => {
    const { result } = await render();
    act(() => result.current.startAt(result.current.queue.length - 1));
    act(() => result.current.next());

    expect(result.current.running).toBe(false);
    expect(result.current.phase).toBeNull();
  });

  it('steps back, and refuses to step before the first phase', async () => {
    const { result } = await render();
    act(() => result.current.startAt(2));
    act(() => result.current.previous());
    expect(result.current.run?.idx).toBe(1);

    act(() => result.current.startAt(0));
    act(() => result.current.previous());
    expect(result.current.run?.idx).toBe(0);
  });

  it('applies a nudge to rest only', async () => {
    const { result } = await render();
    act(() => result.current.startAt(2)); // rest
    const restDuration = result.current.duration;
    act(() => result.current.nudge(30));
    expect(result.current.duration).toBe(restDuration + 30);

    act(() => result.current.startAt(1)); // set
    const setDuration = result.current.duration;
    act(() => result.current.nudge(30));
    expect(result.current.duration).toBe(setDuration);
  });

  // `phaseDuration` floors the *result* at zero, so without clamping the bonus
  // itself it kept accumulating below the phase length: the +30s button then
  // does nothing visible until several presses have climbed back to zero.
  it('clamps the nudge so +30s is never a no-op', async () => {
    const { result } = await render();
    act(() => result.current.startAt(2)); // rest, 90s
    const restDuration = result.current.duration;

    for (let i = 0; i < 5; i++) act(() => result.current.nudge(-30));
    expect(result.current.duration).toBe(0);

    act(() => result.current.nudge(30));
    expect(result.current.duration).toBe(30);
    expect(restDuration).toBeGreaterThan(0);
  });

  // A hidden tab's interval is throttled or stopped. When it finally runs and
  // finds the phase over, the NEXT phase must start from the moment the previous
  // one actually ended — not from now, which would hand back a full fresh phase.
  it('carries the overrun forward when a phase ends while the interval is stopped', async () => {
    const { result, rerender } = await render();
    act(() => result.current.startAt(1)); // 30s warm-up set
    const setDuration = result.current.duration;
    expect(setDuration).toBe(30);

    // 100s of wall clock pass with the interval never firing.
    act(() => {
      jest.setSystemTime(Date.now() + 100_000);
    });
    // One tick: the set ended 70s ago, so its rest is already 70s in.
    advance(200);
    rerender();

    expect(result.current.phase?.kind).toBe('rest');
    const restDuration = result.current.duration;
    expect(result.current.remaining).toBeCloseTo(restDuration - 70, 0);
  });
});

describe('Auto next set for this workout only (#2886)', () => {
  const OTHER: TimerWorkoutKey = { program: '531', macrocycleNum: 1, workoutNum: 2 };

  it('starts from the saved When a rest ends choice', async () => {
    const { result } = await render();
    expect(result.current.settings.behavior.countUp).toBe(true);
    expect(result.current.autoNextSet).toBe(false);

    const settings = await timerStorage.loadSettings();
    settings.behavior.countUp = false;
    await timerStorage.saveSettings(settings);
    const second = await mount(() => useWorkoutTimer(LIFTS, OTHER));
    expect(second.result.current.autoNextSet).toBe(true);
  });

  it('moves on when a rest runs out, without changing the saved settings', async () => {
    // The server already holds the seeded settings, so mounting uploads nothing; any upload would
    // be the Auto next set switch changing them.
    jest.mocked(fetchTimerSettings).mockResolvedValueOnce({ settings: { ...settingsWithoutLiftChange() } });
    const { result } = await render();
    act(() => result.current.setAutoNextSet(true));
    expect(result.current.autoNextSet).toBe(true);

    act(() => result.current.startAt(2));
    expect(result.current.phase?.kind).toBe('rest');
    act(() => advance((result.current.duration + 1) * 1000));

    expect(result.current.phase?.kind).not.toBe('rest');
    expect(result.current.settings.behavior.countUp).toBe(true);
    expect((await timerStorage.loadSettings()).behavior.countUp).toBe(true);
    expect(putTimerSettings).not.toHaveBeenCalled();
  });

  it('keeps counting when turned off over a saved Start the next set', async () => {
    const settings = await timerStorage.loadSettings();
    settings.behavior.countUp = false;
    await timerStorage.saveSettings(settings);

    const { result } = await render();
    expect(result.current.autoNextSet).toBe(true);
    act(() => result.current.setAutoNextSet(false));
    act(() => result.current.startAt(2));
    act(() => advance((result.current.duration + 5) * 1000));

    expect(result.current.phase?.kind).toBe('rest');
    expect(result.current.overrun).toBe(true);
    expect((await timerStorage.loadSettings()).behavior.countUp).toBe(false);
  });

  it('lasts across a remount and an ended timer, for this workout only', async () => {
    const first = await render();
    act(() => first.result.current.setAutoNextSet(true));
    act(() => first.result.current.startAt(2));
    act(() => first.result.current.end());
    first.unmount();

    const again = await render();
    expect(again.result.current.autoNextSet).toBe(true);
    act(() => again.result.current.startAt(2));
    act(() => advance((again.result.current.duration + 1) * 1000));
    expect(again.result.current.phase?.kind).not.toBe('rest');
    again.unmount();

    const other = await mount(() => useWorkoutTimer(LIFTS, OTHER));
    expect(other.result.current.autoNextSet).toBe(false);
  });

  it('starts the next set now when turned on during a rest already past zero', async () => {
    const { result } = await render();
    act(() => result.current.startAt(2));
    act(() => advance((result.current.duration + 90) * 1000));
    expect(result.current.overrun).toBe(true);

    act(() => result.current.setAutoNextSet(true));
    advance(200);

    expect(result.current.phase?.kind).not.toBe('rest');
    // A fresh start, not one dated to when the rest ran out 90 s ago.
    expect(result.current.remaining).toBeGreaterThan(result.current.duration - 2);
  });

  it('moves on, still paused, when turned on during a paused rest past zero', async () => {
    const { result } = await render();
    act(() => result.current.startAt(2));
    act(() => advance((result.current.duration + 90) * 1000));
    act(() => result.current.togglePause());

    act(() => result.current.setAutoNextSet(true));
    expect(result.current.phase?.kind).not.toBe('rest');
    expect(result.current.paused).toBe(true);
    act(() => advance(60_000));
    act(() => result.current.togglePause());
    advance(200);

    expect(result.current.phase?.kind).not.toBe('rest');
    expect(result.current.remaining).toBeGreaterThan(result.current.duration - 2);
  });

  it("takes another tab's change to the switch for this workout", async () => {
    const { result } = await render();
    expect(result.current.autoNextSet).toBe(false);

    act(() => {
      window.localStorage.setItem('ll.timer.restEnd.v1', JSON.stringify({ workout: WORKOUT, countUp: false }));
      window.dispatchEvent(new StorageEvent('storage', { key: 'll.timer.restEnd.v1' }));
    });
    await settleTimerStorage();

    expect(result.current.autoNextSet).toBe(true);
  });
});

describe('queue rebuilt under a live run', () => {
  it('re-anchors the run on the same set when skipWarmups renumbers the queue', async () => {
    const { result } = await render();
    act(() => result.current.startAtSet(1)); // the working set (starts at its prep)
    expect(result.current.phase?.set.setLabel).toBe('Set 1');
    const kindBefore = result.current.phase?.kind;
    const idxBefore = result.current.run?.idx;

    act(() => {
      const next = { ...result.current.settings };
      next.behavior = { ...next.behavior, skipWarmups: true };
      result.current.updateSettings(next);
    });

    // Same phase of the same set, at whatever index it now occupies. Anchoring
    // on `setIndex` would have failed here: dropping the warm-up renumbers the
    // timed set list, so the working set's index changes from 1 to 0.
    expect(result.current.running).toBe(true);
    expect(result.current.phase?.set.setLabel).toBe('Set 1');
    expect(result.current.phase?.kind).toBe(kindBefore);
    expect(result.current.run?.idx).not.toBe(idxBefore);
  });

  it('advances to the first surviving phase when the warm-up it was on is skipped away (#972)', async () => {
    const { result } = await render();
    act(() => result.current.startAtSet(0)); // the warm-up set
    expect(result.current.phase?.set.setLabel).toBe('Warm-up 1');

    act(() => {
      const next = { ...result.current.settings };
      next.behavior = { ...next.behavior, skipWarmups: true };
      result.current.updateSettings(next);
    });

    // The warm-up is gone; the lifter's position is not. The run moves on to the
    // nearest surviving phase — the working set's prep — rather than ending and
    // wiping the persisted run.
    expect(result.current.running).toBe(true);
    expect(result.current.phase).toMatchObject({ kind: 'prep', set: { setLabel: 'Set 1' } });
    expect(await timerStorage.loadRun(WORKOUT)).not.toBeNull();
  });

  it('skips a prep phase whose duration is set to 0:00 while it is live (#972)', async () => {
    const { result } = await render();
    act(() => result.current.startAtSet(1)); // Set 1, which starts on its prep
    expect(result.current.phase).toMatchObject({ kind: 'prep', set: { setLabel: 'Set 1' } });

    act(() => result.current.updateSettings(withPreset(result.current.settings, { prep: 0 })));

    expect(result.current.running).toBe(true);
    expect(result.current.phase).toMatchObject({ kind: 'set', set: { setLabel: 'Set 1' } });
  });

  it('advances past an activation whose duration is set to 0:00 while it is live (#972)', async () => {
    const [bench] = LIFTS;
    if (!bench) throw new Error('LIFTS fixture must hold a lift');
    const lifts: TimerLiftPlan[] = [{ ...bench, activation: 'Band Pull-Apart' }];
    const { result } = await mount(() => useWorkoutTimer(lifts, WORKOUT));
    act(() => result.current.startAt(0));
    expect(result.current.phase?.kind).toBe('activation');

    act(() => result.current.updateSettings(withPreset(result.current.settings, { activation: 0 })));

    expect(result.current.running).toBe(true);
    expect(result.current.phase).toMatchObject({ kind: 'prep', set: { setLabel: 'Warm-up 1' } });
  });

  it('keeps a paused run paused when the phase it was on is removed', async () => {
    const { result } = await render();
    act(() => result.current.startAtSet(1)); // Set 1's prep
    act(() => result.current.togglePause());
    expect(result.current.paused).toBe(true);

    act(() => result.current.updateSettings(withPreset(result.current.settings, { prep: 0 })));

    // Moved on to the set — but not counting: the lifter's pause outranks the
    // fresh start, so the set cannot run down (and beep, and auto-advance) while
    // they are still on the Settings tab.
    expect(result.current.phase).toMatchObject({ kind: 'set', set: { setLabel: 'Set 1' } });
    expect(result.current.paused).toBe(true);
    advance(30_000);
    expect(result.current.remaining).toBe(result.current.duration);
  });

  it('ends only when nothing survives at or after the phase it was on', async () => {
    const warmupOnly: TimerLiftPlan[] = [
      { lift: 'Bench Press', sets: [{ type: 'warmup', setLabel: 'Warm-up 1', spec: '5 × 135 lbs' }] },
    ];
    const { result } = await mount(() => useWorkoutTimer(warmupOnly, WORKOUT));
    act(() => result.current.startAtSet(0));
    expect(result.current.running).toBe(true);

    act(() => {
      const next = { ...result.current.settings };
      next.behavior = { ...next.behavior, skipWarmups: true };
      result.current.updateSettings(next);
    });

    // The whole queue is gone. The run must be cleared, not left pointing past
    // the end with a live interval and no surface able to stop it.
    expect(result.current.running).toBe(false);
    expect(result.current.phase).toBeNull();
    expect(await timerStorage.loadRun(WORKOUT)).toBeNull();
  });

  it('re-anchors onto the second occurrence of a repeated lift, not the first (#971)', async () => {
    const set = { type: 'work' as const, setLabel: 'Set 1', spec: '5 × 200 lbs' };
    const twice: TimerLiftPlan[] = [
      { lift: 'Bench Press', sets: [set] },
      { lift: 'Bench Press', sets: [set] },
    ];
    const { result } = await mount(() => useWorkoutTimer(twice, WORKOUT));
    // Flat set index 1 is the second occurrence's only set; it starts on its prep.
    act(() => result.current.startAtSet(1));
    expect(result.current.phase).toMatchObject({ kind: 'prep', liftIndex: 1 });

    act(() => result.current.updateSettings(withPreset(result.current.settings, { prep: 0 })));

    // Both occurrences carry the same lift name and set label; only position
    // tells them apart. A name-keyed anchor lands on the first.
    expect(result.current.running).toBe(true);
    expect(result.current.phase).toMatchObject({ kind: 'set', liftIndex: 1 });
    expect(result.current.run?.on.liftIndex).toBe(1);
  });

  it('restores a run recorded under persisted skipWarmups onto the same phase on a fresh mount (#980)', async () => {
    // Under skipWarmups the queue is [prep, set] for Set 1; the run was on the
    // set, at index 1. A fresh mount builds its first queue from the *default*
    // settings, where index 1 is not that set (a warm-up's phase) — the old previous-queue
    // comparison read the persisted index against that queue and ended the
    // session on every reload with this setting on.
    const settings = await timerStorage.loadSettings();
    settings.behavior.skipWarmups = true;
    window.localStorage.setItem(
      TIMER_STORAGE_KEY,
      JSON.stringify({
        settings,
        run: makeRun({ idx: 1, startedAt: Date.now(), workout: WORKOUT }),
        runShape: TIMER_RUN_SHAPE,
      }),
    );

    const { result } = await render();

    expect(result.current.running).toBe(true);
    expect(result.current.phase).toMatchObject({ kind: 'set', set: { setLabel: 'Set 1' } });
    expect(result.current.run?.idx).toBe(1);
    expect((await timerStorage.loadRun(WORKOUT))?.idx).toBe(1);
  });
});

describe('alerts', () => {
  /** The cues `playSound` was asked for, in order. */
  const cues = () => jest.mocked(playSound).mock.calls.map(([cue]) => cue);

  it('fires the end sound once when a phase ends, not once per tick', async () => {
    const { result } = await render();
    act(() => result.current.startAt(2)); // rest counts up, so it stays put
    jest.mocked(playSound).mockClear();

    act(() => advance((result.current.duration + 3) * 1000));

    // Rest's shipped end sound is the bell; its 3 s of ticks come before it.
    expect(cues().filter((cue) => cue === 'bell')).toHaveLength(1);
    expect(jest.mocked(buzz)).toHaveBeenCalledTimes(1);
  });

  it('ticks through rest’s own countdown with its own sounds (#1584)', async () => {
    const settings = await timerStorage.loadSettings();
    settings.behavior.sounds.rest = { end: 'chime', tick: 'whistle', countdown: 5 };
    await timerStorage.saveSettings(settings);

    const { result } = await render();
    act(() => result.current.startAt(2)); // a rest phase
    act(() => advance((result.current.duration - 6) * 1000));
    jest.mocked(playSound).mockClear();

    act(() => advance(7_000));

    // 5, 4, 3, 2, 1 — one tick per whole second despite five intervals a second —
    // then the end sound.
    expect(cues()).toEqual(['whistle', 'whistle', 'whistle', 'whistle', 'whistle', 'chime']);
  });

  it('plays the workout-done sound, not the set’s, when the last set ends', async () => {
    const { result } = await render();
    act(() => result.current.startAt(result.current.queue.length - 1)); // the last set
    jest.mocked(playSound).mockClear();

    act(() => advance((result.current.duration + 1) * 1000));

    expect(cues()).toContain('bell-3');
    expect(cues()).not.toContain('bell-2');
    expect(result.current.running).toBe(false);
  });

  it('settles a phase that ended while the tab was hidden without a cue, then cues the next', async () => {
    const settings = await timerStorage.loadSettings();
    settings.behavior.countUp = false;
    await timerStorage.saveSettings(settings);

    const { result, rerender } = await render();
    act(() => result.current.startAt(1)); // a 30 s set, then rest
    const setDuration = result.current.duration;
    jest.mocked(playSound).mockClear();

    // The set ended 5 s ago with the interval stopped (a locked phone).
    act(() => {
      jest.setSystemTime(Date.now() + (setDuration + 5) * 1000);
    });
    act(() => advance(200));
    rerender();

    expect(result.current.phase?.kind).toBe('rest');
    expect(cues()).not.toContain('bell-2');
    expect(jest.mocked(buzz)).not.toHaveBeenCalled();

    // Rest then ends in real time, so its end sound plays as usual.
    act(() => advance((result.current.remaining + 1) * 1000));
    expect(cues()).toContain('bell');
  });

  it('plays no ticks for a phase whose countdown is off', async () => {
    const settings = await timerStorage.loadSettings();
    settings.behavior.sounds.set = { end: 'buzzer', tick: 'double-beep', countdown: 0 };
    await timerStorage.saveSettings(settings);

    const { result } = await render();
    act(() => result.current.startAt(1)); // a set phase, followed by a long rest
    jest.mocked(playSound).mockClear();

    act(() => advance(result.current.duration * 1000 + 100));

    expect(cues()).toEqual(['buzzer']);
  });

  it('passes the volume and music setting through to every sound', async () => {
    const settings = await timerStorage.loadSettings();
    settings.behavior.volume = 40;
    settings.behavior.audioSession = 'through';
    await timerStorage.saveSettings(settings);

    const { result } = await render();
    act(() => result.current.startAt(2));
    act(() => advance((result.current.duration + 1) * 1000));

    expect(jest.mocked(playSound).mock.calls.length).toBeGreaterThan(0);
    for (const [, behavior] of jest.mocked(playSound).mock.calls) {
      expect(behavior).toMatchObject({ volume: 40, audioSession: 'through' });
    }
  });

  it('honours a Silent alert setting', async () => {
    const settings = await timerStorage.loadSettings();
    settings.behavior.alert = 'Silent';
    await timerStorage.saveSettings(settings);

    const { result } = await render();
    act(() => result.current.startAt(2));
    act(() => advance((result.current.duration + 2) * 1000));

    // The hook still calls through; the wrapper is what honours the mode. Assert it
    // was told the mode, so the decision is provably reaching the alert layer.
    for (const call of jest.mocked(playSound).mock.calls) expect(call[1].alert).toBe('Silent');
    for (const call of jest.mocked(buzz).mock.calls) expect(call[0]).toBe('Silent');
  });
});

describe('saying the phase aloud (#2712)', () => {
  const cues = () => jest.mocked(playSound).mock.calls.map(([cue]) => cue);
  const said = () => jest.mocked(speak).mock.calls.map(([text, , delay]) => [text, delay ?? 0]);

  beforeEach(() => {
    jest.mocked(willSpeak).mockReturnValue(true);
  });
  afterEach(() => {
    jest.mocked(willSpeak).mockReturnValue(false);
  });

  async function withBehavior(patch: Partial<TimerSettings['behavior']>) {
    const settings = await timerStorage.loadSettings();
    Object.assign(settings.behavior, patch);
    await timerStorage.saveSettings(settings);
  }

  it('says the phase a run moves to, after the sound that ended the last one', async () => {
    await withBehavior({ countUp: false }); // so the rest runs out and the run moves on
    const { result } = await render();
    act(() => result.current.startAt(2)); // the rest before Set 1's prep
    jest.mocked(speak).mockClear();
    jest.mocked(playSound).mockClear();

    act(() => advance((result.current.duration + 1) * 1000));

    expect(result.current.phase?.kind).toBe('prep');
    expect(cues()).toContain('bell');
    // The voice waits out rest's bell (mocked at 1.6 s), then says the phase and what it holds.
    expect(said()).toEqual([['Get ready: Bench Press, Set 1', 1.6]]);
  });

  it('says the phase by name alone when that is the choice', async () => {
    await withBehavior({ speech: 'name' });
    const { result } = await render();
    act(() => result.current.startAt(0));
    expect(said()).toEqual([['Get ready', 0]]);
  });

  it('says the phase a lifter starts or skips to at once, with no sound to wait for', async () => {
    const { result } = await render();
    act(() => result.current.startAt(1));
    act(() => result.current.next());
    expect(said()).toEqual([
      ['Bench Press, Warm-up 1, 135 lbs for 5', 0],
      ['Rest, 1 minute 30 seconds. Up next: Bench Press, Set 1, 200 lbs for 5', 0],
    ]);
  });

  it('lets the voice take the end sound’s place when Keep the beep is off, but keeps the ticks', async () => {
    await withBehavior({ keepBeep: false, countUp: false });
    const { result } = await render();
    act(() => result.current.startAt(2));
    jest.mocked(playSound).mockClear();
    jest.mocked(speak).mockClear();

    act(() => advance((result.current.duration + 1) * 1000));

    expect(cues()).not.toContain('bell');
    expect(cues()).toContain('tick');
    expect(said()).toEqual([['Get ready: Bench Press, Set 1', 0]]);
  });

  it('still plays the end sound when there will be no voice, even with Keep the beep off', async () => {
    jest.mocked(willSpeak).mockReturnValue(false);
    await withBehavior({ keepBeep: false, countUp: false });
    const { result } = await render();
    act(() => result.current.startAt(2));
    jest.mocked(playSound).mockClear();

    act(() => advance((result.current.duration + 1) * 1000));

    expect(result.current.phase?.kind).toBe('prep');
    expect(cues()).toContain('bell');
  });

  // A rest counting up past zero (the default) starts nothing: the lifter taps Start next set.
  it('plays the end of a rest counting up even with Keep the beep off, and says the next phase at once', async () => {
    await withBehavior({ keepBeep: false });
    const { result } = await render();
    act(() => result.current.startAt(2));
    jest.mocked(playSound).mockClear();
    jest.mocked(speak).mockClear();

    act(() => advance((result.current.duration + 3) * 1000));
    expect(result.current.phase?.kind).toBe('rest');
    expect(cues()).toContain('bell');
    expect(speak).not.toHaveBeenCalled();

    act(() => result.current.next());
    // No sound is left over to wait for.
    expect(said()).toEqual([['Get ready: Bench Press, Set 1', 0]]);
  });

  it('says nothing for phases that ended while the tab was hidden, as it plays no sound for them', async () => {
    await withBehavior({ countUp: false });
    const { result } = await render();
    act(() => result.current.startAt(1)); // a set, then a rest
    jest.mocked(speak).mockClear();

    act(() => {
      jest.setSystemTime(Date.now() + (result.current.duration + 5) * 1000);
    });
    act(() => advance(200));

    expect(result.current.phase?.kind).toBe('rest');
    expect(speak).not.toHaveBeenCalled();
  });

  it('stops the voice on Pause, and says a phase skipped to while paused is paused', async () => {
    const { result } = await render();
    act(() => result.current.startAt(1));
    jest.mocked(cancelSpeech).mockClear();
    jest.mocked(speak).mockClear();

    act(() => result.current.togglePause());
    expect(cancelSpeech).toHaveBeenCalled();
    expect(speak).not.toHaveBeenCalled();

    act(() => result.current.skipStayPaused());
    expect(said()).toEqual([['Paused. Rest, 1 minute 30 seconds. Up next: Bench Press, Set 1, 200 lbs for 5', 0]]);
  });

  it('says a phase once when Reset restarts it, and not again later', async () => {
    const { result } = await render();
    act(() => result.current.startAt(1));
    jest.mocked(speak).mockClear();

    act(() => result.current.reset());
    act(() => advance(2000));

    expect(said()).toEqual([['Bench Press, Warm-up 1, 135 lbs for 5', 0]]);
  });

  it('says nothing with the setting off', async () => {
    await withBehavior({ speak: false });
    const { result } = await render();
    act(() => result.current.startAt(0));
    act(() => result.current.next());
    expect(speak).not.toHaveBeenCalled();
  });

  it('says the workout is done after its sound when the last set ends', async () => {
    const { result } = await render();
    act(() => result.current.startAt(result.current.queue.length - 1));
    jest.mocked(speak).mockClear();

    act(() => advance((result.current.duration + 1) * 1000));

    expect(cues()).toContain('bell-3');
    expect(said()).toEqual([['Workout done', 2.4]]);
  });

  it('stops the voice when the timer is ended', async () => {
    const { result } = await render();
    act(() => result.current.startAt(0));
    jest.mocked(cancelSpeech).mockClear();
    act(() => result.current.end());
    expect(cancelSpeech).toHaveBeenCalled();
  });

  // A settings change (here, or synced from the server or another tab) rebuilds the queue and
  // may move the run, but nobody tapped into that phase (review round 2).
  it('says nothing when a rebuilt queue moves the run', async () => {
    const { result } = await render();
    act(() => result.current.startAtSet(0)); // the warm-up set
    jest.mocked(speak).mockClear();

    act(() => {
      const next = { ...result.current.settings };
      next.behavior = { ...next.behavior, skipWarmups: true };
      result.current.updateSettings(next);
    });

    expect(result.current.phase).toMatchObject({ kind: 'prep', set: { setLabel: 'Set 1' } });
    expect(speak).not.toHaveBeenCalled();
  });

  // The logger and the details page each run this hook on the same run, so leaving one must
  // not cut off the words the other goes on with (review round 2).
  it('leaves the voice going when one of the timer’s surfaces unmounts', async () => {
    const { result, unmount } = await render();
    act(() => result.current.startAt(1));
    jest.mocked(cancelSpeech).mockClear();

    unmount();

    expect(cancelSpeech).not.toHaveBeenCalled();
  });

  it('says nothing for a run restored from storage, since nothing just started', async () => {
    const first = await render();
    act(() => first.result.current.startAt(1));
    first.unmount();
    jest.mocked(speak).mockClear();

    const { result } = await render();

    expect(result.current.phase?.kind).toBe('set');
    expect(speak).not.toHaveBeenCalled();
  });
});

describe('wake lock', () => {
  it('requests a lock while running and not before', async () => {
    const { result } = await render();
    expect(jest.mocked(requestWakeLock)).not.toHaveBeenCalled();

    act(() => result.current.startAt(0));
    expect(jest.mocked(requestWakeLock)).toHaveBeenCalled();
  });

  it('does not request a lock when the setting is off', async () => {
    const settings = await timerStorage.loadSettings();
    settings.behavior.awake = false;
    await timerStorage.saveSettings(settings);

    const { result } = await render();
    act(() => result.current.startAt(0));

    expect(jest.mocked(requestWakeLock)).not.toHaveBeenCalled();
  });

  // Per Screen Wake Lock §3.3 the browser releases the lock when the document
  // hides and does NOT restore it, leaving a sentinel whose `released` is true.
  // A presence-only guard sees that dead sentinel and never re-acquires, so the
  // lock silently stops working after the first tab switch — the exact bug the
  // visibility handling was written to avoid.
  it('re-acquires the lock after the document hides and returns', async () => {
    const { result } = await render();
    await act(async () => {
      result.current.startAt(0);
    });
    const afterStart = jest.mocked(requestWakeLock).mock.calls.length;
    expect(afterStart).toBe(1);

    await act(async () => {
      const held = mockSentinels[mockSentinels.length - 1];
      if (held) held.released = true; // the browser releases it on hide
      setVisibility('hidden');
    });
    await act(async () => setVisibility('visible'));

    expect(jest.mocked(requestWakeLock).mock.calls.length).toBe(afterStart + 1);
  });

  it('does not re-acquire while the held lock is still live', async () => {
    const { result } = await render();
    await act(async () => {
      result.current.startAt(0);
    });

    // Visible -> visible with nothing released: the guard must hold.
    await act(async () => setVisibility('visible'));
    await act(async () => setVisibility('visible'));

    expect(jest.mocked(requestWakeLock).mock.calls.length).toBe(1);
  });

  it('does not acquire twice when two requests interleave before either resolves', async () => {
    const { result } = await render();
    await act(async () => {
      result.current.startAt(0);
    });
    jest.mocked(requestWakeLock).mockClear();

    await act(async () => {
      const held = mockSentinels[mockSentinels.length - 1];
      if (held) held.released = true;
      // Two visibility events in the same frame, before the first await settles.
      setVisibility('visible');
      setVisibility('visible');
    });

    expect(jest.mocked(requestWakeLock).mock.calls.length).toBe(1);
  });
});

describe('persistence', () => {
  it('persists the run so another surface can pick it up', async () => {
    const { result } = await render();
    act(() => result.current.startAt(1));

    expect((await timerStorage.loadRun(WORKOUT))?.idx).toBe(1);
  });

  it('clears the persisted run when the session ends', async () => {
    const { result } = await render();
    act(() => result.current.startAt(1));
    act(() => result.current.end());

    expect(await timerStorage.loadRun(WORKOUT)).toBeNull();
  });

  it('restores a run belonging to this workout on mount', async () => {
    window.localStorage.setItem(
      TIMER_STORAGE_KEY,
      JSON.stringify({
        settings: settingsWithoutLiftChange(),
        run: makeRun({
          idx: 3,
          // Queue with the setup time off: WU1 prep/set/rest, then Set 1's prep
          // at index 3 — the key names that phase by position.
          on: { liftIndex: 0, setOrdinal: 1, kind: 'prep', lift: 'Bench Press' },
          startedAt: Date.now(),
          workout: WORKOUT,
        }),
        runShape: TIMER_RUN_SHAPE,
      }),
    );

    const { result } = await render();
    expect(result.current.run?.idx).toBe(3);
    expect(result.current.running).toBe(true);
  });

  it('does not restore a run recorded against an older queue shape', async () => {
    // The same blob as above minus the shape stamp — i.e. what a browser holds
    // from before the activation phase existed. Its `idx` addresses a phase that
    // has since moved, so resuming it would count down the wrong phase against
    // the wrong `startedAt` with nothing on screen to say so.
    window.localStorage.setItem(
      TIMER_STORAGE_KEY,
      JSON.stringify({
        settings: settingsWithoutLiftChange(),
        run: {
          idx: 3,
          startedAt: Date.now(),
          pausedMs: 0,
          pausedAt: null,
          bonus: 0,
          workout: WORKOUT,
        },
      }),
    );

    const { result } = await render();
    expect(result.current.running).toBe(false);
  });

  it('ignores a run belonging to a different workout', async () => {
    window.localStorage.setItem(
      TIMER_STORAGE_KEY,
      JSON.stringify({
        settings: settingsWithoutLiftChange(),
        run: makeRun({
          idx: 3,
          on: { liftIndex: 0, setOrdinal: 1, kind: 'prep', lift: 'Bench Press' },
          startedAt: Date.now(),
          workout: { ...WORKOUT, workoutNum: 99 },
        }),
        // Stamped and anchored, so this still exercises the workout-key gate
        // rather than being rejected earlier by the shape-version or anchor checks.
        runShape: TIMER_RUN_SHAPE,
      }),
    );

    const { result } = await render();
    expect(result.current.running).toBe(false);
  });

  it('renders defaults on the first pass, before reading storage', async () => {
    // Regression: a useState initializer that read localStorage would produce a
    // different plan on the client's first render than the server just sent,
    // tripping a React hydration mismatch (caught by the timer e2e spec, where
    // the server said "40:00 estimated" and the client said "46:00"). Persisted
    // settings must arrive via the mount effect instead.
    const stored = await timerStorage.loadSettings();
    stored.preset = 'Heavy day';
    await timerStorage.saveSettings(stored);

    let firstRenderPreset: string | null = null;
    renderHook(() => {
      const timer = useWorkoutTimer(LIFTS, WORKOUT);
      firstRenderPreset ??= timer.settings.preset;
      return timer;
    });
    await settleTimerStorage();

    expect(firstRenderPreset).toBe('Standard');
  });

  it('applies persisted settings once hydrated', async () => {
    const stored = await timerStorage.loadSettings();
    stored.preset = 'Heavy day';
    await timerStorage.saveSettings(stored);

    const { result } = await render();

    expect(result.current.hydrated).toBe(true);
    expect(result.current.settings.preset).toBe('Heavy day');
  });

  it('takes the settings saved on another device over the local ones (#962)', async () => {
    const server = await timerStorage.loadSettings();
    server.preset = 'Heavy day';
    jest.mocked(fetchTimerSettings).mockResolvedValueOnce({ settings: { ...server } });

    const { result } = await render();
    await settleTimerStorage();

    expect(result.current.settings.preset).toBe('Heavy day');
    expect((await timerStorage.loadSettings()).preset).toBe('Heavy day');
  });

  it("keeps a change made while the server's settings were loading, in memory and in the cache (#962)", async () => {
    const server = { ...(await timerStorage.loadSettings()), preset: 'Heavy day' };
    let resolve: (value: { settings: Record<string, unknown> }) => void = () => undefined;
    jest.mocked(fetchTimerSettings).mockReturnValueOnce(new Promise((r) => (resolve = r)));

    const { result } = await render();
    act(() => result.current.updateSettings({ ...result.current.settings, preset: 'Standard' }));
    await act(async () => resolve({ settings: server }));
    await settleTimerStorage();

    expect(result.current.settings.preset).toBe('Standard');
    expect((await timerStorage.loadSettings()).preset).toBe('Standard');
  });

  it('saves a settings change to the server as well as locally (#962)', async () => {
    const { result } = await render();
    act(() => result.current.updateSettings({ ...result.current.settings, preset: 'Heavy day' }));
    await settleTimerStorage();

    expect((await timerStorage.loadSettings()).preset).toBe('Heavy day');
    expect(putTimerSettings).toHaveBeenCalledWith({
      settings: expect.objectContaining({ preset: 'Heavy day' }),
    });
  });

  it("adopts another tab's settings and run for this workout (#962)", async () => {
    const { result } = await render();
    act(() => result.current.startAt(0));
    await settleTimerStorage();

    // The other tab advanced the run and changed the preset; its write fires `storage` here.
    const settings = await timerStorage.loadSettings();
    settings.preset = 'Heavy day';
    const run = await timerStorage.loadRun(WORKOUT);
    if (!run) throw new Error('no stored run');
    window.localStorage.setItem(
      TIMER_STORAGE_KEY,
      JSON.stringify({ settings, run: { ...run, idx: 1, on: { ...run.on, kind: 'set' } }, runShape: TIMER_RUN_SHAPE }),
    );
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: TIMER_STORAGE_KEY }));
    });
    await settleTimerStorage();

    expect(result.current.settings.preset).toBe('Heavy day');
    expect(result.current.run?.on.kind).toBe('set');
  });

  it('ends the run here when another tab ends it (#962)', async () => {
    const { result } = await render();
    act(() => result.current.startAt(1));
    await settleTimerStorage();

    window.localStorage.setItem(
      TIMER_STORAGE_KEY,
      JSON.stringify({ settings: null, run: null, runShape: TIMER_RUN_SHAPE }),
    );
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: TIMER_STORAGE_KEY }));
    });
    await settleTimerStorage();

    expect(result.current.run).toBeNull();
    expect(result.current.running).toBe(false);
  });

  it('keeps a run ended before the read resolves ended, even with one stored', async () => {
    // Started and ended while the read was in flight, the run is `null` again — the
    // same as before the read — but the lifter ended it, so what the read found must
    // not come back.
    const { result: first, unmount } = await render();
    act(() => first.current.startAt(1));
    await settleTimerStorage();
    unmount();
    expect(await timerStorage.loadRun(WORKOUT)).not.toBeNull();

    const { result } = renderHook(() => useWorkoutTimer(LIFTS, WORKOUT));
    act(() => result.current.startAt(0));
    act(() => result.current.end());
    await settleTimerStorage();

    expect(result.current.running).toBe(false);
    expect(await timerStorage.loadRun(WORKOUT)).toBeNull();
  });

  it('moves a provisional run to the real key before the read resolves (#1571)', async () => {
    const provisional = provisionalWorkoutKey(WORKOUT.program, WORKOUT.workoutNum);
    const { result, rerender } = await mount(
      ({ workout }: { workout: TimerWorkoutKey }) => useWorkoutTimer(LIFTS, workout),
      { initialProps: { workout: provisional } },
    );
    act(() => result.current.startAt(1));

    rerender({ workout: WORKOUT });
    // Moved at once, so a save made before the read resolves lands under the real key.
    expect(result.current.run?.workout).toEqual(WORKOUT);
    act(() => result.current.togglePause());
    await settleTimerStorage();

    expect(result.current.run?.workout).toEqual(WORKOUT);
    expect((await timerStorage.loadRun(WORKOUT))?.pausedAt).not.toBeNull();
  });

  it('rebuilds the queue when settings change', async () => {
    const { result } = await render();
    expect(result.current.queue.some((p) => p.set.type === 'warmup')).toBe(true);

    const next = await timerStorage.loadSettings();
    next.behavior.skipWarmups = true;
    act(() => result.current.updateSettings(next));

    expect(result.current.queue.some((p) => p.set.type === 'warmup')).toBe(false);
  });
});

// Issue #966: the timer page and the workout-detail dock each resolve a custom
// lift's classification independently — their own `fetchCustomLifts()` call,
// bounded and caught so neither a failure nor a slow response can hold up a
// timer. If that fetch fails (or is slow) on one route and not the other, the
// two mounts of this hook — sharing the same persisted run via `ll.timer.v1` —
// could disagree about the same in-flight rest's duration. `TimerRunState`
// pins the classification a run started with so a later mount reapplies it
// rather than resolving it fresh; these tests mount the hook twice, exactly as
// the two routes do, to prove the two can no longer disagree.
describe('classification pinning across two mounts (issue #966)', () => {
  const CUSTOM_LIFT_SETS = [
    { type: 'work' as const, setLabel: 'Set 1', spec: '10 × 40 lbs' },
    { type: 'work' as const, setLabel: 'Set 2', spec: '10 × 40 lbs' },
  ];

  /** One custom lift, classified however this "route" resolved it. */
  function liftsClassifiedAs(classification: 'accessory' | undefined): TimerLiftPlan[] {
    return [{ lift: 'Cable Curls', classification, sets: CUSTOM_LIFT_SETS }];
  }

  // Queue for a single two-set lift, default settings: prep, set, rest, prep,
  // set — the trailing rest dropped. Index 2 is the rest after the first set.
  const REST_INDEX = 2;

  it('keeps a pinned rest duration even when the other mount resolves classification differently', async () => {
    // This mount's own fetchCustomLifts() succeeded: Cable Curls is an accessory.
    const mountA = await mount(() => useWorkoutTimer(liftsClassifiedAs('accessory'), WORKOUT));
    act(() => mountA.result.current.startAt(REST_INDEX));
    expect(mountA.result.current.duration).toBe(90); // the accessory rest, not 240

    // A fresh mount for the same workout — the other route, whose own fetch
    // degraded to "no opinion" for this lift. It restores the persisted run on
    // mount, the same way navigating to the other page would.
    const mountB = await mount(() => useWorkoutTimer(liftsClassifiedAs(undefined), WORKOUT));

    expect(mountB.result.current.running).toBe(true);
    expect(mountB.result.current.phase?.lift).toBe('Cable Curls');
    // The load-bearing assertion: mount B's own resolution says "no opinion",
    // which would resolve to the 240s preset. It must report mount A's pinned
    // 90s instead — the whole point of the fix.
    expect(mountB.result.current.duration).toBe(90);
  });

  // The mirror image of the primary case above — the one that motivated
  // storing a pinned "no opinion" as `null` rather than `undefined` (see the
  // field doc on `TimerRunState.classifications`). `undefined` doesn't survive
  // the JSON round trip through localStorage, so an earlier version of this fix
  // let a second mount's own (successful) resolution silently override an
  // absent pin — reopening the exact disagreement this test proves closed: the
  // pin decides, not whichever mount happens to read it, and not whichever
  // mount's fetch happened to succeed.
  it('keeps a pinned "no opinion" even when the other mount would have resolved it', async () => {
    const mountA = await mount(() => useWorkoutTimer(liftsClassifiedAs(undefined), WORKOUT));
    act(() => mountA.result.current.startAt(REST_INDEX));
    expect(mountA.result.current.duration).toBe(240); // no opinion -> the preset

    // A fresh mount whose own fetch succeeded: Cable Curls resolves 'accessory'.
    const mountB = await mount(() => useWorkoutTimer(liftsClassifiedAs('accessory'), WORKOUT));
    // The load-bearing assertion: mount B's own resolution would give 90s, but
    // the pin says "no opinion" — it must report mount A's pinned 240s instead.
    expect(mountB.result.current.duration).toBe(240);
  });

  // The bonus case the issue calls out: even on a single mount, with no second
  // route involved, a live run's classification must not drift if the *same*
  // page later resolves the lift differently — a settings refresh, or the user
  // reclassifying it mid-session while a rest is already counting down.
  it('does not re-resolve classification when the lifts prop changes under a live run', async () => {
    const { result, rerender } = await mount(
      ({ classification }: { classification: 'accessory' | undefined }) =>
        useWorkoutTimer(liftsClassifiedAs(classification), WORKOUT),
      { initialProps: { classification: 'accessory' } },
    );
    act(() => result.current.startAt(REST_INDEX));
    expect(result.current.duration).toBe(90);

    rerender({ classification: undefined });

    // Still the pinned 90s, not whatever `lifts` resolves to now.
    expect(result.current.duration).toBe(90);
  });

  // Review finding on issue #966's own PR: `startAt` must key its pin
  // carry-forward on `run.classifications` specifically, not `run` as a whole.
  // `WorkoutTimerProvider`'s `rowState` context depends on `startAt` (and
  // `startAtSet`, which depends on `startAt`) precisely because it was stable
  // across everything except a phase boundary — see that file's own docblock —
  // and `nudge`/`togglePause` both spread `run` into a new object on every
  // press, so keying on the whole object would silently reopen the per-tick
  // re-render `rowState` exists to avoid.
  it('keeps startAt and startAtSet stable across a nudge and a pause', async () => {
    // Built once, outside the render callback: `liftsClassifiedAs` returns a
    // fresh array each call, and passing it inline would make `lifts` itself
    // churn every render — confounding the one thing this test isolates
    // (`run` vs `run.classifications` in `startAt`'s own dependency array)
    // with an unrelated instability in the test's own fixture.
    const lifts = liftsClassifiedAs('accessory');
    const { result } = await mount(() => useWorkoutTimer(lifts, WORKOUT));
    act(() => result.current.startAt(REST_INDEX));

    const startAtBefore = result.current.startAt;
    const startAtSetBefore = result.current.startAtSet;

    act(() => result.current.nudge(30));
    act(() => result.current.togglePause());

    expect(result.current.startAt).toBe(startAtBefore);
    expect(result.current.startAtSet).toBe(startAtSetBefore);
  });

  // Review finding on issue #966's own PR: the queue is built from
  // `effectiveLifts`, but `effectiveLifts` itself wasn't exposed — so a
  // consumer resolving a per-lift classification for *display* (the timer
  // page's Settings tab, which reads `lift.classification` to render "Rest
  // follows …") had no pinned view to read and fell back to the route's raw
  // `lifts` prop, which can disagree with the queue/dial during a live run.
  it('exposes effectiveLifts with the pinned classification applied, for consumers other than the queue', async () => {
    const mountA = await mount(() => useWorkoutTimer(liftsClassifiedAs('accessory'), WORKOUT));
    act(() => mountA.result.current.startAt(REST_INDEX));

    // The other route's own resolution says "no opinion" — but its
    // `effectiveLifts`, not just its `queue`, must reflect the pin.
    const mountB = await mount(() => useWorkoutTimer(liftsClassifiedAs(undefined), WORKOUT));
    expect(mountB.result.current.effectiveLifts[0]?.classification).toBe('accessory');
  });
});

// spec: rule-330
describe('a button on the phone notification (#3081)', () => {
  let onMessage: ((event: MessageEvent) => void) | null = null;

  beforeEach(() => {
    onMessage = null;
    const registration = { showNotification: jest.fn(async () => undefined), getNotifications: jest.fn(async () => []) };
    Object.defineProperty(window, 'Notification', {
      configurable: true,
      value: { permission: 'granted', requestPermission: jest.fn() },
    });
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        register: jest.fn(async () => registration),
        ready: Promise.resolve(registration),
        getRegistration: jest.fn(async () => registration),
        addEventListener: (_type: string, listener: (event: MessageEvent) => void) => {
          onMessage = listener;
        },
        removeEventListener: jest.fn(),
      },
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(window, 'Notification');
    Reflect.deleteProperty(navigator, 'serviceWorker');
  });

  /** A tap as the service worker posts it, `at` its time. */
  function tap(action: string, at: number) {
    act(() => {
      onMessage?.({
        data: { type: TIMER_ACTION_MESSAGE, action, at, id: `tap-${action}-${at}` },
        ports: [{ postMessage: jest.fn() }],
      } as unknown as MessageEvent);
    });
  }

  it('brings a page that fell several phases behind up to the tap, then acts', async () => {
    const { result } = await render();
    act(() => result.current.startAt(0));
    const [prep, set] = result.current.queue;
    if (!prep || !set) throw new Error('the plan starts with a prep and a set');
    const startedAt = Date.now();
    // A throttled page: the clock runs past the prep and the set with no tick.
    const at = startedAt + (prep.dur + set.dur + 5) * 1000;
    act(() => {
      jest.setSystemTime(at + 1000);
    });

    tap('pause', at);
    expect(result.current.phase?.kind).toBe('rest');
    expect(result.current.paused).toBe(true);
    expect(result.current.run?.pausedAt).toBe(at);
  });

  it("holds a tap time to the run's latest change and to now", async () => {
    const { result } = await render();
    act(() => result.current.startAt(0));
    const startedAt = Date.now();

    // From before the phase began: acts as of its start, never earlier.
    tap('pause', 0);
    expect(result.current.run?.pausedAt).toBe(startedAt);
    // From the future: acts as of now.
    act(() => {
      jest.setSystemTime(startedAt + 3000);
    });
    tap('resume', startedAt + 3_600_000);
    expect(result.current.paused).toBe(false);
    expect(result.current.run?.pausedMs).toBe(3000);

    // Paused and resumed in the page after the tap was made: never dated into the time paused.
    act(() => {
      jest.setSystemTime(startedAt + 5000);
    });
    tap('pause', startedAt + 1000);
    expect(result.current.run?.pausedAt).toBe(startedAt + 3000);
  });
});
