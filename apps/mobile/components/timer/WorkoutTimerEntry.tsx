import type { ApiClient } from '@lifting-logbook/api-client';
import { liftOccurrenceKey, phaseSubject, signedTime } from '@lifting-logbook/core';
import type { TimerWorkoutPlan } from '@lifting-logbook/view-models/timer';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';

import { openWeb } from '../../lib/openWeb';
import { loadTimerPlan, timerWorkoutKey, type TimerWorkoutRef } from '../../lib/timerPlan';
import { useWorkoutTimer } from '../../lib/useWorkoutTimer';
import { useTheme } from '../../theme';
import { Button } from '../Button';
import { WorkoutTimerSheet } from './WorkoutTimerSheet';

/** A set logged on the Workout tab, which moves the timer on to its rest. */
export interface LoggedSetRef {
  lift: string;
  occurrence?: number;
  setNum: number;
}

/** How often a run whose plan couldn't be read tries again. */
const PLAN_RETRY_MS = 30_000;
/** The Workout tab's line while a run waits for its plan. */
export const TIMER_PLAN_STUCK = 'Timer waiting: couldn’t load its plan. Trying again.';

interface Props {
  client: ApiClient;
  workout: TimerWorkoutRef;
  /** The workout on the web, for the timer's settings there. */
  webPath: string;
  /** The sets logged on this screen, in any order. */
  loggedSets: readonly LoggedSetRef[];
  /** Logs a set as the Workout tab shows it, as its Log does; the set then shows in `loggedSets`. */
  onLogSet: (set: LoggedSetRef) => void;
  /** Where a set's Log stands, as the Workout tab shows it. */
  logStateOf: (set: LoggedSetRef) => SetLogState;
  /** What a set's Log sends, as its fields on the Workout tab show it: "13 × 135 lbs". */
  entryOf: (set: LoggedSetRef) => string | undefined;
  /**
   * Whether the Workout tab logs this set. The timer times every lift, including those the tab sends
   * to the web; those get no Log here, and the tab can't say which of their sets are logged.
   */
  canLog: (set: LoggedSetRef) => boolean;
  /**
   * Whether the set logs with drop or rest-pause stages. Its Log stays on the Workout tab, where
   * its stages show: the timer times a rest-pause set's mini-sets after the set's own phase.
   */
  stagedOf: (set: LoggedSetRef) => boolean;
  /**
   * The set whose own time ran out, or that End set ended, so its reps are due (#3409): the tab
   * focuses its reps field. Called once the timer sheet is closed, not behind it.
   */
  onRepsDue?: (set: LoggedSetRef) => void;
  /**
   * The timed run ended (#3416, as the web's #3394): it ran out after its last phase (`ran-out`), or
   * the lifter tapped End timer (`ended`). The tab asks then whether to finish the workout. Called
   * once the timer sheet is closed, not behind it. `null` when a new run starts: a question still
   * waiting is dropped.
   */
  onRunEnded?: (how: RunEnd | null) => void;
}

/** How the timed run ended: it ran out after its last phase, or End timer ended it (#3416). */
export type RunEnd = 'ran-out' | 'ended';

/** Where a set's Log stands: not sent, on its way, or refused or lost with the reason. */
export type SetLogState = { status: 'idle' } | { status: 'sending' } | { status: 'failed'; message: string };

type Plan = { status: 'idle' } | { status: 'loading' } | { status: 'error' } | { status: 'ready'; plan: TimerWorkoutPlan };

const loggedKey = ({ lift, occurrence, setNum }: LoggedSetRef) => `${liftOccurrenceKey(lift, occurrence)}#${setNum}`;

/**
 * The Workout tab's timer (#3110): a button that opens the timer sheet, and the run it drives. The
 * plan is read when the lifter opens the timer, or at once when a run they left going is saved for
 * this workout. A set logged on the tab moves the timer on to that set's rest, as on the web.
 */
