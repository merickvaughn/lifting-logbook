'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  activeTimerPhase,
  formatDuration,
  applyClassifications,
  buildTimerQueue,
  defaultTimerSettings,
  isProvisionalWorkoutKey,
  phaseSubject,
  phaseDuration,
  phaseProgress,
  phaseRemaining,
  reanchorIndex,
  reduceTimerRun,
  setProgress,
  startedNewPhase,
  TIMER_STORAGE_KEY,
  timerTickCue,
  phaseSpeech,
  WORKOUT_DONE_SPEECH,
} from '@lifting-logbook/core';
import type {
  TimerCue,
  TimerEvent,
  TimerLiftPlan,
  TimerPhase,
  TimerRunState,
  TimerSettings,
  TimerWakeLock,
  TimerWorkoutKey,
} from '@lifting-logbook/core';
import { REST_END_OVERRIDE_KEY, loadRestEndOverride, saveRestEndOverride } from './restEndOverride';
import { cueSeconds } from './timerAlerts';
import { cancelSpeech, speak, willSpeak } from './timerSpeech';
import { saveTimerSettings, syncTimerSettings, timerStorage } from './timerSettings';
import { webTimerAlerts } from './webTimerAlerts';
import type { TimerNotificationAction } from './timerNotification';
import { useTimerNotification } from './useTimerNotification';
import type { TimerNotificationControls } from './useTimerNotification';

/**
 * How often the display re-renders.
 *
 * This is a *render* cadence, not a timekeeping one — every value below is
 * recomputed from `Date.now()`, so a throttled or stopped interval costs
 * smoothness and nothing else. See `elapsedSeconds` in @lifting-logbook/core.
 */
const TICK_MS = 200;

export interface WorkoutTimerView {
  /**
   * `lifts`, with a live run's pinned classification applied — see
   * `TimerRunState.classifications` in @lifting-logbook/core. The queue below is
   * built from this, not from `lifts`; any other UI that resolves a per-lift
   * duration or label from `.classification` must read it from here too, or it
   * can disagree with the queue/dial about the same lift during a live run
   * (issue #966). Referentially stable across ticks — see the comment where
   * this is computed.
   */
  effectiveLifts: readonly TimerLiftPlan[];
  /** The built queue. Rebuilt whenever settings or the plan change. */
  queue: TimerPhase[];
  /** The active phase, or `null` when no session is running. */
  phase: TimerPhase | null;
  run: TimerRunState | null;
  running: boolean;
  paused: boolean;
  /** Seconds left; negative once the phase has run over. */
  remaining: number;
  /** Effective phase length in seconds, including any rest nudge. */
  duration: number;
  /** Dial fill, 0–1. */
  progress: number;
  /** True once `remaining` has gone negative. */
  overrun: boolean;
  /** 1-based set ordinal and total, for "Set 3 of 9". */
  setOrdinal: { current: number; total: number };
  /** Fraction of the queue completed, 0–1, for the thin progress bar. */
  sessionProgress: number;
}

export interface WorkoutTimerControls {
  /** Starts (or restarts) the session at a queue index. */
  startAt: (index: number) => void;
  /** Starts at the first phase of the given set. */
  startAtSet: (setIndex: number) => void;
  /** Advances to the next phase and runs it, ending the session past the last one. */
  next: () => void;
  /** Advances to the next phase, keeping a pause (#2397). */
  skipStayPaused: () => void;
  /** Steps back one phase, keeping a pause (#2397). No-op at the start. */
  previous: () => void;
  /**
   * Restarts the set the timer is on from its first phase, keeping a pause, the sets ticked before
   * it and every logged set (#3065). Nothing on an activation or a lift change.
   */
  restartSet: () => void;
  /**
   * A set was logged (#2709): if the timer is on it, goes on to its rest, ending the session past
   * the last phase. Otherwise nothing.
   */
  finishSet: (setIndex: number) => void;
  togglePause: () => void;
  /** Adds or removes seconds from the current rest phase. */
  nudge: (seconds: number) => void;
  /** Restarts the current phase at its full length; a paused run stays paused (#2187). */
  reset: () => void;
  /** Ends the session and clears the persisted run. */
  end: () => void;
}

