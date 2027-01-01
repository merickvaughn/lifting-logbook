import { formatWeight, localToday } from '@lifting-logbook/core';
import type { BarbellComplexResponse } from '@lifting-logbook/types';
import {
  allSetsLogged,
  describeWorkRest,
  formatLoggedWeight,
  formatWarmUpWeight,
  formatWorkingWeight,
  groupRounds,
  groupTimingOf,
  groupTitle,
  initialLoggedSets,
  initialSetEntry,
  loggedSetCount,
  maxResetIntro,
  maxResetRows,
  modificationSuffix,
  nextAddedSet,
  dayEditsKey,
  finishedDayEdits,
  mergeDayEdits,
  NO_DAY_EDITS,
  notTodayLine,
  occurrenceKey,
  setKey,
  stagesSummary,
  type AddedSet,
  type LiftData,
  type LoggedSet,
  type LoggerGroup,
  type WorkingSetData,
  type WorkoutDayEdits,
  withAnswered,
  withAddedSetRemoved,
  withSetAdded,
} from '@lifting-logbook/view-models/logger';
import { router, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useApiClient } from '../../../api';
import { Button } from '../../../components/Button';
import { Chip } from '../../../components/Chip';
import { ComplexCard } from '../../../components/ComplexCard';
import { MaxResetSheet } from '../../../components/MaxResetSheet';
import { MissingMaxSheet } from '../../../components/MissingMaxSheet';
import { ModificationToggles } from '../../../components/ModificationToggles';
import { NoMaxCard } from '../../../components/NoMaxCard';
import { Screen } from '../../../components/Screen';
import { SetRow } from '../../../components/SetRow';
import { StageRows } from '../../../components/StageRows';
import { WorkoutTimerEntry, type LoggedSetRef, type RunEnd } from '../../../components/timer/WorkoutTimerEntry';
import { openWeb } from '../../../lib/openWeb';
import { loadDayEdits, saveDayEdits } from '../../../lib/dayEditsStorage';
import { useFinishQuestions, type EndOutcome } from '../../../lib/useFinishQuestions';
import { useLatestRequest } from '../../../lib/useLatestRequest';
import { macrocycleChanged } from '../../../lib/macrocycleChanged';
import { refusal, useSetLogger, type SetEntryText, type SetOptions } from '../../../lib/useSetLogger';
import { useSetOptions } from '../../../lib/useSetOptions';
import { useTheme, type Theme } from '../../../theme';
import {
  liftDataOf,
  loadCurrentWorkout,
  loggedState,
  pastPlan,
  shownSets,
  storedKeys,
  withDayAdded,
  workoutWebPath,
  type CurrentWorkoutResult,
  type CurrentWorkoutView,
  type LoggableLift,
  type WebOnlyReason,
  type WorkoutLift,
} from '../../../workout';

/** Why a lift's card sends the lifter to the web, in the card's words. */
const WEB_ONLY: Record<WebOnlyReason, string> = {
  capped: 'In a group with a time cap, whose clock the web runs. Log it on the web for now.',
  'body-weight': 'Its weights need your weigh-in for the workout’s day. Log it on the web, which asks for it.',
  extra: 'An extra lift outside your program. Log it on the web for now.',
  grouped: 'In a group with a lift the phone can’t log yet, and a group is logged round by round. Log it on the web for now.',
};

/** Training outside the program (#3240), offered from the tab as the web's nav offers + Workout (#1577). */
const openNonCycle = () => router.push('/non-cycle/new');

/** No lifts, while no workout is shown; one array, so the counts below aren't recomputed for it. */
const NO_LIFTS: readonly WorkoutLift[] = [];

/** Space left above the set the screen opens at, so its lift's card edge shows (#3121). */
const SCROLL_MARGIN = 16;

/** What the tab asks when the timed run ends (#3416), in the web's words (requirement-333). */
const FINISH_QUESTION = 'Finish the workout now, or later?';

type Load =
  | { status: 'loading' }
  | { status: 'error' }
  /** `stale` once a read again failed: the workout stays, with a note and a Retry. */
  | { status: 'loaded'; result: CurrentWorkoutResult; stale?: true };

/**
 * Where marking the workout ended stands. A refusal because the workout changed keeps the workout
 * it was refused for (`from`), so whichever read first shows the changed workout doesn't clear it.
 */
type Finish = { status: 'idle' } | { status: 'sending' } | { status: 'failed'; message: string; from?: string };

/** The workout just finished here, and whether the workout after it is shown, which says so (#3108). */
type Finished = { num: number; shownNext?: true };

/** Which workout a result shows, so state typed against one workout isn't shown on another. */
function identity(result: CurrentWorkoutResult): string {
  if (result.kind !== 'workout') return 'none';
  // The macrocycle's id too: one deleted and started again under its number is another workout,
  // whose keys the API would refuse as reused (#1697).
  const { program, macrocycleNum, macrocycleId, workoutNum } = result.workout;
  return `${program}:${macrocycleNum}:${macrocycleId ?? ''}:${workoutNum}`;
}

/**
 * An edit's typed values as the Log fields take them. A bodyweight set stored as the total (no body
 * weight beside it) is edited as the total; its Log field is the added load, so the day's body
 * weight comes off, never below 0. Anything else, or a weight that doesn't parse, stays as typed.
 */
function asLogEntry(entry: SetEntryText, bodyweightLift: boolean, record: LoggedSet, bodyWeight: number | null): SetEntryText {
  const total = Number(entry.weight.replace(',', '.'));
  if (!bodyweightLift || record.loggedBodyWeight !== undefined || bodyWeight === null || entry.weight.trim() === '' || !Number.isFinite(total)) {
    return entry;
  }
  return { ...entry, weight: String(Math.max(0, Math.round((total - bodyWeight) * 100) / 100)) };
}

const setsText = (n: number) => (n === 1 ? '1 set' : `${n} sets`);

