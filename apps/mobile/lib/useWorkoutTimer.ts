// The workout timer on the phone (#3110): the web's `useWorkoutTimer` (apps/web/lib), ported to
// React Native. How a run moves, what a tick sounds and how long each phase is are core's pure
// functions (`reduceTimerRun`, `timerTickCue`, `buildTimerQueue`), so the phone times a workout as
// the web does; this hook only owns the clock, the storage and the alerts.
//
// On Android, a run shows an ongoing notification with its buttons (`useTimerNotification`,
// #3082), whose service sends a heartbeat that keeps the run ticking, sounding, vibrating and
// speaking in the background. Without it (iOS, the notification turned off), a run left in the
// background catches up when the app comes back, as a hidden web tab does. A tick plays the web's
// sounds (`playTimerCue`, Android only, #3082), and each phase is said aloud as it starts, in the
// web's words (#3396), after the end sound that led into it or in its place, as on the web.
import type { ApiClient } from '@lifting-logbook/api-client';
import {
  activeTimerPhase,
  applyClassifications,
  buildTimerQueue,
  flattenSets,
  defaultTimerSettings,
  formatDuration,
  nudgeable,
  phaseProgress,
  phaseRemaining,
  phaseSpeech,
  phaseSubject,
  reanchorIndex,
  reduceTimerRun,
  setProgress,
  startedNewPhase,
  timerSpeechAudible,
  timerTickCue,
  WORKOUT_DONE_SPEECH,
} from '@lifting-logbook/core';
import type {
  TimerEvent,
  TimerLiftPlan,
  TimerPhase,
  TimerRunState,
  TimerSettings,
  TimerWorkoutKey,
} from '@lifting-logbook/core';
import {
  PAUSED_ANNOUNCEMENT,
  RESET_ANNOUNCEMENT,
  RESUMED_ANNOUNCEMENT,
  WORKOUT_FINISHED_LABEL,
  cueSeconds,
  runningPhaseChange,
  type PhoneTimerAction,
  type RunningPhaseChange,
} from '@lifting-logbook/view-models/timer';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, AppState, Vibration } from 'react-native';

import { cancelSpeech, loadTimerVoices, readTimerVoices, speak } from './timerSpeech';
import { canPlayTimerSounds, playTimerCue } from './timerSounds';
import { saveTimerSettings, syncTimerSettings, timerStorage } from './timerStorage';
import { alertPhaseEnd, useTimerNotification, type TimerNotificationControls } from './useTimerNotification';

/** How often the dial re-renders. Every value is recomputed from `Date.now()`, so this is smoothness only. */
const TICK_MS = 200;

export interface WorkoutTimer {
  queue: TimerPhase[];
  /** The active phase, or null with no run. */
  phase: TimerPhase | null;
  run: TimerRunState | null;
  running: boolean;
  paused: boolean;
  /** Seconds left; negative once the phase has run over. */
  remaining: number;
  /** Dial fill, 0 to 1. */
  progress: number;
  overrun: boolean;
  setOrdinal: { current: number; total: number };
  settings: TimerSettings;
  /**
   * The plan's lifts with a live run's pinned classifications applied (#966): what the settings'
   * override rows read, so they agree with the dial.
   */
  effectiveLifts: readonly TimerLiftPlan[];
  /** Saves the settings; returns what that did to the phase running now, if anything (#2633). */
  updateSettings: (next: TimerSettings) => RunningPhaseChange | undefined;
  /** True once the saved settings and the account's copy are read: until then they can't be changed. */
  settingsReady: boolean;
  /** False until the saved run and settings are read. */
  hydrated: boolean;
  /** True once the run went past its last phase, until the next start. */
  finished: boolean;
  /** A set's index, as `finishSet` takes it, by lift index and set label. */
  setIndexOf: (liftIndex: number, setLabel: string) => number | null;
  next: () => void;
  /** Starts the run at a set, by its index from `setIndexOf`, with the phases that lead into it. */
  startAtSet: (setIndex: number) => void;
  skipStayPaused: () => void;
  previous: () => void;
  restartSet: () => void;
  /** A set was logged: if the timer is on it, goes on to its rest. */
  finishSet: (setIndex: number) => void;
  togglePause: () => void;
  nudge: (seconds: number) => void;
  reset: () => void;
  end: () => void;
  /** The ongoing notification's permission, and its ask (#3082). */
  notification: TimerNotificationControls;
}