export interface UseWorkoutTimerResult extends WorkoutTimerView, WorkoutTimerControls {
  settings: TimerSettings;
  /**
   * Replaces settings and persists them. The queue rebuilds on the next render, so a change to
   * the running phase's length applies to it at once; what that did is returned, for the caller
   * to say (#2633).
   */
  updateSettings: (next: TimerSettings) => RunningPhaseChange | undefined;
  /**
   * Whether a rest that runs out starts the next set, for this workout (#2886): the bar's switch
   * where chosen, else the saved When a rest ends choice.
   */
  autoNextSet: boolean;
  /**
   * Sets {@link autoNextSet} for this workout only, leaving the saved settings alone. Turned on
   * while a rest is already past zero, the next set starts now.
   */
  setAutoNextSet: (on: boolean) => void;
  /** False until the persisted blob has been read — avoids an SSR/client mismatch. */
  hydrated: boolean;
  /** The phone notification (#3081): the browser's permission, and asking it from a tap. */
  notification: TimerNotificationControls;
  /** Phase-transition copy for the polite live region. Empty before the first phase. */
  announcement: string;
  /**
   * True once the session ran past its last phase, by skipping or by running out, until the next
   * start (#1921). Ending the session leaves it false: the lifter stopped, not finished.
   */
  finished: boolean;
}

/** What both surfaces say once the last timed set is behind the lifter (#1921). */
export const WORKOUT_FINISHED_LABEL = 'Every timed set is done';

/** What both surfaces say when the current countdown is reset (#2187), before the phase. */
export const RESET_ANNOUNCEMENT = 'Countdown reset';

/**
 * Whether the phase a run moves to is said aloud (#2712): `'now'` for the lifter's own tap,
 * `{ after }` once that end sound has played, `'silent'` when nobody tapped and nothing just
 * ended (a catch-up tick, a rebuilt queue).
 */
type TimerVoice = 'silent' | 'now' | { after: TimerCue };

/** What both surfaces say on a pause or a resume (#2310), before the phase. */
export const PAUSED_ANNOUNCEMENT = 'Paused';
export const RESUMED_ANNOUNCEMENT = 'Resumed';

/** A settings change that changed the length of the phase running at the time (#2633). */
export interface RunningPhaseChange {
  /** The running phase's label, such as "Rest". */
  label: string;
  /** Its seconds left under the new settings; zero or less once the change has used them up. */
  remaining: number;
}

/**
 * What changing `before` to `after` does to the run's current phase: `undefined` when nothing is
 * running, the phase can't be found in either queue, or its length is unchanged.
 */
export function runningPhaseChange(
  lifts: readonly TimerLiftPlan[],
  before: TimerSettings,
  after: TimerSettings,
  run: TimerRunState | null,
  now: number,
): RunningPhaseChange | undefined {
  if (!run) return undefined;
  const phaseIn = (settings: TimerSettings) => {
    const queue = buildTimerQueue(lifts, settings);
    const at = reanchorIndex(queue, run.on);
    return at.exact ? queue[at.index] : undefined;
  };
  const was = phaseIn(before);
  const is = phaseIn(after);
  if (!was || !is || phaseDuration(was, run) === phaseDuration(is, run)) return undefined;
  return { label: is.label, remaining: phaseRemaining(is, run, now) };
}

/**
 * Said with {@link WORKOUT_FINISHED_LABEL}: timing a set doesn't record it (#1977). Start Logging
 * opens the logger, where the timer runs beside each set's Log (#2709); on the logger itself the
 * sets are on the screen (#3067).
 */
export const TIMER_LOGS_NOTHING = 'Timing a set doesn’t record it';
export const TIMER_LOGS_NOTHING_HINT = `${TIMER_LOGS_NOTHING}: log each set’s reps with Start Logging`;
export const TIMER_LOGS_NOTHING_HERE = `${TIMER_LOGS_NOTHING}: log each set’s reps below`;

/** The timer sheet's way back to the sets once every timed set is done (#3067). */
export const LOG_YOUR_SETS_LABEL = 'Log your sets';

/**
 * Drives a timed workout session.
 *
 * Owns the tick loop, the wake lock, and when to persist; every decision about
 * how the run moves and what a tick sounds is a pure function in
 * @lifting-logbook/core (`reduceTimerRun`, `timerTickCue`), and the storage and
 * alerts are the core ports' web implementations (`timerStorage`, `webTimerAlerts`).
 * Mounting this hook on two routes (the timer page and the detail-page dock) is
 * what makes a run continue across a navigation — both read the same persisted run.
 */
