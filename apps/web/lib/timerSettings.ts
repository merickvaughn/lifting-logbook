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

import { createTimerStorage, TIMER_STORAGE_KEY } from '@lifting-logbook/core';
import { saveTimerSettings as saveSettings, syncTimerSettings as syncSettings } from '@lifting-logbook/view-models/timer';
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
// Server copy (#962). The rules live in packages/view-models (`timerSettingsSync`), shared with
// the mobile timer (#3149); this binds them to the web's client, localStorage and error log.
// ---------------------------------------------------------------------------

// Calls through rather than holding the functions, so a test that mocks `./client-api` mocks these.
const server = {
  fetchTimerSettings: () => fetchTimerSettings(),
  putTimerSettings: (body: Parameters<typeof putTimerSettings>[0]) => putTimerSettings(body),
};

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

const local = {
  hasSaved: hasLocalSettings,
  load: () => timerStorage.loadSettings(),
  save: (settings: TimerSettings) => timerStorage.saveSettings(settings),
};

// A save failure logs with two arguments, as before the move to view-models, so the tests'
// `toHaveBeenCalledWith('putTimerSettings', err)` stays exact; only the sync upload passes a context.
function logUploadError(err: unknown, context?: { action: string }): void {
  if (context) logClientError('putTimerSettings', err, context);
  else logClientError('putTimerSettings', err);
}

/** The server's settings, normalized, or null when the local ones stand: see `syncTimerSettings` in view-models. */
export function syncTimerSettings(): Promise<TimerSettings | null> {
  return syncSettings(server, local, logUploadError);
}

/** Saves to the local cache at once, then to the server, best-effort. */
export function saveTimerSettings(settings: TimerSettings): Promise<void> {
  return saveSettings(settings, server, local, logUploadError);
}
