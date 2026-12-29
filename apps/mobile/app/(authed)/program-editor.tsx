import { LIFT_CATALOG, complexIdOf, localToday, lookupLift, programWorkoutKeys, withLengthWeeks } from '@lifting-logbook/core';
import type {
  BarbellComplexResponse,
  CustomLiftResponse,
  CustomProgramResponse,
  CustomProgramSpecResponseRow,
  WarmUpBasis,
} from '@lifting-logbook/types';
import {
  CUSTOM_PROGRAM_LENGTH_MAX,
  CUSTOM_PROGRAM_LENGTH_MIN,
  DEFAULT_WEIGHT_INCREMENT,
  LOAD_PCT_MAX,
  LOAD_PCT_MIN,
} from '@lifting-logbook/types/values';
import {
  CUSTOM_PROGRAM_WEEKS,
  MAX_DAYS,
  MAX_INSTANCES_PER_DAY,
  WEEKS,
  WEEK_LABELS,
  backOffProblem,
  catalogProgramFor,
  daysFromSpecs,
  defaultWeeks,
  editorSave,
  percentOf,
  templateSeedSpecs,
  templateWeeks,
  uid,
  type EditableWeek,
  type WeekParams,
  type WorkoutDayModel,
} from '@lifting-logbook/view-models/programEditor';
import { switchProgramError } from '@lifting-logbook/view-models/programBrowse';
import { writeFailureMessage } from '@lifting-logbook/view-models/writeFailure';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, Switch, Text, View } from 'react-native';

import { useApiClient } from '../../api';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { LiftPicker } from '../../components/LiftPicker';
import { ErrorRetry } from '../../components/LoadState';
import { Screen } from '../../components/Screen';
import { SegmentedControl } from '../../components/SegmentedControl';
import { TextField } from '../../components/TextField';
import { useOpenWeb } from '../../open-web';
import { programsChanged } from '../../lib/programsChanged';
import { useUserSettings } from '../../lib/useUserSettings';
import { useTheme, type Theme } from '../../theme';

type Mode = 'new' | 'clone' | 'edit';
type Params = { mode?: string; id?: string; template?: string };

const CATALOG_NAMES: readonly string[] = LIFT_CATALOG.map((l) => l.name as string);
const WEEK_OPTIONS = WEEKS.map((w) => ({ value: String(w) as `${EditableWeek}`, label: WEEK_LABELS[w] }));

/** How many workouts a macrocycle of the program has, as the API numbers them (as on web). */
const workoutCount = (p: CustomProgramResponse): number =>
  programWorkoutKeys(p.id, withLengthWeeks(p.specs, p.lengthWeeks)).length;

/** What the editor starts from, read once the screen opens. */
type Seed = {
  existing: CustomProgramResponse | null;
  name: string;
  description: string;
  lengthText: string;
  days: WorkoutDayModel[];
  warmUpBasis: WarmUpBasis;
};

function seedOf(mode: Mode, existing: CustomProgramResponse | null, template: string | undefined): Seed {
  const specs: readonly CustomProgramSpecResponseRow[] =
    existing?.specs && existing.specs.length > 0
      ? existing.specs
      : mode === 'clone' && template
        ? templateSeedSpecs(template)
        : [];
  const days = daysFromSpecs([...specs]);
  return {
    existing,
    name:
      mode === 'edit'
        ? (existing?.name ?? '')
        : mode === 'clone'
          ? `${catalogProgramFor(template ?? '')?.name ?? ''} (copy)`.trim()
          : '',
    description: mode === 'edit' ? (existing?.description ?? '') : '',
    lengthText: existing?.lengthWeeks != null ? String(existing.lengthWeeks) : '',
    // A new program starts with one empty day, so there is somewhere to add the first lift.
    days: days.length > 0 ? days : [{ id: uid(), instances: [] }],
    warmUpBasis: specs[0]?.warmUpBasis ?? 'top_set',
  };
}

type Load = { status: 'loading' } | { status: 'error' } | { status: 'loaded' };

/**
 * The custom program editor on the phone (#3251), as the web's Programs → My Programs editor, with
 * the same day model, checks and words (`@lifting-logbook/view-models/programEditor`). One week is
 * shown at a time, chosen at the top, since a phone can't fit the web's table of three weeks.
 *
 * A row's warm-ups, group and its timing, activation movement, last-set plan and starting
 * modifications aren't edited here yet: they are carried through a save unchanged, and a note
 * says where to change them.
 */
