import {
  TIMER_RUN_SHAPE,
  TIMER_STORAGE_KEY,
  createTimerStorage,
  defaultTimerSettings,
  isProvisionalWorkoutKey,
  provisionalWorkoutKey,
} from '@src/core';
import type { KeyValueStore, TimerRunState, TimerWorkoutKey } from '@src/core';

/**
 * The timer's storage over the key-value port (#1634). The blob's validation is
 * covered through web's localStorage store in apps/web's timerSettings.test.ts; this
 * covers what only an async store exposes.
 */

const WORKOUT: TimerWorkoutKey = { program: '531', macrocycleNum: 1, workoutNum: 3 };

function makeRun(overrides: Partial<TimerRunState> = {}): TimerRunState {
  return {
    idx: 2,
    on: { liftIndex: 0, setOrdinal: 1, kind: 'set', lift: 'Bench Press' },
    startedAt: 1_700_000_000_000,
    pausedMs: 0,
    pausedAt: null,
    bonus: 0,
    workout: WORKOUT,
    classifications: {},
    ...overrides,
  };
}

/** A store that answers each call on a later macrotask, as AsyncStorage does. */
function slowStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  const later = <T>(fn: () => T) =>
    new Promise<T>((resolve) => setTimeout(() => resolve(fn()), 1));
  return {
    data,
    getItem: (key) => later(() => data.get(key) ?? null),
    setItem: (key, value) => later(() => void data.set(key, value)),
    removeItem: (key) => later(() => void data.delete(key)),
  };
}

describe('createTimerStorage', () => {
  it('keeps both halves when a run save and a settings save are started together', async () => {
    const store = slowStore();
    const storage = createTimerStorage(store);
    const settings = defaultTimerSettings();
    settings.preset = 'Heavy day';
    const run = makeRun();

    // Without serializing, both would read the empty blob before either wrote, and
    // the later write would drop the earlier one's half.
    await Promise.all([storage.saveRun(run), storage.saveSettings(settings)]);

    expect((await storage.loadSettings()).preset).toBe('Heavy day');
    expect(await storage.loadRun(WORKOUT)).toEqual(run);
    const blob: unknown = JSON.parse(store.data.get(TIMER_STORAGE_KEY) ?? 'null');
    expect(blob).toMatchObject({ runShape: TIMER_RUN_SHAPE });
  });

  it('fails open when the store rejects', async () => {
    const failing: KeyValueStore = {
      getItem: () => Promise.reject(new Error('denied')),
      setItem: () => Promise.reject(new Error('full')),
      removeItem: () => Promise.reject(new Error('denied')),
    };
    const storage = createTimerStorage(failing);
    await expect(storage.saveRun(makeRun())).resolves.toBeUndefined();
    await expect(storage.loadRun(WORKOUT)).resolves.toBeNull();
    expect((await storage.loadSettings()).preset).toBe('Standard');
  });
});

describe('provisionalWorkoutKey', () => {
  it('makes a key no other call matches, which isProvisionalWorkoutKey recognizes', () => {
    const a = provisionalWorkoutKey('531', 2);
    const b = provisionalWorkoutKey('531', 2);
    expect(a.macrocycleId).not.toBe(b.macrocycleId);
    expect(isProvisionalWorkoutKey(a)).toBe(true);
    expect(isProvisionalWorkoutKey(WORKOUT)).toBe(false);
  });
});
