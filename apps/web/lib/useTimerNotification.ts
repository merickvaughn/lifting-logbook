import { useCallback, useEffect, useRef, useState } from 'react';
import type { TimerPhase, TimerRunState } from '@lifting-logbook/core';
import { logClientError } from './log-client-error';
import {
  TIMER_ACTION_MESSAGE,
  TIMER_NOTIFICATION_TAG,
  isTimerNotificationAction,
  timerNotificationContent,
} from './timerNotification';
import type { TimerNotificationAction } from './timerNotification';

/**
 * The workout timer's phone notification (#3081): shows it while a run is active, replaces it at
 * each change, removes it when the run ends or the setting is turned off, and applies its buttons.
 */

/** `unsupported` where the browser has no notifications or service workers (and on the server). */
export type TimerNotificationPermission = 'unsupported' | NotificationPermission;

/** Set once the permission has been asked at a Start, so it is asked at most once (#3081). */
export const NOTIFY_ASKED_KEY = 'll.timer.notifyAsked';
/** The last button tap applied, so a tap that reaches two pages is applied once. */
const NOTIFY_HANDLED_KEY = 'll.timer.notifyHandled';

function supported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window && 'serviceWorker' in navigator;
}

function readPermission(): TimerNotificationPermission {
  return supported() ? Notification.permission : 'unsupported';
}

/** Runs `apply` unless the tap `id` was applied already, here or in another tab. */
function applyOnce(id: string, apply: () => void): void {
  if (id && localStorage.getItem(NOTIFY_HANDLED_KEY) === id) return;
  if (id) localStorage.setItem(NOTIFY_HANDLED_KEY, id);
  apply();
}

/** Closes the timer's notification, if the service worker is registered at all. */
async function closeTimerNotification(): Promise<void> {
  const registration = await navigator.serviceWorker.getRegistration();
  const shown = (await registration?.getNotifications({ tag: TIMER_NOTIFICATION_TAG })) ?? [];
  shown.forEach((notification) => notification.close());
}

export interface UseTimerNotificationArgs {
  /** The `notify` setting. */
  enabled: boolean;
  run: TimerRunState | null;
  phase: TimerPhase | null;
  /** The saved run has been read: a button tap carried in the address waits for it. */
  hydrated: boolean;
  /** Applies a button tap to the run, as of `at` (epoch ms). */
  apply: (action: TimerNotificationAction, at: number) => void;
}

export interface TimerNotificationControls {
  permission: TimerNotificationPermission;
  /**
   * Asks the browser's permission, from a tap: at the first Start (`once`), or from turning the
   * setting on. Never on page load, which Chrome blocks and lifters dislike. The caller checks
   * that the setting is on.
   */
  askPermission: (options?: { once?: boolean }) => void;
}

export function useTimerNotification({
  enabled,
  run,
  phase,
  hydrated,
  apply,
}: UseTimerNotificationArgs): TimerNotificationControls {
  // Read after mount: the server has no Notification, and the first render must match its markup.
  const [permission, setPermission] = useState<TimerNotificationPermission>('unsupported');
  useEffect(() => {
    setPermission(readPermission());
    // Allowed or blocked in the browser's site settings, the page learns it on coming back.
    const reread = () => {
      if (document.visibilityState === 'visible') setPermission(readPermission());
    };
    document.addEventListener('visibilitychange', reread);
    return () => document.removeEventListener('visibilitychange', reread);
  }, []);
  const active = enabled && permission === 'granted';

  // The caller says whether the setting is on: turning it on asks in the same tap, before the
  // setting has re-rendered here.
  const askPermission = useCallback(({ once = false }: { once?: boolean } = {}) => {
    if (!supported() || Notification.permission !== 'default') return;
    if (once && localStorage.getItem(NOTIFY_ASKED_KEY) !== null) return;
    localStorage.setItem(NOTIFY_ASKED_KEY, '1');
    Notification.requestPermission().then(setPermission, (error: unknown) =>
      logClientError('timerNotificationPermission', error),
    );
  }, []);

  const registrationRef = useRef<Promise<ServiceWorkerRegistration> | null>(null);
  useEffect(() => {
    if (!active || registrationRef.current) return;
    registrationRef.current = navigator.serviceWorker
      .register('/sw.js')
      .then(() => navigator.serviceWorker.ready);
    registrationRef.current.catch((error: unknown) => {
      registrationRef.current = null;
      logClientError('timerNotificationRegister', error);
    });
  }, [active]);

  // The phase the notification last showed, as `idx:startedAt`: a new one is a phase that began.
  const shownRef = useRef<string | null>(null);
  useEffect(() => {
    if (!supported()) return;
    if (!active || !run || !phase) {
      shownRef.current = null;
      closeTimerNotification().catch((error: unknown) => logClientError('timerNotificationClose', error));
      return;
    }
    const registration = registrationRef.current;
    if (!registration) return;
    const phaseKey = `${run.idx}:${run.startedAt}`;
    const began = shownRef.current !== null && shownRef.current !== phaseKey;
    shownRef.current = phaseKey;
    // In front, the page beeps and speaks for itself; the notification sounds only for a phase
    // that began while the page was hidden (#3081).
    const alert = began && document.visibilityState === 'hidden';
    const { title, options } = timerNotificationContent(phase, run, Date.now(), {
      url: window.location.pathname,
      alert,
    });
    registration
      .then((ready) => ready.showNotification(title, options))
      .catch((error: unknown) => logClientError('timerNotificationShow', error));
  }, [active, run, phase]);

  // A button tap, from the service worker. The answer on the port tells it this page handled it.
  const applyRef = useRef(apply);
  const runLiveRef = useRef(run);
  useEffect(() => {
    applyRef.current = apply;
    runLiveRef.current = run;
  }, [apply, run]);
  useEffect(() => {
    if (!supported()) return;
    function onMessage(event: MessageEvent) {
      const data: unknown = event.data;
      if (typeof data !== 'object' || data === null) return;
      const { type, action, at, id } = data as Record<string, unknown>;
      if (type !== TIMER_ACTION_MESSAGE || !isTimerNotificationAction(action)) return;
      const live = runLiveRef.current !== null && typeof at === 'number';
      if (live) applyOnce(typeof id === 'string' ? id : '', () => applyRef.current(action, at));
      event.ports[0]?.postMessage(live);
    }
    const container = navigator.serviceWorker;
    container.addEventListener('message', onMessage);
    return () => container.removeEventListener('message', onMessage);
  }, []);

  // A tap with no page open to take it opens this page with the action in its address.
  useEffect(() => {
    if (!hydrated) return;
    const params = new URLSearchParams(window.location.search);
    const action = params.get('timerAction');
    if (!isTimerNotificationAction(action)) return;
    const at = Number(params.get('at'));
    const id = params.get('id') ?? '';
    ['timerAction', 'at', 'id'].forEach((key) => params.delete(key));
    const query = params.toString();
    window.history.replaceState(
      window.history.state,
      '',
      `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`,
    );
    if (runLiveRef.current !== null && Number.isFinite(at)) applyOnce(id, () => applyRef.current(action, at));
  }, [hydrated]);

  return { permission, askPermission };
}