export default function ProgramEditorScreen() {
  const { theme, scheme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const client = useApiClient();
  const settings = useUserSettings();
  const openWeb = useOpenWeb();
  const params = useLocalSearchParams<Params>();
  const mode: Mode = params.mode === 'edit' || params.mode === 'clone' ? params.mode : 'new';
  const template = mode === 'clone' ? params.template : undefined;

  const [load, setLoad] = useState<Load>(mode === 'edit' ? { status: 'loading' } : { status: 'loaded' });
  const [attempt, setAttempt] = useState(0);
  const [existing, setExisting] = useState<CustomProgramResponse | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [lengthText, setLengthText] = useState('');
  const [days, setDays] = useState<WorkoutDayModel[]>([]);
  const [warmUpBasis, setWarmUpBasis] = useState<WarmUpBasis>('top_set');
  const [week, setWeek] = useState<EditableWeek>(1);
  // The day a lift is being picked for, if any: the picker shows in place of the days.
  const [picking, setPicking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [customLifts, setCustomLifts] = useState<readonly CustomLiftResponse[]>([]);
  const [complexes, setComplexes] = useState<readonly BarbellComplexResponse[] | null>([]);

  function apply(seed: Seed) {
    setExisting(seed.existing);
    setName(seed.name);
    setDescription(seed.description);
    setLengthText(seed.lengthText);
    setDays(seed.days);
    setWarmUpBasis(seed.warmUpBasis);
  }

  // The program to edit, or the seed of a new one or a copy.
  useEffect(() => {
    if (mode !== 'edit') {
      apply(seedOf(mode, null, template));
      return;
    }
    let current = true;
    setLoad({ status: 'loading' });
    client.fetchCustomProgram(params.id ?? '').then(
      (program) => {
        if (!current) return;
        apply(seedOf('edit', program, undefined));
        setLoad({ status: 'loaded' });
      },
      () => {
        if (current) setLoad({ status: 'error' });
      },
    );
    return () => {
      current = false;
    };
    // `client` is stable; a new id or attempt reads again.
  }, [mode, params.id, template, attempt]);

  // Names for the rows: a custom lift's id shows its name, a complex its name. A failed read only
  // leaves the stored names showing.
  useEffect(() => {
    let current = true;
    client.fetchCustomLifts({ includeArchived: true }).then(
      (lifts) => current && setCustomLifts(lifts),
      () => {},
    );
    client.fetchBarbellComplexes().then(
      (found) => current && setComplexes(found),
      () => current && setComplexes(null),
    );
    return () => {
      current = false;
    };
  }, [client]);

  const liftLabel = (lift: string): string => {
    const complexId = complexIdOf(lift);
    if (complexId !== undefined) {
      if (complexes === null) return 'Complex (couldn’t load)';
      return complexes.find((c) => c.id === complexId)?.name ?? 'Deleted complex';
    }
    const { builtIn, custom } = lookupLift(lift, customLifts);
    return custom?.name ?? builtIn?.name ?? lift;
  };

  const increment = settings.settings?.defaultWeightIncrement ?? DEFAULT_WEIGHT_INCREMENT;
  const title = mode === 'edit' ? 'Edit program' : mode === 'clone' ? 'Copy program' : 'New program';

  function editDay(dayId: string, change: (day: WorkoutDayModel) => WorkoutDayModel) {
    setDays((prev) => prev.map((d) => (d.id === dayId ? change(d) : d)));
  }

  function setWeekField<K extends keyof WeekParams>(dayId: string, instId: string, field: K, value: WeekParams[K]) {
    editDay(dayId, (d) => ({
      ...d,
      instances: d.instances.map((inst) =>
        inst.id === instId ? { ...inst, weeks: { ...inst.weeks, [week]: { ...inst.weeks[week], [field]: value } } } : inst,
      ),
    }));
  }

  async function save(andSwitch: boolean) {
    const result = editorSave({ name, lengthText, days, warmUpBasis, liftLabel });
    if ('error' in result) {
      setError(result.error);
      return;
    }
    setError(null);
    setBusy(true);
    const description_ = description.trim();
    let saved: CustomProgramResponse;
    try {
      saved = existing
        ? await client.updateCustomProgram(existing.id, {
            name: name.trim(),
            ...(description_ !== '' && { description: description_ }),
            // Null clears a stored length.
            lengthWeeks: result.length,
            specs: result.specs,
          })
        : await client.createCustomProgram({
            name: name.trim(),
            ...(description_ !== '' && { description: description_ }),
            ...(template !== undefined && { baseTemplate: template }),
            ...(result.length !== null && { lengthWeeks: result.length }),
            specs: result.specs,
          });
    } catch (e) {
      setError(writeFailureMessage(e, 'Couldn’t save the program. Check your connection and try again.'));
      setBusy(false);
      return;
    }
    // A change in the workout count moves the current macrocycle's end, so its days are re-dated,
    // as on web (#1552). The save stands if the re-date fails.
    if (existing && workoutCount(saved) !== workoutCount(existing)) {
      try {
        await client.redateCurrentMacrocycle(saved.id, localToday());
      } catch {
        // The save stands; the dates are put right by the next schedule save.
      }
    }
    // From here on the program exists, so a second save updates it rather than making another.
    setExisting(saved);
    programsChanged();
    if (!andSwitch) {
      setBusy(false);
      router.back();
      return;
    }
    try {
      await client.switchProgram(saved.id);
    } catch (e) {
      setError(`${saved.name} is saved. ${switchProgramError(e)}`);
      setBusy(false);
      return;
    }
    programsChanged();
    setBusy(false);
    router.navigate('/workout');
  }

  if (load.status === 'loading') {
    return (
      <Screen testID="program-editor" align="start">
        <Stack.Screen options={{ title }} />
        <ActivityIndicator color={theme.colorAccent} accessibilityLabel="Loading the program" />
      </Screen>
    );
  }
  if (load.status === 'error') {
    return (
      <Screen testID="program-editor" align="start">
        <Stack.Screen options={{ title }} />
        <ErrorRetry
          message="Couldn’t load the program. Check your connection and try again."
          onRetry={() => setAttempt((n) => n + 1)}
        />
      </Screen>
    );
  }

  const pickingDay = days.findIndex((d) => d.id === picking);
  if (picking !== null && pickingDay >= 0) {
    return (
      <Screen testID="program-editor" align="start">
        <Stack.Screen options={{ title }} />
        <View style={styles.page}>
          <Text accessibilityRole="header" style={styles.heading}>
            Add a lift to Day {pickingDay + 1}
          </Text>
          <Button label="Cancel" variant="secondary" onPress={() => setPicking(null)} />
          <LiftPicker
            catalog={CATALOG_NAMES}
            onPick={async (lift) => {
              editDay(picking, (d) =>
                d.instances.length >= MAX_INSTANCES_PER_DAY
                  ? d
                  : { ...d, instances: [...d.instances, { id: uid(), lift, weeks: defaultWeeks(increment), modifications: [] }] },
              );
              setPicking(null);
            }}
            failureMessage={() => 'Couldn’t add the lift.'}
          />
        </View>
      </Screen>
    );
  }

  const copyWeeks = template !== undefined ? templateWeeks(template) : 0;

  return (
    <Screen testID="program-editor" align="start">
      <Stack.Screen options={{ title }} />
      <View style={styles.page}>
        {mode === 'clone' && copyWeeks > CUSTOM_PROGRAM_WEEKS ? (
          <Text style={styles.text}>
            This program plans {copyWeeks} weeks, but a copy holds {CUSTOM_PROGRAM_WEEKS}. The copy starts with weeks 1 to{' '}
            {CUSTOM_PROGRAM_WEEKS}, and the later weeks, such as a deload, are left out.
          </Text>
        ) : null}
        <TextField label="Program name" value={name} onChangeText={setName} placeholder="e.g. My Custom 5/3/1" />
        <TextField
          label="Description (optional)"
          value={description}
          onChangeText={setDescription}
          multiline
          placeholder="Describe your program…"
        />
        <TextField
          label="Macrocycle length in weeks (optional)"
          value={lengthText}
          onChangeText={setLengthText}
          keyboardType="number-pad"
        />
        <Text style={styles.muted}>
          The {WEEKS.length} weeks below repeat until the macrocycle ends. Leave blank to run them once. From{' '}
          {CUSTOM_PROGRAM_LENGTH_MIN} to {CUSTOM_PROGRAM_LENGTH_MAX} weeks.
        </Text>
        <View style={styles.note}>
          <Text style={styles.text}>
            Here you set each lift’s sets, reps and load. Warm-ups, supersets and circuits, activation movements,
            last-set plans and starting modifications are kept as they are: change them in the web editor.
          </Text>
          <Button label="Open the web editor" variant="secondary" opensBrowser onPress={() => openWeb('/programs')} />
        </View>

        <Text accessibilityRole="header" style={styles.heading}>
          Workout days
        </Text>
        <Text style={styles.muted}>
          Group lifts into workout days. Add a lift to more than one day to train it more than once a week.
        </Text>
        <SegmentedControl
          label="Week shown"
          options={WEEK_OPTIONS}
          value={String(week) as `${EditableWeek}`}
          onChange={(v) => setWeek(Number(v) as EditableWeek)}
        />

        {days.map((day, dayIdx) => {
          const n = dayIdx + 1;
          return (
            <Card key={day.id} testID={`day-${n}`}>
              <View style={styles.cardHeader}>
                <Text accessibilityRole="header" style={styles.dayName}>
                  Day {n}
                </Text>
                <Button
                  label="Remove day"
                  accessibilityLabel={`Remove Day ${n}`}
                  variant="secondary"
                  onPress={() => setDays((prev) => prev.filter((d) => d.id !== day.id))}
                />
              </View>
              {day.instances.length === 0 ? <Text style={styles.muted}>No lifts yet.</Text> : null}
              {day.instances.map((inst, i) => {
                const p = inst.weeks[week];
                const label = liftLabel(inst.lift);
                const backOff = backOffProblem(p);
                return (
                  <View key={inst.id} testID={`day-${n}-lift-${i + 1}`} style={styles.lift}>
                    <View style={styles.cardHeader}>
                      <Text accessibilityRole="header" style={styles.liftName}>
                        {i + 1}. {label}
                      </Text>
                      <Button
                        label="Remove"
                        accessibilityLabel={`Remove ${label} from Day ${n}`}
                        variant="secondary"
                        onPress={() =>
                          editDay(day.id, (d) => ({ ...d, instances: d.instances.filter((x) => x.id !== inst.id) }))
                        }
                      />
                    </View>
                    <Text style={styles.muted}>{WEEK_LABELS[week]}</Text>
                    {/* Keyed by the week, so each box shows the week now chosen. */}
                    <View key={week} style={styles.fields}>
                      <NumberBox
                        label="Sets"
                        value={p.sets}
                        parse={(n) => (Number.isInteger(n) ? Math.min(Math.max(n, 1), 20) : null)}
                        onCommit={(v) => setWeekField(day.id, inst.id, 'sets', v)}
                      />
                      <NumberBox
                        label="Reps"
                        value={p.reps}
                        parse={(n) => (Number.isInteger(n) ? Math.min(Math.max(n, 1), 20) : null)}
                        onCommit={(v) => setWeekField(day.id, inst.id, 'reps', v)}
                      />
                      <NumberBox
                        label="Increment"
                        value={p.increment}
                        decimal
                        parse={(n) => Math.max(n, 0)}
                        onCommit={(v) => setWeekField(day.id, inst.id, 'increment', v)}
                      />
                      <PercentBox
                        label="Load %"
                        placeholder="100"
                        value={p.loadPct ?? null}
                        parse={(n) => Math.min(Math.max(n / 100, LOAD_PCT_MIN), LOAD_PCT_MAX)}
                        onCommit={(v) => setWeekField(day.id, inst.id, 'loadPct', v)}
                      />
                      <PercentBox
                        label="Back-off %"
                        value={p.wtDecrementPct}
                        required
                        error={backOff}
                        parse={(n) => Math.min(Math.max(n / 100, 0), 1)}
                        onCommit={(v) => v !== null && setWeekField(day.id, inst.id, 'wtDecrementPct', v)}
                      />
                    </View>
                    <Toggle
                      label="AMRAP: as many reps as possible on the last set"
                      value={p.amrap}
                      onChange={(v) => setWeekField(day.id, inst.id, 'amrap', v)}
                    />
                    <Toggle
                      label="Holds max: this week’s sets don’t change the training max"
                      value={p.holdsMax === true}
                      onChange={(v) => setWeekField(day.id, inst.id, 'holdsMax', v)}
                    />
                  </View>
                );
              })}
              <Button
                label="Add lift"
                accessibilityLabel={`Add a lift to Day ${n}`}
                disabled={day.instances.length >= MAX_INSTANCES_PER_DAY}
                onPress={() => setPicking(day.id)}
              />
            </Card>
          );
        })}
        <Button
          label="Add day"
          variant="secondary"
          disabled={days.length >= MAX_DAYS}
          onPress={() => setDays((prev) => (prev.length >= MAX_DAYS ? prev : [...prev, { id: uid(), instances: [] }]))}
        />

        {error !== null ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        ) : null}
        <Button label={busy ? 'Saving…' : 'Save program'} disabled={busy} onPress={() => void save(false)} />
        <Button
          label="Save and switch to it"
          variant="secondary"
          disabled={busy}
          onPress={() => void save(true)}
        />
        <Button label="Cancel" variant="secondary" disabled={busy} onPress={() => router.back()} />
      </View>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}

/**
 * A number box that keeps the text as typed and commits only a number `parse` accepts, so a
 * cleared or partial entry is still being typed rather than a 0; leaving it shows the stored value.
 */
function NumberBox({
  label,
  value,
  parse,
  onCommit,
  decimal = false,
}: {
  label: string;
  value: number;
  parse: (n: number) => number | null;
  onCommit: (value: number) => void;
  decimal?: boolean;
}) {
  const [draft, setDraft] = useState(String(value));
  return (
    <View style={{ minWidth: 96, flexGrow: 1 }}>
      <TextField
        label={label}
        value={draft}
        keyboardType={decimal ? 'decimal-pad' : 'number-pad'}
        onChangeText={(raw) => {
          setDraft(raw);
          const n = Number(raw);
          if (raw.trim() === '' || !Number.isFinite(n)) return;
          const parsed = parse(n);
          if (parsed !== null) onCommit(parsed);
        }}
        onBlur={() => setDraft(String(value))}
      />
    </View>
  );
}

/**
 * A share edited as a percent and stored as a fraction (load %, back-off %), as on web. Blank
 * commits null unless the share is `required`, when it commits nothing.
 */
function PercentBox({
  label,
  value,
  parse,
  onCommit,
  placeholder,
  required = false,
  error,
}: {
  label: string;
  value: number | null;
  parse: (n: number) => number;
  onCommit: (value: number | null) => void;
  placeholder?: string;
  required?: boolean;
  error?: string | null;
}) {
  const [draft, setDraft] = useState(percentOf(value));
  return (
    <View style={{ minWidth: 96, flexGrow: 1 }}>
      <TextField
        label={label}
        value={draft}
        keyboardType="decimal-pad"
        {...(placeholder !== undefined && { placeholder })}
        error={error ?? null}
        onChangeText={(raw) => {
          setDraft(raw);
          if (raw.trim() === '') {
            if (!required) onCommit(null);
            return;
          }
          const n = Number(raw);
          if (Number.isFinite(n)) onCommit(parse(n));
        }}
        onBlur={() => setDraft(percentOf(value))}
      />
    </View>
  );
}

/** A labelled on/off switch, at least 48 dp tall. */
function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (value: boolean) => void }) {
  const { theme } = useTheme();
  return (
    <View style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <Text style={{ flex: 1, fontSize: 16, color: theme.colorText }}>{label}</Text>
      <Switch accessibilityLabel={label} value={value} onValueChange={onChange} />
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    page: { gap: 16 },
    text: { fontSize: 16, color: theme.colorText },
    muted: { fontSize: 14, color: theme.colorTextMuted },
    error: { fontSize: 14, color: theme.colorErrorText },
    heading: { fontSize: 18, fontWeight: 'bold', color: theme.colorTextHeading },
    note: { gap: 8, padding: 12, borderRadius: 8, backgroundColor: theme.colorSurfaceAlt },
    cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
    dayName: { flex: 1, fontSize: 18, fontWeight: '600', color: theme.colorTextHeading },
    lift: { gap: 8, paddingTop: 12, borderTopWidth: 1, borderColor: theme.colorBorder },
    liftName: { flex: 1, fontSize: 16, fontWeight: '600', color: theme.colorTextHeading },
    fields: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  });
}
