import { TIMER_RUN_SHAPE, TIMER_STORAGE_KEY } from '@lifting-logbook/core';
import type { TimerRunState, TimerWorkoutKey } from '@lifting-logbook/core';
import { localStorageKeyValueStore, timerStorage } from '../timerSettings';

// What the blob holds and how it is validated is covered in core
// (packages/core/tests/core/timer/storage.test.ts). This covers web's half: the
// port over localStorage, and the timer storage bound to it.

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

beforeEach(() => {
  window.localStorage.clear();
});

describe('localStorageKeyValueStore', () => {
  it('reads, writes and removes through localStorage', async () => {
    await localStorageKeyValueStore.setItem('k', 'v');
    expect(window.localStorage.getItem('k')).toBe('v');
    expect(await localStorageKeyValueStore.getItem('k')).toBe('v');
    await localStorageKeyValueStore.removeItem('k');
    expect(await localStorageKeyValueStore.getItem('k')).toBeNull();
  });

  it('rejects rather than throws when storage does', async () => {
    const getItem = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('SecurityError');
    });
    await expect(localStorageKeyValueStore.getItem('k')).rejects.toThrow();
    getItem.mockRestore();
  });
});

describe('timerStorage', () => {
  it('keeps the timer under ll.timer.v1, stamped with the run shape', async () => {
    await timerStorage.saveRun(makeRun());
    const raw: unknown = JSON.parse(window.localStorage.getItem(TIMER_STORAGE_KEY) ?? '{}');
    expect(TIMER_STORAGE_KEY).toBe('ll.timer.v1');
    expect(raw).toMatchObject({ runShape: TIMER_RUN_SHAPE, run: { idx: 2 } });
    expect((await timerStorage.loadRun(WORKOUT))?.idx).toBe(2);
  });

  it('survives a storage write that throws', async () => {
    const setItem = jest
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new DOMException('QuotaExceededError');
      });

    // Fails open: the caller never sees the quota error, the value just isn't kept.
    await expect(timerStorage.saveSettings(await timerStorage.loadSettings())).resolves.toBeUndefined();
    expect(setItem).toHaveBeenCalled();

    setItem.mockRestore();
  });

  it('survives a storage read that throws', async () => {
    const getItem = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('SecurityError');
    });

    expect((await timerStorage.loadSettings()).preset).toBe('Standard');

    getItem.mockRestore();
  });
});
