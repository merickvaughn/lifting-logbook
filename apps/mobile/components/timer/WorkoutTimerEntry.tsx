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
}

type Plan = { status: 'idle' } | { status: 'loading' } | { status: 'error' } | { status: 'ready'; plan: TimerWorkoutPlan };

const loggedKey = ({ lift, occurrence, setNum }: LoggedSetRef) => `${liftOccurrenceKey(lift, occurrence)}#${setNum}`;

/**
 * The Workout tab's timer (#3110): a button that opens the timer sheet, and the run it drives. The
 * plan is read when the lifter opens the timer, or at once when a run they left going is saved for
 * this workout. A set logged on the tab moves the timer on to that set's rest, as on the web.
 */
export function WorkoutTimerEntry({ client, workout, webPath, loggedSets }: Props) {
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
        <Text accessibilityLiveRegion="none" style={[styles.status, { color: theme.colorTextMuted }]}>
          {status}
        </Text>
      ) : null}
      <Button label={running ? 'Open the timer' : 'Start the timer'} variant="secondary" onPress={openTimer} />
      <WorkoutTimerSheet
        visible={open}
        timer={timer}
        plan={plan.status === 'ready' ? 'ready' : plan.status === 'error' ? 'error' : 'loading'}
        onRetry={read}
        onClose={() => setOpen(false)}
        onOpenSettings={() => openWeb(`${webPath}?timer=settings`)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  entry: { gap: 8, marginTop: 16 },
  status: { fontSize: 14 },
});
