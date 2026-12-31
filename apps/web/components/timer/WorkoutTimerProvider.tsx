'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  currentSetOf,
  doneFromIndex,
  doneThroughIndex,
  flattenSets,
  formatDuration,
  queueSummary,
} from '@lifting-logbook/core';
import type { TimerLiftPlan } from '@lifting-logbook/core';
import type { TimerGrouping } from '@lifting-logbook/view-models/timer';
import { useDayGroupedLifts } from '@/lib/useDayGroupedLifts';
import { playStartChime, useWorkoutTimer } from '@/lib/useWorkoutTimer';
import { usePublishWorkoutInProgress } from '@/lib/workoutInProgress';
import type { UseWorkoutTimerResult } from '@/lib/useWorkoutTimer';
import WorkoutTimerDock from './WorkoutTimerDock';
import WorkoutTimerSheet from './WorkoutTimerSheet';
import type { TimerSheetTab } from './WorkoutTimerSheet';
import { TIMER_PARAM, timerAskOf } from '@/lib/timerParam';
import styles from './WorkoutTimerProvider.module.css';

/**
 * What the workout-detail page's set rows and start button need.
 *
 * Deliberately narrower than the full timer result, and memoized on values that
 * change only at a phase boundary — the dock re-renders five times a second, and
 * putting the whole ticking result on the context would drag every set row in the
 * lift list along with it.
 */
export interface TimerRowState {
  running: boolean;
  /** The session ran past its last set, until the next start (#1921). */
  finished: boolean;
  /**
   * Flat set index of the set the lifter is on: the current phase's, or during a set's rest the
   * set it leads to. `null` when no session is running, or after the last set.
   */
  activeSetIndex: number | null;
  /**
   * Position of the lift occurrence the current phase belongs to — the list
   * auto-expands it. Positional, not the name: the same lift can appear twice
   * in one workout, and only position tells the two apart (issue #971).
   */
  activeLiftIndex: number | null;
  /**
   * The timer finished every set index from {@link doneFromIndex} through this one. `-1` when it
   * finished none.
   */
  doneThroughIndex: number;
  /** The set the lifter started the run at: the sets before it weren't done by the timer (#2731). */
  doneFromIndex: number;
  /** Starts the session at the given flat set index. */
  startAtSet: (setIndex: number) => void;
  /** Starts the session from the beginning. */
  startSession: () => void;
  /** A set was logged (#2709): if the timer is on it, goes on to its rest. */
  finishSet: (setIndex: number) => void;
  /**
   * The set whose own time just ran out, or that End set ended, so its reps are due (#3392): the
   * row focuses its reps field. `seq` grows at each such moment, so the same set's second time is
   * a new one. `null` before any.
   */
  repsDue: { setIndex: number; seq: number } | null;
  /**
   * The run ended (#3394): it ran out after its last set (`ran-out`), or the lifter tapped End timer
   * (`ended`). The logger asks then whether to finish the workout. `seq` grows at each end. Held
   * while the timer sheet is open, until it closes. `away` says whether the page was hidden or out of
   * focus when the run ended, not when the end was delivered (#3395). `null` before any.
   */
  runEnded: { how: 'ran-out' | 'ended'; seq: number; away: boolean } | null;
  /** The reminders switch (#3395): the logger may remind about an unfinished workout at the run's end. */
  remindersOn: boolean;
  /** Opens the timer sheet over the page (#3067), on its countdown or its settings. */
  openTimer: (tab?: TimerSheetTab) => void;
  /** "4 sets · 12:20 including rest", or `null` when nothing is timed. */
  planSummary: string | null;
  /**
   * Flat set index for a rendered row, or `null` when that set is not timed.
   *
   * Built with core's own `flattenSets` from the same `effectiveLifts` the queue
   * is built from, so a row's index and the queue's agree by construction —
   * which matters because the rendered list shows every set while the queue
   * may omit warm-ups.
   *
   * Keyed by the lift's *position* in the plan (which the page's own lift list
   * shares, index for index), not its name — see `activeLiftIndex`.
   */
  setIndexOf: (liftIndex: number, setLabel: string) => number | null;
}

