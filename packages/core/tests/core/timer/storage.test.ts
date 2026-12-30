import {
  TIMER_PRESET_DEFAULTS,
  TIMER_RUN_SHAPE,
  TIMER_STORAGE_KEY,
  createTimerStorage,
  defaultTimerSettings,
  hasSavedTimerSettings,
  isProvisionalWorkoutKey,
  provisionalWorkoutKey,
  sameWorkout,
} from '@src/core';
import type { KeyValueStore, TimerWorkoutKey } from '@src/core';
import { makeRun } from '../../support/timerFixtures';

/**
 * The timer's storage over the key-value port (#1634): the `ll.timer.v1` blob, its
 * validation, and the ordering an async store needs. apps/web's timerSettings.test.ts
 * covers only its localStorage implementation of the port.
 */

// The workout `makeRun` runs in.
const WORKOUT: TimerWorkoutKey = makeRun().workout;

/** An in-memory store, answering each call on a later macrotask when `slow`, as AsyncStorage does. */
function memoryStore(slow = false): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  const answer = <T>(fn: () => T) =>
    slow
      ? new Promise<T>((resolve) => setTimeout(() => resolve(fn()), 1))
      : Promise.resolve().then(fn);
  return {
    data,
    getItem: (key) => answer(() => data.get(key) ?? null),
    setItem: (key, value) => answer(() => void data.set(key, value)),
    removeItem: (key) => answer(() => void data.delete(key)),
  };
}

let store: ReturnType<typeof memoryStore>;
let storage: ReturnType<typeof createTimerStorage>;

beforeEach(() => {
  store = memoryStore();
  storage = createTimerStorage(store);
});

/** Writes a raw blob, as a build that wrote it differently would have. */
function storeBlob(blob: unknown) {
  store.data.set(TIMER_STORAGE_KEY, typeof blob === 'string' ? blob : JSON.stringify(blob));
}

describe('createTimerStorage — order and failure', () => {
  it('keeps both halves when a run save and a settings save are started together', async () => {
    const slow = memoryStore(true);
    const slowStorage = createTimerStorage(slow);
    const settings = defaultTimerSettings();
    settings.preset = 'Heavy day';
    const run = makeRun();

    // Without serializing, both would read the empty blob before either wrote, and
    // the later write would drop the earlier one's half.
    await Promise.all([slowStorage.saveRun(run), slowStorage.saveSettings(settings)]);

    expect((await slowStorage.loadSettings()).preset).toBe('Heavy day');
    expect(await slowStorage.loadRun(WORKOUT)).toEqual(run);
    const blob: unknown = JSON.parse(slow.data.get(TIMER_STORAGE_KEY) ?? 'null');
    expect(blob).toMatchObject({ runShape: TIMER_RUN_SHAPE });
  });

  it('fails open when the store rejects', async () => {
    const failing: KeyValueStore = {
      getItem: () => Promise.reject(new Error('denied')),
      setItem: () => Promise.reject(new Error('full')),
      removeItem: () => Promise.reject(new Error('denied')),
    };
    const failingStorage = createTimerStorage(failing);
    await expect(failingStorage.saveRun(makeRun())).resolves.toBeUndefined();
    await expect(failingStorage.loadRun(WORKOUT)).resolves.toBeNull();
    expect((await failingStorage.loadSettings()).preset).toBe('Standard');
  });
});

describe('settings', () => {
  it('returns defaults when nothing is stored', async () => {
    const settings = await storage.loadSettings();
    expect(settings.preset).toBe('Standard');
    expect(settings.presets.Standard).toEqual(TIMER_PRESET_DEFAULTS.Standard);
  });

  it('round-trips through saveSettings', async () => {
    const settings = await storage.loadSettings();
    settings.preset = 'Heavy day';
    settings.overrides['Bench Press'] = { restWork: 420 };
    settings.behavior.alert = 'Silent';

    await storage.saveSettings(settings);

    const reloaded = await storage.loadSettings();
    expect(reloaded.preset).toBe('Heavy day');
    expect(reloaded.overrides['Bench Press']).toEqual({ restWork: 420 });
    expect(reloaded.behavior.alert).toBe('Silent');
  });

  it('falls back to defaults on corrupt JSON rather than throwing', async () => {
    storeBlob('{not json');
    expect((await storage.loadSettings()).preset).toBe('Standard');
  });

  it('falls back to defaults when the blob is not an object', async () => {
    storeBlob('"a string"');
    expect((await storage.loadSettings()).preset).toBe('Standard');
  });

  it('repairs a partially-written blob instead of surfacing holes', async () => {
    storeBlob({ settings: { presets: { Standard: { workSet: 90 } } } });

    const settings = await storage.loadSettings();
    expect(settings.presets.Standard?.workSet).toBe(90);
    expect(settings.presets.Standard?.restWork).toBe(TIMER_PRESET_DEFAULTS.Standard?.restWork);
  });
});

