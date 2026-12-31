import { PICKER_LIFT_NAMES } from '@lifting-logbook/core';
import {
  FIRST_TIER,
  METHOD_OPTIONS,
  canAdvanceFromLifts,
  computeMaxes,
  confirmHint,
  confirmRowValue,
  getSeedLiftsByProgramId,
  implausibleEntryNote,
  isDumbbell,
  isWeightOnly,
  liftsStepHint,
  maxesToSave,
  removeLiftRow,
  restoreLiftRow,
  type DiscoveryMethod,
  type LiftRow,
  type RemovedLift,
} from '@lifting-logbook/view-models/onboarding';
import {
  EXPERIENCE_LEVELS,
  GOAL_OPTIONS,
  browsePrograms,
  experienceLabel,
  type Experience,
  type Goal,
} from '@lifting-logbook/view-models/programBrowse';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, AppState, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useApiClient } from '../../api';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Chip } from '../../components/Chip';
import { LiftPicker } from '../../components/LiftPicker';
import { LoadState } from '../../components/LoadState';
import { Screen } from '../../components/Screen';
import { TextField } from '../../components/TextField';
import { loadLiftCatalog, type LiftCatalog } from '../../lib/manageLifts';
import { useLatestRequest } from '../../lib/useLatestRequest';
import { useUserSettings } from '../../lib/useUserSettings';
import { useOpenWeb } from '../../open-web';
import { useTheme, type Theme } from '../../theme';
import { DEFAULT_PROGRAM } from '../../workout';

const STEPS = ['Choose Method', 'Choose Program', 'Enter Lifts', 'Confirm Maxes'] as const;

/** Whether the flow is for this lifter: read before it shows, as the web's page does. */
type Gate = { status: 'loading' } | { status: 'error' } | { status: 'ready'; catalog: LiftCatalog };

/**
 * Get Started (#3280): a lifter with no macrocycle and no training maxes, such as one who just made
 * an account in the app (#3207), finds their maxes, picks a program and starts it, as on the web's
 * /onboarding. The rules and words are `@lifting-logbook/view-models/onboarding`'s (#3218).
 *
 * One screen with a step heading: in-screen Back moves a step, the header's Back leaves. The web's
 * optional equipment step is left out, since the app can't edit equipment yet, and importing a
 * file opens the web's Get Started page.
 */