export function useWorkoutTimer(
  lifts: readonly TimerLiftPlan[],
  /** Must be referentially stable — memoize it on the route params. */
  workout: TimerWorkoutKey,
): UseWorkoutTimerResult {
  // Seeded with the defaults, NOT with persisted settings: a `useState`
  // initializer runs during the first client render, so reading storage here
  // would render a different plan estimate than the server just sent and trip a
  // hydration mismatch. The mount effect below swaps in the persisted values.
  const [settings, setSettings] = useState<TimerSettings>(defaultTimerSettings);
  const [run, setRun] = useState<TimerRunState | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [finished, setFinished] = useState(false);
  // Drives re-render only; every displayed value is derived from Date.now() below.
  const [, setTick] = useState(0);

  // `runRef` is the run as of the latest commit, written synchronously by
  // `commitRun` below, so a control fired before React re-renders reads the run it
  // just produced rather than the last render's.
  const runRef = useRef(run);
  // Set once the lifter changes settings, so a load that resolves afterwards
  // doesn't put the old ones back.
  const settingsTouchedRef = useRef(false);
  // Set once the server's settings are applied (#962), so a local read that resolves later
  // doesn't put the older local copy back.
  const serverSettingsRef = useRef(false);
  // Counts commits, so the async read below can tell whether the lifter started,
  // moved or ended the run while it was in flight. Comparing the run itself can't:
  // a run started and then ended reads `null` again, the same as before the read.
  const runCommitsRef = useRef(0);
  // A start tapped before the read above resolved, held until it has (#2900).
  const pendingStartRef = useRef<Extract<TimerEvent, { type: 'start' | 'startAtSet' }> | null>(null);

  // The run last came from another tab's write (#3081): its phase change sounds there, not here.
  const [runFromOtherTab, setRunFromOtherTab] = useState(false);

  const commitRun = useCallback((next: TimerRunState | null) => {
    runCommitsRef.current += 1;
    runRef.current = next;
    setRun(next);
    setRunFromOtherTab(false);
    void timerStorage.saveRun(next);
  }, []);

  // Read persisted state after mount, never during render: the server has no
  // storage, so seeding from it in the initial state would hydrate a dial that
  // disagrees with the server-rendered markup. The read is async (the storage
  // port, ADR-050), so `hydrated` stays false until it resolves.
  //
  // `workout` is required to be referentially stable (callers memoize it on the
  // route params), so this settles once per workout rather than re-reading
  // storage on every render.
  //
  // A run started under a provisional key, before its workout had a number, carries on under
  // the workout's key when it gets one (#1571). It moves from memory, not from storage, which a
  // tick in between could have written under the old key, and it moves at once, before the read:
  // a save between the key change and the read resolving would otherwise land under the
  // provisional key, where no reload finds it. The run in memory was saved on every commit, so
  // storage holds it rather than a run for the new key. A run the lifter started, moved or ended
  // while the read was in flight is theirs, and is kept over whatever the read found.
  useEffect(() => {
    let cancelled = false;
    // Taken before the move, so a moved run counts as the lifter's and the read keeps it.
    const commits = runCommitsRef.current;
    const current = runRef.current;
    if (
      current !== null &&
      isProvisionalWorkoutKey(current.workout) &&
      !isProvisionalWorkoutKey(workout)
    ) {
      commitRun({ ...current, workout });
    }
    void Promise.all([timerStorage.loadSettings(), timerStorage.loadRun(workout)]).then(
      ([loaded, stored]) => {
        if (cancelled) return;
        if (!settingsTouchedRef.current && !serverSettingsRef.current) setSettings(loaded);
        if (runCommitsRef.current === commits) {
          runRef.current = stored;
          setRun(stored);
        }
        setHydrated(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [workout, commitRun]);

  // The settings saved on another device (#962), fetched once per mount after the local read.
  // The local copy stands when the server has none or can't be reached, and a change the lifter
  // made meanwhile wins over both.
  useEffect(() => {
    let cancelled = false;
    void syncTimerSettings().then((synced) => {
      if (cancelled || !synced || settingsTouchedRef.current) return;
      serverSettingsRef.current = true;
      setSettings(synced);
      void timerStorage.saveSettings(synced);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Another tab's write to the stored blob (#962): adopt its settings, and its run for this
  // workout, so this tab's stale copy can't overwrite them on its next save. The blob holds one
  // run, so a run the other tab ended or replaced ends here too. The `storage` event fires only
  // in other tabs, never for this tab's own writes.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== TIMER_STORAGE_KEY && event.key !== null) return;
      void Promise.all([timerStorage.loadSettings(), timerStorage.loadRun(workout)]).then(
        ([loaded, stored]) => {
          setSettings(loaded);
          runCommitsRef.current += 1;
          runRef.current = stored;
          setRun(stored);
          setRunFromOtherTab(true);
          if (stored) setFinished(false);
        },
      );
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [workout]);

  // A live run pins its lifts' classification (see `TimerRunState.classifications`
  // in @lifting-logbook/core) so that once a run exists, every queue rebuild — on
  // this route or the other — reapplies that pinned answer rather than whatever
  // this mount resolved on its own. Without it, the timer page and the
  // workout-detail dock could independently resolve a custom lift's
  // classification differently (a `fetchCustomLifts()` failure on one route and
  // not the other, or a mid-session reclassification) and disagree about the
  // same in-flight rest's duration — issue #966.
  //
  // Keyed on `run?.classifications` rather than `run` itself: that reference is
  // stable across a pause, nudge, or phase advance (`reduceTimerRun` in
  // @lifting-logbook/core carries the existing map forward rather than rebuilding
  // it), and changes only when a run is freshly hydrated or freshly started — so
  // this does not rebuild the queue on every tick-driven state change.
  const runClassifications = run?.classifications;
  const effectiveLifts = useMemo(
    () => (runClassifications ? applyClassifications(lifts, runClassifications) : lifts),
    [lifts, runClassifications],
  );

  const queue = useMemo(
    () => buildTimerQueue(effectiveLifts, settings),
    [effectiveLifts, settings],
  );

  // Where the run's anchor sits in the queue as currently built. Memoized on the
  // anchor itself — not on `run`, which gets a new identity on every pause and
  // nudge — so it is recomputed only when the queue or the anchored phase
  // changes. The displayed phase is read through it rather than through
  // `run.idx`: `idx` is a cache the effect below brings up to date one render
  // later, and reading it here would let a rebuild paint, announce, and tick
  // against a phase the run is not on for that one render.
  const anchor = run?.on;
  const anchored = useMemo(
    () => (anchor ? reanchorIndex(queue, anchor) : null),
    [queue, anchor],
  );
  const phase = anchored?.exact ? (queue[anchored.index] ?? null) : null;
  const activeIndex = anchored?.exact ? anchored.index : -1;

  const wakeLockRef = useRef<TimerWakeLock | null>(null);
  const acquiringRef = useRef<Promise<void> | null>(null);
  // Last whole second an alert fired for, so a 200ms tick beeps once per second
  // rather than five times. -1 means "nothing yet this phase".
  const alertedAtRef = useRef(-1);
  // Written in an effect, not during render: a render-phase ref mutation is not
  // idempotent, which breaks the moment a Suspense boundary above this component
  // replays a render.
  const settingsRef = useRef(settings);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  // The bar's Auto next set for this workout (#2886), as `countUp`; `null` follows the settings.
  // Read after mount for the same reason as the settings. A run that moves from a provisional key
  // to its workout's (#1571) takes its choice along. This carry is separate from the run's because
  // the choice can exist with no run (switched, then End timer), and it never overwrites a choice
  // already stored under the new key.
  const [countUpOverride, setCountUpOverride] = useState<boolean | null>(null);
  const countUpOverrideRef = useRef<boolean | null>(null);
  const overrideWorkoutRef = useRef(workout);
  useEffect(() => {
    const carried = countUpOverrideRef.current;
    const from = overrideWorkoutRef.current;
    overrideWorkoutRef.current = workout;
    let loaded = loadRestEndOverride(workout);
    if (loaded === null && carried !== null && isProvisionalWorkoutKey(from) && !isProvisionalWorkoutKey(workout)) {
      saveRestEndOverride(workout, carried);
      loaded = carried;
    }
    countUpOverrideRef.current = loaded;
    setCountUpOverride(loaded);
  }, [workout]);
  // Another tab's switch on this workout: both tabs tick the same run, so a stale choice here would
  // move a rest on, or hold it, against the lifter's (#2886). `null` is a cleared store.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== REST_END_OVERRIDE_KEY && event.key !== null) return;
      const loaded = loadRestEndOverride(workout);
      countUpOverrideRef.current = loaded;
      setCountUpOverride(loaded);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [workout]);
  /** The behaviour the run follows: the settings, with this workout's When a rest ends. */
  const runBehavior = useCallback(() => {
    const behavior = settingsRef.current.behavior;
    const countUp = countUpOverrideRef.current;
    return countUp === null ? behavior : { ...behavior, countUp };
  }, []);

  // The phase said aloud (#2712), after `afterCue` (the end sound that led into it) so the voice
  // doesn't talk over the bell.
  const sayAloud = useCallback((text: string, afterCue: TimerCue | null) => {
    const behavior = settingsRef.current.behavior;
    if (behavior.speak) speak(text, behavior, afterCue ? cueSeconds(afterCue) : 0);
  }, []);
  // No cancel on unmount: the timer page and the workout page each run this hook on the same run,
  // so moving between them must not cut off a phase's words. End and Reset stop the voice.

  // ---------------------------------------------------------------------------
  // Persistence
  // ---------------------------------------------------------------------------

  const updateSettings = useCallback(
    (next: TimerSettings) => {
      settingsTouchedRef.current = true;
      const change = runningPhaseChange(effectiveLifts, settingsRef.current, next, runRef.current, Date.now());
      settingsRef.current = next;
      setSettings(next);
      void saveTimerSettings(next);
      return change;
    },
    [effectiveLifts],
  );

  // ---------------------------------------------------------------------------
  // Wake lock
  // ---------------------------------------------------------------------------

  const releaseLock = useCallback(() => {
    const sentinel = wakeLockRef.current;
    wakeLockRef.current = null;
    void webTimerAlerts.releaseWakeLock(sentinel);
  }, []);

  // Guard on *liveness*, not presence. Per Screen Wake Lock §3.3 the browser
  // releases the lock when the document hides, but it leaves the sentinel object
  // in place with `released` true — so a plain `if (wakeLockRef.current) return`
  // sees a dead sentinel and never re-acquires. That is precisely the "silently
  // stops working after the first tab switch" failure this visibility handling
  // exists to prevent, and it is invisible to a test whose `requestWakeLock`
  // mock resolves `null`, because the ref then never holds anything at all.
  //
  // `acquiringRef` shares the in-flight request so two calls that interleave
  // before either resolves cannot both acquire, orphaning a sentinel that
  // nothing is left holding a reference to release.
  const acquireLock = useCallback(async () => {
    const held = wakeLockRef.current;
    if (held && !held.released) return;
    if (acquiringRef.current) return acquiringRef.current;

    const pending = webTimerAlerts.requestWakeLock().then((sentinel) => {
      const current = wakeLockRef.current;
      if (current && !current.released) {
        // Another call won the race while this one awaited.
        void webTimerAlerts.releaseWakeLock(sentinel);
        return;
      }
      wakeLockRef.current = sentinel;
    });

    acquiringRef.current = pending;
    try {
      await pending;
    } finally {
      if (acquiringRef.current === pending) acquiringRef.current = null;
    }
  }, []);

  const wantsLock = run !== null && settings.behavior.awake;

  useEffect(() => {
    if (!wantsLock) {
      releaseLock();
      return;
    }
    void acquireLock();

    // Per the Screen Wake Lock spec the browser drops the lock whenever the
    // document hides and does NOT restore it on return, so re-acquire on every
    // visibility change for as long as the session is running.
    function onVisibility() {
      if (document.visibilityState === 'visible') void acquireLock();
    }
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      releaseLock();
    };
  }, [wantsLock, acquireLock, releaseLock]);

  // ---------------------------------------------------------------------------
  // Controls
  // ---------------------------------------------------------------------------

  // Every control is an event for `reduceTimerRun`. Its identity changes only when
  // the queue, the plan or the workout does, and Start and End once more when the saved
  // run has been read (#2900) — not on a pause or a nudge — which the per-tick-stable
  // context in `WorkoutTimerProvider` relies on.
  //
  // `voice` says whether the phase the run moves to is said aloud (#2712), and when. Returns
  // whether the run moved on to a new phase or ran out.
  const dispatch = useCallback(
    (
      event: TimerEvent,
      now: number = Date.now(),
      // A tap speaks; the clock and a rebuilt queue speak only when told to.
      voice: TimerVoice = event.type === 'tick' || event.type === 'reanchor' ? 'silent' : 'now',
    ): boolean => {
      const previous = runRef.current;
      const next = reduceTimerRun(previous, event, {
        queue,
        lifts,
        workout,
        behavior: runBehavior(),
        now,
      });
      if (next === previous) return false;
      const began = next !== null && startedNewPhase(previous, next);
      // Last whole second an alert fired for belongs to the phase it fired in.
      if (began) alertedAtRef.current = -1;
      // A skip, a tick or a logged last set past the last phase is the workout finishing, which
      // the surfaces say rather than going quietly back to Ready (#1921, #2709).
      const ranOut =
        previous !== null &&
        next === null &&
        (event.type === 'next' || event.type === 'tick' || event.type === 'finishSet');
      setFinished(ranOut);
      if (ranOut) setAnnouncement(WORKOUT_FINISHED_LABEL);
      // Ending the timer, pausing, or anything that leaves no phase stops the voice.
      if (next === null || (next.pausedAt !== null && previous?.pausedAt == null)) cancelSpeech();
      const sayable = voice !== 'silent';
      const afterCue = typeof voice === 'object' ? voice.after : null;
      if (ranOut && sayable) sayAloud(WORKOUT_DONE_SPEECH, afterCue);
      const started = began ? activeTimerPhase(queue, next) : null;
      if (started && sayable) {
        // Skip and Previous keep a pause, so say it, as the announcement does (#2397).
        const words = phaseSpeech(started.phase, settingsRef.current.behavior.speech);
        sayAloud(next?.pausedAt != null ? `${PAUSED_ANNOUNCEMENT}. ${words}` : words, afterCue);
      }
      commitRun(next);
      return began || ranOut;
    },
    [queue, lifts, workout, commitRun, sayAloud, runBehavior],
  );

  // A button on the phone notification (#3081), as of the tap: a page woken later first brings the
  // run up to that moment, every phase that ran out on the way. The tap time is held between the
  // run's latest change and now, so a tap can't date anything before the phase it acts on, or
  // after the present. Pause and Resume each act only from the state they name, so a tap on a
  // notification that was out of date does nothing.
  const applyNotificationAction = useCallback(
    (action: TimerNotificationAction, tappedAt: number) => {
      const now = Date.now();
      const current = runRef.current;
      if (!current) return;
      const at = Math.min(now, Math.max(tappedAt, current.startedAt + current.pausedMs, current.pausedAt ?? 0));
      // `dispatch` returns whether the run moved on: tick until it settles, at most once a phase.
      for (let i = 0; i <= queue.length && runRef.current; i += 1) {
        if (!dispatch({ type: 'tick' }, at, 'silent')) break;
      }
      if (!runRef.current) return;
      const paused = runRef.current.pausedAt != null;
      if (action === 'skip') dispatch({ type: 'next' }, at);
      else if ((action === 'pause') !== paused) dispatch({ type: 'togglePause' }, at);
    },
    [dispatch, queue.length],
  );
  const notification = useTimerNotification({
    enabled: settings.behavior.notify,
    run,
    phase,
    fromOtherTab: runFromOtherTab,
    apply: applyNotificationAction,
  });
  const { askPermission } = notification;
  // A run starting is a tap, which the browser needs to ask; asked once, never on load (#3081).
  const notifyOn = settings.behavior.notify;
  const askAtStart = useCallback(() => {
    if (notifyOn && runRef.current === null) askPermission({ once: true });
  }, [notifyOn, askPermission]);

  // A start tapped while the saved run is still being read waits for the read (#2900): a run it
  // restores is kept, as the lifter didn't know it was there, and with none the start goes ahead.
  const startEvent = useCallback(
    (event: Extract<TimerEvent, { type: 'start' | 'startAtSet' }>) => {
      askAtStart();
      if (hydrated) dispatch(event);
      else pendingStartRef.current = event;
    },
    [hydrated, dispatch, askAtStart],
  );
  useEffect(() => {
    const pending = pendingStartRef.current;
    if (!hydrated || pending === null) return;
    pendingStartRef.current = null;
    if (runRef.current === null) dispatch(pending);
  }, [hydrated, dispatch]);

  const startAt = useCallback((index: number) => startEvent({ type: 'start', index }), [startEvent]);

  const startAtSet = useCallback(
    (setIndex: number) => startEvent({ type: 'startAtSet', setIndex }),
    [startEvent],
  );

  // Re-anchor a live run whenever the queue is (re)built underneath it: a
  // settings change mid-session, or a fresh mount whose persisted settings build
  // a different shape than the defaults did (issues #972, #980). `anchored` is
  // the memo above, so this costs nothing on the pause/nudge renders that change
  // `run` but not the anchor, and it converges in one pass.
  useEffect(() => {
    if (!run || !anchored) return;
    if (anchored.exact && anchored.index === run.idx) return;
    // Nobody tapped: a rebuilt queue (a settings sync, another tab) moving the run says nothing.
    dispatch({ type: 'reanchor' }, Date.now(), 'silent');
  }, [anchored, run, dispatch]);

  // The main button moves on and runs, as it always has; while paused, a second button keeps the
  // pause (#2397).
  // With no run, it starts one: the timer page's Start.
  const next = useCallback(() => {
    askAtStart();
    dispatch({ type: 'next', paused: false });
  }, [dispatch, askAtStart]);
  const skipStayPaused = useCallback(() => dispatch({ type: 'next' }), [dispatch]);
  const previous = useCallback(() => dispatch({ type: 'previous' }), [dispatch]);
  // A fresh start on the set's first phase, said aloud as any phase the lifter moves to is (#3065).
  const restartSet = useCallback(() => dispatch({ type: 'restartSet' }), [dispatch]);
  const finishSet = useCallback(
    (setIndex: number) => dispatch({ type: 'finishSet', setIndex }),
    [dispatch],
  );
  // The phase stays the same, so say the pause or resume: otherwise a lifter pressing Pause hears
  // nothing until they go back to the heading (#2310).
  const togglePause = useCallback(() => {
    const active = activeTimerPhase(queue, runRef.current);
    if (!active) return;
    const pausing = runRef.current?.pausedAt == null;
    dispatch({ type: 'togglePause' });
    setAnnouncement(
      `${pausing ? PAUSED_ANNOUNCEMENT : RESUMED_ANNOUNCEMENT}: ${active.phase.label}, ${phaseSubject(active.phase)}`,
    );
  }, [queue, dispatch]);
  const nudge = useCallback(
    (seconds: number) => dispatch({ type: 'nudge', seconds }),
    [dispatch],
  );

  // The phase stays the same, so the phase announcement doesn't fire; say the reset instead,
  // since the countdown itself is a silent role="timer" (#2187).
  const reset = useCallback(() => {
    const active = activeTimerPhase(queue, runRef.current);
    if (!active) return;
    const paused = runRef.current?.pausedAt != null;
    dispatch({ type: 'reset' });
    // The restored time and whether it waits, since a nudge is dropped and a pause is kept.
    setAnnouncement(
      `${RESET_ANNOUNCEMENT} to ${formatDuration(active.phase.dur)}${paused ? ', paused' : ''}: ` +
        `${active.phase.label}, ${phaseSubject(active.phase)}`,
    );
  }, [queue, dispatch]);

  const end = useCallback(() => {
    if (hydrated) dispatch({ type: 'end' });
    else {
      // Ended before the saved run is read (#2900): no start waits, and the read restores nothing.
      pendingStartRef.current = null;
      commitRun(null);
    }
    setAnnouncement('');
  }, [hydrated, dispatch, commitRun]);

  // A rest already past zero has run out, which is when Auto next set moves on, so turning it on
  // then starts the next set now: the tick would date that set from when the rest ran out (#2886).
  // A paused run moves on and stays paused, so Resume starts the set afresh.
  const setAutoNextSet = useCallback(
    (on: boolean) => {
      const countUp = !on;
      countUpOverrideRef.current = countUp;
      setCountUpOverride(countUp);
      saveRestEndOverride(workout, countUp);
      const current = runRef.current;
      const active = activeTimerPhase(queue, current);
      if (
        on &&
        current !== null &&
        active?.phase.kind === 'rest' &&
        phaseRemaining(active.phase, current, Date.now()) <= 0
      ) {
        dispatch({ type: 'next' });
      }
    },
    [workout, queue, dispatch],
  );

  // A lift change waiting past 0:00 that loses its wait, when "Wait for me" is turned off, moves on
  // now (#3064), as a rest does when Auto next set is turned on. Left to the tick, it would be dated
  // from when it ran out, counting Prepare and the lift's first set through unseen. Watching the
  // setting covers every path that changes it: the panel, the server sync and another tab. Declared
  // before the tick so it runs first on the commit that rebuilds the queue.
  const liftChangeWaitsRef = useRef(settings.behavior.liftChangeWaits);
  useEffect(() => {
    const waited = liftChangeWaitsRef.current;
    liftChangeWaitsRef.current = settings.behavior.liftChangeWaits;
    if (!waited || settings.behavior.liftChangeWaits) return;
    const current = runRef.current;
    const active = activeTimerPhase(queue, current);
    if (
      current !== null &&
      active?.phase.kind === 'liftChange' &&
      phaseRemaining(active.phase, current, Date.now()) <= 0
    ) {
      dispatch({ type: 'next' });
    }
  }, [settings.behavior.liftChangeWaits, queue, dispatch]);

  // ---------------------------------------------------------------------------
  // Tick
  // ---------------------------------------------------------------------------

  // Held in a ref so the interval effect depends only on whether a session is
  // active — re-creating the interval on every state change would reset it 5×/s.
  const advanceRef = useRef<() => void>(() => {});

  useEffect(() => {
    advanceRef.current = () => {
      const current = runRef.current;
      const onPhase = activeTimerPhase(queue, current);
      if (!current || !onPhase) return;
      const now = Date.now();
      const behavior = runBehavior();
      const cue = timerTickCue({
        phase: onPhase.phase,
        run: current,
        now,
        alertedAt: alertedAtRef.current,
        // The session's last phase ends the workout, which has its own sound.
        isLast: onPhase.index === queue.length - 1,
        behavior,
      });
      alertedAtRef.current = cue.alertedAt;
      // A phase's end sound leads into the next phase, which is said aloud after it (#2712). With
      // Keep the beep off the voice takes its place, but only when the run moves on and the voice
      // will be heard: a rest counting up past zero starts nothing, and a browser may have no
      // voice or not be allowed to speak yet, so the beep plays then. Countdown ticks play always.
      const ending = cue.sound !== null && cue.alertedAt === 0;
      const voiced = ending && willSpeak(behavior);
      const replaced = voiced && !behavior.keepBeep;
      // The same `now`, so the phase the cue just ended is the one the tick settles.
      // A tick catching up on phases that ended while the tab was hidden plays no sound, so it
      // says nothing either.
      const voice: TimerVoice = !cue.sound || !ending ? 'silent' : replaced ? 'now' : { after: cue.sound };
      const moved = dispatch({ type: 'tick' }, now, voice);
      if (cue.sound && !(replaced && moved)) webTimerAlerts.play(cue.sound, behavior);
      if (cue.vibrate !== null) webTimerAlerts.vibrate(behavior.alert, cue.vibrate);
    };
  }, [queue, dispatch, runBehavior]);

  const active = run !== null && run.pausedAt === null;

  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => {
      advanceRef.current();
      setTick((n) => n + 1);
    }, TICK_MS);
    return () => window.clearInterval(id);
  }, [active]);

  // Returning to a backgrounded tab: settle the phase that ended while hidden
  // immediately rather than waiting up to a full tick. One phase is settled per
  // call; because each new phase now starts from the previous one's true end
  // (the `tick` event in `reduceTimerRun`), the interval walks through any further elapsed
  // phases on its next few ticks rather than granting each a fresh clock.
  useEffect(() => {
    if (!active) return;
    function onVisibility() {
      if (document.visibilityState === 'visible') {
        advanceRef.current();
        setTick((n) => n + 1);
      }
    }
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [active]);

  // Announce phase transitions only. The ticking number is a role="timer", which
  // is a live region with an implicit aria-live="off" — announcing every 200ms
  // update would make the page unusable with a screen reader.
  useEffect(() => {
    if (!phase) return;
    // Skip and Previous keep a pause, so say it, or the lifter waits for a countdown that isn't
    // running (#2397).
    const paused = runRef.current?.pausedAt != null;
    setAnnouncement(`${paused ? `${PAUSED_ANNOUNCEMENT}: ` : ''}${phase.label}, ${phaseSubject(phase)}`);
  }, [phase]);

  // ---------------------------------------------------------------------------
  // Derived view
  // ---------------------------------------------------------------------------

  const now = Date.now();
  const remaining = phase && run ? phaseRemaining(phase, run, now) : 0;
  const duration = phase && run ? phaseDuration(phase, run) : 0;
  const progress = phase && run ? phaseProgress(phase, run, now) : 0;
  const setOrdinal = setProgress(queue, activeIndex);

  return {
    effectiveLifts,
    queue,
    phase,
    run,
    running: run !== null,
    paused: run?.pausedAt != null,
    remaining,
    duration,
    progress,
    overrun: remaining < 0,
    setOrdinal,
    sessionProgress: queue.length > 0 && activeIndex >= 0 ? activeIndex / queue.length : 0,
    settings,
    updateSettings,
    autoNextSet: !(countUpOverride ?? settings.behavior.countUp),
    setAutoNextSet,
    hydrated,
    notification,
    announcement,
    finished,
    startAt,
    startAtSet,
    next,
    skipStayPaused,
    previous,
    restartSet,
    finishSet,
    togglePause,
    nudge,
    reset,
    end,
  };
}

/** The gesture beep that unlocks the AudioContext. Call from the Start handler. */
export function playStartChime(settings: TimerSettings): void {
  webTimerAlerts.play('start', settings.behavior);
}
