import { TIMER_RUN_SHAPE, TIMER_STORAGE_KEY } from '@lifting-logbook/core';
import type { TimerRunState, TimerWorkoutKey } from '@lifting-logbook/core';
import {
  localStorageKeyValueStore,
  saveTimerSettings,
  syncTimerSettings,
  timerStorage,
} from '../timerSettings';

jest.mock('../client-api', () => ({
  fetchTimerSettings: jest.fn(),
  putTimerSettings: jest.fn(async (body: { settings: unknown }) => body),
}));
jest.mock('../log-client-error', () => ({ logClientError: jest.fn() }));

import { fetchTimerSettings, putTimerSettings } from '../client-api';
import { logClientError } from '../log-client-error';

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

// The server copy (#962).
describe('syncTimerSettings and saveTimerSettings', () => {
  beforeEach(() => jest.clearAllMocks());

  async function saveLocal(preset: string) {
    const settings = await timerStorage.loadSettings();
    settings.preset = preset;
    await timerStorage.saveSettings(settings);
    return settings;
  }

  it("returns the server's settings, leaving the local cache for the caller to write", async () => {
    await saveLocal('Standard');
    const server = { ...(await timerStorage.loadSettings()), preset: 'Heavy day' };
    jest.mocked(fetchTimerSettings).mockResolvedValue({ settings: server });

    expect((await syncTimerSettings())?.preset).toBe('Heavy day');
    expect((await timerStorage.loadSettings()).preset).toBe('Standard');
    expect(putTimerSettings).not.toHaveBeenCalled();
  });

  it('uploads settings saved in this browser once, when the server has none', async () => {
    await saveLocal('Heavy day');
    jest.mocked(fetchTimerSettings).mockResolvedValue({ settings: null });

    expect(await syncTimerSettings()).toBeNull();
    expect(putTimerSettings).toHaveBeenCalledTimes(1);
    expect(putTimerSettings).toHaveBeenCalledWith({ settings: expect.objectContaining({ preset: 'Heavy day' }) });
  });

  it('uploads nothing when neither copy has settings', async () => {
    jest.mocked(fetchTimerSettings).mockResolvedValue({ settings: null });

    expect(await syncTimerSettings()).toBeNull();
    expect(putTimerSettings).not.toHaveBeenCalled();
  });

  it('keeps the local settings, reporting nothing, when the server is unreachable', async () => {
    await saveLocal('Heavy day');
    jest.mocked(fetchTimerSettings).mockRejectedValue(new TypeError('Failed to fetch'));

    expect(await syncTimerSettings()).toBeNull();
    expect((await timerStorage.loadSettings()).preset).toBe('Heavy day');
    expect(logClientError).not.toHaveBeenCalled();
  });

  it('saves locally even when the server save fails, and reports the failure', async () => {
    const settings = { ...(await timerStorage.loadSettings()), preset: 'Heavy day' };
    const failure = new Error('offline');
    jest.mocked(putTimerSettings).mockRejectedValueOnce(failure);

    await saveTimerSettings(settings);

    expect((await timerStorage.loadSettings()).preset).toBe('Heavy day');
    expect(logClientError).toHaveBeenCalledWith('putTimerSettings', failure);
  });
});
