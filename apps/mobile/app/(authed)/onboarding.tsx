import { PICKER_LIFT_NAMES } from '@lifting-logbook/core';
import {
  FIRST_TIER,
  METHOD_OPTIONS,
  canAdvanceFromLifts,
  computeMaxes,
  confirmHint,
  confirmRowValue,
  getSeedLiftsByProgramId,
  isDumbbell,
  isWeightOnly,
  liftsStepHint,
  maxesToSave,
  type DiscoveryMethod,
  type LiftRow,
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
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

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
  // A new key gives the picker a fresh search after each pick, since a picker leaves once it picks.
  const [pickerKey, setPickerKey] = useState(0);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);

  const program = settings.status === 'loaded' ? (settings.settings.activeProgram ?? DEFAULT_PROGRAM) : null;

  // With a macrocycle under way the lifter goes to Today; with training maxes but none, to Programs
  // to start the next from them. A failed read shows Retry, never the flow, which would write new
  // maxes over the stored ones (#1550).
  const check = useCallback(() => {
    if (program === null) return;
    const id = requests.begin();
    setGate({ status: 'loading' });
    Promise.all([client.fetchMacrocycleDashboard(program), client.fetchTrainingMaxes(program)]).then(
      ([dashboard, maxes]) => {
        if (!requests.isLatest(id)) return;
        if (dashboard) return router.replace('/');
        if (maxes.length > 0) return router.replace('/programs');
        // The lift picker falls back to every catalog lift when the lifter's own can't be read, as
        // on the web, so a failed read doesn't stop the flow.
        loadLiftCatalog(client, program).then(
          (catalog) => requests.isLatest(id) && setGate({ status: 'ready', catalog }),
          () => requests.isLatest(id) && setGate({ status: 'ready', catalog: { catalog: [...PICKER_LIFT_NAMES], owned: undefined } }),
        );
      },
      () => requests.isLatest(id) && setGate({ status: 'error' }),
    );
  }, [client, program, requests]);

  useEffect(() => {
    check();
    return requests.invalidate;
  }, [check, requests]);

  const programs = useMemo(() => browsePrograms({ experience, goal, showUnavailable: false }), [experience, goal]);
  const computed = useMemo(() => computeMaxes(lifts, method), [lifts, method]);
  const weightOnly = isWeightOnly(method);

  function next() {
    // Seeds the program's lifts on first arrival only, keeping what the lifter typed if they come
    // back and pick again, as on the web.
    if (step === 1 && programId && lifts.length === 0) setLifts(getSeedLiftsByProgramId(programId));
    setStep((s) => Math.min(s + 1, STEPS.length - 1));
  }

  function back() {
    setStartError(null);
    setStep((s) => Math.max(s - 1, 0));
  }

  function updateLift(index: number, field: 'weight' | 'reps', value: string) {
    setLifts((rows) => rows.map((row, i) => (i === index ? { ...row, [field]: value } : row)));
  }

  async function start() {
    if (!programId) return;
    setStarting(true);
    setStartError(null);
    try {
      await client.switchProgram(programId);
    } catch {
      setStarting(false);
      setStartError('Failed to start your program. Please try again.');
      return;
    }
    // As on the web, the macrocycle exists once the switch is through, so a failed save of the
    // maxes doesn't hold the lifter here: they can set them later under Settings → Training Maxes.
    const maxes = maxesToSave(computed);
    if (maxes.length > 0) {
      await client
        .updateTrainingMaxes(programId, { maxes: maxes.map((m) => ({ lift: m.lift, weight: m.trainingMax, unit: 'lbs' })) })
        .catch(() => undefined);
    }
    router.replace('/');
  }

  if (settings.status !== 'loaded' || gate.status !== 'ready') {
    const failed = settings.status === 'error' || gate.status === 'error';
    return (
      <Screen testID="onboarding-screen">
        <LoadState
          status={failed ? 'error' : 'loading'}
          loadingLabel="Loading"
          errorMessage="Couldn’t check whether you’ve started a program. Check your connection and try again."
          onRetry={settings.status === 'error' ? settings.reload : check}
        />
      </Screen>
    );
  }

  return (
    <Screen testID="onboarding-screen" align="start">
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
                <Chip key={value} role="radio" label={label} on={goal === value} onPress={() => setGoal(value)} />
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
            {lifts.map((row, index) => {
              const unit = isDumbbell(row.lift) ? 'lb, one dumbbell' : 'lb';
              return (
                <Card key={row.lift} testID={`lift-row-${row.lift}`}>
                  {/* Each field's label names the lift, so a screen reader hears which lift it is. */}
                  <View style={styles.fields}>
                    <View style={styles.field}>
                      <TextField
                        label={`${row.lift} weight (${unit})`}
                        value={row.weight}
                        onChangeText={(v) => updateLift(index, 'weight', v)}
                        keyboardType="decimal-pad"
                      />
                    </View>
                    {!weightOnly ? (
                      <View style={styles.repsField}>
                        <TextField
                          label={`${row.lift} reps`}
                          value={row.reps}
                          onChangeText={(v) => updateLift(index, 'reps', v)}
                          keyboardType="number-pad"
                        />
                      </View>
                    ) : null}
                  </View>
                  <Button
                    label={`Remove ${row.lift}`}
                    variant="secondary"
                    onPress={() => setLifts((rows) => rows.filter((_, i) => i !== index))}
                  />
                </Card>
              );
            })}
            <Text accessibilityRole="header" style={styles.subheading}>
              Add a lift
            </Text>
            <LiftPicker
              key={pickerKey}
              catalog={gate.catalog.catalog.filter((lift) => !lifts.some((row) => row.lift === lift))}
              owned={gate.catalog.owned}
              onPick={async (lift) => {
                setLifts((rows) => (rows.some((row) => row.lift === lift) ? rows : [...rows, { lift, weight: '', reps: '' }]));
                setPickerKey((k) => k + 1);
              }}
              failureMessage={() => 'Couldn’t add that lift. Try again.'}
            />
            {!weightOnly ? (
              <Text style={styles.muted}>
                We use the Brzycki formula: 1RM = weight × 36 ÷ (37 − reps). Stay under 10 reps for accuracy.
              </Text>
            ) : null}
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
            <Button label={starting ? 'Starting…' : 'Start My Program'} onPress={start} disabled={starting} />
            {startError ? (
              <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={styles.error}>
                {startError}
              </Text>
            ) : null}
            <Button label="Back" variant="secondary" onPress={back} disabled={starting} />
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
  });
}