describe('run persistence', () => {
  it('round-trips a run for the same workout', async () => {
    await storage.saveRun(makeRun());
    expect((await storage.loadRun(WORKOUT))?.idx).toBe(2);
  });

  it('does not restore a run belonging to a different workout', async () => {
    await storage.saveRun(makeRun());

    expect(await storage.loadRun({ ...WORKOUT, workoutNum: 4 })).toBeNull();
    expect(await storage.loadRun({ ...WORKOUT, macrocycleNum: 2 })).toBeNull();
    expect(await storage.loadRun({ ...WORKOUT, program: 'leangains' })).toBeNull();
  });

  it('clears the run when saved as null', async () => {
    await storage.saveRun(makeRun());
    await storage.saveRun(null);
    expect(await storage.loadRun(WORKOUT)).toBeNull();
  });

  it('preserves settings when the run changes, and vice versa', async () => {
    const settings = await storage.loadSettings();
    settings.preset = 'Light day';
    await storage.saveSettings(settings);

    await storage.saveRun(makeRun());
    expect((await storage.loadSettings()).preset).toBe('Light day');

    const updated = await storage.loadSettings();
    updated.behavior.countUp = false;
    await storage.saveSettings(updated);
    expect((await storage.loadRun(WORKOUT))?.idx).toBe(2);
  });

  it.each([
    // Carries a valid anchor so the rejection is the missing key, not the anchor guard.
    ['a missing workout key', { idx: 1, on: { liftIndex: 0, setOrdinal: 1, kind: 'set', lift: 'Bench Press' }, startedAt: 1, pausedMs: 0, pausedAt: null, bonus: 0 }],
    ['a non-numeric idx', { ...makeRun(), idx: 'two' }],
    ['a negative idx', { ...makeRun(), idx: -1 }],
    ['a NaN startedAt', { ...makeRun(), startedAt: Number.NaN }],
    ['a non-null non-numeric pausedAt', { ...makeRun(), pausedAt: 'yes' }],
    ['a malformed workout key', { ...makeRun(), workout: { program: '531' } }],
    // The anchor is what a rebuilt queue re-derives `idx` from (#980); without a
    // valid one the run cannot be placed.
    ['no anchor', { ...makeRun(), on: undefined }],
    ['a malformed anchor', { ...makeRun(), on: { liftIndex: 0, setOrdinal: 0 } }],
    ['an anchor of an unknown kind', { ...makeRun(), on: { liftIndex: 0, setOrdinal: 0, kind: 'cooldown', lift: 'Bench Press' } }],
    ['an anchor with no lift name', { ...makeRun(), on: { liftIndex: 0, setOrdinal: 0, kind: 'set' } }],
    ['a malformed start phase', { ...makeRun(), startedFrom: { liftIndex: 0, setOrdinal: 0 } }],
  ])('rejects a persisted run with %s', async (_label, run) => {
    // `runShape` is written deliberately: without it `loadRun` would bail on the
    // shape-version check before the run's fields were ever validated, and every
    // case here would pass even if that validation were deleted.
    storeBlob({ settings: null, run, runShape: TIMER_RUN_SHAPE });
    expect(await storage.loadRun(WORKOUT)).toBeNull();
  });

  // Where the lifter started the run (#2731) survives a reload; a run saved before it has none.
  it('round-trips the phase a run started at, and accepts a run without one', async () => {
    const startedFrom = { liftIndex: 0, setOrdinal: 1, kind: 'prep' as const, lift: 'Bench Press' };
    await storage.saveRun(makeRun({ startedFrom }));
    expect((await storage.loadRun(WORKOUT))?.startedFrom).toEqual(startedFrom);
    await storage.saveRun(makeRun());
    expect((await storage.loadRun(WORKOUT))?.startedFrom).toBeUndefined();
  });

  it('accepts a paused run', async () => {
    await storage.saveRun(makeRun({ pausedAt: 1_700_000_030_000, pausedMs: 5_000 }));
    expect((await storage.loadRun(WORKOUT))?.pausedAt).toBe(1_700_000_030_000);
  });

  // --- Queue-shape versioning (#960) ---------------------------------------

  it('drops a run recorded against an older queue shape', async () => {
    // Exactly the blob a browser holds from before the activation phase existed:
    // a structurally valid run for this workout, with no `runShape`. Its `idx`
    // now addresses a different phase, and `startedAt` would be applied to that
    // phase's duration — a silently wrong countdown rather than a visible one.
    storeBlob({ settings: null, run: makeRun() });
    expect(await storage.loadRun(WORKOUT)).toBeNull();
  });

  it('drops a run stamped with a different shape version', async () => {
    storeBlob({ settings: null, run: makeRun(), runShape: TIMER_RUN_SHAPE - 1 });
    expect(await storage.loadRun(WORKOUT)).toBeNull();
  });

  // #1741: a rest-pause set's mini-sets and stage rests changed the queue for a given plan, so a
  // shape-6 run, saved during that set's rest, would resume on the first stage rest. It is dropped.
  it('drops a run saved before rest-pause sets were timed', async () => {
    storeBlob({ settings: null, run: makeRun(), runShape: 6 });
    expect(await storage.loadRun(WORKOUT)).toBeNull();
  });

  it('stamps the current shape when it writes a run', async () => {
    await storage.saveRun(makeRun());
    const raw: unknown = JSON.parse(store.data.get(TIMER_STORAGE_KEY) ?? '{}');
    expect(raw).toMatchObject({ runShape: TIMER_RUN_SHAPE });
    expect((await storage.loadRun(WORKOUT))?.idx).toBe(2);
  });

  it('keeps the run resumable across a settings write', async () => {
    // `saveSettings` rewrites the whole blob, so it has to carry `runShape`
    // forward — dropping it would silently end every session the moment the
    // lifter changed a duration on the Settings tab.
    await storage.saveRun(makeRun());
    await storage.saveSettings(await storage.loadSettings());
    expect((await storage.loadRun(WORKOUT))?.idx).toBe(2);
  });
});