export default function OnboardingScreen() {
  const { theme, scheme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const client = useApiClient();
  const settings = useUserSettings();
  const openWeb = useOpenWeb();
  const requests = useLatestRequest();
  const [gate, setGate] = useState<Gate>({ status: 'loading' });
  const [step, setStep] = useState(0);
  const [method, setMethod] = useState<DiscoveryMethod>('estimate');
  const [experience, setExperience] = useState<Experience>(FIRST_TIER);
  const [goal, setGoal] = useState<Goal | 'all'>('all');
  const [programId, setProgramId] = useState<string | null>(null);
  const [lifts, setLifts] = useState<LiftRow[]>([]);
  /** The lift last removed on the lifts step, which Undo puts back until anything else changes (#3322). */
  const [removed, setRemoved] = useState<RemovedLift | null>(null);
  /** The picker lists the whole catalog, so it stays folded until asked for: Next stays near the lifts. */
  const [adding, setAdding] = useState(false);
  const [starting, setStarting] = useState(false);
  // Set as Start is pressed, before the re-render that disables it, so a second quick tap can't
  // switch the program twice.
  const startingNow = useRef(false);
  // The program a press of Start switched to, so pressing it again after a failed save of the maxes
  // saves them without switching again.
  const switchedTo = useRef<string | null>(null);
  // Whether a step is on screen, for the check on coming back to the app.
  const shown = useRef(false);
  useEffect(() => {
    shown.current = gate.status === 'ready';
  }, [gate.status]);
  const [startError, setStartError] = useState<string | null>(null);
  // The switch went through but the maxes didn't save: the lifter can try again or carry on.
  const [maxesUnsaved, setMaxesUnsaved] = useState(false);
  // Each step opens at its top, its step line and heading, not where the last step was scrolled to.
  const scroll = useRef<ScrollView>(null);
  useEffect(() => {
    // A frame later, once Android has laid out the new step: scrolled before, it keeps the old offset.
    const frame = requestAnimationFrame(() => scroll.current?.scrollTo({ y: 0, animated: false }));
    return () => cancelAnimationFrame(frame);
  }, [step]);

  const program = settings.status === 'loaded' ? (settings.settings.activeProgram ?? DEFAULT_PROGRAM) : null;

  // With a macrocycle under way the lifter goes to Today; with training maxes but none, to Programs
  // to start the next from them. A failed read shows Retry, never the flow, which would write new
  // maxes over the stored ones (#1550). `fresh` shows the spinner: the first read and Retry. A read
  // on coming back to the app runs behind a step already shown: a failure leaves it as it is, and
  // the catalog the step holds is kept.
  const check = useCallback(
    (fresh: boolean) => {
      if (program === null) return;
      const id = requests.begin();
      if (fresh) setGate({ status: 'loading' });
      // The lift picker falls back to every catalog lift when the lifter's own can't be read, as
      // on the web, so a failed read doesn't stop the flow. It is read alongside the checks, so the
      // first step doesn't wait a further round trip.
      // fallback-covered-by: apps/mobile/onboarding.test.tsx ("offers every catalog lift when the lifter’s own can’t be read")
      const catalogRead = fresh
        ? loadLiftCatalog(client, program).catch((err: unknown): LiftCatalog => {
            console.warn('[onboarding] loadLiftCatalog failed; the picker offers every catalog lift', err);
            return { catalog: [...PICKER_LIFT_NAMES], owned: undefined };
          })
        : null;
      Promise.all([client.fetchMacrocycleDashboard(program), client.fetchTrainingMaxes(program), catalogRead]).then(
        ([dashboard, maxes, catalog]) => {
          if (!requests.isLatest(id)) return;
          if (dashboard) return router.replace('/');
          if (maxes.length > 0) return router.replace('/programs');
          if (catalog !== null) setGate({ status: 'ready', catalog });
        },
        () => requests.isLatest(id) && fresh && setGate({ status: 'error' }),
      );
    },
    [client, program, requests],
  );

  useEffect(() => {
    check(true);
    // Back from the browser, where Import on the web goes, check again: the lifter may have set up
    // a program there, and this flow would then write new maxes over those (#1550).
    let left = false;
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'background') left = true;
      if (next === 'active' && left) {
        left = false;
        // Once Start has switched the program, its macrocycle would send the screen to Today and
        // drop a failed save's Save my maxes; the flow is past the check by then.
        if (switchedTo.current !== null || startingNow.current) return;
        // Before a step is shown, the read in flight is now stale: read afresh, with its spinner and
        // Retry, rather than leave the spinner with nothing to end it.
        check(!shown.current);
      }
    });
    return () => {
      requests.invalidate();
      subscription.remove();
    };
  }, [check, requests]);

  const programs = useMemo(() => browsePrograms({ experience, goal, showUnavailable: false }), [experience, goal]);
  const computed = useMemo(() => computeMaxes(lifts, method), [lifts, method]);
  const weightOnly = isWeightOnly(method);
  // The picker offers the catalog less the lifts already listed. Keyed on their names, not the rows,
  // so typing a weight doesn't build the picker's options again.
  const listed = lifts.map((row) => row.lift).join('\n');
  const pickerCatalog = useMemo(() => {
    if (gate.status !== 'ready') return [];
    const names = new Set(listed.split('\n'));
    return gate.catalog.catalog.filter((lift) => !names.has(lift));
  }, [gate, listed]);

  function next() {
    // Seeds the program's lifts on first arrival only, keeping what the lifter typed if they come
    // back and pick again, as on the web.
    if (step === 1 && programId && lifts.length === 0) setLifts(getSeedLiftsByProgramId(programId));
    setRemoved(null);
    setStep((s) => Math.min(s + 1, STEPS.length - 1));
  }

  function back() {
    setRemoved(null);
    setStartError(null);
    setMaxesUnsaved(false);
    setStep((s) => Math.max(s - 1, 0));
  }

  // By the lift's name, not its index: a remove re-indexes the rows before a quick second tap.
  function updateLift(lift: string, field: 'weight' | 'reps', value: string) {
    setRemoved(null);
    setLifts((rows) => rows.map((row) => (row.lift === lift ? { ...row, [field]: value } : row)));
  }

  function removeLift(lift: string) {
    const next = removeLiftRow(lifts, lift);
    setLifts(next.rows);
    setRemoved(next.removed);
  }

  function undoRemove() {
    if (!removed) return;
    setLifts((rows) => restoreLiftRow(rows, removed));
    setRestoring(removed.row.lift);
    setRemoved(null);
  }

  // A pressed button leaves the screen on both Remove and Undo, so a screen reader's focus moves to
  // Undo after a removal, and to the restored lift's Remove after an Undo (#3322).
  const undoButton = useRef<View>(null);
  const removeButtons = useRef(new Map<string, View>());
  const [restoring, setRestoring] = useState<string | null>(null);
  useEffect(() => {
    if (removed && undoButton.current) AccessibilityInfo.sendAccessibilityEvent(undoButton.current, 'focus');
  }, [removed]);
  useEffect(() => {
    const target = restoring ? removeButtons.current.get(restoring) : undefined;
    if (!target) return;
    AccessibilityInfo.sendAccessibilityEvent(target, 'focus');
    setRestoring(null);
  }, [restoring, lifts]);

  async function start() {
    if (!programId || startingNow.current) return;
    startingNow.current = true;
    setStarting(true);
    setStartError(null);
    setMaxesUnsaved(false);
    try {
      if (switchedTo.current !== programId) {
        try {
          await client.switchProgram(programId);
        } catch (err) {
          console.warn('[onboarding] switchProgram failed', { programId }, err);
          setStartError('Failed to start your program. Please try again.');
          return;
        }
        switchedTo.current = programId;
      }
      // The macrocycle exists once the switch is through. A failed save of the maxes says so here,
      // where the lifter can try again or carry on and set them later, rather than landing on Today
      // with maxes they typed and never saved (the web says nothing).
      const maxes = maxesToSave(computed);
      if (maxes.length > 0) {
        try {
          await client.updateTrainingMaxes(programId, {
            maxes: maxes.map((m) => ({ lift: m.lift, weight: m.trainingMax, unit: 'lbs' })),
          });
        } catch (err) {
          console.warn('[onboarding] updateTrainingMaxes failed', { programId }, err);
          setMaxesUnsaved(true);
          return;
        }
      }
      router.replace('/');
    } finally {
      startingNow.current = false;
      setStarting(false);
    }
  }

  if (settings.status !== 'loaded' || gate.status !== 'ready') {
    const failed = settings.status === 'error' || gate.status === 'error';
    return (
      <Screen testID="onboarding-screen">
        <LoadState
          status={failed ? 'error' : 'loading'}
          loadingLabel="Loading"
          errorMessage="Couldn’t check whether you’ve started a program. Check your connection and try again."
          onRetry={settings.status === 'error' ? settings.reload : () => check(true)}
        />
      </Screen>
    );
  }

  return (
    <Screen testID="onboarding-screen" align="start" scrollRef={scroll}>
      <View style={styles.page}>
        <Text accessibilityLiveRegion="polite" style={styles.progress}>
          Step {step + 1} of {STEPS.length}: {STEPS[step]}
        </Text>

        {step === 0 ? (
          <>
            <Text accessibilityRole="header" style={styles.heading}>
              How do you want to find your maxes?
            </Text>
            <Text style={styles.muted}>Pick the option that matches your training history.</Text>
            <View accessibilityRole="radiogroup" accessibilityLabel="How to find your maxes" style={styles.options}>
              {METHOD_OPTIONS.map((opt) => {
                const on = method === opt.id;
                return (
                  <Pressable
                    key={opt.id}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                    onPress={() => setMethod(opt.id)}
                    style={[styles.option, on && styles.optionOn]}
                  >
                    <Text style={styles.optionTitle}>
                      {opt.title}
                      {/* The choice shown by more than tint, as on the web (#1860). */}
                      {on ? '  ✓ Selected' : ''}
                    </Text>
                    <Text style={styles.text}>{opt.description}</Text>
                  </Pressable>
                );
              })}
            </View>
            {method === 'import' ? (
              <>
                <Text style={styles.muted}>Importing a file isn’t in the app yet. It opens Get Started on the web.</Text>
                <Button label="Import on the web" opensBrowser onPress={() => openWeb('/onboarding')} />
              </>
            ) : (
              <Button label="Next" onPress={next} />
            )}
          </>
        ) : null}

        {step === 1 ? (
          <>
            <Text accessibilityRole="header" style={styles.heading}>
              Choose a program
            </Text>
            <View accessibilityRole="radiogroup" accessibilityLabel="Experience level" style={styles.chips}>
              {EXPERIENCE_LEVELS.map((level) => (
                <Chip
                  key={level}
                  role="radio"
                  label={experienceLabel(level)}
                  on={experience === level}
                  onPress={() => {
                    setExperience(level);
                    setProgramId(null);
                  }}
                />
              ))}
            </View>
            <View accessibilityRole="radiogroup" accessibilityLabel="Goal" style={styles.chips}>
              {GOAL_OPTIONS.map(({ label, value }) => (
                <Chip
                  key={value}
                  role="radio"
                  label={label}
                  on={goal === value}
                  // A goal can hide the chosen program, so it clears, as Experience does: Next never
                  // starts a program the list no longer shows.
                  onPress={() => {
                    setGoal(value);
                    setProgramId(null);
                  }}
                />
              ))}
            </View>
            {programs.programs.length === 0 ? (
              <Text style={styles.text}>No programs match this filter.</Text>
            ) : (
              <View accessibilityRole="radiogroup" accessibilityLabel="Program" style={styles.options}>
                {programs.programs.map((p) => {
                  const on = programId === p.id;
                  return (
                    <Pressable
                      key={p.id}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: on }}
                      onPress={() => setProgramId(p.id)}
                      style={[styles.option, on && styles.optionOn]}
                    >
                      <Text style={styles.optionTitle}>
                        {p.name}
                        {on ? '  ✓ Selected' : ''}
                      </Text>
                      <Text style={styles.muted}>{p.meta}</Text>
                      <Text style={styles.text}>{p.description}</Text>
                    </Pressable>
                  );
                })}
              </View>
            )}
            <Button label="Next" onPress={next} disabled={programId === null} />
            <Button label="Back" variant="secondary" onPress={back} />
          </>
        ) : null}

        {step === 2 ? (
          <>
            <Text accessibilityRole="header" style={styles.heading}>
              Enter your lifts
            </Text>
            <Text style={styles.muted}>{liftsStepHint(method)}</Text>
            {lifts.map((row) => {
              const unit = isDumbbell(row.lift) ? 'lb, one dumbbell' : 'lb';
              const note = implausibleEntryNote(row, method);
              return (
                <Card key={row.lift} testID={`lift-row-${row.lift}`}>
                  {/* Each field's label names the lift, so a screen reader hears which lift it is. */}
                  <View style={styles.fields}>
                    <View style={styles.field}>
                      <TextField
                        label={`${row.lift} weight (${unit})`}
                        value={row.weight}
                        onChangeText={(v) => updateLift(row.lift, 'weight', v)}
                        keyboardType="decimal-pad"
                      />
                    </View>
                    {!weightOnly ? (
                      <View style={styles.repsField}>
                        <TextField
                          label={`${row.lift} reps`}
                          value={row.reps}
                          onChangeText={(v) => updateLift(row.lift, 'reps', v)}
                          keyboardType="number-pad"
                        />
                      </View>
                    ) : null}
                  </View>
                  {/* Asks for a check and never blocks Next: the number may be right (#3322). */}
                  {note ? (
                    <Text accessibilityLiveRegion="polite" style={styles.entryNote}>
                      {note}
                    </Text>
                  ) : null}
                  <Button
                    ref={(el) => {
                      if (el) removeButtons.current.set(row.lift, el);
                      else removeButtons.current.delete(row.lift);
                    }}
                    label={`Remove ${row.lift}`}
                    variant="secondary"
                    onPress={() => removeLift(row.lift)}
                  />
                </Card>
              );
            })}
            {removed ? (
              <View accessibilityLiveRegion="polite" style={styles.undoRow}>
                <Text style={styles.text}>Removed {removed.row.lift}.</Text>
                <Button ref={undoButton} label="Undo" variant="secondary" onPress={undoRemove} />
              </View>
            ) : null}
            {adding ? (
              <>
                <Text accessibilityRole="header" style={styles.subheading}>
                  Add a lift
                </Text>
                <LiftPicker
                  catalog={pickerCatalog}
                  owned={gate.catalog.owned}
                  onPick={async (lift) => {
                    setRemoved(null);
                    setLifts((rows) => (rows.some((row) => row.lift === lift) ? rows : [...rows, { lift, weight: '', reps: '' }]));
                    setAdding(false);
                  }}
                  // Required by the picker; adding a row here is local and can't fail.
                  failureMessage={() => 'Couldn’t add that lift. Try again.'}
                />
                <Button label="Cancel adding a lift" variant="secondary" onPress={() => setAdding(false)} />
              </>
            ) : (
              <Button label="Add a lift" variant="secondary" onPress={() => setAdding(true)} />
            )}
            {!weightOnly ? (
              <Text style={styles.muted}>
                We use the Brzycki formula: 1RM = weight × 36 ÷ (37 − reps). Stay under 10 reps for accuracy.
              </Text>
            ) : null}
            {canAdvanceFromLifts(lifts, method) ? null : (
              // Said, not only shown by a greyed-out Next: a lifter with blank accessory rows didn't know why.
              <Text style={styles.muted}>
                {lifts.length === 0
                  ? 'Add at least one lift to go on.'
                  : weightOnly
                    ? 'Enter a weight for every lift, or remove the ones you won’t train, to go on.'
                    : 'Enter a weight and reps for every lift, or remove the ones you won’t train, to go on.'}
              </Text>
            )}
            <Button label="Next" onPress={next} disabled={!canAdvanceFromLifts(lifts, method)} />
            <Button label="Back" variant="secondary" onPress={back} />
          </>
        ) : null}

        {step === 3 ? (
          <>
            <Text accessibilityRole="header" style={styles.heading}>
              Confirm your training maxes
            </Text>
            <Text style={styles.muted}>{confirmHint(method)}</Text>
            <Card>
              {computed.map((max) => {
                const { value, tm } = confirmRowValue(max, method);
                return (
                  <View key={max.lift} style={styles.maxRow}>
                    <Text style={[styles.text, styles.maxLift]}>
                      {max.lift}
                      {isDumbbell(max.lift) ? ' (one dumbbell)' : ''}
                    </Text>
                    <Text style={styles.text}>
                      {value}
                      {tm ? ` ${tm}` : ''}
                    </Text>
                  </View>
                );
              })}
            </Card>
            {maxesUnsaved ? (
              <>
                <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={styles.error}>
                  Your program started, but your training maxes didn’t save. Try again, or carry on and set them later in
                  Training Maxes.
                </Text>
                <Button label={starting ? 'Saving…' : 'Save my maxes'} onPress={start} disabled={starting} />
                <Button label="Carry on without them" variant="secondary" onPress={() => router.replace('/')} disabled={starting} />
              </>
            ) : (
              <>
                <Button label={starting ? 'Starting…' : 'Start My Program'} onPress={start} disabled={starting} />
                {startError ? (
                  <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={styles.error}>
                    {startError}
                  </Text>
                ) : null}
                <Button label="Back" variant="secondary" onPress={back} disabled={starting} />
              </>
            )}
          </>
        ) : null}
      </View>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    page: { gap: 16 },
    progress: { fontSize: 14, fontWeight: '600', color: theme.colorTextMuted },
    heading: { fontSize: 20, fontWeight: 'bold', color: theme.colorTextHeading },
    subheading: { fontSize: 16, fontWeight: '600', color: theme.colorTextHeading },
    text: { fontSize: 16, color: theme.colorText },
    muted: { fontSize: 14, color: theme.colorTextMuted },
    error: { fontSize: 14, color: theme.colorErrorText },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    options: { gap: 12 },
    option: { gap: 4, padding: 12, borderWidth: 1, borderRadius: 8, borderColor: theme.colorBorderStrong, backgroundColor: theme.colorSurface },
    optionOn: { borderWidth: 2, borderColor: theme.colorAccentMark, backgroundColor: theme.colorAccentSoft },
    optionTitle: { fontSize: 16, fontWeight: '600', color: theme.colorTextHeading },
    fields: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', gap: 12, marginBottom: 8 },
    field: { flexGrow: 2, flexBasis: 160 },
    repsField: { flexGrow: 1, flexBasis: 100 },
    maxRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 6 },
    maxLift: { flex: 1, fontWeight: '600' },
    entryNote: {
      fontSize: 14,
      color: theme.colorWarnText,
      backgroundColor: theme.colorWarnBg,
      borderColor: theme.colorWarnBorder,
      borderWidth: 1,
      borderRadius: 6,
      padding: 8,
      marginBottom: 8,
    },
    undoRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 },
  });
}
