import { ApiClientError } from '@lifting-logbook/api-client';
import { formatWeight, localToday, withOccurrence } from '@lifting-logbook/core';
import type { CreateLiftRecordRequest } from '@lifting-logbook/types';
import {
  formatLoggedWeight,
  formatWarmUpWeight,
  formatWorkingWeight,
  initialSetEntry,
  parseSetEntry,
  setKey,
  type LoggedSet,
  type WorkingSetData,
} from '@lifting-logbook/view-models/logger';
import { randomUUID } from 'expo-crypto';
import { usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, StyleSheet, Text, View } from 'react-native';

import { useApiClient } from '../../../api';
import { Button } from '../../../components/Button';
import { Screen } from '../../../components/Screen';
import { SetRow, type SendState } from '../../../components/SetRow';
import { WorkoutTimerEntry, type LoggedSetRef } from '../../../components/timer/WorkoutTimerEntry';
import { openWeb } from '../../../lib/openWeb';
import { useLatestRequest } from '../../../lib/useLatestRequest';
import { useTheme, type Theme } from '../../../theme';
import {
  loadCurrentWorkout,
  workoutWebPath,
  type CurrentWorkoutResult,
  type CurrentWorkoutView,
  type LoggableLift,
  type WebOnlyReason,
} from '../../../workout';

/** Why a lift's card sends the lifter to the web, in the card's words. */
const WEB_ONLY: Record<WebOnlyReason, string> = {
  complex: 'A complex. Log it on the web for now.',
  group: 'Part of a superset or circuit. Log it on the web for now.',
  modifications: 'Its sets log with modifications, which this app can’t set yet. Log it on the web for now.',
  stages: 'Its last set is a drop or rest-pause set. Log it on the web for now.',
  'body-weight': 'Its weights need your weigh-in for the workout’s day. Log it on the web, which asks for it.',
  extra: 'An extra lift outside your program. Log it on the web for now.',
};

/** The refusals that mean the workout's macrocycle changed since it was read (`checkMacrocycleId`). */
const MACROCYCLE_CHANGED = new Set(['macrocycle-id-required', 'macrocycle-not-found', 'macrocycle-moved', 'macrocycle-not-current']);

type Load =
  | { status: 'loading' }
  | { status: 'error' }
  /** `stale` once a read again failed: the workout stays, with a note and a Retry. */
  | { status: 'loaded'; result: CurrentWorkoutResult; stale?: true };

/** Which workout a result shows, so state typed against one workout isn't shown on another. */
function identity(result: CurrentWorkoutResult): string {
  if (result.kind !== 'workout') return 'none';
  // The macrocycle's id too: one deleted and started again under its number is another workout,
  // whose keys the API would refuse as reused (#1697).
  const { program, macrocycleNum, macrocycleId, workoutNum } = result.workout;
  return `${program}:${macrocycleNum}:${macrocycleId ?? ''}:${workoutNum}`;
}

/**
 * The current workout on the phone (#3054): the one under way, else the one the web dashboard's Up
 * next card offers (`loadCurrentWorkout`), with each lift's warm-ups and working sets as the web
 * logger plans them (`packages/view-models`).
 * A set logs online, as on the web; a failed Log stays on screen with its reason and a Retry, which
 * sends it under the same idempotency key, so a Log whose answer was lost isn't stored twice.
 * Typed values stay while the screen is open, through a read again. What the phone can't log yet
 * (complexes, groups, modifications, drop sets, extra lifts outside the program) opens the workout on the web.
 */