const TimerRowStateContext = createContext<TimerRowState | null>(null);

/**
 * Separator for the `(liftIndex, setLabel)` composite key. A delimiter a set
 * label cannot contain, matching the `:`-joined key convention in
 * `workoutDraftStorage.ts`.
 */
const KEY_SEP = '::';

function setKey(liftIndex: number, setLabel: string): string {
  return [String(liftIndex), setLabel].join(KEY_SEP);
}

/**
 * Timer state for the workout-detail page.
 *
 * Returns `null` outside a provider, so `CollapsibleLiftList` renders exactly as
 * it did before this feature when it is used anywhere else — including in its own
 * tests, which construct it directly.
 */
export function useTimerRowState(): TimerRowState | null {
  return useContext(TimerRowStateContext);
}

interface Props {
  lifts: TimerLiftPlan[];
  /** How the workout's lifts group (#1744), with the day's pairings kept on the device. */
  grouping?: TimerGrouping;
  program: string;
  macrocycleNum: number;
  /** The macrocycle's stable id, which keys the persisted run (#1198). */
  macrocycleId?: string | undefined;
  workoutNum: number;
  /** The dock as a column beside the page on a wide screen, not a bar (see `WorkoutTimerDock`). */
  column?: boolean;
  /** What the workout-in-progress bar calls this workout on other pages (#1785). */
  title?: string;
  /**
   * Whether a link's start ask may start a run: not on a workout whose sets are all logged, where
   * the page offers no start either (#3067).
   */
  startable?: boolean;
  children: React.ReactNode;
}

/** Said when a link asked for a timed start the workout can't have (#3067). */
export const START_REFUSED_LOGGED = 'This workout is all logged, so the timer didn’t start.';
export const START_REFUSED_EMPTY = 'This workout has nothing to time, so the timer didn’t start.';

/**
 * Owns the timed session for a workout page and renders the dock beneath its children, and the
 * timer sheet over them when it is open.
 *
 * The run is stored per workout, so a session started on one workout page carries over to the
 * others.
 */
