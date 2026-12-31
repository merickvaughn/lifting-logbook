import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TimerPhase, TimerRunState } from '@lifting-logbook/core';
import { logClientError } from './log-client-error';
import {
  TIMER_ACTION_MESSAGE,
  TIMER_NOTIFICATION_TAG,
  isTimerNotificationAction,
  timerNotificationContent,
} from '@lifting-logbook/view-models/timer';
import type { TimerNotificationAction } from '@lifting-logbook/view-models/timer';

/**
 * The workout timer's phone notification (#3081): shows it while a run is active, replaces it at
 * each change, removes it when the run ends or the setting is turned off, and applies its buttons.
 */

/** `unsupported` where the browser has no notifications or service workers (and on the server). */
export type TimerNotificationPermission = 'unsupported' | NotificationPermission;

/** Set once the permission has been asked at a Start, so it is asked at most once (#3081). */
export const NOTIFY_ASKED_KEY = 'll.timer.notifyAsked';
/** The recent button taps applied, so a tap that reaches two pages, or one twice, acts once. */
export const NOTIFY_HANDLED_KEY = 'll.timer.notifyHandled';
const HANDLED_KEPT = 20;
/** How long the service worker may take to become active before a show is given up and logged. */
const READY_MS = 10_000;

function supported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window && 'serviceWorker' in navigator;
}

function readPermission(): TimerNotificationPermission {
  return supported() ? Notification.permission : 'unsupported';
}

// Storage can throw where it is blocked or full; the notification then forgets, and nothing else.
function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // Read as never stored: at worst the permission is asked again, or a tap repeats.
  }
}

function writeStored(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch (error) {
    logClientError('timerNotificationStorage', error, { key });
  }
}

/** Runs `apply` unless the tap `id` was applied already, here or in another tab. */
function applyOnce(id: string, apply: () => void): void {
  let handled: string[] = [];
  try {
    const parsed: unknown = JSON.parse(readStored(NOTIFY_HANDLED_KEY) ?? '[]');
    if (Array.isArray(parsed)) handled = parsed.filter((entry): entry is string => typeof entry === 'string');
  } catch {
    handled = []; // An unreadable list reads as empty.
  }
  if (id && handled.includes(id)) return;
  apply();
  // Recorded once applied, so a tap whose apply threw isn't counted as handled.
  if (id) writeStored(NOTIFY_HANDLED_KEY, JSON.stringify([...handled, id].slice(-HANDLED_KEPT)));
}

export interface UseTimerNotificationArgs {
  /** The `notify` setting. */
  enabled: boolean;
  run: TimerRunState | null;
  phase: TimerPhase | null;
  /**
   * The run came from another tab's write, not this tab's: its phase change is already sounding
   * where it was made, so it is shown here silently.
   */
  fromOtherTab: boolean;
  /** Applies a button tap to the run, as of `at` (epoch ms). */
  apply: (action: TimerNotificationAction, at: number) => void;
}

export interface TimerNotificationControls {
  permission: TimerNotificationPermission;
  /**
   * Asks the browser's permission, from a tap: at the first Start (`once`), or from turning the
   * setting on. Never on page load, which Chrome blocks and lifters dislike. The caller checks
   * that the setting is on. It never throws, so it can't stop a run from starting.
   */
  askPermission: (options?: { once?: boolean }) => void;
}

/**
 * The registration once its service worker is active, or an error after `READY_MS`: a worker that
 * registered but never activates would otherwise hold a show forever.
 */
async function activeWorker(): Promise<ServiceWorkerRegistration> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('service worker not active')), READY_MS);
  });
  try {
    return await Promise.race([navigator.serviceWorker.ready, late]);
  } finally {
    clearTimeout(timer);
  }
}