/** Says `text` to a screen reader, as the web's polite live region does. */
function announce(text: string): void {
  AccessibilityInfo.announceForAccessibility(text);
}

/** Vibrates when the alert mode allows it. */
function buzz(mode: TimerSettings['behavior']['alert'], pattern: number | number[]): void {
  if (mode !== 'Both' && mode !== 'Vibrate') return;
  Vibration.vibrate(typeof pattern === 'number' ? pattern : [0, ...pattern]);
}

/** Names this timer's hold on the screen, so releasing it frees no one else's. */
const KEEP_AWAKE_TAG = 'workout-timer';

/**
 * Drives a timed workout. `lifts` is null until the plan is read; `workout` must be stable for one
 * workout (memoize it), as the saved run is read per workout.
 */
export function useWorkoutTimer(
  client: ApiClient,
  lifts: readonly TimerLiftPlan[] | null,
  workout: TimerWorkoutKey,
): WorkoutTimer {
  const [settings, setSettings] = useState<TimerSettings>(defaultTimerSettings);
  const [run, setRun] = useState<TimerRunState | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [finished, setFinished] = useState(false);
  const [, setTick] = useState(0);
  // The run as of the latest commit, so a control fired before a re-render reads the run it made.
  const runRef = useRef(run);
  const settingsRef = useRef(settings);
  const runCommitsRef = useRef(0);
  // Set once the server's settings are applied, so a local read resolving later doesn't undo them.
  const serverSettingsRef = useRef(false);
  // Set once the lifter changes settings, so a read resolving afterwards doesn't put the old ones back.
  const settingsTouchedRef = useRef(false);
  // Last whole second an alert fired for, so a 200 ms tick alerts once a second.
  const alertedAtRef = useRef(-1);
  // The tick's work, set below; the notification's heartbeat calls it in the background too.
  const advanceRef = useRef<() => void>(() => {});

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  const commitRun = useCallback((next: TimerRunState | null) => {
    runCommitsRef.current += 1;
    runRef.current = next;
    setRun(next);
    void timerStorage.saveRun(next);
  }, []);

  // The phone's voices, read before the first phase is said, so it speaks in the chosen one (#3396).
  // Leaving the timer's screen drops a phase still waiting for its end sound (#3082); the phone runs
  // this hook in one place, so nothing else is speaking through it.
  useEffect(() => {
    void loadTimerVoices();
    return () => cancelSpeech();
  }, []);

  // The saved settings and this workout's run, read once per workout. A run the lifter started
  // while the read was in flight is theirs, and is kept over what the read found. Another workout
  // starts from nothing: the last one's run and Done aren't its own.
  useEffect(() => {
    let cancelled = false;
    runRef.current = null;
    setRun(null);
    setFinished(false);
    setHydrated(false);
    const commits = runCommitsRef.current;
    void Promise.all([timerStorage.loadSettings(), timerStorage.loadRun(workout)]).then(([loaded, stored]) => {
      if (cancelled) return;
      if (!settingsTouchedRef.current && !serverSettingsRef.current) setSettings(loaded);
      if (runCommitsRef.current === commits) {
        runRef.current = stored;
        setRun(stored);
      }
      setHydrated(true);
    });
    return () => {
      cancelled = true;
    };
  }, [workout]);

  // The settings saved on another device (#962), which win over the phone's. The settings can't be
  // changed here until this has settled (`settingsReady`): an edit made from the phone's older copy
  // would overwrite the newer one on the account (#3374).
  const [synced, setSynced] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setSynced(false);
    void syncTimerSettings(client).then((fromServer) => {
      if (cancelled) return;
      setSynced(true);
      if (!fromServer || settingsTouchedRef.current) return;
      serverSettingsRef.current = true;
      settingsRef.current = fromServer;
      setSettings(fromServer);
      void timerStorage.saveSettings(fromServer);
    });
    return () => {
      cancelled = true;
    };
  }, [client]);

  // A live run pins its lifts' classification, so a rebuilt queue keeps each rest's length (#966).
  const runClassifications = run?.classifications;
  const effectiveLifts = useMemo(
    () => (lifts && runClassifications ? applyClassifications(lifts, runClassifications) : (lifts ?? [])),
    [lifts, runClassifications],
  );
  const queue = useMemo(() => buildTimerQueue(effectiveLifts, settings), [effectiveLifts, settings]);
  const anchor = run?.on;
  const anchored = useMemo(() => (anchor ? reanchorIndex(queue, anchor) : null), [queue, anchor]);
  const phase = anchored?.exact ? (queue[anchored.index] ?? null) : null;
  const activeIndex = anchored?.exact ? anchored.index : -1;

  const setIndexes = useMemo(() => {
    const map = new Map<string, number>();
    flattenSets(effectiveLifts, settings.behavior.skipWarmups).forEach((entry, index) => {
      map.set(`${entry.liftIndex}\u0000${entry.set.setLabel}`, index);
    });
    return map;
  }, [effectiveLifts, settings.behavior.skipWarmups]);
  const setIndexOf = useCallback(
    (liftIndex: number, setLabel: string) => setIndexes.get(`${liftIndex}\u0000${setLabel}`) ?? null,
    [setIndexes],
  );

  // `say` is whether the phase the run moves to is said aloud (#3396), and after how many seconds:
  // a tap speaks at once; a tick speaks only when it is the phase's own end, not catching up on
  // phases that ended while the app slept, and after the end sound it played (#3082), as on the web.
  const dispatch = useCallback(
    (
      event: TimerEvent,
      now: number = Date.now(),
      say: number | false = event.type !== 'tick' && event.type !== 'reanchor' ? 0 : false,
    ): boolean => {
      if (!lifts) return false;
      const previous = runRef.current;
      const next = reduceTimerRun(previous, event, {
        queue,
        lifts,
        workout,
        behavior: settingsRef.current.behavior,
        now,
      });
      if (next === previous) return false;
      const began = next !== null && startedNewPhase(previous, next);
      if (began) alertedAtRef.current = -1;
      const ranOut =
        previous !== null &&
        next === null &&
        (event.type === 'next' || event.type === 'tick' || event.type === 'finishSet');
      setFinished(ranOut);
      if (ranOut) announce(WORKOUT_FINISHED_LABEL);
      // The phase said aloud (#3396). Ending, pausing, or anything that leaves no phase stops it.
      const behavior = settingsRef.current.behavior;
      if (next === null || (next.pausedAt !== null && previous?.pausedAt == null)) cancelSpeech();
      if (behavior.speak && say !== false) {
        if (ranOut) speak(WORKOUT_DONE_SPEECH, behavior, say);
        const started = began ? activeTimerPhase(queue, next) : null;
        if (started) {
          const words = phaseSpeech(started.phase, behavior.speech);
          speak(next?.pausedAt != null ? `${PAUSED_ANNOUNCEMENT}. ${words}` : words, behavior, say);
        }
      }
      // A phase's own end with the app in the background: a heads-up naming what starts (#3391).
      // Not a tap, the notification's buttons included, and not a phase caught up on coming back.
      if (event.type === 'tick' && say !== false && (began || ranOut) && behavior.notify && AppState.currentState !== 'active') {
        const ended = activeTimerPhase(queue, previous);
        if (ended) alertPhaseEnd(ended.phase, began ? (activeTimerPhase(queue, next)?.phase ?? null) : null);
      }
      commitRun(next);
      return began || ranOut;
    },
    [lifts, queue, workout, commitRun],
  );

  // A rebuilt queue under a live run (a settings sync, a plan read again) moves the run's index to
  // where its phase now is.
  useEffect(() => {
    if (!run || !anchored) return;
    if (anchored.exact && anchored.index === run.idx) return;
    dispatch({ type: 'reanchor' });
  }, [anchored, run, dispatch]);

  // Each new phase said once, for a screen reader; the countdown itself isn't.
  useEffect(() => {
    if (!phase) return;
    const paused = runRef.current?.pausedAt != null;
    announce(`${paused ? `${PAUSED_ANNOUNCEMENT}: ` : ''}${phase.label}, ${phaseSubject(phase)}`);
  }, [phase]);

  // A button on the notification (#3082), as of the tap: first the run is settled up to that
  // moment, every phase that ran out on the way, as the web does (#3081). The tap time is held
  // between the run's latest change and now. Pause and Resume each act only from the state they
  // name, so a tap on a notification that was out of date does nothing.
  const applyNotificationAction = useCallback(
    (action: PhoneTimerAction, tappedAt: number) => {
      const now = Date.now();
      const current = runRef.current;
      if (!current) return;
      const at = Math.min(now, Math.max(tappedAt, current.startedAt + current.pausedMs, current.pausedAt ?? 0));
      for (let i = 0; i <= queue.length && runRef.current; i += 1) {
        if (!dispatch({ type: 'tick' }, at)) break;
      }
      if (!runRef.current) return;
      const paused = runRef.current.pausedAt != null;
      if (action === 'skip') dispatch({ type: 'next' }, at);
      else if (action === 'add30') {
        // Only on a rest or lift change, like the button: a tap on a notification not yet
        // redrawn after the run moved onto a set does nothing.
        const active = activeTimerPhase(queue, runRef.current);
        if (active && nudgeable(active.phase)) dispatch({ type: 'nudge', seconds: 30 }, at);
      } else if ((action === 'pause') !== paused) dispatch({ type: 'togglePause' }, at);
    },
    [dispatch, queue],
  );
  const notification = useTimerNotification({
    enabled: settings.behavior.notify,
    run,
    phase,
    apply: applyNotificationAction,
    onHeartbeat: () => advanceRef.current(),
  });
  // A run starting is a tap, where Android may ask; asked once, never on opening the screen.
  const { askPermission } = notification;
  const notifyOn = settings.behavior.notify;
  // The web's start chime too, on the tap that starts a run.
  const atStartTap = useCallback(() => {
    if (runRef.current !== null) return;
    playTimerCue('start', settingsRef.current.behavior);
    if (notifyOn) askPermission({ once: true });
  }, [notifyOn, askPermission]);

  const next = useCallback(() => {
    atStartTap();
    return dispatch({ type: 'next', paused: false });
  }, [dispatch, atStartTap]);
  const startAtSet = useCallback(
    (setIndex: number) => {
      atStartTap();
      return dispatch({ type: 'startAtSet', setIndex });
    },
    [dispatch, atStartTap],
  );
  const skipStayPaused = useCallback(() => dispatch({ type: 'next' }), [dispatch]);
  const previous = useCallback(() => dispatch({ type: 'previous' }), [dispatch]);
  const restartSet = useCallback(() => dispatch({ type: 'restartSet' }), [dispatch]);
  const finishSet = useCallback((setIndex: number) => dispatch({ type: 'finishSet', setIndex }), [dispatch]);
  const nudge = useCallback((seconds: number) => dispatch({ type: 'nudge', seconds }), [dispatch]);
  const togglePause = useCallback(() => {
    const active = activeTimerPhase(queue, runRef.current);
    if (!active) return;
    const pausing = runRef.current?.pausedAt == null;
    dispatch({ type: 'togglePause' });
    announce(`${pausing ? PAUSED_ANNOUNCEMENT : RESUMED_ANNOUNCEMENT}: ${active.phase.label}, ${phaseSubject(active.phase)}`);
  }, [queue, dispatch]);
  const reset = useCallback(() => {
    const active = activeTimerPhase(queue, runRef.current);
    if (!active) return;
    const paused = runRef.current?.pausedAt != null;
    dispatch({ type: 'reset' });
    announce(
      `${RESET_ANNOUNCEMENT} to ${formatDuration(active.phase.dur)}${paused ? ', paused' : ''}: ` +
        `${active.phase.label}, ${phaseSubject(active.phase)}`,
    );
  }, [queue, dispatch]);
  const end = useCallback(() => {
    if (hydrated) dispatch({ type: 'end' });
    else commitRun(null);
  }, [hydrated, dispatch, commitRun]);

  // The tick: settles a phase that ran out and alerts its last seconds. Held in a ref so the
  // interval depends only on whether a run is going.
  useEffect(() => {
    advanceRef.current = () => {
      const current = runRef.current;
      const onPhase = activeTimerPhase(queue, current);
      if (!current || !onPhase) return;
      const now = Date.now();
      const behavior = settingsRef.current.behavior;
      const cue = timerTickCue({
        phase: onPhase.phase,
        run: current,
        now,
        alertedAt: alertedAtRef.current,
        isLast: onPhase.index === queue.length - 1,
        behavior,
      });
      alertedAtRef.current = cue.alertedAt;
      // The phase's own end cue, not a stale one settled silently on coming back: the next phase is
      // said then, as on the web. Its end sound leads into the voice (#3082); with Keep the beep off
      // the voice takes its place, but only when the run moves on and the voice will be heard: a
      // phone with no voices read (no speech engine) keeps the sound, as the web's `willSpeak` does.
      // Countdown ticks play always.
      const ending = cue.alertedAt === 0 && cue.vibrate !== null;
      const voiced = behavior.speak && timerSpeechAudible(behavior) && (readTimerVoices()?.length ?? 0) > 0;
      const replaced = ending && voiced && !behavior.keepBeep;
      const lead = cue.sound !== null && canPlayTimerSounds() ? cueSeconds(cue.sound) : 0;
      const moved = dispatch({ type: 'tick' }, now, ending ? (replaced ? 0 : lead) : false);
      if (cue.sound !== null && !(replaced && moved)) playTimerCue(cue.sound, behavior);
      if (cue.vibrate !== null) buzz(behavior.alert, cue.vibrate);
    };
  }, [queue, dispatch]);

  // The screen redraws only while it can be seen. In the background the phone may pause this
  // interval: the notification's heartbeat moves the run on there (#3082). Without it, a phase
  // that ran out meanwhile is settled on coming back (the AppState listener below).
  const active = run !== null && run.pausedAt === null && lifts !== null;
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => {
      advanceRef.current();
      if (AppState.currentState === 'active') setTick((n) => n + 1);
    }, TICK_MS);
    return () => clearInterval(id);
  }, [active]);

  // A change from the timer's settings (#3374): saved on the phone, then to the server, and applied
  // to the run at once, with what it did to the phase running now. Refused until the saved and
  // server settings are read, since it would be built from the defaults or an older copy.
  const settingsReady = hydrated && synced;
  const updateSettings = useCallback(
    (next: TimerSettings) => {
      if (!settingsReady) return undefined;
      settingsTouchedRef.current = true;
      const change = runningPhaseChange(effectiveLifts, settingsRef.current, next, runRef.current, Date.now());
      settingsRef.current = next;
      setSettings(next);
      void saveTimerSettings(client, next);
      return change;
    },
    [client, effectiveLifts, settingsReady],
  );

  // The screen stays on while a run is going, as the web's wake lock does, unless the lifter turned
  // that off in the timer's settings.
  const wantsAwake = run !== null && settings.behavior.awake;
  useEffect(() => {
    if (!wantsAwake) return;
    activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch((err: unknown) => console.warn('[timer] keep awake failed', err));
    return () => {
      deactivateKeepAwake(KEEP_AWAKE_TAG).catch((err: unknown) => console.warn('[timer] keep awake release failed', err));
    };
  }, [wantsAwake]);

  // Back in the app: settle what ran out meanwhile at once, rather than on the next tick.
  useEffect(() => {
    if (!active) return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        advanceRef.current();
        setTick((n) => n + 1);
      }
    });
    return () => subscription.remove();
  }, [active]);

  const now = Date.now();
  const remaining = phase && run ? phaseRemaining(phase, run, now) : 0;
  return {
    queue,
    phase,
    run,
    running: run !== null,
    paused: run?.pausedAt != null,
    remaining,
    progress: phase && run ? phaseProgress(phase, run, now) : 0,
    overrun: remaining < 0,
    setOrdinal: setProgress(queue, activeIndex),
    settings,
    effectiveLifts,
    updateSettings,
    settingsReady,
    hydrated,
    finished,
    setIndexOf,
    next,
    startAtSet,
    skipStayPaused,
    previous,
    restartSet,
    finishSet,
    togglePause,
    nudge,
    reset,
    end,
    notification,
  };
}
