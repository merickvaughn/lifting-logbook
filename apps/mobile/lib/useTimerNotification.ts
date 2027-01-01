// The workout timer's ongoing notification on Android (#3082, #3068): shown through the app's own
// native module (`modules/workout-timer`), a foreground service. While a run is active it shows the
// phase, a live countdown and the buttons, applies their taps, and, since React Native pauses JS
// timers in the background, sends the heartbeat that keeps the run ticking and alerting there.
// What it says is view-models' `phoneTimerNotification`, the web notification's words (#3081).
import type { TimerPhase, TimerRunState } from '@lifting-logbook/core';
import { isPhoneTimerAction, phoneTimerNotification, phoneTimerPhaseEndAlert, type PhoneTimerAction } from '@lifting-logbook/view-models/timer';
import { File, Paths } from 'expo-file-system';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, PermissionsAndroid, Platform } from 'react-native';

import { WorkoutTimer } from '../modules/workout-timer';

/** `unsupported` with no native module (iOS, a development build older than the module). */
export type TimerNotificationPermission = 'unsupported' | 'granted' | 'denied' | 'default';

/** Set once the permission was asked at a Start, so a Start asks at most once, as on the web. */
const ASKED_FILE = 'll.timer.notifyAsked';

function askedFile(): File {
  return new File(Paths.document, ASKED_FILE);
}

function wasAsked(): boolean {
  try {
    return askedFile().exists;
  } catch {
    return false; // Read as never asked: at worst the lifter is asked again.
  }
}

function markAsked(): void {
  try {
    const file = askedFile();
    if (!file.exists) file.create();
  } catch (err) {
    console.warn('[timer] notification asked mark failed', err);
  }
}

/** Android 13 (API 33) is the first to ask; before it, notifications are allowed by default. */
function asksPermission(): boolean {
  return Platform.OS === 'android' && Number(Platform.Version) >= 33;
}

async function readPermission(): Promise<TimerNotificationPermission> {
  if (!WorkoutTimer) return 'unsupported';
  const granted = !asksPermission() || (await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS));
  if (!granted) return wasAsked() ? 'denied' : 'default';
  // Allowed, but turned off in Android's settings: for the app (any version), or the timer's channel.
  return WorkoutTimer.notificationsEnabled() ? 'granted' : 'denied';
}

/**
 * The heads-up when `ended` runs out by its own time with the app in the background (#3391): what
 * starts, or that the run is done. Nothing without the module, or in a development build older
 * than its `alert`; a failure is logged, never thrown, so it can't stop the run moving on.
 */
export function alertPhaseEnd(ended: TimerPhase, started: TimerPhase | null): void {
  if (!WorkoutTimer?.alert) return;
  const { title, body } = phoneTimerPhaseEndAlert(ended, started);
  try {
    WorkoutTimer.alert(title, body);
  } catch (err) {
    console.warn('[timer] phase end alert failed', err);
  }
}

export interface UseTimerNotificationArgs {
  /** The `notify` setting. */
  enabled: boolean;
  run: TimerRunState | null;
  phase: TimerPhase | null;
  /** Applies a button tap to the run, as of `at` (epoch ms). */
  apply: (action: PhoneTimerAction, at: number) => void;
  /** Moves the run on, as the screen's tick does: called each second while the app is in the background. */
  onHeartbeat: () => void;
}

export interface TimerNotificationControls {
  permission: TimerNotificationPermission;
  /**
   * Asks Android's permission, from a tap: at the first Start (`once`), or from turning the
   * setting on. The caller checks that the setting is on. It never throws, so it can't stop a run.
   */
  askPermission: (options?: { once?: boolean }) => void;
}

export function useTimerNotification({ enabled, run, phase, apply, onHeartbeat }: UseTimerNotificationArgs): TimerNotificationControls {
  const [permission, setPermission] = useState<TimerNotificationPermission>(WorkoutTimer ? 'default' : 'unsupported');
  const reread = useCallback(() => {
    readPermission().then(setPermission, (err: unknown) => console.warn('[timer] notification permission read failed', err));
  }, []);
  // Allowed or blocked in Android's settings, the app learns it on coming back.
  useEffect(() => {
    reread();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') reread();
    });
    return () => subscription.remove();
  }, [reread]);

  const askPermission = useCallback(
    ({ once = false }: { once?: boolean } = {}) => {
      if (!WorkoutTimer || !asksPermission()) return;
      if (once && wasAsked()) return;
      markAsked();
      PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS).then(reread, (err: unknown) =>
        console.warn('[timer] notification permission ask failed', err),
      );
    },
    [reread],
  );

  // The latest of each, for the heartbeat and the buttons, which arrive between renders.
  const latest = useRef({ apply, onHeartbeat });
  latest.current = { apply, onHeartbeat };

  // What the notification shows now, as sent, so an unchanged one isn't sent again.
  const shownRef = useRef<string | null>(null);
  const stopShown = useCallback(() => {
    if (!WorkoutTimer || shownRef.current === null) return;
    shownRef.current = null;
    try {
      WorkoutTimer.stop();
    } catch (err) {
      console.warn('[timer] notification stop failed', err);
    }
  }, []);

  // After every render: a run's change, a pause, and a phase running over all change what it says.
  useEffect(() => {
    if (!WorkoutTimer) return;
    if (!enabled || !run) {
      stopShown();
      return;
    }
    // A live run between phases for one render (its queue rebuilt, before it re-anchors): keep
    // what it shows rather than stop the service and start it again.
    if (!phase) return;
    const content = phoneTimerNotification(phase, run, Date.now());
    const key = JSON.stringify(content);
    if (key === shownRef.current) return;
    try {
      WorkoutTimer.show(content);
      shownRef.current = key;
    } catch (err) {
      // Android refuses to start the service from the background; a render in front (the
      // screen's tick, on coming back to the app) tries again.
      console.warn('[timer] notification show failed', err);
    }
  });

  // Gone with the screen that runs the timer, as nothing would move the run on any more.
  useEffect(() => stopShown, [stopShown]);

  // A tap or heartbeat changes the run through its ref and state; this render runs the effect
  // above with the run as it now is, and with "ends" turned "ended" once a phase runs over.
  const [, setBeat] = useState(0);
  useEffect(() => {
    if (!WorkoutTimer) return;
    const buttons = WorkoutTimer.addListener('onButton', ({ button, at }) => {
      if (isPhoneTimerAction(button)) latest.current.apply(button, at);
      setBeat((n) => n + 1);
    });
    // The service sends it only in the background; in front, the screen's own tick moves the run on.
    const heartbeat = WorkoutTimer.addListener('onHeartbeat', () => {
      if (AppState.currentState === 'active') return;
      latest.current.onHeartbeat();
      setBeat((n) => n + 1);
    });
    return () => {
      buttons.remove();
      heartbeat.remove();
    };
  }, []);

  return { permission, askPermission };
}