export default function WorkoutScreen() {
  const { theme, scheme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const client = useApiClient();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  /**
   * Sets logged on this screen since the last read, by `setKey`, each with the newest read sent when
   * it was stored. A read's own records replace those stored before it was sent.
   */
  const [logged, setLogged] = useState<Record<string, { record: LoggedSet; read: number }>>({});
  /** Typed weight and reps, by `setKey`; a set with none shows its plan. */
  const [entries, setEntries] = useState<Record<string, { weight: string; reps: string }>>({});
  const [sends, setSends] = useState<Record<string, SendState>>({});
  /** Set when a Log was refused because the workout's macrocycle changed elsewhere, until a set logs. */
  const [changed, setChanged] = useState(false);
  /**
   * Each set's idempotency key and the request it was made for, kept across retries of that request.
   * Unlike the web's, which outlive the page (#1662), these last until the app closes (the tab
   * stays mounted): an outbox that keeps a set through that is #2809.
   */
  const keys = useRef(new Map<string, { body: string; key: string }>());
  // Only the newest read may set state.
  const requests = useLatestRequest();
  /** The workout on screen, by {@link identity}. */
  const shown = useRef<string | undefined>(undefined);

  const read = useCallback(() => {
    const id = requests.begin();
    setLoad((l) => (l.status === 'loaded' ? l : { status: 'loading' }));
    loadCurrentWorkout(client).then(
      (result) => {
        if (!requests.isLatest(id)) return;
        // The read holds every set stored before it was sent, so it wins over those logged here: one
        // edited or removed on the web shows as it now is. A set stored while it was on its way is
        // kept. Another workout starts clean.
        if (identity(result) !== shown.current) {
          shown.current = identity(result);
          setLogged({});
          setEntries({});
          setSends({});
          keys.current.clear();
        } else {
          setLogged((l) => Object.fromEntries(Object.entries(l).filter(([, set]) => set.read >= id)));
        }
        setLoad({ status: 'loaded', result });
      },
      () => requests.isLatest(id) && setLoad((l) => (l.status === 'loaded' ? { ...l, stale: true } : { status: 'error' })),
    );
  }, [client, requests]);

  // Read again on coming back to this tab, which stays mounted under the others: Physique records
  // the weigh-in a bodyweight lift needs. While another tab is shown, nothing reads.
  const onScreen = usePathname() === '/workout';
  useEffect(() => {
    if (!onScreen) return;
    read();
    // Back from the browser, where the lifter may have logged or finished the workout, read again.
    let left = false;
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'background') left = true;
      if (next === 'active' && left) {
        left = false;
        read();
      }
    });
    return () => {
      requests.invalidate();
      subscription.remove();
    };
  }, [onScreen, read, requests]);

  /** Logs a set as its fields show it (`entry`, the typed values or the plan they open at). */
  async function logSet(
    workout: CurrentWorkoutView,
    lift: LoggableLift,
    set: WorkingSetData,
    plannedWeight: number,
    entry: { weight: string; reps: string },
  ) {
    const key = setKey(lift, set.setNum);
    const parsed = parseSetEntry(entry.weight.replace(',', '.'), entry.reps);
    if (!parsed) {
      setSends((s) => ({ ...s, [key]: { status: 'failed', message: 'Enter a weight of 0 or more and reps above 0.' } }));
      return;
    }
    const body: CreateLiftRecordRequest = {
      program: workout.program,
      macrocycleNum: workout.macrocycleNum,
      workoutNum: workout.workoutNum,
      date: workout.date,
      lift: lift.lift,
      ...withOccurrence(lift.occurrence),
      // The slot a swapped lift stands in, which the workout's first set keeps (#2288, #2533).
      ...(lift.replaces !== undefined && {
        replaces: lift.replaces,
        ...(lift.replacesOccurrence !== undefined && { replacesOccurrence: lift.replacesOccurrence }),
      }),
      setNum: set.setNum,
      weight: parsed.weight,
      reps: parsed.reps,
      // An added lift's sets move no max (#1579); a planned set says what it was offered at (#1609).
      ...(lift.added ? { holdsMax: true } : { plannedWeight }),
      // A bodyweight lift logs the added load with the body weight it took off (#1613).
      ...(lift.isBodyweightComponent && workout.bodyWeight !== null && { loggedBodyWeight: workout.bodyWeight }),
    };
    const json = JSON.stringify(body);
    const held = keys.current.get(key);
    // A key per request, from the device's secure random source (#2878).
    const idempotencyKey = held?.body === json ? held.key : randomUUID();
    keys.current.set(key, { body: json, key: idempotencyKey });
    setSends((s) => ({ ...s, [key]: { status: 'sending' } }));
    // A read may change the workout on screen while the Log is on its way; its answer is then for a
    // workout no longer shown, whose set keys can name another workout's sets.
    const showing = shown.current;
    try {
      const record = await client.createLiftRecord(workout.program, body, workout.macrocycleId, idempotencyKey);
      if (shown.current !== showing) return;
      keys.current.delete(key);
      setLogged((l) => ({ ...l, [key]: { record, read: requests.latest() } }));
      setSends((s) => ({ ...s, [key]: { status: 'idle' } }));
      setChanged(false);
    } catch (e) {
      if (shown.current !== showing) return;
      // The first request under this key is still running: keep the key, so Retry resends under it.
      if (e instanceof ApiClientError && e.status === 409 && e.body?.code === 'idempotency-key-in-use') {
        setSends((s) => ({ ...s, [key]: { status: 'failed', message: 'This set is still being logged. Try again in a moment.' } }));
        return;
      }
      // The set is already stored (an earlier Log whose answer was lost, then a changed entry): the
      // controller's own 409, the only one with no code. Read the workout again, which shows it as
      // stored. Every other 409 (a busy or read-only macrocycle) stored nothing and says why below.
      if (e instanceof ApiClientError && e.status === 409 && e.body?.code === undefined) {
        keys.current.delete(key);
        setSends((s) => ({ ...s, [key]: { status: 'idle' } }));
        read();
        return;
      }
      // The workout's macrocycle changed since this screen read it (deleted, renumbered, no longer
      // current, or read with no id during an import, #1200): a resend carries the same stale ids and
      // the API's text says to reload a page the phone doesn't have. Read again and say so.
      if (e instanceof ApiClientError && typeof e.body?.code === 'string' && MACROCYCLE_CHANGED.has(e.body.code)) {
        keys.current.delete(key);
        setSends((s) => ({ ...s, [key]: { status: 'idle' } }));
        setChanged(true);
        read();
        return;
      }
      // The API's own words for a set it refuses; otherwise the connection. A refused request
      // stored nothing, so its key goes: a retry is a new request (one replayed under a reused key
      // would be refused again).
      const refused = e instanceof ApiClientError && e.status >= 400 && e.status < 500 && e.body?.message !== undefined;
      if (refused) keys.current.delete(key);
      const message = refused ? e.message : 'Couldn’t log this set. Check your connection and try again.';
      setSends((s) => ({ ...s, [key]: { status: 'failed', message } }));
    }
  }

  if (load.status === 'loading') {
    return (
      <Screen testID="workout-screen">
        <ActivityIndicator color={theme.colorAccent} accessibilityLabel="Loading your workout" />
        <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      </Screen>
    );
  }
  if (load.status === 'error') {
    return (
      <Screen testID="workout-screen">
        <View style={styles.card}>
          <Text accessibilityRole="alert" style={styles.error}>
            Couldn’t load your workout. Check your connection and try again.
          </Text>
          <Button label="Retry" onPress={read} />
        </View>
        <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      </Screen>
    );
  }
  const { result } = load;
  if (result.kind === 'none') {
    // With no macrocycle, `/` sends a new lifter to onboarding and one with history to start the
    // next macrocycle, so the words hold for both.
    const none =
      result.reason === 'no-macrocycle'
        ? {
            text: 'There’s no macrocycle under way. Start one on the web, then come back to log it here.',
            label: 'Start a macrocycle on the web',
            path: '/',
          }
        : {
            text: 'Every workout in this macrocycle is logged or skipped.',
            label: 'Open your macrocycle on the web',
            path: `/macrocycle/${result.macrocycleNum}`,
          };
    return (
      <Screen testID="workout-screen">
        <Text accessibilityRole="header" style={styles.title}>
          No workout to log
        </Text>
        <Text style={styles.body}>{none.text}</Text>
        <View style={styles.links}>
          <Button label={none.label} variant="secondary" opensBrowser onPress={() => openWeb(none.path)} />
        </View>
        <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      </Screen>
    );
  }

  const { workout } = result;
  const { unit, bodyWeight } = workout;
  const today = localToday();
  const when =
    workout.status === 'partial' ? 'Under way' : workout.status === 'missed' ? 'Missed' : workout.date === today ? 'Today' : 'Upcoming';
  const loggable = workout.lifts.filter((l): l is LoggableLift => l.kind === 'sets');
  const allLogged =
    loggable.length > 0 &&
    loggable.every((l) => l.workingSets.every((s) => s.existing !== undefined || logged[setKey(l, s.setNum)] !== undefined));
  // The sets logged, before or on this screen: one logged here moves the timer on to its rest, and
  // Start begins at the first set not logged (#3110).
  const loggedSets: LoggedSetRef[] = loggable.flatMap((l) =>
    l.workingSets
      .filter((s) => s.existing !== undefined || logged[setKey(l, s.setNum)] !== undefined)
      .map((s) => ({ lift: l.lift, ...(l.occurrence !== undefined && { occurrence: l.occurrence }), setNum: s.setNum })),
  );

  return (
    <Screen testID="workout-screen">
      <Text accessibilityRole="header" style={styles.title}>
        Workout {workout.workoutNum} · Week {workout.week}
      </Text>
      <Text style={styles.body}>
        {workout.dayNumber !== undefined ? `Day ${workout.dayNumber} · ` : ''}
        {when} · {workout.date}
      </Text>
      {load.stale ? (
        <View style={styles.card}>
          <Text accessibilityRole="alert" style={styles.error}>
            Couldn’t check this workout for changes. Check your connection and try again.
          </Text>
          <Button label="Retry" variant="secondary" onPress={read} />
        </View>
      ) : null}
      {changed ? (
        <Text accessibilityRole="alert" style={styles.error}>
          This workout changed since you opened it, so it’s shown again. Check your set and log it again.
        </Text>
      ) : null}
      <WorkoutTimerEntry client={client} workout={workout} webPath={workoutWebPath(workout)} loggedSets={loggedSets} />
      {/* What a bodyweight lift's added load is taken off, read only when the day has one. */}
      {bodyWeight !== null ? (
        <Text style={styles.muted}>Body weight for the day: {formatWeight(bodyWeight, 'lbs', unit)}</Text>
      ) : null}
      {workout.lifts.map((lift, i) =>
        lift.kind === 'web' ? (
          <View key={`${lift.lift}-${i}`} style={styles.card}>
            <Text accessibilityRole="header" style={styles.liftName}>
              {lift.name}
            </Text>
            <Text style={styles.body}>{WEB_ONLY[lift.reason]}</Text>
            <Button label={`Log ${lift.name} on the web`} variant="secondary" opensBrowser onPress={() => openWeb(workoutWebPath(workout))} />
          </View>
        ) : (
          <View key={`${lift.lift}-${i}`} style={styles.card}>
            <Text accessibilityRole="header" style={styles.liftName}>
              {lift.name}
            </Text>
            {lift.warmUpSets.length > 0 ? (
              <View style={styles.warmUps}>
                <Text style={styles.label}>
                  Warm-up{lift.warmUpImplement !== undefined ? `, on the ${lift.warmUpImplement}` : ''}
                </Text>
                {lift.warmUpSets.map((w, j) => (
                  <Text key={j} style={styles.body}>
                    {w.reps} × {formatWarmUpWeight(w.totalLoad, bodyWeight, lift.isBodyweightComponent, unit)}
                  </Text>
                ))}
              </View>
            ) : null}
            {lift.workingSets.length === 0 ? <Text style={styles.body}>No sets planned.</Text> : null}
            {lift.workingSets.map((set) => {
              const key = setKey(lift, set.setNum);
              const offered = formatWorkingWeight(set.totalLoad, bodyWeight, lift.isBodyweightComponent, unit);
              const record = logged[key]?.record ?? set.existing;
              const entry = entries[key] ?? initialSetEntry(null, undefined, set, offered.value);
              return (
                <SetRow
                  key={key}
                  label={`Set ${set.setNum}`}
                  planned={`${set.reps}${set.amrap ? '+' : ''} × ${offered.display}`}
                  amrap={set.amrap}
                  addsLoad={lift.isBodyweightComponent}
                  {...(record && {
                    logged: `${record.reps} × ${formatLoggedWeight(record, bodyWeight, lift.isBodyweightComponent, unit)}`,
                  })}
                  weight={entry.weight}
                  reps={entry.reps}
                  onChange={(field, value) => {
                    setEntries((e) => ({ ...e, [key]: { ...(e[key] ?? entry), [field]: value } }));
                    setSends((s) => (s[key]?.status === 'failed' ? { ...s, [key]: { status: 'idle' } } : s));
                  }}
                  onLog={() => void logSet(workout, lift, set, offered.value, entry)}
                  send={sends[key] ?? { status: 'idle' }}
                />
              );
            })}
          </View>
        ),
      )}
      {allLogged ? (
        <Text accessibilityLiveRegion="polite" style={styles.body}>
          {loggable.length === workout.lifts.length
            ? 'Every set here is logged. Finish the workout on the web to update your training maxes.'
            : 'Every set the app can log is logged. Log the lifts above on the web, then finish the workout there.'}
        </Text>
      ) : null}
      <View style={styles.links}>
        <Text style={styles.muted}>
          Finishing the workout and extra lifts outside your program are on the web for now.
        </Text>
        <Button label="Open this workout on the web" variant="secondary" opensBrowser onPress={() => openWeb(workoutWebPath(workout))} />
      </View>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    title: { fontSize: 24, fontWeight: 'bold', marginBottom: 4, color: theme.colorTextHeading },
    body: { fontSize: 16, color: theme.colorText },
    muted: { fontSize: 14, color: theme.colorTextMuted },
    label: { fontSize: 14, fontWeight: '600', color: theme.colorTextMuted },
    liftName: { fontSize: 20, fontWeight: '600', color: theme.colorTextHeading },
    card: {
      backgroundColor: theme.colorSurface,
      borderColor: theme.colorBorder,
      borderWidth: 1,
      borderRadius: 8,
      padding: 16,
      marginTop: 16,
      gap: 8,
    },
    warmUps: { gap: 2 },
    error: { fontSize: 14, color: theme.colorErrorText },
    links: { gap: 8, marginTop: 24, marginBottom: 12 },
  });
}
