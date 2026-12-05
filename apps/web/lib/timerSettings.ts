// Web persistence for the rest timer: the `KeyValueStore` port from
// @lifting-logbook/core, implemented over localStorage, and the timer's storage bound
// to it. What is stored, and how a stored blob is validated, lives in core
// (`createTimerStorage`), so mobile reads the same `ll.timer.v1` blob through
// AsyncStorage (ADR-050 decision 3).
//
// This module is the ONLY seam in apps/web that touches the timer's storage, so
// moving timer settings server-side later (#962) stays a one-file change here.
//
// Storage failures (quota exceeded, disabled storage, corrupted JSON) fail open
// silently rather than routing through logClientError — that helper is scoped to API
// mutation failures and beacons every call, so sending it a benign browser condition
// would spam telemetry for something that is not a production incident.

import { createTimerStorage } from '@lifting-logbook/core';
import type {
  KeyValueStore,
  TimerRunState,
  TimerSettings,
  TimerWorkoutKey,
} from '@lifting-logbook/core';

export {
  TIMER_RUN_SHAPE,
  TIMER_STORAGE_KEY,
  isProvisionalWorkoutKey,
  provisionalWorkoutKey,
  sameWorkout,
} from '@lifting-logbook/core';

/**
 * The port over `window.localStorage`, resolving at once. Rejects where storage
 * throws (a SecurityError when it is disabled, QuotaExceededError when full), and
 * on the server, where there is none; the timer's storage treats both as empty.
 */
export const localStorageKeyValueStore: KeyValueStore = {
  async getItem(key) {
    return window.localStorage.getItem(key);
  },
  async setItem(key, value) {
    window.localStorage.setItem(key, value);
  },
  async removeItem(key) {
    window.localStorage.removeItem(key);
  },
};

/** The one timer storage for this page, so its saves run in order. */
export const timerStorage = createTimerStorage(localStorageKeyValueStore);

/** Settings as persisted, normalized to a complete, usable blob. Never rejects. */
export function loadTimerSettings(): Promise<TimerSettings> {
  return timerStorage.loadSettings();
}

/** Persists settings, leaving any in-flight run untouched. */
export function saveTimerSettings(settings: TimerSettings): Promise<void> {
  return timerStorage.saveSettings(settings);
}

/** The persisted run, but only if it belongs to `workout`. */
export function loadTimerRun(workout: TimerWorkoutKey): Promise<TimerRunState | null> {
  return timerStorage.loadRun(workout);
}

/** Persists the run, leaving settings untouched. `null` ends the session. */
export function saveTimerRun(run: TimerRunState | null): Promise<void> {
  return timerStorage.saveRun(run);
}