export default function WorkoutTimerProvider({
  lifts: planned,
  grouping,
  program,
  macrocycleNum,
  macrocycleId,
  workoutNum,
  column = false,
  title,
  startable = true,
  children,
}: Props) {
  const workout = useMemo(
    () => ({ program, macrocycleNum, workoutNum, ...(macrocycleId !== undefined && { macrocycleId }) }),
    [program, macrocycleNum, workoutNum, macrocycleId],
  );

  const lifts = useDayGroupedLifts(planned, grouping, workout);
  const timer: UseWorkoutTimerResult = useWorkoutTimer(lifts, workout);
  const name = title ?? `Workout ${workoutNum}`;
  usePublishWorkoutInProgress(timer, workout, name);
  const { effectiveLifts, phase, run, running, finished, queue, settings, startAtSet, startAt, finishSet, hydrated } = timer;

  const summary = useMemo(() => queueSummary(queue), [queue]);

  const [sheet, setSheet] = useState<TimerSheetTab | null>(null);
  // What had focus when the sheet opened, to hand it back on close. The sheet unmounts as it
  // closes, so its focus trap can't: it leaves focus alone when its dialog leaves the page.
  const opener = useRef<HTMLElement | null>(null);
  const openTimer = useCallback((tab: TimerSheetTab = 'live') => {
    if (document.activeElement instanceof HTMLElement) opener.current = document.activeElement;
    setSheet(tab);
  }, []);
  const [closed, setClosed] = useState(0);
  const closeSheet = useCallback(() => {
    setSheet(null);
    setClosed((n) => n + 1);
  }, []);
  // After the close renders. An opener that has left the page gives way to the start button when
  // the run has ended (the dock's Expand timer goes with it), or to Expand timer while a run goes
  // on (the logger's start goes once a run starts, Timer settings with it).
  useEffect(() => {
    if (closed === 0) return;
    const back =
      opener.current?.isConnected ? opener.current : (
        (document.querySelector<HTMLElement>('[data-timer-start]') ??
        document.querySelector<HTMLElement>('[data-timer-expand]'))
      );
    opener.current = null;
    back?.focus();
  }, [closed]);

  // A link's ask (#3067), read once and then taken out of the address, so a reload or the
  // in-progress bar's link back doesn't start the workout again. Read on mount only: every link
  // that carries an ask comes from another route (the dashboard, the details page, the old timer
  // address), so the provider mounts afresh with it. A same-route link with an ask would need
  // this to follow the search params instead.
  const [asked, setAsked] = useState<'start' | null>(null);
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has(TIMER_PARAM)) return;
    const ask = timerAskOf(url.searchParams.get(TIMER_PARAM));
    url.searchParams.delete(TIMER_PARAM);
    if (ask === 'settings') setSheet('settings');
    else if (ask === 'start') setAsked('start');
    // A null state, as Next's App Router documents, so the router takes the new address as its
    // own. A task later: on a full load this effect runs before the router's own, which would
    // otherwise write the address it loaded with, ask included, back over this one.
    const strip = window.setTimeout(() => {
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    }, 0);
    return () => window.clearTimeout(strip);
  }, []);
  // Started once the saved run is read, so a run already going is kept rather than restarted. A
  // start the workout can't have says so, rather than leaving the lifter waiting for a timer.
  const [refused, setRefused] = useState<string | null>(null);
  useEffect(() => {
    if (asked !== 'start' || !hydrated) return;
    setAsked(null);
    if (running) return;
    if (!startable) setRefused(START_REFUSED_LOGGED);
    else if (queue.length === 0) setRefused(START_REFUSED_EMPTY);
    else {
      playStartChime(settings);
      startAt(0);
    }
  }, [asked, hydrated, running, startable, queue.length, settings, startAt]);

  // While the sheet is open, announcements go to a region inside it: some screen readers don't
  // read a live region outside an open modal (#2310). Each region gets only what is said while it
  // is the one in use, so opening or closing the sheet repeats nothing.
  const [pageSays, setPageSays] = useState('');
  const [sheetSays, setSheetSays] = useState('');
  const inSheet = sheet !== null;
  const routed = useRef(timer.announcement);
  useEffect(() => {
    if (timer.announcement !== routed.current) {
      routed.current = timer.announcement;
      if (inSheet) setSheetSays(timer.announcement);
      else setPageSays(timer.announcement);
    }
  }, [timer.announcement, inSheet]);
  useEffect(() => {
    if (inSheet) setPageSays('');
    else setSheetSays('');
  }, [inSheet]);

  const setIndexes = useMemo(() => {
    const map = new Map<string, number>();
    flattenSets(effectiveLifts, settings.behavior.skipWarmups).forEach((entry, index) => {
      map.set(setKey(entry.liftIndex, entry.set.setLabel), index);
    });
    return map;
  }, [effectiveLifts, settings.behavior.skipWarmups]);

  // A set's reps are due when the timer leaves its own time for what follows (#3392): its time ran
  // out, or End set ended it. Not on a run read back on load, and not going back. Behind the open
  // sheet the reps wait until it closes, so the focus doesn't move under it. A set the lifter's Log
  // moved on from is logged, so its row has no field to focus.
  const [repsDue, setRepsDue] = useState<TimerRowState['repsDue']>(null);
  const markDue = useCallback((setIndex: number) => {
    setRepsDue((due) => ({ setIndex, seq: (due?.seq ?? 0) + 1 }));
  }, []);
  const sheetOpenRef = useRef(false);
  // The set left behind the open sheet, and the phase it was at: going back to it or before drops it.
  const dueBehindSheet = useRef<{ idx: number; setIndex: number } | null>(null);
  useEffect(() => {
    sheetOpenRef.current = sheet !== null;
    if (sheet !== null || dueBehindSheet.current === null) return;
    markDue(dueBehindSheet.current.setIndex);
    dueBehindSheet.current = null;
  }, [sheet, markDue]);
  const onSet = useRef<{ idx: number; setIndex: number } | null>(null);
  const runIdx = run?.idx ?? null;
  useEffect(() => {
    const held = dueBehindSheet.current;
    if (held && runIdx !== null && runIdx <= held.idx) dueBehindSheet.current = null;
    const was = onSet.current;
    onSet.current = runIdx !== null && phase?.kind === 'set' ? { idx: runIdx, setIndex: phase.setIndex } : null;
    if (was === null) return;
    const movedOn = runIdx === null ? finished : runIdx > was.idx;
    if (!movedOn) return;
    if (sheetOpenRef.current) dueBehindSheet.current = was;
    else markDue(was.setIndex);
  }, [phase, runIdx, finished, markDue]);

  // The run's end (#3394), for the logger's question. Behind the open sheet it waits for the sheet
  // to close, as due reps do, so nothing opens under it.
  const [runEnded, setRunEnded] = useState<TimerRowState['runEnded']>(null);
  const endBehindSheet = useRef<{ how: 'ran-out' | 'ended'; away: boolean } | null>(null);
  const markEnded = useCallback((how: 'ran-out' | 'ended') => {
    const away = document.visibilityState === 'hidden' || !document.hasFocus();
    if (sheetOpenRef.current) endBehindSheet.current = { how, away };
    else setRunEnded((was) => ({ how, away, seq: (was?.seq ?? 0) + 1 }));
  }, []);
  useEffect(() => {
    if (sheet !== null || endBehindSheet.current === null) return;
    const held = endBehindSheet.current;
    endBehindSheet.current = null;
    setRunEnded((was) => ({ ...held, seq: (was?.seq ?? 0) + 1 }));
  }, [sheet]);
  // Only a run that runs out while this page watches: a finished run read back on load isn't one.
  const wasFinished = useRef(finished);
  useEffect(() => {
    const was = wasFinished.current;
    wasFinished.current = finished;
    if (finished && !was) markEnded('ran-out');
  }, [finished, markEnded]);
  // A start drops an end still held behind the sheet.
  useEffect(() => {
    if (running) endBehindSheet.current = null;
  }, [running]);
  // End timer, from the bar or the sheet, ends the run and then asks.
  const end = timer.end;
  const endAndAsk = useCallback(() => {
    end();
    markEnded('ended');
  }, [end, markEnded]);
  const shown = { ...timer, end: endAndAsk };

  const rowState = useMemo<TimerRowState>(
    () => ({
      running,
      finished,
      // During a set's rest, the set the rest leads to (#1921).
      activeSetIndex: currentSetOf(phase)?.setIndex ?? null,
      activeLiftIndex: currentSetOf(phase)?.liftIndex ?? null,
      // A set's own rest means the set is finished, so it counts as done while the rest is
      // still counting; a rest-pause set's stage rest doesn't (#1741).
      doneThroughIndex: doneThroughIndex(phase),
      // The sets before the one the lifter started at weren't done by the timer (#2731).
      doneFromIndex: doneFromIndex(queue, run),
      // A start tapped before the saved run is read may keep that run instead (#2900): no chime.
      startAtSet: (setIndex: number) => {
        if (!running && hydrated) playStartChime(settings);
        startAtSet(setIndex);
      },
      startSession: () => {
        if (!running && hydrated) playStartChime(settings);
        startAt(0);
      },
      finishSet,
      repsDue,
      runEnded,
      remindersOn: settings.reminders.on,
      openTimer,
      planSummary:
        summary.sets > 0 ?
          `${summary.sets} sets · ${formatDuration(summary.totalSeconds)} including rest`
        : null,
      setIndexOf: (liftIndex, setLabel) => setIndexes.get(setKey(liftIndex, setLabel)) ?? null,
    }),
    [running, hydrated, finished, phase, run, queue, startAtSet, startAt, finishSet, repsDue, runEnded, openTimer, settings, summary, setIndexes],
  );

  return (
    <TimerRowStateContext.Provider value={rowState}>
      {refused !== null && (
        <p role="status" className={styles.refused}>
          {refused}
        </p>
      )}
      {children}
      <WorkoutTimerDock timer={shown} onOpen={openTimer} sheetOpen={inSheet} says={pageSays} column={column} />
      {sheet !== null && (
        <WorkoutTimerSheet timer={shown} title={name} tab={sheet} onTab={setSheet} onClose={closeSheet} says={sheetSays} />
      )}
    </TimerRowStateContext.Provider>
  );
}
