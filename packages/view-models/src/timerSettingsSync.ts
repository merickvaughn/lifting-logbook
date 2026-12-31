// The timer settings' server copy (#962, ADR-035 Amendment 9), shared by web and mobile (#3149).
// The settings follow the lifter between devices through GET/PUT /users/me/settings/timer; the
// device's own copy (core's `ll.timer.v1` blob) stays the cache the timer reads first, so it keeps
// working on a dead connection mid-workout. The run never leaves the device.
import { normalizeTimerSettings } from '@lifting-logbook/core';
import type { TimerSettings } from '@lifting-logbook/core';
import type { PutTimerSettingsRequest, TimerSettingsResponse } from '@lifting-logbook/types';

/** The two API calls, as each app's client makes them. */
export interface TimerSettingsServer {
  fetchTimerSettings(): Promise<TimerSettingsResponse>;
  putTimerSettings(body: PutTimerSettingsRequest): Promise<unknown>;
}

/** The device's copy of the settings. */
export interface TimerSettingsLocal {
  /** Whether the lifter saved settings on this device, as opposed to none (read as defaults). */
  hasSaved(): boolean | Promise<boolean>;
  load(): Promise<TimerSettings>;
  save(settings: TimerSettings): Promise<void>;
}

/** Reports a failed upload: the app's client-error log. A failed read is an offline timer, not reported. */
export type TimerSettingsUploadError = (err: unknown, context?: { action: string }) => void;

/**
 * The server's settings, normalized, or null when the local ones stand. The caller writes them
 * to the local cache when it applies them: not here, where a change the lifter made while this
 * was in flight would be overwritten in the cache by the older server copy. A lifter whose server
 * copy is empty but who saved settings on this device uploads them once, so moving to the server
 * loses nothing. An unreachable server leaves the local settings in place: that is an offline
 * timer, not an error to report.
 */
export async function syncTimerSettings(
  server: TimerSettingsServer,
  local: TimerSettingsLocal,
  onUploadError: TimerSettingsUploadError,
): Promise<TimerSettings | null> {
  let stored: Record<string, unknown> | null;
  try {
    ({ settings: stored } = await server.fetchTimerSettings());
  } catch {
    return null;
  }
  if (stored !== null) return normalizeTimerSettings(stored);
  if (await local.hasSaved()) {
    const saved = await local.load();
    await server
      .putTimerSettings({ settings: { ...saved } })
      .catch((err: unknown) => onUploadError(err, { action: 'upload-local' }));
  }
  return null;
}

/**
 * Per device copy, the upload in flight and the newest save asked for. Keyed by the device copy,
 * which each app keeps as one module-level object, not by the API client, which the phone rebuilds
 * when its sign-in token changes.
 */
const uploads = new WeakMap<object, { tail: Promise<void>; latest: number }>();

/**
 * Saves to the local cache at once, then to the server, best-effort. Uploads go one at a time and
 * only the newest waiting one is sent (#3374): a stepper tapped five times would otherwise send five
 * PUTs at once, and an older one landing last would leave the account on an older value.
 */
export async function saveTimerSettings(
  settings: TimerSettings,
  server: TimerSettingsServer,
  local: Pick<TimerSettingsLocal, 'save'>,
  onUploadError: TimerSettingsUploadError,
): Promise<void> {
  await local.save(settings);
  const queue = uploads.get(local) ?? { tail: Promise.resolve(), latest: 0 };
  uploads.set(local, queue);
  queue.latest += 1;
  const mine = queue.latest;
  queue.tail = queue.tail.then(async () => {
    if (mine !== queue.latest) return;
    await server.putTimerSettings({ settings: { ...settings } }).catch((err: unknown) => onUploadError(err));
  });
  await queue.tail;
}