// Issue #966: the timer page and the workout-detail dock each resolve a custom
// lift's classification independently, so the same in-flight rest could end at
// a different time on each surface. `classifications` pins the answer a run
// started with so a later `loadRun` — on either route — hands back the same map
// rather than letting the reapplying route re-resolve it.
describe('run persistence — classifications', () => {
  it('round-trips a classifications map for the same workout', async () => {
    await storage.saveRun(makeRun({ classifications: { 'Cable Curls': 'accessory' } }));
    expect((await storage.loadRun(WORKOUT))?.classifications).toEqual({ 'Cable Curls': 'accessory' });
  });

  // A run persisted by a build before this field existed has no `classifications`
  // key at all — it must still restore (losing only the pinning this field adds,
  // not the run itself), the same graceful-degrade contract `loadSettings` already
  // gives the settings half of this blob.
  // These three carry `runShape` deliberately. Their subject is the
  // `classifications` field's leniency (#966), not queue-shape versioning (#960) —
  // and without the stamp `loadRun` would drop each blob before the
  // classifications were ever normalized, so they would pass for a reason that has
  // nothing to do with what they assert.
  it('defaults to an empty map for a run persisted without this field', async () => {
    storeBlob({
      settings: null,
      run: {
        idx: 3,
        on: { liftIndex: 0, setOrdinal: 1, kind: 'prep', lift: 'Bench Press' },
        startedAt: 1,
        pausedMs: 0,
        pausedAt: null,
        bonus: 0,
        workout: WORKOUT,
      },
      runShape: TIMER_RUN_SHAPE,
    });

    const run = await storage.loadRun(WORKOUT);
    expect(run).not.toBeNull();
    expect(run?.classifications).toEqual({});
  });

  it('degrades a malformed classifications value to an empty map rather than rejecting the run', async () => {
    storeBlob({
      settings: null,
      run: { ...makeRun(), classifications: 'not a map' },
      runShape: TIMER_RUN_SHAPE,
    });

    const run = await storage.loadRun(WORKOUT);
    expect(run).not.toBeNull();
    expect(run?.classifications).toEqual({});
  });

  it('drops an invalid classification value while keeping the valid entries', async () => {
    storeBlob({
      settings: null,
      run: {
        ...makeRun(),
        // 'push' is not a real LiftClassification.
        classifications: { 'Cable Curls': 'accessory', 'Overhead Press': 'push' },
      },
      runShape: TIMER_RUN_SHAPE,
    });

    expect((await storage.loadRun(WORKOUT))?.classifications).toEqual({ 'Cable Curls': 'accessory' });
  });

  // A pinned "no opinion" must survive the save → store → load round trip. `null`,
  // not `undefined`, is what makes that possible — `JSON.stringify` drops an
  // `undefined`-valued key but keeps a `null`-valued one, so the pin stays
  // distinguishable from "never pinned" (key absent) on the other side.
  it('round-trips a pinned "no opinion" (null) through save and load', async () => {
    await storage.saveRun(makeRun({ classifications: { 'Cable Curls': null } }));

    const run = await storage.loadRun(WORKOUT);
    expect(Object.prototype.hasOwnProperty.call(run?.classifications, 'Cable Curls')).toBe(true);
    expect(run?.classifications['Cable Curls']).toBeNull();
  });
});