/**
 * The current workout on the phone (#3054): the one under way, else the one the web dashboard's Up
 * next card offers (`loadCurrentWorkout`), with each lift's warm-ups and working sets as the web
 * logger plans them (`packages/view-models`). It opens at the first set still to log (#3121).
 * A set logs online, as on the web, through `useSetLogger`; a logged set can be edited or removed
 * (#3109). Finish workout, or End workout with sets left, marks the workout ended as the web does
 * and moves on to the next (#3108). Typed values stay while the screen is open, through a read
 * again. Complexes log on a card of their own and supersets and circuits on a group card, round by
 * round (#3107). What the phone can't log yet (a group with a time cap, extra lifts outside the
 * program) opens the workout on the web.
 */
export default function WorkoutScreen() {
  const { theme, scheme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const client = useApiClient();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  /** Typed weight and reps, by `setKey`; a set with none shows its plan. */
  const [entries, setEntries] = useState<Record<string, SetEntryText>>({});
  /**
   * A logged set's fields while they're open to change it, by the record's id (#3109), so a draft
   * doesn't come back on a set removed and logged again under the same number.
   */
  const [editing, setEditing] = useState<Record<string, SetEntryText>>({});
  /**
   * The day's edits to the workout shown, kept on the phone under the web's key (#3437): the sets
   * added past the plan with Add a set (#3330), by lift occurrence, as the web's + Set adds them, and
   * the sets a Finish reset answered read (#1608), so Finish pressed again after its end mark failed
   * doesn't ask about them again. The ref is the same, for the callbacks that run later. `loaded` is
   * whether the kept edits have been read back: until then nothing is saved, so an edit made while
   * they load can't overwrite them, and the read merges it in.
   */
  const [dayEdits, setDayEdits] = useState<DayEditsShown>({ edits: NO_DAY_EDITS, loaded: true });
  const dayEditsRef = useRef(dayEdits);
  /** Which read of the kept edits is the newest, so an older one that lands late is dropped. */
  const editsLoad = useRef(0);
  const added = dayEdits.edits.added;
  const showEdits = useCallback((shown: DayEditsShown) => {
    dayEditsRef.current = shown;
    setDayEdits(shown);
  }, []);
  /** Shows the day's edits after `change`, and keeps them once the kept ones are read back. */
  const changeEdits = useCallback(
    (change: (edits: WorkoutDayEdits) => WorkoutDayEdits) => {
      const shown = dayEditsRef.current;
      const next = change(shown.edits);
      if (next === shown.edits) return;
      showEdits({ ...shown, edits: next });
      if (shown.key !== undefined && shown.loaded) saveDayEdits(shown.key, next);
    },
    [showEdits],
  );
  const [finish, setFinish] = useState<Finish>({ status: 'idle' });
  const [finished, setFinished] = useState<Finished | null>(null);
  // Only the newest read may set state.
  const requests = useLatestRequest();
  // The set writes read the workout again through this, which keeps one identity across renders.
  const readRef = useRef<() => void>(() => undefined);
  const readAgain = useCallback(() => readRef.current(), []);
  const logger = useSetLogger(client, readAgain, requests.latest);
  const options = useSetOptions(client);
  const scroll = useRef<ScrollView>(null);
  /** Where each lift's card and each set's row sit, for opening at the next set (#3121). */
  const cardY = useRef<Record<number, number>>({});
  const rowY = useRef<Record<string, number>>({});
  /** The set whose reps the timer says are due, by its key; `seq` grows at each (#3409). */
  const [repsDue, setRepsDue] = useState<{ key: string; seq: number } | null>(null);
  /** Grows each time the tab asks whether to finish the workout, as the timed run ended (#3416). */
  const [askFinish, setAskFinish] = useState(0);
  /** A run that ran out waits for the next set or round logged to ask (#3416). */
  const askOnNextLog = useRef(false);
  /** What the question's Finish now does, as the latest render of the workout has it (#3416). */
  const finishNow = useRef<(() => void) | null>(null);
  useEffect(() => {
    // Asked once per end, after the render that shows the sets as they stand then.
    const finish = finishNow.current;
    if (askFinish === 0 || finish === null) return;
    Alert.alert(FINISH_QUESTION, undefined, [
      { text: 'Later', style: 'cancel' },
      { text: 'Finish now', onPress: finish },
    ]);
  }, [askFinish]);
  /** The workout the screen has already opened at its next set, so a later change doesn't move it. */
  const scrolledFor = useRef<string | undefined>(undefined);
  /** The complexes this workout's last read got, which a read again reuses (#3107). */
  const complexes = useRef<readonly BarbellComplexResponse[] | undefined>(undefined);
  /** Whether the workout shown had a set left to log when it first showed (the web's `openedLoggable`). */
  const opened = useRef<{ id: string; loggable: boolean } | undefined>(undefined);
  /** Finish workout's training-max questions (#3543). */
  const questions = useFinishQuestions(client);

  const read = useCallback(() => {
    // The end mark went when Finish started, so a read now would show the next workout under the
    // question. Finish reads once its questions are done.
    if (questions.running()) return;
    const id = requests.begin();
    setLoad((l) => (l.status === 'loaded' ? l : { status: 'loading' }));
    loadCurrentWorkout(client, complexes.current).then(
      (result) => {
        if (!requests.isLatest(id)) return;
        const before = logger.showingNow();
        const now = identity(result);
        const another = logger.shown(now, id, storedKeys(result));
        // Whether the workout had a set left to log when it opened, which Finish's resets read (#3543).
        if (opened.current?.id !== now) opened.current = { id: now, loggable: openedLoggable(result) };
        // Another workout reads them afresh, so a complex changed on the web shows there.
        complexes.current = result.kind === 'workout' && !another ? result.workout.complexes : undefined;
        if (another) {
          // Another workout: what was typed, opened or said for the last one goes.
          setEntries({});
          setEditing({});
          // Its own edits come back from the phone, with any added while they were read.
          const key = result.kind === 'workout' ? editsKeyOf(result.workout) : undefined;
          const load = ++editsLoad.current;
          showEdits({ ...(key !== undefined && { key }), edits: NO_DAY_EDITS, loaded: key === undefined });
          if (key !== undefined) {
            void loadDayEdits(key).then((stored) => {
              if (editsLoad.current !== load || dayEditsRef.current.key !== key) return;
              const here = dayEditsRef.current.edits;
              const merged = here === NO_DAY_EDITS ? stored : mergeDayEdits(stored, here);
              showEdits({ key, edits: merged, loaded: true });
              if (here !== NO_DAY_EDITS) saveDayEdits(key, merged);
            });
          }
          options.reset();
          setFinish((f) => (f.status === 'failed' && f.from !== undefined && f.from === before ? f : { status: 'idle' }));
          // The finished workout's banner shows on the workout after it, and goes with it.
          setFinished((f) => (f && !f.shownNext ? { ...f, shownNext: true } : null));
          cardY.current = {};
          rowY.current = {};
          if (before !== undefined) scroll.current?.scrollTo({ y: 0, animated: false });
        }
        setLoad({ status: 'loaded', result });
      },
      () => requests.isLatest(id) && setLoad((l) => (l.status === 'loaded' ? { ...l, stale: true } : { status: 'error' })),
    );
    // The two writer calls never change; the whole `logger` does with every write, and the read on
    // coming to this tab below would run again with it.
  }, [client, requests, logger.shown, logger.showingNow, options.reset, questions.running]);
  useEffect(() => {
    readRef.current = read;
  }, [read]);

  /** The sets as they stand, counted as the web logger counts them (`packages/view-models`). */
  // The workout with the sets added here (#3330); the timer plans from the workout as read.
  const shownWorkout = useMemo(() => {
    if (load.status !== 'loaded' || load.result.kind !== 'workout') return undefined;
    const asRead = load.result.workout;
    return { ...asRead, lifts: asRead.lifts.map((l) => (l.kind === 'sets' ? withDayAdded(l, added[occurrenceKey(l)]) : l)) };
  }, [load, added]);
  const shownLifts = shownWorkout?.lifts ?? NO_LIFTS;
  const day = useMemo(() => loggedState(shownLifts, logger.recordOf), [shownLifts, logger.recordOf]);
  // Whether the timer's Log can log a set: a set of a lift this tab logs, not one sent to the web.
  // Kept across renders, so typing in a field doesn't make the timer work out where Start begins again.
  const canLogFromTimer = useCallback(
    (ref: LoggedSetRef) =>
      shownLifts.some(
        (l) =>
          l.kind === 'sets' &&
          l.lift === ref.lift &&
          (l.occurrence ?? 0) === (ref.occurrence ?? 0) &&
          l.workingSets.some((s) => s.setNum === ref.setNum),
      ),
    [shownLifts],
  );
  // The sets as they stand, logged before or on this screen: one logged moves the timer on to its
  // rest, and Start begins at the first set not logged (#3110). Kept across renders, so typing in a
  // field doesn't hand the timer a new list.
  const loggedSets = useMemo(
    (): LoggedSetRef[] =>
      day.lifts.flatMap((l) =>
        l.workingSets
          .filter((s) => day.state.loggedSets.has(setKey(l, s.setNum)))
          .map((s) => ({ lift: l.lift, ...(l.occurrence !== undefined && { occurrence: l.occurrence }), setNum: s.setNum })),
      ),
    [day],
  );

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

  /**
   * Marks the workout ended (#2851), as the web's Finish and End workout do, and asks the web's
   * Finish questions meanwhile (#3543): whether each changed lift's training max follows what was
   * lifted, then the maxes a logged lift is missing. Once they're answered or left, reads the next.
   */
  function endWorkout(workout: CurrentWorkoutView, lifts: readonly LiftData[], loggedSets: ReadonlyMap<string, LoggedSet>) {
    setFinish({ status: 'sending' });
    const at = logger.showingNow();
    const editsKey = dayEditsRef.current.key;
    const resets = maxResetRows({
      lifts,
      loggedSets,
      // Only what a reset answered counts: the added sets are in `lifts` already.
      dayEdits: { ...NO_DAY_EDITS, ...(dayEditsRef.current.edits.answered && { answered: dayEditsRef.current.edits.answered }) },
      complexes: workout.lifts.flatMap((l) => (l.kind === 'complex' ? [l.slot] : [])),
      // Each slot's rounds as last read: a round saved on its card reads the workout again.
      complexLogged: new Map(),
      modificationsByLift: new Map(Object.entries(workout.modifications ?? {})),
      bodyWeight: workout.bodyWeight,
      // Set by the read that showed this workout, as Finish shows only on a workout read here.
      openedLoggable: opened.current?.loggable ?? true,
    });
    questions.start({
      workout,
      resets,
      lifts,
      loggedSets,
      after: (outcome) => ended(workout, at, outcome, editsKey),
      answered: (row) => {
        if (row.readSets.length > 0 && dayEditsRef.current.key === editsKey) changeEdits((e) => withAnswered(e, row.readSets));
      },
    });
  }

  /** How the end mark came back, once Finish's questions are done. */
  function ended(workout: CurrentWorkoutView, at: string | undefined, outcome: EndOutcome, editsKey: string | undefined) {
    if (logger.showingNow() !== at) return;
    if (outcome.ok) {
      // The added sets are logged or left now; what a reset answered stays, as the web's finish() keeps it.
      if (editsKey !== undefined && dayEditsRef.current.key === editsKey) {
        const kept = finishedDayEdits(dayEditsRef.current.edits);
        // A read of the kept edits still under way would bring the added sets back: it's dropped.
        editsLoad.current++;
        showEdits({ key: editsKey, edits: kept ?? NO_DAY_EDITS, loaded: true });
        saveDayEdits(editsKey, kept);
      }
      // Idle now, not when the next workout shows: a read that fails leaves this one on screen.
      setFinish({ status: 'idle' });
      setFinished({ num: workout.workoutNum });
      read();
    } else {
      const e = outcome.error;
      if (macrocycleChanged(e)) {
        // Kept through the first read that shows the workout as it now is.
        setFinish({
          status: 'failed',
          message: 'This workout changed since you opened it, so it’s shown again. Check it and finish again.',
          ...(at !== undefined && { from: at }),
        });
        read();
        return;
      }
      setFinish({ status: 'failed', message: refusal(e) ?? 'Couldn’t finish the workout. Check your connection and try again.' });
      // The answers were saved meanwhile: the held sets and a new max show before Finish asks again.
      read();
    }
  }

  /** Ends the workout with sets left unlogged (#2051), once the lifter confirms, as the web asks. */
  function endEarly(left: number, webLifts: number, end: () => void) {
    const sets = left > 0 ? `${setsText(left)} unlogged` : null;
    // Whether the web has them logged, the phone can't tell.
    const lifts = webLifts > 0 ? `${webLifts === 1 ? '1 lift' : `${webLifts} lifts`} only the web logs` : null;
    Alert.alert(
      'End workout?',
      `End the workout with ${[sets, lifts].filter(Boolean).join(' and ')}? Anything unlogged stays unlogged, and you can still log it later.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'End workout', style: 'destructive', onPress: end },
      ],
    );
  }

  /**
   * Removes a logged set once the lifter confirms. The set stays in the plan to log again; only what
   * was logged goes, which a usability test showed "This can't be undone" alone didn't say.
   */
  function confirmRemove(workout: CurrentWorkoutView, key: string, name: string, record: LoggedSet) {
    Alert.alert('Remove set?', `Remove what you logged for ${name}? The set stays in your workout to log again.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () =>
          void logger.removeSet(workout, key, record).then((done) => {
            if (!done) return;
            setEditing(({ [record.id]: _closed, ...rest }) => rest);
            options.closeEdit(record);
            // The set comes back as the plan offers it, as on the web (#2502).
            setEntries(({ [key]: _typed, ...rest }) => rest);
            options.logged(key);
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
            Workout {finished.num} finished.
          </Text>
        ) : null}
        <Text accessibilityRole="header" style={styles.title}>
          No workout to log
        </Text>
        <Text style={styles.body}>{none.text}</Text>
        <View style={styles.links}>
          <Button label={none.label} variant="secondary" opensBrowser onPress={() => openWeb(none.path)} />
          <Text style={styles.muted}>Trained outside your program today? Log it as a non-cycle workout.</Text>
          <Button label="Log a non-cycle workout" variant="secondary" onPress={openNonCycle} />
        </View>
        <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      </Screen>
    );
  }

  // As shown, with the sets added here; the timer and a complex card take it as read.
  const workout = shownWorkout ?? result.workout;
  const { unit, bodyWeight } = workout;
  const today = localToday();
  const when =
    workout.status === 'partial' ? 'Under way' : workout.status === 'missed' ? 'Missed' : workout.date === today ? 'Today' : 'Upcoming';
  const notToday = notTodayLine(workout.status, workout.date, today);
  // Each lift planned at 0 for want of a training max, once (#3169): a repeated slot is the same
  // lift, named as its first slot is, without its block.
  const noMaxLifts = workout.lifts.flatMap((l, i, all) => {
    if (l.kind !== 'sets' || !l.noMax) return [];
    if (all.findIndex((o) => o.kind === 'sets' && o.noMax === true && o.lift === l.lift) !== i) return [];
    return [{ lift: l.lift, name: all.find((o) => o.lift === l.lift)?.name ?? l.name }];
  });
  const id = identity(result);
  // Lifts only the web logs, which finishing waits on as the web does. An extra lift outside the
  // program doesn't: the web logger counts no focus lift either (`loggedSetCount`).
  const webLifts = workout.lifts.filter((l) => l.kind === 'web' && l.reason !== 'extra').length;
  const { lifts: liftData, state, groups, next } = day;

  // A set's offered weight, its record and what its fields hold: what its row shows and its Log
  // sends, for the row and the timer alike.
  const setEntryOf = (lift: LoggableLift, set: LoggableLift['workingSets'][number]) => {
    const key = setKey(lift, set.setNum);
    const offered = formatWorkingWeight(set.totalLoad, bodyWeight, lift.isBodyweightComponent, unit);
    const record = logger.recordOf(key, set.existing);
    const edit = record ? editing[record.id] : undefined;
    return { key, offered, record, edit, entry: edit ?? entries[key] ?? initialSetEntry(null, undefined, set, offered.value) };
  };
  const everyLogged = allSetsLogged(liftData, state);
  const count = loggedSetCount(liftData, state);
  const finishing = finish.status === 'sending';
  // A complex's rounds aren't sets the count plans, but a saved one is a start, as on the web.
  const roundsSaved = workout.lifts.some((l) => l.kind === 'complex' && l.slot.logged.length > 0);
  // Finish once every set is logged; End workout with sets left, once one is or a round is (#2051).
  const canFinish = everyLogged && webLifts === 0;
  const canEnd = !canFinish && (count.logged > 0 || roundsSaved);
  // A set's Log on its way holds Finish and End workout: its answer would hold no record yet (#2898).
  const logSending = liftData.some((l) => l.workingSets.some((s) => logger.sendOf(setKey(l, s.setNum)).status === 'sending'));
  // Finish and End workout ask about the sets as they stand now (#3543).
  const endThis = () => endWorkout(workout, liftData, state.loggedSets);

  // A lift's sets as its toggles plan them, and what its weight field takes (#1153, #3107).
  const planLift = (lift: LoggableLift) => {
    const shown = shownSets(lift, logger.recordOf);
    const opts = options.forLift(workout, lift, liftDataOf(lift, shown), state.loggedSets);
    const planOf = (set: (typeof shown)[number]) => opts.planned.workingSets.find((p) => p.setNum === set.setNum) ?? set;
    const toInput = (totalLoad: number) => formatWorkingWeight(totalLoad, bodyWeight, lift.isBodyweightComponent, unit).value;
    return { shown, opts, planOf, toInput };
  };
  type LiftPlan = ReturnType<typeof planLift>;
  // The set Add a set adds after the lift's last (#3330), prefilled as the web's + Set prefills it:
  // from what was logged, else what was planned; empty for a lift with no set before it.
  const addedSetOf = (lift: LoggableLift, { shown, planOf }: LiftPlan) =>
    nextAddedSet(liftDataOf(lift), liftDataOf(lift, shown.map(planOf)), state.loggedSets, bodyWeight);
  // Once per set number: a set added here, logged, then removed elsewhere is already listed.
  const addSet = (lift: LoggableLift, set: AddedSet) => {
    const k = occurrenceKey(lift);
    changeEdits((e) => ((e.added[k] ?? []).some((s) => s.setNum === set.setNum) ? e : withSetAdded(e, k, set)));
  };
  // An added set not logged goes again, as the web's Drop takes one off the day's list.
  const removeAdded = (lift: LoggableLift, setNum: number) => {
    const k = occurrenceKey(lift);
    changeEdits((e) => withAddedSetRemoved(e, k, setNum));
    setEntries(({ [setKey(lift, setNum)]: _gone, ...rest }) => rest);
    logger.clearFailure(setKey(lift, setNum));
  };
  // Each grouped lift's group, and each lift the phone logs by its occurrence and its place.
  const groupOf = new Map<string, LoggerGroup>();
  for (const group of groups) for (const member of group.members) groupOf.set(occurrenceKey(member), group);
  const loggableOf = new Map<string, LoggableLift>();
  const indexOf = new Map<string, number>();
  workout.lifts.forEach((l, i) => {
    if (l.kind !== 'sets') return;
    loggableOf.set(occurrenceKey(l), l);
    indexOf.set(occurrenceKey(l), i);
  });

  // What a set logs with besides its weight and reps: the lift's modifications, the set's drop or
  // rest-pause stages, and the group it's done in (#1744). Every Log of a working set sends these,
  // the rest timer's too (#3197).
  const logOptionsOf = (lift: LoggableLift, setNum: number): SetOptions => {
    const { opts, toInput } = planLift(lift);
    const stagePlan = opts.planned.workingSets.find((p) => p.setNum === setNum)?.stagePlan;
    const setGroup = groupOf.get(occurrenceKey(lift))?.tag;
    return {
      ...opts.setOptions(),
      stages: options.stagesOf(setKey(lift, setNum), stagePlan, toInput),
      ...(setGroup !== undefined && { setGroup }),
    };
  };
  // The timer's Log, for a set still to log: as the set's own Log sends it, with the values its
  // fields show and its options (#3110). A lift the tab sends to the web has none.
  const loggableLift = (ref: LoggedSetRef) =>
    workout.lifts.find((l): l is LoggableLift => l.kind === 'sets' && l.lift === ref.lift && (l.occurrence ?? 0) === (ref.occurrence ?? 0));
  const timerSet = (ref: LoggedSetRef) => {
    const lift = loggableLift(ref);
    if (!lift) return undefined;
    const { shown, planOf } = planLift(lift);
    const shownSet = shown.find((s) => s.setNum === ref.setNum);
    if (!shownSet) return undefined;
    const set = planOf(shownSet);
    const { key, offered, entry } = setEntryOf(lift, set);
    return { lift, set, key, offered, entry };
  };
  const logFromTimer = (ref: LoggedSetRef) => {
    const found = timerSet(ref);
    if (!found) return;
    void logger.logSet(workout, found.lift, found.set, found.offered.value, found.entry, logOptionsOf(found.lift, found.set.setNum)).then((done) => {
      if (!done) return;
      options.logged(found.key);
      askIfWaiting();
    });
  };
  const timerEntry = (ref: LoggedSetRef) => {
    const found = timerSet(ref);
    return found ? `${found.entry.reps} × ${found.entry.weight} ${unit}` : undefined;
  };
  // A drop or rest-pause set logs with its stages, which its row shows; the timer leaves it there.
  const timerStaged = (ref: LoggedSetRef) => {
    const lift = loggableLift(ref);
    const stages = lift ? logOptionsOf(lift, ref.setNum).stages : undefined;
    return stages !== undefined && (stages.setStyle !== null || stages.stages.length > 0);
  };
  // The timer left a set's own time (#3409): its row focuses its reps field.
  const timerRepsDue = (ref: LoggedSetRef) => {
    const lift = loggableLift(ref);
    if (lift) setRepsDue((due) => ({ key: setKey(lift, ref.setNum), seq: (due?.seq ?? 0) + 1 }));
  };
  // When the timed run ends, whether to finish the workout now (#3416, requirement-333, as the web's
  // #3394). End timer asks at once. A run that runs out ends on its last set's own time, when that
  // set's reps are due, so it asks once a set is logged or a complex round saved, unless every set
  // already is. A new run drops a question still waiting.
  const timerRunEnded = (how: RunEnd | null) => {
    askOnNextLog.current = how === 'ran-out' && !everyLogged;
    if (how !== null && !askOnNextLog.current) setAskFinish((n) => n + 1);
  };
  function askIfWaiting() {
    if (!askOnNextLog.current) return;
    askOnNextLog.current = false;
    setAskFinish((n) => n + 1);
  }
  // Finish workout with every set logged, End workout's confirmation otherwise; none with nothing
  // logged, where End workout isn't offered either, nor while either button is held.
  finishNow.current =
    finishing || logSending ? null : canFinish ? endThis : canEnd ? () => endEarly(count.planned - count.logged, webLifts, endThis) : null;
  const timerLogState = (ref: LoggedSetRef) => {
    const lift = loggableLift(ref);
    return lift ? logger.sendOf(setKey(lift, ref.setNum)) : ({ status: 'idle' } as const);
  };

  // Opens at the first set still to log (#3121), once its card and row are laid out.
  const openAtNext = () => {
    // A set added past the plan and kept on the phone may be the next one: wait for it.
    if (scrolledFor.current === id || !dayEdits.loaded) return;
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

  /** A lift's modification toggles and warm-ups, above its sets: on its own card, or under its name on a group's. */
  const liftHeader = (lift: LoggableLift, { opts }: LiftPlan) => {
    const warmUps = opts.planned.warmUpSets;
    return (
      <>
        <ModificationToggles
          liftName={lift.name}
          modifications={opts.listed}
          active={opts.active}
          onToggle={opts.toggle}
          amounts={opts.amounts}
          onAmountChange={opts.setAmount}
          note={opts.note}
          onAdd={opts.add}
        />
        {warmUps.length > 0 ? (
          <View style={styles.warmUps}>
            <Text style={styles.label}>
              Warm-up{lift.warmUpImplement !== undefined ? `, on the ${lift.warmUpImplement}` : ''}
            </Text>
            {warmUps.map((w, j) => (
              <Text key={j} style={styles.body}>
                {w.reps} × {formatWarmUpWeight(w.totalLoad, bodyWeight, lift.isBodyweightComponent, unit)}
              </Text>
            ))}
          </View>
        ) : null}
        {/* Until a set is added or logged: above one, it read as if that set weren't there (#3330). */}
        {lift.plannedSets === 0 && shownSets(lift, logger.recordOf).length === 0 ? (
          <Text style={styles.body}>No sets planned.</Text>
        ) : null}
      </>
    );
  };

  /** One working set's row, on its lift's card or in a group's round. */
  const setRow = (lift: LoggableLift, { opts, planOf, toInput }: LiftPlan, shownSet: WorkingSetData) => {
    const weightText = (record: LoggedSet) => (weight: number) =>
      formatLoggedWeight({ ...record, weight }, bodyWeight, lift.isBodyweightComponent, unit);
    const set = planOf(shownSet);
    const { key, offered, record, edit, entry } = setEntryOf(lift, set);
    const label = `Set ${set.setNum}`;
    const setName = `${lift.name} ${label.toLowerCase()}`;
    const sending = logger.sendOf(key).status === 'sending';
    const stages = options.stagesOf(key, set.stagePlan, toInput);
    const changing = record && edit !== undefined ? options.editOf(record, opts.listed) : undefined;
    // A bodyweight lift with no weigh-in for the day shows here only once fully logged; one
    // removed would log again with no body weight, so changing it is the web's (#1613).
    const changeable = !(lift.isBodyweightComponent && bodyWeight === null);
    return (
      <SetRow
        key={key}
        label={label}
        liftName={lift.name}
        {...(!pastPlan(lift, set) && { planned: `${set.reps}${set.amrap ? '+' : ''} × ${offered.display}` })}
        // Under Log, not beside the fields, so a tap meant for Log doesn't take the set off (#3330).
        {...(!record &&
          lift.dayAdded?.includes(set.setNum) === true && {
          afterLog: (
            <Button
              label="Remove this set"
              accessibilityLabel={`Remove ${setName}, added past the plan`}
              variant="secondary"
              disabled={sending}
              onPress={() => removeAdded(lift, set.setNum)}
            />
          ),
        })}
        amrap={set.amrap}
        // A bodyweight set stored as the total, with no body weight beside it, is edited as
        // the total, as the web edits it.
        addsLoad={lift.isBodyweightComponent && !(edit !== undefined && record?.loggedBodyWeight === undefined)}
        {...(record && {
          // Its modifications and later stages too, as the web's row reads (#1152, #1741).
          logged: `${record.reps} × ${formatLoggedWeight(record, bodyWeight, lift.isBodyweightComponent, unit)}${modificationSuffix(record)}${stagesSummary(record, weightText(record))}`,
        })}
        editing={edit !== undefined}
        weight={entry.weight}
        reps={entry.reps}
        onChange={(field, value) => {
          if (edit && record) setEditing((e) => ({ ...e, [record.id]: { ...entry, [field]: value } }));
          else setEntries((e) => ({ ...e, [key]: { ...(e[key] ?? entry), [field]: value } }));
          logger.clearFailure(key);
        }}
        onLog={() =>
          void logger.logSet(workout, lift, set, offered.value, entry, logOptionsOf(lift, set.setNum)).then((done) => {
            if (!done) return;
            options.logged(key);
            askIfWaiting();
          })
        }
        {...(record &&
          changeable && {
          // The form opens at the set as logged, as the web's Edit does.
          onEdit: () => {
            setEditing((e) => ({ ...e, [record.id]: { weight: String(record.weight), reps: String(record.reps) } }));
          },
          onSave: () =>
            void logger.editSet(workout, key, record, entry, changing?.options()).then((outcome) => {
              if (outcome === 'failed') return;
              setEditing(({ [record.id]: _closed, ...rest }) => rest);
              options.closeEdit(record);
              // Removed elsewhere: the values typed stay, to log the set again with them, as
              // the Log field takes them: a total edited for a set stored as the total becomes
              // the load added to the day's body weight, which Log sends beside it (#1613).
              if (outcome !== 'removed') return;
              // A set past the plan would go with its record, so it stays as a set added here (#3330).
              if (pastPlan(lift, set) && lift.dayAdded?.includes(set.setNum) !== true) {
                addSet(lift, { setNum: set.setNum, totalLoad: set.totalLoad, reps: set.reps });
              }
              const asLog = (weight: string, reps: string) => asLogEntry({ weight, reps }, lift.isBodyweightComponent, record, bodyWeight);
              setEntries((e) => ({ ...e, [key]: asLog(entry.weight, entry.reps) }));
              // Its stages stay too, a drop's weight as the Log field takes it.
              if (changing) {
                const { stages: edited } = changing;
                options.setStages(key, {
                  ...edited,
                  stages: edited.stages.map((s) => (s.weight === '' ? s : { ...s, weight: asLog(s.weight, s.reps).weight })),
                });
                // Modifications log with the lift's toggles, so say when that isn't what was saved.
                const sameMods =
                  changing.chosen.length === opts.active.length && changing.chosen.every((id) => opts.active.includes(id));
                if (!sameMods) {
                  Alert.alert(
                    'Set removed',
                    `${lift.name} set ${set.setNum} was removed elsewhere. Its weight, reps and stages are back to log again, with the modifications turned on for ${lift.name}: check them first.`,
                  );
                }
              }
            }),
          onCancel: () => {
            setEditing(({ [record.id]: _closed, ...rest }) => rest);
            options.closeEdit(record);
            logger.clearFailure(key);
          },
          onRemove: () => confirmRemove(workout, key, setName, record),
        })}
        send={logger.sendOf(key)}
        repsDue={repsDue?.key === key ? repsDue.seq : null}
        onLayout={(e) => {
          rowY.current[key] = e.nativeEvent.layout.y;
          openAtNext();
        }}
      >
        {changing && changing.choices.length > 0 ? (
          <View style={styles.editMods} accessibilityLabel={`${setName} modifications`}>
            <Text style={styles.label}>Modifications on this set</Text>
            <View style={styles.chips}>
              {changing.choices.map((m) => (
                <Chip key={m.id} label={m.name} on={changing.chosen.includes(m.id)} onPress={() => !sending && changing.toggle(m.id)} />
              ))}
            </View>
          </View>
        ) : null}
        <StageRows
          setName={setName}
          entries={changing ? changing.stages : stages}
          setWeight={entry.weight}
          increment={lift.increment}
          disabled={sending}
          onChange={(next) => {
            if (changing) changing.setStages(next);
            else options.setStages(key, next);
            logger.clearFailure(key);
          }}
        />
      </SetRow>
    );

  };

  /**
   * A superset or circuit on one card (#1744), as the web's group card shows it: each lift's
   * toggles and warm-ups under its name, then the rounds, round *k* being each lift's set *k* in the
   * day's order. A set logged here carries the group's tag (`logOptionsOf`). Ungrouping, and
   * pairing lifts for the day, are on the web for now.
   */
  const groupCard = (group: LoggerGroup, key: string) => {
    const title = groupTitle(group);
    const members = group.members.flatMap((m) => {
      const lift = loggableOf.get(occurrenceKey(m));
      return lift ? [{ lift, plan: planLift(lift), index: indexOf.get(occurrenceKey(m)) }] : [];
    });
    const byKey = new Map(members.map((m) => [occurrenceKey(m.lift), m] as const));
    const timing = groupTimingOf(group);
    const everyDay = workout.dayNumber === undefined ? 'every day like this one' : `every Day ${workout.dayNumber}`;
    return (
      <View
        key={key}
        testID={`group-card-${group.label}`}
        style={styles.card}
        onLayout={(e) => {
          for (const m of members) if (m.index !== undefined) cardY.current[m.index] = e.nativeEvent.layout.y;
          openAtNext();
        }}
      >
        <Text accessibilityRole="header" style={styles.liftName}>
          {title}
        </Text>
        {group.source === 'row' ? <Text style={styles.muted}>Your program plans these lifts together.</Text> : null}
        {group.source === 'day' ? <Text style={styles.muted}>Paired for {everyDay} of this program.</Text> : null}
        {timing?.kind === 'interval' ? (
          <Text style={styles.body}>{`A round every ${timing.seconds} seconds, ${timing.rounds} rounds.`}</Text>
        ) : null}
        {timing?.kind === 'workrest' ? <Text style={styles.body}>{`Work/rest: ${describeWorkRest(timing)}.`}</Text> : null}
        <Text style={styles.muted}>Each round is a set of each lift, in this order. Ungrouping is on the web for now.</Text>
        {members.map(({ lift, plan }) => (
          <View key={occurrenceKey(lift)} style={styles.member}>
            <Text accessibilityRole="header" style={styles.memberName}>
              {lift.name}
            </Text>
            {liftHeader(lift, plan)}
          </View>
        ))}
        {groupRounds(members.map(({ lift, plan }) => liftDataOf(lift, plan.shown))).map((round, k) => (
          <Fragment key={k}>
            <Text accessibilityRole="header" accessibilityLabel={`${groupTitle(group)}, round ${k + 1}`} style={styles.roundTitle}>
              Round {k + 1}
            </Text>
            {round.flatMap(({ lift, set }) => {
              const m = byKey.get(occurrenceKey(lift));
              return m ? [setRow(m.lift, m.plan, set)] : [];
            })}
          </Fragment>
        ))}
      </View>
    );
  };

  return (
    <Screen testID="workout-screen" align="start" scrollRef={scroll}>
      {finished !== null && finished.num !== workout.workoutNum ? (
        <Text accessibilityLiveRegion="polite" style={styles.success}>
          Workout {finished.num} finished. Here’s your next one.
        </Text>
      ) : null}
      <Text accessibilityRole="header" style={styles.title}>
        Workout {workout.workoutNum} · Week {workout.week}
      </Text>
      <Text style={styles.body}>
        {workout.dayNumber !== undefined ? `Day ${workout.dayNumber} · ` : ''}
        {when} · {workout.date}
      </Text>
      {notToday ? <Text style={styles.body}>{notToday}</Text> : null}
      {workout.programName !== undefined ? <Text style={styles.muted}>Program: {workout.programName}</Text> : null}
      {/* Replace, remove or add a lift for this workout, as the web workout page's Manage Lifts
          does (#3190). Coming back to /workout reads the workout again (the effect above). */}
      <View style={styles.goToFinish}>
        <Button
          label="Manage Lifts"
          variant="secondary"
          onPress={() =>
            router.push({
              pathname: '/macrocycle/[macrocycleNum]/workout/[workoutNum]/manage-lifts',
              params: {
                macrocycleNum: String(workout.macrocycleNum),
                workoutNum: String(workout.workoutNum),
                ...(workout.macrocycleId !== undefined && { macrocycleId: workout.macrocycleId }),
              },
            })
          }
        />
      </View>
      {/* Finish and End workout sit below the last lift; this reaches them from the top, as the
          web's "Overview and finish" does (#2176). */}
      {canFinish || canEnd ? (
        <View style={styles.goToFinish}>
          <Button label="Go to finish" variant="secondary" onPress={() => scroll.current?.scrollToEnd({ animated: true })} />
        </View>
      ) : null}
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
      <WorkoutTimerEntry
        client={client}
        workout={result.workout}
        webPath={workoutWebPath(workout)}
        loggedSets={loggedSets}
        onLogSet={logFromTimer}
        logStateOf={timerLogState}
        entryOf={timerEntry}
        canLog={canLogFromTimer}
        stagedOf={timerStaged}
        onRepsDue={timerRepsDue}
        onRunEnded={timerRunEnded}
      />
      {/* What a bodyweight lift's added load is taken off, read only when the day has one. */}
      {bodyWeight !== null ? (
        <Text style={styles.muted}>Body weight for the day: {formatWeight(bodyWeight, 'lbs', unit)}</Text>
      ) : null}
      {noMaxLifts.length > 0 ? <NoMaxCard program={workout.program} lifts={noMaxLifts} unit={unit} onSaved={readAgain} /> : null}
      {/* Keyed by the workout too, so another workout's cards lay out afresh to open at (#3121). */}
      {workout.lifts.map((lift, i) => {
        const key = `${id}-${lift.lift}-${i}`;
        if (lift.kind === 'web') {
          return (
            <View key={key} style={styles.card}>
              <Text accessibilityRole="header" style={styles.liftName}>
                {lift.name}
              </Text>
              <Text style={styles.body}>{WEB_ONLY[lift.reason]}</Text>
              <Button label={`Log ${lift.name} on the web`} variant="secondary" opensBrowser onPress={() => openWeb(workoutWebPath(workout))} />
            </View>
          );
        }
        if (lift.kind === 'complex') {
          // Keyed by its slot, so its unsaved rounds stay with it when a lift before it goes.
          return <ComplexCard key={`${id}-complex-${lift.slot.ordinal}`} slot={lift.slot} workout={result.workout} client={client} readAgain={readAgain} onRoundSaved={askIfWaiting} />;
        }
        const group = groupOf.get(occurrenceKey(lift));
        if (group) {
          // A group is one card, at its first lift's place (#1744).
          const first = group.members[0];
          return first && occurrenceKey(first) === occurrenceKey(lift) ? groupCard(group, key) : null;
        }
        const plan = planLift(lift);
        const toAdd = addedSetOf(lift, plan);
        return (
          <View
            key={key}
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
            {liftHeader(lift, plan)}
            {plan.shown.map((shownSet) => setRow(lift, plan, shownSet))}
            {/* A set past the plan, as the web's + Set adds one (#1579, #3330). */}
            {toAdd ? (
              <Button
                label="Add a set"
                accessibilityLabel={`Add a set to ${lift.name}`}
                variant="secondary"
                onPress={() => addSet(lift, toAdd)}
              />
            ) : null}
          </View>
        );
      })}
      <View style={styles.links}>
        {canFinish || canEnd ? (
          <Text style={styles.body} accessibilityLiveRegion="polite">
            {count.logged} of {setsText(count.planned)} logged
            {roundsSaved ? ', complex rounds saved' : ''}
            {webLifts > 0 ? `, ${webLifts === 1 ? '1 lift' : `${webLifts} lifts`} for the web` : ''}.
          </Text>
        ) : null}
        {finish.status === 'failed' ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {finish.message}
          </Text>
        ) : null}
        {canFinish ? (
          <Button label={finishing ? 'Finishing…' : 'Finish workout'} disabled={finishing || logSending} onPress={endThis} />
        ) : null}
        {canEnd ? (
          <>
            <Text style={styles.muted}>End workout finishes now and leaves the rest unlogged; you can still log them later.</Text>
            <Button
              label={finishing ? 'Finishing…' : 'End workout'}
              variant="secondary"
              disabled={finishing || logSending}
              onPress={() => endEarly(count.planned - count.logged, webLifts, endThis)}
            />
          </>
        ) : null}
        <Text style={styles.muted}>
          Logging a lift your plan doesn’t have is on the web for now. To add a lift to this workout here, use Manage Lifts at the top.
        </Text>
        <Button label="Open this workout on the web" variant="secondary" opensBrowser onPress={() => openWeb(workoutWebPath(workout))} />
        <Text style={styles.muted}>Trained outside your program today? Log it as a non-cycle workout.</Text>
        <Button label="Log a non-cycle workout" variant="secondary" onPress={openNonCycle} />
      </View>
      {questions.question?.kind === 'resets' ? (
        <MaxResetSheet
          rows={questions.question.rows}
          nameOf={(lift) => workout.lifts.find((l) => l.lift === lift)?.name ?? lift}
          unit={unit}
          intro={maxResetIntro(questions.question.rows)}
          answer={questions.answer}
          onDone={questions.resetsDone}
        />
      ) : null}
      {questions.question?.kind === 'missing' ? (
        <MissingMaxSheet program={workout.program} missing={questions.question.rows} unit={unit} onDone={questions.missingDone} />
      ) : null}
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}

/** The day's edits shown, under the key they're kept by, and whether the kept ones are read back yet. */
type DayEditsShown = { key?: string; edits: WorkoutDayEdits; loaded: boolean };

/** The key the workout's day edits are kept under, as the web keys them (#3437). */
function editsKeyOf(workout: { program: string; macrocycleNum: number; workoutNum: number; macrocycleId?: string }): string {
  return dayEditsKey(workout.program, workout.macrocycleNum, workout.workoutNum, workout.macrocycleId);
}

/**
 * Whether a read's workout has a set still to log, as the web's `openedLoggable` is
 * `!allSetsLogged` on opening: a workout with no sets (only complexes) counts as loggable there too.
 * A lift only the web logs counts as a set left, since the phone can't see whether it's logged. A
 * visit to a workout already fully logged reads each set as planned, since its plan is rebuilt from
 * today's max (#1609).
 */
function openedLoggable(result: CurrentWorkoutResult): boolean {
  if (result.kind !== 'workout') return false;
  const { lifts } = result.workout;
  if (lifts.some((l) => l.kind === 'web' && l.reason !== 'extra')) return true;
  const data = lifts.flatMap((l) => (l.kind === 'sets' ? [liftDataOf(l)] : []));
  return !allSetsLogged(data, { loggedSets: initialLoggedSets(data), dayEdits: NO_DAY_EDITS });
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    title: { fontSize: 24, fontWeight: 'bold', marginBottom: 4, color: theme.colorTextHeading },
    body: { fontSize: 16, color: theme.colorText },
    muted: { fontSize: 14, color: theme.colorTextMuted },
    label: { fontSize: 14, fontWeight: '600', color: theme.colorTextMuted },
    liftName: { fontSize: 20, fontWeight: '600', color: theme.colorTextHeading },
    memberName: { fontSize: 18, fontWeight: '600', color: theme.colorTextHeading },
    member: { gap: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: theme.colorBorder },
    roundTitle: { fontSize: 16, fontWeight: '700', color: theme.colorTextHeading, marginTop: 8 },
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
    editMods: { gap: 4 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    error: { fontSize: 14, color: theme.colorErrorText },
    success: { fontSize: 16, fontWeight: '600', color: theme.colorSuccessText, marginBottom: 8 },
    links: { gap: 8, marginTop: 24, marginBottom: 12 },
    goToFinish: { marginTop: 12 },
  });
}
