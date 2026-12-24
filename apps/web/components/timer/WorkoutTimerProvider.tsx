'use client';

import { createContext, useContext, useMemo } from 'react';
import {
  currentSetOf,
  doneFromIndex,
  doneThroughIndex,
  flattenSets,
  formatDuration,
  queueSummary,
} from '@lifting-logbook/core';
import type { TimerLiftPlan } from '@lifting-logbook/core';
import type { TimerGrouping } from '@/lib/timerPlan';
import { useDayGroupedLifts } from '@/lib/useDayGroupedLifts';
import { playStartChime, useWorkoutTimer } from '@/lib/useWorkoutTimer';
import { usePublishWorkoutInProgress } from '@/lib/workoutInProgress';
import type { UseWorkoutTimerResult } from '@/lib/useWorkoutTimer';
import WorkoutTimerDock from './WorkoutTimerDock';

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
  /** The dock's link to a full timer page; `null` for none (see `WorkoutTimerDock`). */
  timerHref?: string | null;
  /** What the workout-in-progress bar calls this workout on other pages (#1785). */
  title?: string;
  children: React.ReactNode;
}

/**
 * Owns the timed session for the workout-detail page and renders the docked
 * mini-timer beneath its children.
 *
 * The timer page mounts the same hook against the same persisted run, so a
 * session started here survives navigating there and back.
 */
export default function WorkoutTimerProvider({
  lifts: planned,
  grouping,
  program,
  macrocycleNum,
  macrocycleId,
  workoutNum,
  timerHref,
  title,
  children,
}: Props) {
  const workout = useMemo(
    () => ({ program, macrocycleNum, workoutNum, ...(macrocycleId !== undefined && { macrocycleId }) }),
    [program, macrocycleNum, workoutNum, macrocycleId],
  );

  const lifts = useDayGroupedLifts(planned, grouping, workout);
  const timer: UseWorkoutTimerResult = useWorkoutTimer(lifts, workout);
  usePublishWorkoutInProgress(timer, workout, title ?? `Workout ${workoutNum}`);
  const { effectiveLifts, phase, run, running, finished, queue, settings, startAtSet, startAt, finishSet, hydrated } = timer;

  const summary = useMemo(() => queueSummary(queue), [queue]);

  const setIndexes = useMemo(() => {
    const map = new Map<string, number>();
    flattenSets(effectiveLifts, settings.behavior.skipWarmups).forEach((entry, index) => {
      map.set(setKey(entry.liftIndex, entry.set.setLabel), index);
    });
    return map;
  }, [effectiveLifts, settings.behavior.skipWarmups]);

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
      planSummary:
        summary.sets > 0 ?
          `${summary.sets} sets · ${formatDuration(summary.totalSeconds)} including rest`
        : null,
      setIndexOf: (liftIndex, setLabel) => setIndexes.get(setKey(liftIndex, setLabel)) ?? null,
    }),
    [running, hydrated, finished, phase, run, queue, startAtSet, startAt, finishSet, settings, summary, setIndexes],
  );

  return (
    <TimerRowStateContext.Provider value={rowState}>
      {children}
      <WorkoutTimerDock
        timer={timer}
        macrocycleNum={macrocycleNum}
        workoutNum={workoutNum}
        {...(timerHref !== undefined && { timerHref })}
      />
    </TimerRowStateContext.Provider>
  );
}