export function useTimerNotification({
  enabled,
  run,
  phase,
  fromOtherTab,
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
    try {
      if (!supported() || Notification.permission !== 'default') return;
      if (once && readStored(NOTIFY_ASKED_KEY) !== null) return;
      // A start with no tap behind it, such as a link's timed start on load (#3067), can't ask:
      // browsers refuse or ignore it. The once is kept for a start the lifter taps.
      if (once && navigator.userActivation?.isActive === false) return;
      writeStored(NOTIFY_ASKED_KEY, '1');
      // Older browsers take a callback and return nothing; the answer is read back either way.
      void Promise.resolve(Notification.requestPermission()).then(
        () => setPermission(readPermission()),
        (error: unknown) => logClientError('timerNotificationPermission', error),
      );
    } catch (error) {
      logClientError('timerNotificationPermission', error);
    }
  }, []);

  // Every show and close runs after the one before has settled, so a close started earlier can't
  // remove a notification shown later, nor a late show outlive the run.
  const chainRef = useRef<Promise<void>>(Promise.resolve());
  const enqueue = useCallback((operation: string, step: () => Promise<void>) => {
    chainRef.current = chainRef.current
      .then(step)
      .catch((error: unknown) => logClientError(operation, error));
  }, []);

  // Registered at the first show, and tried again at the next one if it failed.
  const registeredRef = useRef(false);
  const registration = useCallback(async (): Promise<ServiceWorkerRegistration | null> => {
    if (!registeredRef.current) {
      try {
        await navigator.serviceWorker.register('/sw.js');
      } catch (error) {
        logClientError('timerNotificationRegister', error);
        return null;
      }
      registeredRef.current = true;
    }
    // A worker that registered but never activates would hold the chain forever: give up, log
    // it, and register again at the next show.
    try {
      return await activeWorker();
    } catch (error) {
      registeredRef.current = false;
      throw error;
    }
  }, []);

  // Bumped after a button tap: the service worker leaves the notification showing, and a tap that
  // changed nothing is shown again as it is.
  const [tapped, setTapped] = useState(0);

  // The phase the notification last showed, as `idx:startedAt`: a new one is a phase that began.
  const shownRef = useRef<string | null>(null);
  // Whether this tab's notification is showing. Only the tab that showed it closes it, and only
  // its own: another workout's page, a page still reading its run, or a tab whose run another tab
  // replaced leaves the one showing alone. `owner` marks this tab's in the notification's data.
  const ownsRef = useRef(false);
  const [owner] = useState(() => `${Date.now()}-${Math.random()}`);
  // Set by a button tap: the change it makes is the lifter's own, so it doesn't sound.
  const tapChangeRef = useRef(false);
  useEffect(() => {
    if (!supported()) return;
    if (!active || !run || !phase) {
      shownRef.current = null;
      if (!ownsRef.current) return;
      ownsRef.current = false;
      enqueue('timerNotificationClose', async () => {
        const ready = await navigator.serviceWorker.getRegistration();
        const shown = (await ready?.getNotifications({ tag: TIMER_NOTIFICATION_TAG })) ?? [];
        shown
          .filter((notification) => (notification.data as { owner?: unknown } | null)?.owner === owner)
          .forEach((notification) => notification.close());
      });
      return;
    }
    const phaseKey = `${run.idx}:${run.startedAt}`;
    const began = shownRef.current !== null && shownRef.current !== phaseKey;
    shownRef.current = phaseKey;
    // In front, the page beeps and speaks for itself; the notification sounds only for a phase
    // this tab began while hidden (#3081) or while its window wasn't focused, such as behind
    // another app (#3387).
    // A button tap's change is the lifter's own, and doesn't sound either.
    const away = document.visibilityState === 'hidden' || !document.hasFocus();
    const alert = began && !fromOtherTab && !tapChangeRef.current && away;
    tapChangeRef.current = false;
    const content = timerNotificationContent(phase, run, Date.now(), {
      url: window.location.pathname,
      alert,
    });
    const title = content.title;
    const options = { ...content.options, data: { ...content.options.data, owner } };
    ownsRef.current = true;
    enqueue('timerNotificationShow', async () => {
      const ready = await registration();
      await ready?.showNotification(title, options);
    });
  }, [active, run, phase, fromOtherTab, tapped, enqueue, registration, owner]);

  // A button tap, from the service worker. The answer on the port tells it this page applied it;
  // until the saved run is read there is no run, so it asks again.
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
      const live = runLiveRef.current !== null && typeof at === 'number' && Number.isFinite(at);
      if (live) {
        tapChangeRef.current = true;
        applyOnce(typeof id === 'string' ? id : '', () => applyRef.current(action, at));
        setTapped((count) => count + 1);
      }
      event.ports[0]?.postMessage(live);
    }
    const container = navigator.serviceWorker;
    container.addEventListener('message', onMessage);
    return () => container.removeEventListener('message', onMessage);
  }, []);

  return useMemo(() => ({ permission, askPermission }), [permission, askPermission]);
}

// ---------------------------------------------------------------------------
// The reminder for a workout left unfinished (#3395). Its own tag, so closing the timer's
// notification at the run's end leaves it; tapping it opens `url`, the workout's page, through
// `public/sw.js`'s plain click. Shown only with the permission already given: it never asks.
// ---------------------------------------------------------------------------

export const UNFINISHED_NOTIFICATION_TAG = 'll.workout.unfinished';

async function readyRegistration(): Promise<ServiceWorkerRegistration | null> {
  const existing = await navigator.serviceWorker.getRegistration();
  if (existing?.active) return existing;
  await navigator.serviceWorker.register('/sw.js');
  return activeWorker();
}

/** Whether a reminder can show now: notifications supported and allowed. */
function canShowUnfinishedNotification(): boolean {
  return supported() && Notification.permission === 'granted';
}

/** Shows the reminder for the workout at `url`; failures go to the client error log. */
export function showUnfinishedNotification(content: { title: string; body: string; url: string }): Promise<void> {
  if (!canShowUnfinishedNotification()) return Promise.resolve();
  return readyRegistration()
    .then((ready) =>
      ready?.showNotification(content.title, {
        body: content.body,
        tag: UNFINISHED_NOTIFICATION_TAG,
        data: { url: content.url },
      }),
    )
    .catch((error: unknown) => logClientError('unfinishedNotificationShow', error));
}

/**
 * Closes the reminder for the workout at `url`, once it is finished. Reminders share one tag, so a
 * newer workout's replaced this one's when it showed: that one is left showing.
 */
export function closeUnfinishedNotification(url: string): Promise<void> {
  if (!supported()) return Promise.resolve();
  return navigator.serviceWorker
    .getRegistration()
    .then(async (ready) => {
      const shown = (await ready?.getNotifications({ tag: UNFINISHED_NOTIFICATION_TAG })) ?? [];
      shown
        .filter((notification) => (notification.data as { url?: unknown } | null)?.url === url)
        .forEach((notification) => notification.close());
    })
    .catch((error: unknown) => logClientError('unfinishedNotificationClose', error));
}
