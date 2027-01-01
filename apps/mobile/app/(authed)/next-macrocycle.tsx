import { ApiClientError } from '@lifting-logbook/api-client';
import { formatWeight, withMacrocycleLength } from '@lifting-logbook/core';
import type {
  LiftingProgramSpecResponse,
  MacrocycleStatus,
  NextMacrocycleMax,
  NextMacrocycleResponse,
  StartNextMacrocycleResponse,
  TrainingMaxResponse,
} from '@lifting-logbook/types';
import {
  DATE_NEEDED,
  FIX_LENGTH,
  FIX_START_DATE,
  GOALS_AFTER_MAXES,
  NO_GOALS,
  SAVED_IN_THEIR_OWN_STEP,
  START_DATE_HINT,
  START_DATE_MISSING,
  START_FAILED,
  chosenMax,
  endingText,
  fixMaxesText,
  goalLines,
  invalidMaxText,
  invalidMaxes,
  lengthFieldLabel,
  lengthFieldValue,
  lengthInvalidText,
  lengthReviewText,
  macrocycleLastDay,
  maxReviewLine,
  maxSourceText,
  maxesToSend,
  nextLengthChoice,
  nextLengthHint,
  nextLengthIntro,
  nextMacrocycleRequest,
  nextStartBlocked,
  overlapText,
  overlappingWorkouts,
  phaseText,
  previewErrorText,
  startLabel,
  switchTexts,
  targetChangedText,
  trainingPhaseOn,
  whichIsStale,
  type LengthEdit,
  type NextMacrocycleRow,
  type StartingMax,
} from '@lifting-logbook/view-models';
import { STATUS_LABEL } from '@lifting-logbook/view-models/history';
import { formatSchedule } from '@lifting-logbook/view-models/programBrowse';
import { formatDay } from '@lifting-logbook/view-models/scheduleSettings';
import { isIsoDay } from '@lifting-logbook/view-models/supplements';
import { trainingMaxLiftName } from '@lifting-logbook/view-models/trainingMaxes';
import { isCustomProgramId, programChoices } from '@lifting-logbook/view-models/userPrograms';
import { writeFailureMessage } from '@lifting-logbook/view-models/writeFailure';
import { usePreventRemove } from '@react-navigation/native';
import { Stack, router, useFocusEffect } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { type ReactNode, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type ScrollView, StyleSheet, Text, View } from 'react-native';

import { useApiClient } from '../../api';
import { Button } from '../../components/Button';
import { LoadState } from '../../components/LoadState';
import {
  FocusBlockLines,
  FocusStep,
  GoalsStep,
  PhaseStep,
  WhenRead,
  type PendingBlock,
  type StepNav,
} from '../../components/nextMacrocycle/MacrocycleSteps';
import { RadioOption } from '../../components/RadioOption';
import { Screen } from '../../components/Screen';
import { TextField } from '../../components/TextField';
import { dateKeyboard } from '../../lib/dateKeyboard';
import { loadNextMacrocycleStart, type NextMacrocycleStart } from '../../lib/nextMacrocycle';
import { dateError } from '../../lib/typedDate';
import { useLatestRequest } from '../../lib/useLatestRequest';
import { useRead } from '../../lib/useRead';
import { useTheme, type Theme } from '../../theme';

type Load =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'no-maxes' }
  | { status: 'loaded'; data: NextMacrocycleStart };

/**
 * The web's next-macrocycle form on the phone (#3450, from #2315 and #2317): a Review of what the
 * next macrocycle starts with, whose program, length, training maxes and dates rows each open a
 * step and come back, then Start. With a macrocycle in progress it ends that one, as the web
 * dashboard's card does; with none it starts one, as the web's start page does. What it shows and
 * sends are the web form's rules (`nextMacrocycle` in view-models). The training phase, focus
 * blocks and strength goals rows open steps that save on their own (#3451, `nextMacrocycleSteps`).
 */
