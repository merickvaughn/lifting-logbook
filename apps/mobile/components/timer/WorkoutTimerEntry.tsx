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
export function WorkoutTimerEntry({ client, workout, webPath, loggedSets, onLogSet, logStateOf, entryOf }: Props) {
  const { theme } = useTheme();
  const [open, setOpen] = useState(false);
  const [plan, setPlan] = useState<Plan>({ status: 'idle' });
  const { program, macrocycleNum, macrocycleId, workoutNum } = workout;
  const key = useMemo(
    () => timerWorkoutKey({ program, macrocycleNum, workoutNum, ...(macrocycleId !== undefined && { macrocycleId }) }),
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
    seen.current = keys;
    if (before === null || positions === null) return;
    for (const set of loggedSets) {
      if (before.has(loggedKey(set))) continue;
      const liftIndex = positions[liftOccurrenceKey(set.lift, set.occurrence)];
      const setIndex = liftIndex === undefined ? null : setIndexOf(liftIndex, `Set ${set.setNum}`);
      if (setIndex !== null) finishSet(setIndex);
    }
  }, [loggedSets, positions, setIndexOf, finishSet]);

  // Where Start begins: the first lift with a set left to log, from its first phase if none of its
  // sets are logged yet (its warm-ups and lead-in), else from its first set not logged.
  const lifts = plan.status === 'ready' ? plan.plan.lifts : null;
  const startSet = useMemo(() => {
    if (lifts === null || positions === null) return null;
    const logged = new Set(loggedSets.map(loggedKey));
    const keyOf = new Map(Object.entries(positions).map(([key, index]) => [index, key]));
    for (const [liftIndex, lift] of lifts.entries()) {
      const key = keyOf.get(liftIndex);
      if (key === undefined) continue;
      const work = lift.sets.filter((set) => set.type === 'work');
      const isLogged = (label: string) => logged.has(`${key}#${label.replace(/^Set /, '')}`);
      const open = work.find((set) => !isLogged(set.setLabel));
      if (!open) continue;
      if (work.some((set) => isLogged(set.setLabel))) return setIndexOf(liftIndex, open.setLabel);
      // Nothing logged before this lift either: Start begins at the top, activation and all.
      if (liftIndex === 0) return null;
      // A warm-up skipped by the settings has no index, so fall back to the open set.
      const first = lift.sets[0]?.setLabel;
      return (first === undefined ? null : setIndexOf(liftIndex, first)) ?? setIndexOf(liftIndex, open.setLabel);
    }
    return null;
  }, [lifts, positions, loggedSets, setIndexOf]);

  // The work set the timer is on, as the Workout tab names it, while it is still to log.
  const { phase: current, running: isRunning } = timer;
  const toLog = useMemo((): LoggedSetRef | null => {
    if (!isRunning || current === null || current.kind !== 'set' || current.set.type !== 'work' || positions === null) return null;
    const setNum = Number(current.set.setLabel.replace(/^Set /, ''));
    if (!Number.isInteger(setNum)) return null;
    const key = Object.keys(positions).find((k) => positions[k] === current.liftIndex);
    if (key === undefined) return null;
    const colon = key.indexOf(':');
    const occurrence = Number(key.slice(0, colon));
    const ref: LoggedSetRef = { lift: key.slice(colon + 1), setNum, ...(occurrence > 0 && { occurrence }) };
    return loggedSets.some((set) => loggedKey(set) === loggedKey(ref)) ? null : ref;
  }, [isRunning, current, positions, loggedSets]);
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