describe('hasSavedTimerSettings', () => {
  it('is true only for a blob holding settings', () => {
    expect(hasSavedTimerSettings(JSON.stringify({ settings: defaultTimerSettings(), run: null }))).toBe(true);
    expect(hasSavedTimerSettings(JSON.stringify({ settings: null, run: null }))).toBe(false);
    expect(hasSavedTimerSettings(JSON.stringify({ run: null }))).toBe(false);
    expect(hasSavedTimerSettings(null)).toBe(false);
    expect(hasSavedTimerSettings('not json')).toBe(false);
    expect(hasSavedTimerSettings('[]')).toBe(false);
  });
});

describe('sameWorkout', () => {
  it('compares all three identifiers', () => {
    expect(sameWorkout(WORKOUT, { ...WORKOUT })).toBe(true);
    expect(sameWorkout(WORKOUT, { ...WORKOUT, workoutNum: 9 })).toBe(false);
  });

  it('matches by the macrocycle id when both keys carry one, whatever the number (#1198)', () => {
    const withId = { ...WORKOUT, macrocycleId: 'mc-a' };
    expect(sameWorkout(withId, { ...withId, macrocycleNum: 2 })).toBe(true);
    expect(sameWorkout(withId, { ...withId, macrocycleId: 'mc-b' })).toBe(false);
    expect(sameWorkout(withId, { ...withId, macrocycleId: 'mc-a', workoutNum: 9 })).toBe(false);
  });

  it('falls back to the number when either key has no id (#1198)', () => {
    const withId = { ...WORKOUT, macrocycleId: 'mc-a' };
    expect(sameWorkout(WORKOUT, withId)).toBe(true);
    expect(sameWorkout(withId, { ...WORKOUT, macrocycleNum: 2 })).toBe(false);
  });
});

describe('run persistence across a renumbering (#1198)', () => {
  it('restores a run keyed by id after its macrocycle is renumbered', async () => {
    await storage.saveRun(makeRun({ workout: { ...WORKOUT, macrocycleId: 'mc-a' } }));
    const renumbered = { ...WORKOUT, macrocycleNum: 2, macrocycleId: 'mc-a' };
    expect((await storage.loadRun(renumbered))?.workout).toEqual(renumbered);
    expect(await storage.loadRun({ ...WORKOUT, macrocycleId: 'mc-b' })).toBeNull();
  });

  it('adopts the caller key for a run saved before ids, so the next save carries the id', async () => {
    await storage.saveRun(makeRun());
    const keyed = { ...WORKOUT, macrocycleId: 'mc-a' };
    const run = await storage.loadRun(keyed);
    expect(run?.workout).toEqual(keyed);
    if (run) await storage.saveRun(run);
    expect((await storage.loadRun({ ...keyed, macrocycleNum: 2 }))?.idx).toBe(2);
  });

  it('drops a run whose stored id is not a string', async () => {
    storeBlob({ run: { ...makeRun(), workout: { ...WORKOUT, macrocycleId: 7 } }, runShape: TIMER_RUN_SHAPE });
    expect(await storage.loadRun(WORKOUT)).toBeNull();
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
