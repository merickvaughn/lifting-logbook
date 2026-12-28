import { ApiClientError } from '@lifting-logbook/api-client';
import { formatWeight, localToday } from '@lifting-logbook/core';
import {
  allSetsLogged,
  formatLoggedWeight,
  formatWarmUpWeight,
  formatWorkingWeight,
  initialSetEntry,
  loggedSetCount,
  setKey,
} from '@lifting-logbook/view-models/logger';
import { usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useApiClient } from '../../../api';
import { Button } from '../../../components/Button';
import { Screen } from '../../../components/Screen';
import { SetRow } from '../../../components/SetRow';
import { openWeb } from '../../../lib/openWeb';
import { useLatestRequest } from '../../../lib/useLatestRequest';
import { useSetLogger, type SetEntryText } from '../../../lib/useSetLogger';
import { useTheme, type Theme } from '../../../theme';
import {
  loadCurrentWorkout,
  loggedState,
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

/** Space left above the set the screen opens at, so its lift's card edge shows (#3121). */
const SCROLL_MARGIN = 16;

type Load =
  | { status: 'loading' }
  | { status: 'error' }
  /** `stale` once a read again failed: the workout stays, with a note and a Retry. */
  | { status: 'loaded'; result: CurrentWorkoutResult; stale?: true };

type Finish = { status: 'idle' } | { status: 'sending' } | { status: 'failed'; message: string };

/** Which workout a result shows, so state typed against one workout isn't shown on another. */
function identity(result: CurrentWorkoutResult): string {
  if (result.kind !== 'workout') return 'none';
  // The macrocycle's id too: one deleted and started again under its number is another workout,
  // whose keys the API would refuse as reused (#1697).
  const { program, macrocycleNum, macrocycleId, workoutNum } = result.workout;
  return `${program}:${macrocycleNum}:${macrocycleId ?? ''}:${workoutNum}`;
}

const setsText = (n: number) => (n === 1 ? '1 set' : `${n} sets`);

/**
 * The current workout on the phone (#3054): the one under way, else the one the web dashboard's Up
 * next card offers (`loadCurrentWorkout`), with each lift's warm-ups and working sets as the web
 * logger plans them (`packages/view-models`). It opens at the first set still to log (#3121).
 * A set logs online, as on the web, through `useSetLogger`; a logged set can be edited or removed
 * (#3109). Finish workout, or End workout with sets left, marks the workout ended as the web does
 * and moves on to the next (#3108). Typed values stay while the screen is open, through a read
 * again. What the phone can't log yet (complexes, groups, modifications, drop sets, extra lifts
 * outside the program) opens the workout on the web.
 */
export default function WorkoutScreen() {
  const { theme, scheme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const client = useApiClient();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  /** Typed weight and reps, by `setKey`; a set with none shows its plan. */
  const [entries, setEntries] = useState<Record<string, SetEntryText>>({});
  /** A logged set's fields while they're open to change it, by `setKey` (#3109). */
  const [editing, setEditing] = useState<Record<string, SetEntryText>>({});
  const [finish, setFinish] = useState<Finish>({ status: 'idle' });
  /** The workout just finished here, which the next one says (#3108). */
  const [finished, setFinished] = useState<number | null>(null);
  // Only the newest read may set state.
  const requests = useLatestRequest();
  const readRef = useRef<() => void>(() => undefined);
  const logger = useSetLogger(client, () => readRef.current(), requests.latest);
  /** The workout on screen, by {@link identity}. */
  const shown = useRef<string | undefined>(undefined);
  const scroll = useRef<ScrollView>(null);
  /** Where each lift's card and each set's row sit, for opening at the next set (#3121). */
  const cardY = useRef<Record<number, number>>({});
  const rowY = useRef<Record<string, number>>({});
  /** The workout the screen has already opened at its next set, so a later change doesn't move it. */
  const scrolledFor = useRef<string | undefined>(undefined);

  const read = useCallback(() => {
    const id = requests.begin();
    setLoad((l) => (l.status === 'loaded' ? l : { status: 'loading' }));
    loadCurrentWorkout(client).then(
      (result) => {
        if (!requests.isLatest(id)) return;
        if (identity(result) !== shown.current) {
          shown.current = identity(result);
          setEntries({});
          setEditing({});
          setFinish({ status: 'idle' });
          cardY.current = {};
          rowY.current = {};
        }
        logger.shown(identity(result), id);
        setLoad({ status: 'loaded', result });
      },
      () => requests.isLatest(id) && setLoad((l) => (l.status === 'loaded' ? { ...l, stale: true } : { status: 'error' })),
    );
  }, [client, requests, logger.shown]);
  readRef.current = read;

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

  /** Marks the workout ended (#2851), as the web's Finish and End workout do, then reads the next. */
  async function endWorkout(workout: CurrentWorkoutView) {
    setFinish({ status: 'sending' });
    const at = shown.current;
    try {
      await client.endWorkout(workout.program, workout.macrocycleNum, workout.workoutNum, workout.macrocycleId);
      if (shown.current !== at) return;
      setFinished(workout.workoutNum);
      read();
    } catch (e) {
      if (shown.current !== at) return;
      if (e instanceof ApiClientError && typeof e.body?.code === 'string' && MACROCYCLE_CHANGED.has(e.body.code)) {
        setFinish({ status: 'failed', message: 'This workout changed since you opened it, so it’s shown again. Check it and finish again.' });
        read();
        return;
      }
      const refused = e instanceof ApiClientError && e.status >= 400 && e.status < 500 && e.body?.message !== undefined;
      setFinish({ status: 'failed', message: refused ? e.message : 'Couldn’t finish the workout. Check your connection and try again.' });
    }
  }

  /** Ends the workout with sets left unlogged (#2051), once the lifter confirms, as the web asks. */
  function endEarly(workout: CurrentWorkoutView, left: number, webLifts: number) {
    const sets = left > 0 ? `${setsText(left)} unlogged` : null;
    const lifts = webLifts > 0 ? `${webLifts === 1 ? '1 lift' : `${webLifts} lifts`} not logged on the web` : null;
    Alert.alert(
      'End workout?',
      `End the workout with ${[sets, lifts].filter(Boolean).join(' and ')}? They stay unlogged, and you can still log them later.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'End workout', style: 'destructive', onPress: () => void endWorkout(workout) },
      ],
    );
  }

  /** Removes a logged set once the lifter confirms; it can't be undone. */
  function confirmRemove(workout: CurrentWorkoutView, key: string, name: string, record: Parameters<typeof logger.removeSet>[2]) {
    Alert.alert('Remove set?', `Remove ${name}? This can’t be undone.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () =>
          void logger.removeSet(workout, key, record).then((done) => {
            if (!done) return;
            setEditing(({ [key]: _closed, ...rest }) => rest);
            // The set comes back as the plan offers it, as on the web (#2502).
            setEntries(({ [key]: _typed, ...rest }) => rest);
          }),
      },
    ]);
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
        {finished !== null ? (
          <Text accessibilityLiveRegion="polite" style={styles.success}>
            Workout {finished} finished.
          </Text>
        ) : null}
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
  const webLifts = workout.lifts.length - loggable.length;
  // Counted as the web logger counts them (`packages/view-models`).
  const { lifts: liftData, state } = loggedState(workout.lifts, logger.recordOf);
  const everyLogged = allSetsLogged(liftData, state);
  const count = loggedSetCount(liftData, state);
  const finishing = finish.status === 'sending';
  // Finish once every set is logged; End workout with sets left, once one is (#2051).
  const canFinish = everyLogged && webLifts === 0;
  const canEnd = !canFinish && count.logged > 0;

  // The first set still to log, which the screen opens at (#3121).
  const next = (() => {
    for (const [i, lift] of workout.lifts.entries()) {
      if (lift.kind !== 'sets') continue;
      const set = lift.workingSets.find((s) => !logger.recordOf(setKey(lift, s.setNum), s.existing));
      if (set) return { index: i, key: setKey(lift, set.setNum) };
    }
    return undefined;
  })();
  const openAtNext = () => {
    const id = shown.current;
    if (scrolledFor.current === id) return;
    // Nothing logged yet, or nothing left: the top is the place to open.
    if (!next || count.logged === 0) {
      scrolledFor.current = id;
      return;
    }
    const card = cardY.current[next.index];
    const row = rowY.current[next.key];
    if (card === undefined || row === undefined) return;
    scrolledFor.current = id;
    scroll.current?.scrollTo({ y: Math.max(0, card + row - SCROLL_MARGIN), animated: false });
  };

  return (
    <Screen testID="workout-screen" align="start" scrollRef={scroll}>
      {finished !== null && finished !== workout.workoutNum ? (
        <Text accessibilityLiveRegion="polite" style={styles.success}>
          Workout {finished} finished. Here’s your next one.
        </Text>
      ) : null}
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
      {logger.changed ? (
        <Text accessibilityRole="alert" style={styles.error}>
          This workout changed since you opened it, so it’s shown again. Check your set and log it again.
        </Text>
      ) : null}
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
          <View
            key={`${lift.lift}-${i}`}
            testID={`lift-card-${lift.name}`}
            style={styles.card}
            onLayout={(e) => {
              cardY.current[i] = e.nativeEvent.layout.y;
              openAtNext();
            }}
          >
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
              const label = `Set ${set.setNum}`;
              const offered = formatWorkingWeight(set.totalLoad, bodyWeight, lift.isBodyweightComponent, unit);
              const record = logger.recordOf(key, set.existing);
              const edit = record ? editing[key] : undefined;
              const entry = edit ?? entries[key] ?? initialSetEntry(null, undefined, set, offered.value);
              return (
                <SetRow
                  key={key}
                  label={label}
                  liftName={lift.name}
                  planned={`${set.reps}${set.amrap ? '+' : ''} × ${offered.display}`}
                  amrap={set.amrap}
                  addsLoad={lift.isBodyweightComponent}
                  {...(record && {
                    logged: `${record.reps} × ${formatLoggedWeight(record, bodyWeight, lift.isBodyweightComponent, unit)}`,
                  })}
                  editing={edit !== undefined}
                  weight={entry.weight}
                  reps={entry.reps}
                  onChange={(field, value) => {
                    if (edit) setEditing((e) => ({ ...e, [key]: { ...entry, [field]: value } }));
                    else setEntries((e) => ({ ...e, [key]: { ...(e[key] ?? entry), [field]: value } }));
                    logger.clearFailure(key);
                  }}
                  onLog={() => void logger.logSet(workout, lift, set, offered.value, entry)}
                  {...(record && {
                    // The form opens at the set as logged, as the web's Edit does.
                    onEdit: () => setEditing((e) => ({ ...e, [key]: { weight: String(record.weight), reps: String(record.reps) } })),
                    onSave: () =>
                      void logger.editSet(workout, key, record, entry).then((done) => {
                        if (done) setEditing(({ [key]: _closed, ...rest }) => rest);
                      }),
                    onCancel: () => {
                      setEditing(({ [key]: _closed, ...rest }) => rest);
                      logger.clearFailure(key);
                    },
                    onRemove: () => confirmRemove(workout, key, `${lift.name} ${label.toLowerCase()}`, record),
                  })}
                  send={logger.sendOf(key)}
                  onLayout={(e) => {
                    rowY.current[key] = e.nativeEvent.layout.y;
                    openAtNext();
                  }}
                />
              );
            })}
          </View>
        ),
      )}
      <View style={styles.links}>
        {canFinish || canEnd ? (
          <Text style={styles.body} accessibilityLiveRegion="polite">
            {count.logged} of {setsText(count.planned)} logged
            {webLifts > 0 ? `, ${webLifts === 1 ? '1 lift' : `${webLifts} lifts`} for the web` : ''}.
          </Text>
        ) : null}
        {finish.status === 'failed' ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {finish.message}
          </Text>
        ) : null}
        {canFinish ? (
          <Button label={finishing ? 'Finishing…' : 'Finish workout'} disabled={finishing} onPress={() => void endWorkout(workout)} />
        ) : null}
        {canEnd ? (
          <>
            <Text style={styles.muted}>End workout finishes now and leaves the rest unlogged; you can still log them later.</Text>
            <Button
              label={finishing ? 'Finishing…' : 'End workout'}
              variant="secondary"
              disabled={finishing}
              onPress={() => endEarly(workout, count.planned - count.logged, webLifts)}
            />
          </>
        ) : null}
        <Text style={styles.muted}>
          Timers, training-max changes after a workout and extra lifts outside your program are on the web for now.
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
    success: { fontSize: 16, fontWeight: '600', color: theme.colorSuccessText, marginBottom: 8 },
    links: { gap: 8, marginTop: 24, marginBottom: 12 },
  });
}
