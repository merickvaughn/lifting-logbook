import type { ApiClient } from '@lifting-logbook/api-client';
import { liftOccurrenceKey, phaseSubject, signedTime } from '@lifting-logbook/core';
import type { TimerWorkoutPlan } from '@lifting-logbook/view-models/timer';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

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

interface Props {
  client: ApiClient;
  workout: TimerWorkoutRef;
  /** The workout on the web, for the timer's settings there. */
  webPath: string;
  /** The sets logged on this screen, in any order. */
  loggedSets: readonly LoggedSetRef[];
  /** Logs a set as the Workout tab shows it, as its Log does; the set then shows in `loggedSets`. */
  onLogSet?: (set: LoggedSetRef) => void;
  /** Where a set's Log stands, as the Workout tab shows it. */
  logStateOf?: (set: LoggedSetRef) => SetLogState;
  /** What a set's Log sends, as its fields on the Workout tab show it: "13 × 135 lbs". */
  entryOf?: (set: LoggedSetRef) => string | undefined;
  /**
   * Whether the Workout tab logs this set. The timer times every lift, including those the tab sends
   * to the web; those get no Log here and don't decide where Start begins, since the tab can't say
   * which of their sets are logged.
   */
  canLog?: (set: LoggedSetRef) => boolean;
}

/** Where a set's Log stands: not sent, on its way, or refused or lost with the reason. */
export type SetLogState = { status: 'idle' } | { status: 'sending' } | { status: 'failed'; message: string };

type Plan = { status: 'idle' } | { status: 'loading' } | { status: 'error' } | { status: 'ready'; plan: TimerWorkoutPlan };

const loggedKey = ({ lift, occurrence, setNum }: LoggedSetRef) => `${liftOccurrenceKey(lift, occurrence)}#${setNum}`;

/**
 * The Workout tab's timer (#3110): a button that opens the timer sheet, and the run it drives. The
 * plan is read when the lifter opens the timer, or at once when a run they left going is saved for
 * this workout. A set logged on the tab moves the timer on to that set's rest, as on the web.
 */
export function WorkoutTimerEntry({ client, workout, webPath, loggedSets, onLogSet, logStateOf, entryOf, canLog }: Props) {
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

  // Where Start begins, among the lifts the tab logs: at the top while none of their sets is logged;
  // else at the first such lift with a set left, from its first set (its warm-ups) if none of its
  // sets is logged yet, else from its first set not logged.
  const lifts = plan.status === 'ready' ? plan.plan.lifts : null;
  const startSet = useMemo(() => {
    if (lifts === null || loggedSets.length === 0) return null;
    const logged = new Set(loggedSets.map(loggedKey));
    const setNumOf = (label: string) => Number(label.replace(/^Set /, ''));
    // Whether a lift before this one has sets to time, so Start at this lift skips something.
    let earlier = false;
    for (const [liftIndex, lift] of lifts.entries()) {
      const ref = refOf.get(liftIndex);
      const work = lift.sets.filter((set) => set.type === 'work');
      const firstWork = work[0];
      const tracked = ref !== undefined && firstWork !== undefined && (!canLog || canLog({ ...ref, setNum: setNumOf(firstWork.setLabel) }));
      const isLogged = (label: string) => ref !== undefined && logged.has(loggedKey({ ...ref, setNum: setNumOf(label) }));
      const open = tracked ? work.find((set) => !isLogged(set.setLabel)) : undefined;
      if (open === undefined) {
        earlier ||= lift.sets.length > 0;
        continue;
      }
      if (work.some((set) => isLogged(set.setLabel))) return setIndexOf(liftIndex, open.setLabel);
      // Nothing to time before this lift: Start begins at the top, the workout's activation and all.
      if (!earlier) return null;
      // A warm-up skipped by the settings has no index, so fall back to the open set.
      const first = lift.sets[0]?.setLabel;
      return (first === undefined ? null : setIndexOf(liftIndex, first)) ?? setIndexOf(liftIndex, open.setLabel);
    }
    return null;
  }, [lifts, refOf, loggedSets, setIndexOf, canLog]);

  // The work set the timer is on, as the Workout tab names it, while it is still to log.
  const { phase: current, running: isRunning } = timer;
  const toLog = useMemo((): LoggedSetRef | null => {
    if (!isRunning || current === null || current.kind !== 'set' || current.set.type !== 'work' || positions === null) return null;
    const setNum = Number(current.set.setLabel.replace(/^Set /, ''));
    const lift = refOf.get(current.liftIndex);
    if (!Number.isInteger(setNum) || lift === undefined) return null;
    const ref: LoggedSetRef = { ...lift, setNum };
    if (canLog && !canLog(ref)) return null;
    return loggedSets.some((set) => loggedKey(set) === loggedKey(ref)) ? null : ref;
  }, [isRunning, current, positions, refOf, loggedSets, canLog]);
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
  const entry = toLog !== null ? entryOf?.(toLog) : undefined;
  const setLabel = current?.set.setLabel ?? 'this set';
  const logSet =
    toLog !== null && onLogSet !== undefined
      ? {
          label: `Log ${setLabel}${entry !== undefined ? `: ${entry}` : ''}`,
          state: logStateOf?.(toLog) ?? { status: 'idle' as const },
          onPress: () => {
            setAsked({ ref: toLog, text: `${current?.name ?? current?.lift ?? ''} ${setLabel} logged${entry !== undefined ? `: ${entry}` : ''}`.trim() });
            onLogSet(toLog);
          },
        }
      : null;

  function openTimer() {
    setOpen(true);
    if (plan.status === 'idle' || plan.status === 'error') read();
  }

  const { phase, running, paused, remaining, overrun } = timer;
  const status =
    running && phase ? `${paused ? 'Paused · ' : ''}${phase.label} · ${phaseSubject(phase)} · ${signedTime(remaining, overrun)}` : null;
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
        timer={timer}
        plan={plan.status === 'ready' ? 'ready' : plan.status === 'error' ? 'error' : 'loading'}
        onRetry={read}
        startSet={startSet}
        logSet={logSet}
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