export default function NextMacrocycleScreen() {
  const { theme, scheme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const client = useApiClient();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const requests = useLatestRequest();
  const scroll = useRef<ScrollView>(null);

  const read = useCallback(() => {
    const id = requests.begin();
    setLoad({ status: 'loading' });
    loadNextMacrocycleStart(client).then(
      (data) => requests.isLatest(id) && setLoad(data === 'no-maxes' ? { status: 'no-maxes' } : { status: 'loaded', data }),
      (err: unknown) => {
        console.warn('[macrocycle] next macrocycle read failed', err);
        if (requests.isLatest(id)) setLoad({ status: 'error' });
      },
    );
  }, [client, requests]);

  useEffect(() => {
    read();
    return requests.invalidate;
  }, [read, requests]);

  return (
    <Screen testID="next-macrocycle-screen" align="start" scrollRef={scroll}>
      <Stack.Screen options={{ title: 'Next macrocycle' }} />
      {load.status === 'loading' || load.status === 'error' ? (
        <LoadState
          status={load.status}
          loadingLabel="Loading your macrocycle"
          errorMessage="Couldn’t load your macrocycle. Check your connection and try again."
          onRetry={read}
        />
      ) : load.status === 'no-maxes' ? (
        // As the web's start page sends a lifter with no training maxes to onboarding (#1550).
        <View style={styles.section}>
          <Text style={styles.body}>You haven’t set up a program yet. Get started to choose one and enter your lifts.</Text>
          <Button label="Get started" onPress={() => router.replace('/onboarding')} />
        </View>
      ) : (
        <NextMacrocycleForm start={load.data} styles={styles} scroll={scroll} />
      )}
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}

type Step = 'review' | 'confirm' | NextMacrocycleRow;

interface Max {
  lift: string;
  weight: number;
}

type Outcome =
  // Another device had already moved on, so nothing was written.
  | { kind: 'alreadyStarted' }
  | {
      kind: 'started';
      macrocycleNum: number;
      /** The program's name when the lifter moved to another program, else null. */
      switchedTo: string | null;
      endedStatus: MacrocycleStatus | null;
      /** Null when those maxes couldn't be read; the start itself succeeded. */
      before: Max[] | null;
      after: Max[] | null;
      names: Record<string, string>;
    };

type SpecRead = { program: string; data: LiftingProgramSpecResponse[] | null; failed: boolean };

function NextMacrocycleForm({
  start,
  styles,
  scroll,
}: {
  start: NextMacrocycleStart;
  styles: Styles;
  scroll: RefObject<ScrollView | null>;
}) {
  const client = useApiClient();
  const { fromProgram, endingMacrocycleNum, progress, loggedDates, unit, today } = start;
  const [step, setStep] = useState<Step>('review');
  // Each step, and the Review coming back, opens at its top, not at the offset the last one was scrolled to.
  useEffect(() => {
    // A frame later, once Android has laid out the new step: scrolled before, it keeps the old offset.
    const frame = requestAnimationFrame(() => scroll.current?.scrollTo({ y: 0, animated: false }));
    return () => cancelAnimationFrame(frame);
  }, [step, scroll]);
  const [program, setProgram] = useState(fromProgram);
  const [programs, setPrograms] = useState(start.programs);
  const [schedule, setSchedule] = useState(start.schedule);
  const [startDate, setStartDate] = useState(today);
  const [preview, setPreview] = useState<NextMacrocycleResponse | null>(null);
  const [previewError, setPreviewError] = useState(false);
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [lengthEdit, setLengthEdit] = useState<LengthEdit | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  // The program's plan is read once the lifter is back on Review, as on the web.
  const [reviewed, setReviewed] = useState(fromProgram);
  const [spec, setSpec] = useState<SpecRead>({ program: fromProgram, data: start.spec, failed: false });
  const [specAttempt, setSpecAttempt] = useState(0);
  const [customRead, setCustomRead] = useState<'idle' | 'loading' | 'failed' | 'done'>(start.customLoaded ? 'done' : 'idle');
  const [scheduleFailed, setScheduleFailed] = useState(false);
  // Training phase, focus blocks and strength goals (#3451), read as Review opens, as the web form
  // reads them; the program's goals once the lifter is back on Review. A new focus block's lifts are
  // picked from the equipment; until it is read, or if it can't be, from every lift.
  const phases = useRead('all', 'phase', () => client.fetchPhaseStretches());
  const focusBlocks = useRead(today, 'focus block', () => client.fetchFocusBlocks(today));
  const equipment = useRead('owned', 'equipment', () => client.fetchEquipment());
  const goals = useRead(reviewed, 'strength goal', () => client.fetchStrengthGoals(reviewed));
  const weighIn = useRead('latest', 'body weight', () => client.fetchLatestBodyWeight());
  const [unconfirmedBlock, setUnconfirmedBlock] = useState<PendingBlock | null>(null);
  // A step's save is running: Back waits for it, as on the web (#3451 review).
  const [stepBusy, setStepBusy] = useState(false);

  // Back from a step goes to Review, not off the screen, as the web's "Back to review" does.
  usePreventRemove(step !== 'review' && outcome === null, () => {
    if (!stepBusy) backToReview();
  });

  // The loader already read the active program's plan; read a plan here for any other program, or
  // again after a failed read.
  const seededSpec = useRef(start.spec !== null);
  useEffect(() => {
    if (seededSpec.current) {
      seededSpec.current = false;
      return;
    }
    let cancelled = false;
    setSpec({ program: reviewed, data: null, failed: false });
    client.fetchProgramSpec(reviewed).then(
      (data) => !cancelled && setSpec({ program: reviewed, data, failed: false }),
      (err: unknown) => {
        if (cancelled) return;
        console.warn('[macrocycle] program spec read failed', { program: reviewed }, err);
        setSpec({ program: reviewed, data: null, failed: true });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [client, reviewed, specAttempt]);

  useEffect(() => {
    let cancelled = false;
    setPreview(null);
    setPreviewError(false);
    client.getNextMacrocycle(program, fromProgram).then(
      (next) => !cancelled && setPreview(next),
      (err: unknown) => {
        if (cancelled) return;
        console.warn('[macrocycle] getNextMacrocycle failed', { program }, err);
        setPreviewError(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [client, program, fromProgram, previewAttempt]);

  // The custom programs load when the Program step first opens; a failed load offers Try again.
  const loadCustomPrograms = useCallback(() => {
    setCustomRead('loading');
    client.fetchCustomPrograms().then(
      (custom) => {
        setPrograms(programChoices(custom, fromProgram));
        setCustomRead('done');
      },
      (err: unknown) => {
        console.warn('[macrocycle] fetchCustomPrograms failed', err);
        setCustomRead('failed');
      },
    );
  }, [client, fromProgram]);
  useEffect(() => {
    if (step === 'program' && customRead === 'idle') loadCustomPrograms();
  }, [step, customRead, loadCustomPrograms]);

  // Training days are changed on Settings → Schedule; coming back reads them again. A failed read
  // says the days shown may be out of date and offers Try again.
  const reloadSchedule = useCallback(() => {
    client.fetchUserSettings().then(
      (s) => {
        setSchedule(s.workoutSchedule ?? null);
        setScheduleFailed(false);
      },
      (err: unknown) => {
        console.warn('[macrocycle] settings read failed', err);
        setScheduleFailed(true);
      },
    );
  }, [client]);
  const toSchedule = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (!toSchedule.current) return;
      toSchedule.current = false;
      reloadSchedule();
    }, [reloadSchedule]),
  );
  // The steps send the lifter to Settings → Phases, Settings → Strength Goals or Programs → Focus to
  // change the rest; coming back reads their lists again, as the web steps do, so a step never works
  // from a list changed there.
  const toOtherScreen = useRef(false);
  const { retry: rereadPhases } = phases;
  const { retry: rereadFocusBlocks } = focusBlocks;
  const { retry: rereadGoals } = goals;
  const { retry: rereadWeighIn } = weighIn;
  useFocusEffect(
    useCallback(() => {
      if (!toOtherScreen.current) return;
      toOtherScreen.current = false;
      rereadPhases();
      rereadFocusBlocks();
      rereadGoals();
      rereadWeighIn();
    }, [rereadPhases, rereadFocusBlocks, rereadGoals, rereadWeighIn]),
  );
  const nav: StepNav = {
    onBack: backToReview,
    busy: stepBusy,
    onBusyChange: setStepBusy,
    openScreen: (path) => {
      toOtherScreen.current = true;
      router.push(path);
    },
  };
  const scheduleNotice = scheduleFailed ? (
    <View accessibilityRole="alert" style={styles.inline}>
      <Text style={styles.error}>Your training days couldn’t be read again, so the ones shown may be out of date.</Text>
      <Button label="Try again" variant="secondary" onPress={reloadSchedule} />
    </View>
  ) : null;

  const nameOf = (id: string) => programs.find((p) => p.id === id)?.name ?? (isCustomProgramId(id) ? 'Custom program' : id);
  const programName = nameOf(program);
  const switching = program !== fromProgram;
  const ending = preview?.ending ?? null;
  const alsoEnding = preview?.alsoEnding ?? null;

  function open(row: NextMacrocycleRow) {
    setError(null);
    setStep(row);
  }

  function backToReview() {
    setReviewed(program);
    setStep('review');
  }

  const specData = spec.program === reviewed ? spec.data : null;
  const specFailed = spec.program === reviewed && spec.failed;
  const length = nextLengthChoice(reviewed, specData, lengthEdit);
  const { ownWeeks, stepWeeks } = length;
  const runSpec = specData && withMacrocycleLength(specData, length.changed ? length.weeks : null);

  // A typed date is only a day once it is whole; until then nothing is dated from it.
  const startDay = isIsoDay(startDate) ? startDate : '';
  const dateMissing = startDay === '';
  const lastDay = runSpec && startDay ? macrocycleLastDay(reviewed, runSpec, schedule, startDay) : null;
  const overlap = overlapText(overlappingWorkouts(loggedDates, startDay, endingMacrocycleNum), endingMacrocycleNum);
  const invalidLifts = invalidMaxes(preview?.maxes ?? [], edits);
  const startingMaxes: StartingMax[] | null = preview
    ? preview.maxes.map((m) => ({ lift: m.lift, name: m.name, weight: chosenMax(m, edits) }))
    : null;
  // The focus list says which blocks run until the last workout, so it waits for the plan.
  const focusRead = { data: specData || specFailed ? focusBlocks.data : null, failed: focusBlocks.failed, retry: focusBlocks.retry };

  const startBlocked = nextStartBlocked({
    starting,
    startDate: startDay,
    invalidLifts,
    lengthInvalid: length.invalid,
    switching,
    previewLoaded: preview !== null,
  });
  const show = (lbs: number) => formatWeight(lbs, 'lbs', unit);
  const sourceText = (max: NextMacrocycleMax) => maxSourceText(max, program, nameOf, formatDay);

  async function begin() {
    if (startBlocked) return;
    setStarting(true);
    setError(null);
    let result: StartNextMacrocycleResponse;
    try {
      result = await client.startNextMacrocycle(
        nextMacrocycleRequest({
          fromProgram,
          program,
          startDate: startDay,
          endingMacrocycleNum,
          alsoEnding,
          trainingMaxes: maxesToSend(preview, edits, switching),
          lengthWeeks: length.weeks,
          changedLength: length.changed,
        }),
      );
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'macrocycle-not-current') {
        // On a switch the refusal can be about the chosen program's own macrocycle, which leaves
        // this one as it was: reload what the switch would end and ask again.
        const stale = switching
          ? await whichIsStale(
              () => client.getNextMacrocycle(fromProgram, fromProgram),
              endingMacrocycleNum,
              (readErr) => console.warn('[macrocycle] getNextMacrocycle failed after a stale start', readErr),
            )
          : null;
        if (stale === 'target') {
          setError(targetChangedText(programName));
          setPreviewAttempt((n) => n + 1);
          setStarting(false);
          setStep('review');
          return;
        }
        setOutcome({ kind: 'alreadyStarted' });
        setStep('review');
        return;
      }
      console.warn('[macrocycle] startNextMacrocycle failed', { program, fromProgram }, err);
      setError(writeFailureMessage(err, START_FAILED));
      setStarting(false);
      setStep('review');
      return;
    }
    // The start succeeded, so a failure in what follows must not offer to start again.
    const before = preview?.maxes.flatMap((m) => (m.stored === null ? [] : [{ lift: m.lift, weight: m.stored }])) ?? null;
    const after = await client.fetchTrainingMaxes(result.activeProgram).then(
      (maxes: TrainingMaxResponse[]) => maxes.map((m) => ({ lift: m.lift, weight: m.weight })),
      (err: unknown) => {
        console.warn('[macrocycle] fetchTrainingMaxes failed after the start', err);
        return null;
      },
    );
    setOutcome({
      kind: 'started',
      macrocycleNum: result.dashboard.macrocycleNum,
      switchedTo: result.activeProgram === fromProgram ? null : nameOf(result.activeProgram),
      endedStatus: result.endedStatus,
      before,
      after,
      names: Object.fromEntries((preview?.maxes ?? []).map((m) => [m.lift, m.name])),
    });
    setStep('review');
  }

  function handleStart() {
    if (startBlocked) return;
    if (switching) {
      setStep('confirm');
      return;
    }
    void begin();
  }

  const back = <Button label="Back to review" onPress={backToReview} />;

  // ---- After the start ------------------------------------------------------------------------

  if (outcome?.kind === 'alreadyStarted') {
    return (
      <View style={styles.section}>
        <Text accessibilityRole="header" style={styles.heading}>
          {endingMacrocycleNum !== null ? `Macrocycle ${endingMacrocycleNum} has already ended` : 'A macrocycle has already started'}
        </Text>
        <Text accessibilityLiveRegion="polite" style={styles.body}>
          The next one was started somewhere else, so nothing was changed here.
        </Text>
        <Button label="Go to Today" onPress={() => router.navigate('/')} />
      </View>
    );
  }

  if (outcome?.kind === 'started') {
    const nameOfLift = (lift: string) => outcome.names[lift] ?? trainingMaxLiftName(lift, []);
    return (
      <View style={styles.section}>
        <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={styles.heading}>
          {outcome.switchedTo
            ? `${outcome.switchedTo} Macrocycle ${outcome.macrocycleNum} has started`
            : `Macrocycle ${outcome.macrocycleNum} has started`}
        </Text>
        {outcome.switchedTo ? <Text style={styles.body}>{outcome.switchedTo} is now your active program.</Text> : null}
        {outcome.endedStatus ? (
          <Text style={styles.body}>The macrocycle you ended is listed in History as “{STATUS_LABEL[outcome.endedStatus]}”.</Text>
        ) : null}
        {outcome.after && !outcome.before ? (
          <Text style={styles.body}>Your earlier training maxes couldn’t be loaded, so only the new ones are shown.</Text>
        ) : null}
        {outcome.after ? (
          <View testID="started-maxes" style={styles.list}>
            <Text style={styles.label}>Training maxes</Text>
            {outcome.after.map((max) => {
              const before = outcome.before?.find((m) => m.lift === max.lift);
              return (
                <Text key={max.lift} style={styles.body}>
                  {nameOfLift(max.lift)}: {before ? `${show(before.weight)} → ` : ''}
                  {show(max.weight)}
                </Text>
              );
            })}
          </View>
        ) : (
          <Text style={styles.body}>Your training maxes were saved, but they couldn’t be loaded here.</Text>
        )}
        <Button label="Go to Today" onPress={() => router.navigate('/')} />
      </View>
    );
  }

  // ---- Steps -----------------------------------------------------------------------------------

  if (step === 'phase') return <PhaseStep read={phases} startDate={startDay} nav={nav} />;
  if (step === 'focus') {
    return (
      <FocusStep
        read={focusBlocks}
        owned={equipment.data ? { items: equipment.data.equipment ?? undefined } : equipment.failed ? { items: undefined } : null}
        today={today}
        startDate={startDay}
        lastDay={lastDay}
        unconfirmed={unconfirmedBlock}
        onUnconfirmed={setUnconfirmedBlock}
        nav={nav}
      />
    );
  }
  if (step === 'goals') {
    return (
      <GoalsStep
        program={reviewed}
        programName={programName}
        read={goals}
        bodyWeight={weighIn.data}
        maxes={startingMaxes}
        unit={unit}
        nav={nav}
      />
    );
  }

  if (step === 'program') {
    return (
      <View style={styles.section}>
        <Text accessibilityRole="header" style={styles.heading}>
          Program
        </Text>
        <View accessibilityRole="radiogroup" accessibilityLabel="Choose the program for the next macrocycle" style={styles.group}>
          <Text style={styles.label}>Choose the program for the next macrocycle</Text>
          {programs.map((p) => (
            <RadioOption
              key={p.id}
              label={p.id === fromProgram ? `${p.name} (your active program)` : p.name}
              checked={p.id === program}
              onPress={() => setProgram(p.id)}
            />
          ))}
          {customRead === 'loading' ? <Text style={styles.muted}>Loading your custom programs…</Text> : null}
          {customRead === 'failed' ? (
            <View style={styles.inline}>
              <Text accessibilityRole="alert" style={styles.error}>
                Your custom programs couldn’t be loaded, so they aren’t listed.
              </Text>
              <Button label="Try again" variant="secondary" onPress={loadCustomPrograms} />
            </View>
          ) : null}
        </View>
        <Text style={styles.label}>About {programName}</Text>
        <Text style={styles.body}>
          {preview ? `Lifts: ${preview.maxes.map((m) => m.name).join(', ') || 'none planned yet'}.` : 'Loading its lifts…'}
        </Text>
        {back}
      </View>
    );
  }

  if (step === 'length') {
    return (
      <View style={styles.section}>
        <Text accessibilityRole="header" style={styles.heading}>
          Length of the macrocycle
        </Text>
        {specFailed ? (
          <View style={styles.inline}>
            <Text accessibilityRole="alert" style={styles.error}>
              {programName}’s plan couldn’t be loaded, so its length can’t be changed.
            </Text>
            <Button label="Try again" variant="secondary" onPress={() => setSpecAttempt((n) => n + 1)} />
          </View>
        ) : null}
        {!specData && !specFailed ? <Text style={styles.body}>Loading {programName}’s plan…</Text> : null}
        {specData && ownWeeks !== null && stepWeeks !== null && stepWeeks > 0 ? (
          <>
            <Text style={styles.body}>{nextLengthIntro(programName, ownWeeks, stepWeeks)}</Text>
            <TextField
              label={lengthFieldLabel(stepWeeks)}
              value={length.typed ?? lengthFieldValue(ownWeeks, stepWeeks)}
              onChangeText={(value) => setLengthEdit({ program: reviewed, value })}
              keyboardType="number-pad"
              error={length.invalid ? length.refusal : null}
            />
            {!length.invalid ? (
              <Text testID="length-hint" accessibilityLiveRegion="polite" style={styles.muted}>
                {nextLengthHint(length.weeks, lastDay, length.changed, programName, formatDay)}
              </Text>
            ) : null}
          </>
        ) : null}
        {back}
      </View>
    );
  }

  if (step === 'maxes') {
    return (
      <View style={styles.section}>
        <Text accessibilityRole="header" style={styles.heading}>
          Training maxes for {programName}
        </Text>
        <Text style={styles.body}>Each lift starts from its newest training max in any program. Change any of them; weights are in lbs.</Text>
        {previewError ? <PreviewError switching={switching} onRetry={() => setPreviewAttempt((n) => n + 1)} styles={styles} /> : null}
        {!preview && !previewError ? <Text style={styles.body}>Loading training maxes…</Text> : null}
        {preview?.maxes.map((m) => {
          const invalid = invalidLifts.includes(m);
          const value = chosenMax(m, edits);
          return (
            <View key={m.lift} style={styles.inline}>
              <TextField
                label={`${m.name} (lbs)`}
                value={edits[m.lift] ?? (m.suggested ? String(m.suggested.weight) : '')}
                onChangeText={(text) => setEdits((prev) => ({ ...prev, [m.lift]: text }))}
                keyboardType="decimal-pad"
                error={invalid ? 'Enter a positive number' : null}
              />
              {!invalid ? (
                <Text style={styles.muted}>
                  {sourceText(m)}
                  {value !== null && unit !== 'lbs' ? ` · ≈ ${show(value)}` : ''}
                </Text>
              ) : null}
            </View>
          );
        })}
        {back}
      </View>
    );
  }

  if (step === 'dates') {
    const typedError = dateError(startDate);
    return (
      <View style={styles.section}>
        <Text accessibilityRole="header" style={styles.heading}>
          Start date and training days
        </Text>
        <TextField
          label="Start date"
          value={startDate}
          onChangeText={setStartDate}
          keyboardType={dateKeyboard()}
          placeholder="YYYY-MM-DD"
          error={startDate === '' ? START_DATE_MISSING : typedError}
        />
        {startDate !== '' && typedError === null ? <Text style={styles.muted}>{START_DATE_HINT}</Text> : null}
        {overlap ? (
          <Text accessibilityLiveRegion="polite" style={styles.notice}>
            {overlap}
          </Text>
        ) : null}
        <Text style={styles.body}>
          Your training days apply to every program, as on Settings → Schedule. Change them there and the next macrocycle’s workouts are
          dated by them.
        </Text>
        <Text style={styles.body}>Training days: {schedule ? formatSchedule(schedule) : 'No set training days'}</Text>
        {scheduleNotice}
        <Button
          label="Change training days"
          variant="secondary"
          onPress={() => {
            toSchedule.current = true;
            router.push('/settings/schedule');
          }}
        />
        {back}
      </View>
    );
  }

  if (step === 'confirm') {
    const texts = switchTexts({ programName, fromName: nameOf(fromProgram), startDay, ending, alsoEnding, progress, formatDay });
    return (
      <View style={styles.section}>
        <Text accessibilityRole="header" style={styles.heading}>
          {texts.heading}
        </Text>
        <Text style={styles.body}>{texts.intro}</Text>
        <Text style={styles.body}>{texts.ending}</Text>
        {texts.alsoEnding ? <Text style={styles.body}>{texts.alsoEnding}</Text> : null}
        <Button label={starting ? 'Starting…' : texts.confirm} disabled={starting} onPress={() => void begin()} />
        <Button label="Back to review" variant="secondary" disabled={starting} onPress={backToReview} />
      </View>
    );
  }

  // ---- Review ----------------------------------------------------------------------------------

  const lengthValue = specFailed
    ? `${programName}’s own length`
    : !specData || length.weeks === null
      ? 'Loading…'
      : !stepWeeks
        ? 'No workouts to schedule'
        : length.invalid
          ? null
          : lengthReviewText({ weeks: length.weeks, stepWeeks, ownWeeks, changed: length.changed, lastDay, programName }, formatDay);

  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.heading}>
        {endingMacrocycleNum !== null ? 'Next macrocycle' : 'Start your next macrocycle'}
      </Text>
      <Text style={styles.body}>
        A macrocycle is one run through a program. Check what the next one starts with, change anything, then start it.
      </Text>
      {endingMacrocycleNum === null ? (
        // "active", as History labels it, so no current macrocycle doesn't read as no program (#2002).
        <Text style={styles.body}>
          {nameOf(fromProgram)} is your active program, and it has no macrocycle in progress. You have{' '}
          {start.maxCount === 1 ? '1 training max' : `${start.maxCount} training maxes`} for it. Your training maxes, their history and your
          logged sets stay as they are unless you change a max below.
        </Text>
      ) : null}

      <ReviewRow label="Program" what="program" onChange={() => open('program')} styles={styles}>
        <Text style={styles.value}>
          {programName}
          {switching ? <Text style={styles.muted}> (instead of {nameOf(fromProgram)})</Text> : null}
        </Text>
      </ReviewRow>

      <ReviewRow label="Length" what="length" onChange={() => open('length')} styles={styles}>
        {lengthValue === null ? (
          <Text style={styles.error}>
            {lengthInvalidText(length.typed ?? '', length.unit, programName, length.refusal)}
          </Text>
        ) : typeof lengthValue === 'string' ? (
          <Text style={styles.value}>{lengthValue}</Text>
        ) : (
          <Text style={styles.value}>
            {lengthValue.main}
            <Text style={styles.muted}>{lengthValue.note}</Text>
          </Text>
        )}
      </ReviewRow>

      <ReviewRow label="Training maxes" what="training maxes" onChange={() => open('maxes')} styles={styles}>
        {previewError ? (
          <PreviewError switching={switching} onRetry={() => setPreviewAttempt((n) => n + 1)} styles={styles} />
        ) : !preview ? (
          <Text style={styles.value}>Loading…</Text>
        ) : preview.maxes.length === 0 ? (
          <Text style={styles.value}>This program plans no lifts yet.</Text>
        ) : (
          preview.maxes.map((m) => {
            const line = maxReviewLine(m, edits, sourceText(m));
            return line.invalid !== null ? (
              <Text key={m.lift} style={styles.value}>
                {m.name}: <Text style={styles.error}>{invalidMaxText(line.invalid)}</Text>
              </Text>
            ) : (
              <Text key={m.lift} style={styles.value}>
                {m.name}: {line.weight === null ? 'no max yet' : show(line.weight)}
                {line.previous !== null ? (
                  <Text style={styles.muted}>
                    {' '}
                    (now {show(line.previous)}; {line.why})
                  </Text>
                ) : null}
              </Text>
            );
          })
        )}
      </ReviewRow>

      <ReviewRow label="Start date and training days" what="start date and training days" onChange={() => open('dates')} styles={styles}>
        <Text style={styles.value}>
          {startDay ? formatDay(startDay) : 'No start date chosen'} · {schedule ? formatSchedule(schedule) : 'No set training days'}
        </Text>
        {overlap ? <Text style={styles.notice}>{overlap}</Text> : null}
        {scheduleNotice}
      </ReviewRow>

      <ReviewRow label="Training phase" what="training phase" onChange={() => open('phase')} styles={styles}>
        {startDay === '' ? (
          <Text style={styles.value}>{DATE_NEEDED}</Text>
        ) : (
          <WhenRead read={phases} what="Your training phases">
            {(stretches) => {
              const current = trainingPhaseOn(stretches, startDay);
              return <Text style={styles.value}>{current ? phaseText(current, formatDay) : 'None set'}</Text>;
            }}
          </WhenRead>
        )}
      </ReviewRow>

      <ReviewRow label="Focus blocks" what="focus blocks" onChange={() => open('focus')} styles={styles}>
        {startDay === '' ? (
          <Text style={styles.value}>{DATE_NEEDED}</Text>
        ) : (
          <WhenRead read={focusRead} what="Your focus blocks">
            {(blocks) => <FocusBlockLines blocks={blocks} startDate={startDay} lastDay={lastDay} />}
          </WhenRead>
        )}
      </ReviewRow>

      <ReviewRow label="Strength goals" what="strength goals" onChange={() => open('goals')} styles={styles}>
        <WhenRead read={goals} what="Your strength goals">
          {(stored) => {
            if (!startingMaxes) return <Text style={styles.value}>{previewError ? GOALS_AFTER_MAXES : 'Loading…'}</Text>;
            const lines = goalLines(stored, startingMaxes, unit);
            if (lines.length === 0) return <Text style={styles.value}>{NO_GOALS}</Text>;
            return (
              <View style={styles.list}>
                {lines.map((line) => (
                  <Text key={line.lift} style={styles.value}>
                    {line.name}: {line.goal}
                    <Text style={styles.muted}> ({line.from})</Text>
                  </Text>
                ))}
              </View>
            );
          }}
        </WhenRead>
      </ReviewRow>

      <Text style={styles.body}>{SAVED_IN_THEIR_OWN_STEP}</Text>

      {ending && endingMacrocycleNum !== null && !switching ? (
        <Text style={styles.body}>{endingText(ending.macrocycleNum, progress)}</Text>
      ) : null}
      {dateMissing ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {FIX_START_DATE}
        </Text>
      ) : null}
      {length.invalid ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {FIX_LENGTH}
        </Text>
      ) : null}
      {invalidLifts.length > 0 ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {fixMaxesText(invalidLifts)}
        </Text>
      ) : null}
      {error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
      <Button
        label={startLabel({ starting, endingMacrocycleNum, switching, programName })}
        disabled={startBlocked}
        onPress={handleStart}
      />
      <Button label="Cancel" variant="secondary" disabled={starting} onPress={() => router.back()} />
    </View>
  );
}

function ReviewRow({
  label,
  what,
  onChange,
  styles,
  children,
}: {
  label: string;
  what: string;
  onChange: () => void;
  styles: Styles;
  children: ReactNode;
}) {
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      {children}
      <Button label="Change" accessibilityLabel={`Change ${what}`} variant="secondary" onPress={onChange} />
    </View>
  );
}

function PreviewError({ switching, onRetry, styles }: { switching: boolean; onRetry: () => void; styles: Styles }) {
  return (
    <View style={styles.inline}>
      <Text accessibilityRole="alert" style={styles.error}>
        {previewErrorText(switching)}
      </Text>
      <Button label="Try again" variant="secondary" onPress={onRetry} />
    </View>
  );
}

type Styles = ReturnType<typeof makeStyles>;

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    section: { gap: 12, alignSelf: 'stretch' },
    heading: { fontSize: 20, fontWeight: '700', color: theme.colorText },
    body: { fontSize: 16, color: theme.colorText },
    value: { fontSize: 16, color: theme.colorText },
    muted: { fontSize: 14, color: theme.colorTextMuted },
    label: { fontSize: 14, fontWeight: '600', color: theme.colorTextMuted },
    error: { fontSize: 14, color: theme.colorErrorText },
    notice: { fontSize: 14, color: theme.colorText },
    inline: { gap: 6 },
    group: { gap: 6 },
    list: { gap: 4 },
    row: {
      gap: 6,
      paddingVertical: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colorBorder,
    },
  });
}
