// Web persistence for the rest timer: the `KeyValueStore` port from
// @lifting-logbook/core, implemented over localStorage, and the timer's storage bound
// to it. What is stored, and how a stored blob is validated, lives in core
// (`createTimerStorage`), so mobile reads the same `ll.timer.v1` blob through
// AsyncStorage (ADR-050 decision 3).
//
// This module is the ONLY seam in apps/web that touches the timer's storage, local
// and, for the settings, on the server (#962, ADR-035 Amendment 9).
//
// Storage failures (quota exceeded, disabled storage, corrupted JSON) fail open
// silently rather than routing through logClientError — that helper is scoped to API
// mutation failures and beacons every call, so sending it a benign browser condition
// would spam telemetry for something that is not a production incident.

import { createTimerStorage, normalizeTimerSettings, TIMER_STORAGE_KEY } from '@lifting-logbook/core';
import type { KeyValueStore, TimerSettings } from '@lifting-logbook/core';
import { fetchTimerSettings, putTimerSettings } from './client-api';
import { logClientError } from './log-client-error';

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

// ---------------------------------------------------------------------------
// Server copy (#962). The settings follow the lifter between devices through
// GET/PUT /users/me/settings/timer; `ll.timer.v1` stays the cache the timer reads first,
// so it keeps working on a dead connection mid-workout. The run never leaves the browser.
// ---------------------------------------------------------------------------

/** Whether this browser has settings the lifter saved, as opposed to none (read as defaults). */
function hasLocalSettings(): boolean {
  try {
    const raw = window.localStorage.getItem(TIMER_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return typeof parsed === 'object' && parsed !== null && (parsed as { settings?: unknown }).settings != null;
  } catch {
    return false;
  }
}

/**
 * The server's settings, normalized, or null when the local ones stand. The caller writes them
 * to the local cache when it applies them: not here, where a change the lifter made while this
 * was in flight would be overwritten in the cache by the older server copy. A lifter whose server copy is empty but who saved settings in this browser
 * uploads them once, so moving to the server loses nothing. An unreachable server leaves the
 * local settings in place: that is an offline timer, not an error to report.
 */
export async function syncTimerSettings(): Promise<TimerSettings | null> {
  let stored: Record<string, unknown> | null;
  try {
    ({ settings: stored } = await fetchTimerSettings());
  } catch {
    return null;
  }
  if (stored !== null) return normalizeTimerSettings(stored);
  if (hasLocalSettings()) {
    const local = await timerStorage.loadSettings();
    await putTimerSettings({ settings: { ...local } }).catch((err: unknown) =>
      logClientError('putTimerSettings', err, { action: 'upload-local' }),
    );
  }
  return null;
}

/** Saves to the local cache at once, then to the server, best-effort. */
export async function saveTimerSettings(settings: TimerSettings): Promise<void> {
  await timerStorage.saveSettings(settings);
  await putTimerSettings({ settings: { ...settings } }).catch((err: unknown) =>
    logClientError('putTimerSettings', err),
  );
}
