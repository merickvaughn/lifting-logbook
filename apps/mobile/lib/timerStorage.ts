// The timer's storage on the phone (#3110): core's `KeyValueStore` port over files in the app's
// document folder, and the timer's storage bound to it. What is stored, and how a stored blob is
// checked, lives in core (`createTimerStorage`), so the phone keeps the same `ll.timer.v1` blob the
// web keeps in localStorage (ADR-050 decision 3). The settings' server copy is the web's rule too,
// from view-models (`syncTimerSettings`, #962), bound here to the phone's client.
//
// A file rather than AsyncStorage: the app already has expo-file-system, and the blob is one small
// JSON file read once per screen. A storage failure reads as no saved timer, as on the web.
import { createTimerStorage, TIMER_STORAGE_KEY } from '@lifting-logbook/core';
import type { KeyValueStore, TimerSettings } from '@lifting-logbook/core';
import type { ApiClient } from '@lifting-logbook/api-client';
import {
  saveTimerSettings as saveSettings,
  syncTimerSettings as syncSettings,
} from '@lifting-logbook/view-models/timer';
import { File, Paths } from 'expo-file-system';

function fileFor(key: string): File {
  return new File(Paths.document, `${key}.json`);
}

/** The port over one file per key in the app's document folder. */
export const fileKeyValueStore: KeyValueStore = {
  async getItem(key) {
    const file = fileFor(key);
    return file.exists ? file.text() : null;
  },
  async setItem(key, value) {
    const file = fileFor(key);
    if (!file.exists) file.create();
    file.write(value);
  },
  async removeItem(key) {
    const file = fileFor(key);
    if (file.exists) file.delete();
  },
};

/** The one timer storage for the app, so its saves run in order. */
export const timerStorage = createTimerStorage(fileKeyValueStore);

/** Whether the lifter saved settings on this phone, as opposed to none (read as defaults). */
async function hasSavedSettings(): Promise<boolean> {
  try {
    // Behind the storage's queue, so a save still in flight is seen.
    await timerStorage.loadSettings();
    const raw = await fileKeyValueStore.getItem(TIMER_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return typeof parsed === 'object' && parsed !== null && (parsed as { settings?: unknown }).settings != null;
  } catch {
    return false;
  }
}

const local = {
  hasSaved: hasSavedSettings,
  load: () => timerStorage.loadSettings(),
  save: (settings: TimerSettings) => timerStorage.saveSettings(settings),
};

/** A failed upload of the settings: logged, as the app has no client-error beacon yet. */
function logUploadError(err: unknown, context?: { action: string }): void {
  console.warn('[timer] putTimerSettings failed', context?.action ?? 'save', err);
}

/** The settings saved on another device, or null when the phone's stand (`syncTimerSettings`). */
export function syncTimerSettings(client: ApiClient): Promise<TimerSettings | null> {
  return syncSettings(client, local, logUploadError);
}

/** Saves on the phone at once, then on the server, best-effort. */
export function saveTimerSettings(client: ApiClient, settings: TimerSettings): Promise<void> {
  return saveSettings(settings, client, local, logUploadError);
}