export function WorkoutTimerEntry({ client, workout, webPath, loggedSets, onLogSet, logStateOf, entryOf, canLog, stagedOf, onRepsDue, onRunEnded }: Props) {
  const { theme } = useTheme();
  const [open, setOpen] = useState(false);
  const [plan, setPlan] = useState<Plan>({ status: 'idle' });
  const { program, macrocycleNum, macrocycleId, workoutNum } = workout;
  const key = useMemo(
    () => timerWorkoutKey({ program, macrocycleNum, workoutNum, macrocycleId }),
    [program, macrocycleNum, macrocycleId, workoutNum],
  );
  const timer = useWorkoutTimer(client, plan.status === 'ready' ? plan.plan.lifts : null, key);

  // The newest read wins: a workout read again (another workout, a weigh-in recorded) plans again.
  const reads = useRef(0);
  const read = useCallback(() => {
    const id = ++reads.current;
    setPlan({ status: 'loading' });
    loadTimerPlan(client, workout).then(
      (loaded) => id === reads.current && setPlan({ status: 'ready', plan: loaded }),
      (err: unknown) => {
        console.warn('[timer] plan read failed', err);
        if (id === reads.current) setPlan({ status: 'error' });
      },
    );
  }, [client, workout]);
  // Another workout, or the same one read again with a new weigh-in, plans afresh once needed.
  useEffect(() => {
    reads.current += 1;
    setPlan({ status: 'idle' });
  }, [key, workout.bodyWeight, workout.unit]);
  // A run left going on this workout needs its plan now, to carry on.
  useEffect(() => {
    if (plan.status === 'idle' && timer.run !== null) read();
  }, [plan.status, timer.run, read]);
  // A run whose plan couldn't be read, offline at the gym, is stuck until it is: read again every
  // 30 seconds, and on coming back to the app.
  const stuck = plan.status === 'error' && timer.run !== null;
  useEffect(() => {
    if (!stuck) return;
    const id = setInterval(read, PLAN_RETRY_MS);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') read();
    });
    return () => {
      clearInterval(id);
      subscription.remove();
    };
  }, [stuck, read]);

  // A set logged since the last render moves the timer on, if it's on that set.
  const seen = useRef<Set<string> | null>(null);
  const positions = plan.status === 'ready' ? plan.plan.positions : null;
  const { setIndexOf, finishSet } = timer;
  useEffect(() => {
    const keys = new Set(loggedSets.map(loggedKey));
    const before = seen.current;
    // Until the plan is ready a newly logged set stays unseen, so it moves the timer once it is.
    if (before !== null && positions === null) return;
    seen.current = keys;
    if (before === null || positions === null) return;
    for (const set of loggedSets) {
      if (before.has(loggedKey(set))) continue;
      const liftIndex = positions[liftOccurrenceKey(set.lift, set.occurrence)];
      const setIndex = liftIndex === undefined ? null : setIndexOf(liftIndex, `Set ${set.setNum}`);
      if (setIndex !== null) finishSet(setIndex);
    }
  }, [loggedSets, positions, setIndexOf, finishSet]);

  // The lift and occurrence each plan lift is, from its key in `positions` ("occurrence:lift").
  const refOf = useMemo(() => {
    const refs = new Map<number, { lift: string; occurrence?: number }>();
    if (positions === null) return refs;
    for (const [key, index] of Object.entries(positions)) {
      const colon = key.indexOf(':');
      const occurrence = Number(key.slice(0, colon));
      refs.set(index, { lift: key.slice(colon + 1), ...(occurrence > 0 && { occurrence }) });
    }
    return refs;
  }, [positions]);

  // Where Start begins: at the top while no set is logged; else at the first lift with a set left,
  // from its first set (its warm-ups) if none of its sets is logged yet, else from its first set not
  // logged. A lift the tab sends to the web says nothing of what is logged, so it counts as left
  // unless a later lift has a set logged, which shows the lifter is past it.
  const lifts = plan.status === 'ready' ? plan.plan.lifts : null;
  // With no set left to log, Start still times the workout from the top, and Ready says why.
  const { startSet, allLogged } = useMemo((): { startSet: number | null; allLogged: boolean } => {
    const at = (startSet: number | null) => ({ startSet, allLogged: false });
    if (lifts === null || loggedSets.length === 0) return at(null);
    const logged = new Set(loggedSets.map(loggedKey));
    const setNumOf = (label: string) => Number(label.replace(/^Set /, ''));
    const views = lifts.map((lift, liftIndex) => {
      const ref = refOf.get(liftIndex);
      const work = lift.sets.filter((set) => set.type === 'work');
      const firstWork = work[0];
      const tracked = ref !== undefined && firstWork !== undefined && canLog({ ...ref, setNum: setNumOf(firstWork.setLabel) });
      const isLogged = (label: string) => tracked && logged.has(loggedKey({ ...ref, setNum: setNumOf(label) }));
      return { lift, tracked, work, isLogged, anyLogged: work.some((set) => isLogged(set.setLabel)) };
    });
    const lastLogged = views.reduce((last, view, i) => (view.anyLogged ? i : last), -1);
    // Whether a lift before this one has sets to time, so Start at this lift skips something.
    let earlier = false;
    for (const [liftIndex, view] of views.entries()) {
      const open = view.tracked
        ? view.work.find((set) => !view.isLogged(set.setLabel))
        : liftIndex > lastLogged
          ? view.work[0]
          : undefined;
      if (open === undefined) {
        earlier ||= view.lift.sets.length > 0;
        continue;
      }
      if (view.anyLogged) return at(setIndexOf(liftIndex, open.setLabel));
      // Nothing to time before this lift: Start begins at the top, the workout's activation and all.
      if (!earlier) return at(null);
      // A warm-up skipped by the settings has no index, so fall back to the open set.
      const first = view.lift.sets[0]?.setLabel;
      return at((first === undefined ? null : setIndexOf(liftIndex, first)) ?? setIndexOf(liftIndex, open.setLabel));
    }
    // Only when every lift's sets are known: a lift the tab sends to the web may still be open.
    return { startSet: null, allLogged: views.every((view) => view.tracked || view.work.length === 0) };
  }, [lifts, refOf, loggedSets, setIndexOf, canLog]);

  // The work set a phase belongs to (its lead-in's, its rest's too), as the Workout tab names it,
  // when the tab logs it.
  const workSetOf = useCallback(
    (phase: { liftIndex: number; set: { type: string; setLabel: string } }): LoggedSetRef | null => {
      if (phase.set.type !== 'work') return null;
      const setNum = Number(phase.set.setLabel.replace(/^Set /, ''));
      const lift = refOf.get(phase.liftIndex);
      if (!Number.isInteger(setNum) || lift === undefined) return null;
      const ref: LoggedSetRef = { ...lift, setNum };
      return canLog(ref) ? ref : null;
    },
    [refOf, canLog],
  );
  // The work set itself, while the timer is on it.
  const tabSetOf = useCallback(
    (phase: { kind: string; liftIndex: number; set: { type: string; setLabel: string } }) => (phase.kind === 'set' ? workSetOf(phase) : null),
    [workSetOf],
  );
  // The work set the timer is on, while it is still to log: its Log here, or, for a set with
  // stages, a pointer to the tab.
  const { phase: current, running: isRunning } = timer;
  const onOpenSet = useMemo((): LoggedSetRef | null => {
    if (!isRunning || current === null || positions === null) return null;
    const ref = tabSetOf(current);
    return ref === null || loggedSets.some((set) => loggedKey(set) === loggedKey(ref)) ? null : ref;
  }, [isRunning, current, positions, tabSetOf, loggedSets]);
  // Once per set, not per tick: whether it has stages is planned from the lift's toggles.
  const stagedHere = useMemo(() => onOpenSet !== null && stagedOf(onOpenSet), [onOpenSet, stagedOf]);
  const toLog = stagedHere ? null : onOpenSet;
  // Before Start, what the set Start begins at sends, as its fields on the tab show it.
  const entryOfPhase = useCallback(
    (phase: Parameters<typeof workSetOf>[0]) => {
      const ref = workSetOf(phase);
      return ref === null ? undefined : entryOf(ref);
    },
    [workSetOf, entryOf],
  );
  // The set last logged from here, said once it shows logged, until the next set starts.
  const [asked, setAsked] = useState<{ ref: LoggedSetRef; text: string } | null>(null);
  const [confirmed, setConfirmed] = useState<string | null>(null);
  useEffect(() => {
    if (asked !== null && loggedSets.some((set) => loggedKey(set) === loggedKey(asked.ref))) {
      setConfirmed(asked.text);
      setAsked(null);
    }
  }, [asked, loggedSets]);
  const onSet = isRunning && current?.kind === 'set';
  // Kept on the Done screen after the last set, which the run ends on.
  const { finished } = timer;
  useEffect(() => {
    if (onSet || (!isRunning && !finished)) setConfirmed(null);
  }, [onSet, isRunning, finished, current?.setIndex]);
  // Once per set, not per tick: the entry is planned from the lift's toggles.
  const entry = useMemo(() => (toLog !== null ? entryOf(toLog) : undefined), [toLog, entryOf]);
  const setLabel = current?.set.setLabel ?? 'this set';
  const logSet =
    toLog !== null
      ? {
          label: `Log ${setLabel}${entry !== undefined ? `: ${entry}` : ''}`,
          state: logStateOf(toLog),
          onPress: () => {
            setAsked({ ref: toLog, text: `${current?.name ?? current?.lift ?? ''} ${setLabel} logged${entry !== undefined ? `: ${entry}` : ''}`.trim() });
            onLogSet(toLog);
          },
        }
      : null;

  // A set's reps are due when the timer leaves its own time for what follows (#3409, as the web's
  // #3392): its time ran out, or End set ended it. Not on a run read back on load, and not going
  // back. Behind the open sheet the reps wait until it closes, so the keyboard doesn't open under
  // it. A set the lifter's Log moved on from is logged, so its row has no field to focus.
  const dueRef = useRef(onRepsDue);
  dueRef.current = onRepsDue;
  const onSetAt = useRef<{ idx: number; ref: LoggedSetRef | null } | null>(null);
  const dueBehindSheet = useRef<{ idx: number; ref: LoggedSetRef } | null>(null);
  useEffect(() => {
    if (open || dueBehindSheet.current === null) return;
    dueRef.current?.(dueBehindSheet.current.ref);
    dueBehindSheet.current = null;
  }, [open]);
  const runIdx = timer.run?.idx ?? null;
  useEffect(() => {
    const held = dueBehindSheet.current;
    if (held && runIdx !== null && runIdx <= held.idx) dueBehindSheet.current = null;
    const was = onSetAt.current;
    onSetAt.current = runIdx !== null && current?.kind === 'set' ? { idx: runIdx, ref: workSetOf(current) } : null;
    if (was === null || was.ref === null) return;
    const movedOn = runIdx === null ? finished : runIdx > was.idx;
    if (!movedOn) return;
    if (open) dueBehindSheet.current = { idx: was.idx, ref: was.ref };
    else dueRef.current?.(was.ref);
  }, [current, runIdx, finished, open, workSetOf]);

  // The run's end (#3416, as the web's #3394), for the tab's question whether to finish. Behind the
  // open sheet it waits for the sheet to close, as due reps do, so nothing opens under it.
  const endedRef = useRef(onRunEnded);
  endedRef.current = onRunEnded;
  const endBehindSheet = useRef<RunEnd | null>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const markEnded = useCallback((how: RunEnd) => {
    if (openRef.current) endBehindSheet.current = how;
    else endedRef.current?.(how);
  }, []);
  useEffect(() => {
    if (open || endBehindSheet.current === null) return;
    const how = endBehindSheet.current;
    endBehindSheet.current = null;
    endedRef.current?.(how);
  }, [open]);
  // Only a run that runs out while the tab watches: `finished` is set by the run's own last step.
  const wasFinished = useRef(finished);
  useEffect(() => {
    const was = wasFinished.current;
    wasFinished.current = finished;
    if (finished && !was) markEnded('ran-out');
  }, [finished, markEnded]);
  // A new run drops an end still held behind the sheet, and a question the tab still waits to ask.
  const wasRunning = useRef(isRunning);
  useEffect(() => {
    const was = wasRunning.current;
    wasRunning.current = isRunning;
    if (!isRunning || was) return;
    endBehindSheet.current = null;
    endedRef.current?.(null);
  }, [isRunning]);
  // End timer, on the sheet, ends the run and then asks.
  const { end } = timer;
  const endAndAsk = useCallback(() => {
    end();
    markEnded('ended');
  }, [end, markEnded]);
  const shown = useMemo(() => ({ ...timer, end: endAndAsk }), [timer, endAndAsk]);

  function openTimer() {
    setOpen(true);
    if (plan.status === 'idle' || plan.status === 'error') read();
  }

  const { phase, running, paused, remaining, overrun } = timer;
  const status =
    running && phase
      ? `${paused ? 'Paused · ' : ''}${phase.label} · ${phaseSubject(phase)} · ${signedTime(remaining, overrun)}`
      : stuck
        ? TIMER_PLAN_STUCK
        : null;
  return (
    <View style={styles.entry}>
      {status ? (
        <Text accessibilityLiveRegion="none" style={[styles.status, { color: theme.colorText }]}>
          {status}
        </Text>
      ) : null}
      <Button label="Open the timer" variant="secondary" onPress={openTimer} />
      <WorkoutTimerSheet
        visible={open}
        timer={shown}
        plan={plan.status === 'ready' ? 'ready' : plan.status === 'error' ? 'error' : 'loading'}
        onRetry={read}
        startSet={startSet}
        allLogged={allLogged}
        entryOfPhase={entryOfPhase}
        logSet={logSet}
        logOnTab={stagedHere}
        logged={confirmed}
        onClose={() => setOpen(false)}
        onOpenSettings={() => openWeb(`${webPath}?timer=settings`)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  entry: { gap: 8, marginTop: 16 },
  status: { fontSize: 16, fontWeight: '600' },
});
