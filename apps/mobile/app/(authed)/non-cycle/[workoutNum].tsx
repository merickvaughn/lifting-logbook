import { formatNonCycleReference, formatWeight, localToday } from '@lifting-logbook/core';
import type { CreateLiftRecordRequest, EquipmentItem, LiftRecordResponse, NonCycleWorkoutResponse, WeightUnit } from '@lifting-logbook/types';
import { DEFAULT_WEIGHT_UNIT, NON_CYCLE_PROGRAM } from '@lifting-logbook/types/values';
import { liftListing, parseSetEntry, toCustomLiftName, type CustomLiftName } from '@lifting-logbook/view-models/logger';
import { nextNonCycleSetNum, nonCycleDateError, nonCycleSetLine } from '@lifting-logbook/view-models/nonCycle';
import { writeFailureMessage } from '@lifting-logbook/view-models/writeFailure';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Modal, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useApiClient } from '../../../api';
import { Button } from '../../../components/Button';
import { LiftPicker } from '../../../components/LiftPicker';
import { LoadState } from '../../../components/LoadState';
import { NonCycleSetItem, type ItemSend, type SetDraft } from '../../../components/NonCycleSetItem';
import { Screen } from '../../../components/Screen';
import { TextField } from '../../../components/TextField';
import { forgetIdempotencyKey, idempotencyKeyFor } from '../../../lib/idempotencyKeys';
import { openWeb } from '../../../lib/openWeb';
import { useLatestRequest } from '../../../lib/useLatestRequest';
import { useTheme, type Theme } from '../../../theme';
import { DEFAULT_PROGRAM } from '../../../workout';

/** What the screen reads before it can show the form. */
type Loaded = {
  /** The active program, whose training max the reference line shows. */
  program: string;
  unit: WeightUnit;
  /** The lifts to choose from: the program's catalog and the lifter's custom lifts. */
  catalog: string[];
  owned: EquipmentItem[] | undefined;
  /** Names for custom lift ids an imported set is stored under (#1290), deleted ones too (#1293). */
  customLifts: CustomLiftName[];
  /** The workout, or null on a new one, which its first set starts. */
  workout: NonCycleWorkoutResponse | null;
};

type Load = { status: 'loading' } | { status: 'error' } | { status: 'missing' } | ({ status: 'loaded' } & Loaded);

const UNPARSED = 'Enter a weight of 0 or more and whole reps above 0.';

const isStatus = (err: unknown, status: number) =>
  typeof err === 'object' && err !== null && (err as { status?: unknown }).status === status;

/**
 * A non-cycle workout on the phone (#3240): sets done outside any program, at the web's paths,
 * `/non-cycle/new` and `/non-cycle/N`. The first set saved starts the workout on the date chosen,
 * and the screen then shows it by its number, as the web moves its address. Each set is saved as
 * it's entered, numbered per lift, and can be edited or deleted; Delete workout removes them all.
 * Saving changes no training max. Finish workout's max question, Add to your macrocycle, + Group
 * and drop sets are on the web for now (#3239).
 */
export default function NonCycleWorkoutScreen() {
  const { theme, scheme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const client = useApiClient();
  const params = useLocalSearchParams<{ workoutNum: string }>();
  const opened = params.workoutNum === 'new' ? null : Number(params.workoutNum);
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const requests = useLatestRequest();
  const [date, setDate] = useState(() => localToday());
  const [lift, setLift] = useState('');
  const [weight, setWeight] = useState('');
  const [reps, setReps] = useState('');
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [reference, setReference] = useState('');
  const [drafts, setDrafts] = useState<Record<string, SetDraft>>({});
  const [sends, setSends] = useState<Record<string, ItemSend>>({});
  const [deleting, setDeleting] = useState(false);

  // The workout's number this screen opened at; a first set started here doesn't read it again.
  const [readFor] = useState(opened);
  const read = useCallback(() => {
    const id = requests.begin();
    setLoad({ status: 'loading' });
    (async (): Promise<Load> => {
      const settings = await client.fetchUserSettings();
      const program = settings.activeProgram ?? DEFAULT_PROGRAM;
      const [workout, catalog, owned, customLifts] = await Promise.all([
        readFor === null || !Number.isInteger(readFor) || readFor < 1 ? null : client.fetchNonCycleWorkout(readFor),
        client.fetchLiftCatalog(program),
        client.fetchEquipment().then((r) => r.equipment ?? undefined, () => undefined),
        // Only names sets stored under an id: without them those sets show the id, as on the web.
        client.fetchCustomLifts({ includeArchived: true }).then((all) => all.map(toCustomLiftName), () => []),
      ]);
      if (readFor !== null && workout === null) return { status: 'missing' };
      return { status: 'loaded', program, unit: settings.unit ?? DEFAULT_WEIGHT_UNIT, catalog, owned, customLifts, workout };
    })().then(
      (next) => {
        if (!requests.isLatest(id)) return;
        setLoad(next);
        if (next.status !== 'loaded' || next.workout === null) return;
        setDate(next.workout.date);
        // The last set's lift, by name, to log the next set of it.
        const last = next.workout.records.at(-1);
        if (last) setLift(liftListing(next.workout.records.map((r) => r.lift), next.customLifts)(last.lift));
      },
      () => requests.isLatest(id) && setLoad({ status: 'error' }),
    );
  }, [client, requests, readFor]);

  useEffect(() => {
    read();
    return requests.invalidate;
  }, [read, requests]);

  const program = load.status === 'loaded' ? load.program : null;
  const unit = load.status === 'loaded' ? load.unit : DEFAULT_WEIGHT_UNIT;
  // A failed read just leaves the reference line blank, as on the web.
  useEffect(() => {
    setReference('');
    if (program === null || lift === '') return;
    let cancelled = false;
    client.fetchNonCycleReference(program, lift).then(
      ({ reference: ref }) => {
        if (!cancelled && ref) setReference(formatNonCycleReference(ref, unit));
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [client, program, lift, unit]);

  if (load.status !== 'loaded') {
    return (
      <Screen testID="non-cycle-screen">
        <Stack.Screen options={{ title: opened === null ? 'New non-cycle workout' : `Non-cycle workout ${params.workoutNum}` }} />
        {load.status === 'missing' ? (
          <View style={styles.section}>
            <Text style={styles.body}>There’s no non-cycle workout {params.workoutNum}. It may have been deleted.</Text>
            <Button label="Start a new one" onPress={() => router.replace('/non-cycle/new')} />
          </View>
        ) : (
          <LoadState
            status={load.status}
            loadingLabel="Loading the workout"
            errorMessage="Couldn’t load this workout. Check your connection and try again."
            onRetry={read}
          />
        )}
      </Screen>
    );
  }

  const { workout, customLifts } = load;
  const records = workout?.records ?? [];
  const listing = liftListing(records.map((r) => r.lift), customLifts);
  const title = workout ? `Non-cycle workout ${workout.workoutNum}` : 'New non-cycle workout';
  const dateError = workout ? null : nonCycleDateError(date, localToday());
  const entry = parseSetEntry(weight, reps);
  const wholeReps = entry !== null && Number.isInteger(entry.reps);
  const canSave = !saving && lift !== '' && dateError === null && entry !== null && wholeReps;
  const webPath = workout ? `/non-cycle/${workout.workoutNum}` : '/non-cycle/new';

  const setWorkout = (next: NonCycleWorkoutResponse | null) =>
    setLoad((l) => (l.status === 'loaded' ? { ...l, workout: next } : l));

  async function saveSet() {
    if (!canSave || entry === null) {
      if (entry === null || !wholeReps) setError(UNPARSED);
      return;
    }
    setSaving(true);
    setError(null);
    setStatus('');
    const set = { lift, setNum: nextNonCycleSetNum(records, lift, listing), weight: entry.weight, reps: entry.reps };
    try {
      let record: LiftRecordResponse;
      let next: NonCycleWorkoutResponse;
      if (workout === null) {
        next = await client.createNonCycleWorkout({ date: date.trim(), ...set });
        const [first] = next.records;
        if (!first) throw new Error('The new workout came back with no sets.');
        record = first;
        // The screen now shows the workout by its number, as the web moves its address.
        router.setParams({ workoutNum: String(next.workoutNum) });
      } else {
        const body: CreateLiftRecordRequest = {
          program: NON_CYCLE_PROGRAM,
          macrocycleNum: 1,
          workoutNum: workout.workoutNum,
          date: workout.date,
          ...set,
        };
        // The same set sent again goes under the same key, so one whose answer was lost is stored once (#1662).
        const request = [NON_CYCLE_PROGRAM, workout.macrocycleId, body];
        const key = idempotencyKeyFor(request);
        try {
          record = await client.createLiftRecord(NON_CYCLE_PROGRAM, body, workout.macrocycleId, key);
        } catch (err) {
          if (isStatus(err, 422)) forgetIdempotencyKey(request);
          throw err;
        }
        forgetIdempotencyKey(request);
        next = { ...workout, records: [...workout.records, record] };
      }
      setWorkout(next);
      setReps('');
      setStatus(`Logged ${nonCycleSetLine(record, listing(record.lift), unit)}.`);
    } catch (err) {
      setError(writeFailureMessage(err, 'Couldn’t save the set. Check your connection and try again.'));
    } finally {
      setSaving(false);
    }
  }

  const sendOf = (id: string): ItemSend => sends[id] ?? { status: 'idle' };
  const setSend = (id: string, state: ItemSend) => setSends((s) => ({ ...s, [id]: state }));
  const closeDraft = (id: string) => setDrafts(({ [id]: _closed, ...rest }) => rest);

  async function saveEdit(record: LiftRecordResponse) {
    const draft = drafts[record.id];
    if (!workout || !draft) return;
    const parsed = parseSetEntry(draft.weight, draft.reps);
    if (parsed === null || !Number.isInteger(parsed.reps)) {
      setSend(record.id, { status: 'failed', message: UNPARSED });
      return;
    }
    setSend(record.id, { status: 'sending', op: 'save' });
    try {
      const updated = await client.updateLiftRecord(NON_CYCLE_PROGRAM, record.id, parsed, workout.macrocycleId);
      setWorkout({ ...workout, records: workout.records.map((r) => (r.id === updated.id ? updated : r)) });
      closeDraft(record.id);
      setSend(record.id, { status: 'idle' });
      setStatus(`Updated ${nonCycleSetLine(updated, listing(updated.lift), unit)}.`);
    } catch (err) {
      setSend(record.id, { status: 'failed', message: writeFailureMessage(err, 'Couldn’t save the change. Check your connection and try again.') });
    }
  }

  function confirmDeleteSet(record: LiftRecordResponse) {
    if (!workout) return;
    const label = `${listing(record.lift)} set ${record.setNum}`;
    const last = workout.records.length === 1;
    Alert.alert(
      `Delete ${label}?`,
      last ? 'It’s this workout’s only set, so the workout goes with it. This can’t be undone.' : 'This can’t be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => void deleteSet(workout, record, label) },
      ],
    );
  }

  async function deleteSet(current: NonCycleWorkoutResponse, record: LiftRecordResponse, label: string) {
    setSend(record.id, { status: 'sending', op: 'delete' });
    try {
      await client.deleteLiftRecord(NON_CYCLE_PROGRAM, record.id, current.macrocycleId);
      const left = current.records.filter((r) => r.id !== record.id);
      closeDraft(record.id);
      // A non-cycle workout is its sets: with the last one gone, the screen starts a new one.
      if (left.length === 0) {
        setWorkout(null);
        setDate(localToday());
        router.setParams({ workoutNum: 'new' });
        setStatus(`Deleted ${label}, and with it the workout.`);
      } else {
        setWorkout({ ...current, records: left });
        setStatus(`Deleted ${label}.`);
      }
    } catch (err) {
      setSend(record.id, { status: 'failed', message: writeFailureMessage(err, 'Couldn’t delete the set. Check your connection and try again.') });
    }
  }

  function confirmDeleteWorkout() {
    if (!workout) return;
    Alert.alert(`Delete non-cycle workout ${workout.workoutNum}?`, 'All its sets go with it. This can’t be undone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void deleteWorkout(workout) },
    ]);
  }

  async function deleteWorkout(current: NonCycleWorkoutResponse) {
    setDeleting(true);
    setError(null);
    try {
      await client.deleteNonCycleWorkout(current.workoutNum, current.macrocycleId);
      router.navigate('/history');
    } catch (err) {
      setDeleting(false);
      setError(writeFailureMessage(err, 'Couldn’t delete the workout. Check your connection and try again.'));
    }
  }

  const weightValue = Number(weight.replace(',', '.'));
  return (
    <Screen testID="non-cycle-screen" align="start">
      <Stack.Screen options={{ title }} />
      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
      <Text style={styles.body}>
        Training outside your program. These sets are kept in your history and count toward PRs. They don’t change a
        training max.
      </Text>
      {error !== null ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}

      <View style={styles.section}>
        <Text accessibilityRole="header" style={styles.subtitle}>
          Log a set
        </Text>
        {workout ? (
          <Text style={styles.body}>Date: {workout.date}. Fixed once the first set was saved.</Text>
        ) : (
          <TextField
            label="Date (year-month-day)"
            value={date}
            onChangeText={setDate}
            error={dateError}
            autoCorrect={false}
            autoCapitalize="none"
          />
        )}
        <Button
          label={lift === '' ? 'Choose a lift' : `Lift: ${listing(lift)}`}
          accessibilityLabel={lift === '' ? 'Choose a lift' : `Lift: ${listing(lift)}. Change the lift`}
          variant="secondary"
          onPress={() => setPicking(true)}
        />
        {reference !== '' ? (
          <Text accessibilityLiveRegion="polite" style={styles.muted}>
            {reference}
          </Text>
        ) : null}
        <View style={styles.fields}>
          <View style={styles.field}>
            <TextField label="Weight (lbs)" value={weight} onChangeText={setWeight} inputMode="decimal" keyboardType="decimal-pad" />
          </View>
          <View style={styles.field}>
            <TextField label="Reps" value={reps} onChangeText={setReps} inputMode="numeric" keyboardType="number-pad" />
          </View>
        </View>
        {unit !== 'lbs' && weight.trim() !== '' && Number.isFinite(weightValue) ? (
          <Text style={styles.muted}>≈ {formatWeight(weightValue, 'lbs', unit)}</Text>
        ) : null}
        <Button label={saving ? 'Saving…' : 'Save set'} disabled={!canSave} onPress={() => void saveSet()} />
        <Text accessibilityLiveRegion="polite" style={styles.success}>
          {status}
        </Text>
      </View>

      {records.length > 0 && workout ? (
        <View style={styles.section}>
          <Text accessibilityRole="header" style={styles.subtitle}>
            Sets on {workout.date}
          </Text>
          <Text style={styles.muted}>Each lift’s sets are numbered on their own, from 1.</Text>
          {records.map((record) => (
            <NonCycleSetItem
              key={record.id}
              record={record}
              name={listing(record.lift)}
              unit={unit}
              draft={drafts[record.id]}
              send={sendOf(record.id)}
              onEdit={() => setDrafts((d) => ({ ...d, [record.id]: { weight: String(record.weight), reps: String(record.reps) } }))}
              onChange={(draft) => {
                setDrafts((d) => ({ ...d, [record.id]: draft }));
                if (sendOf(record.id).status === 'failed') setSend(record.id, { status: 'idle' });
              }}
              onSave={() => void saveEdit(record)}
              onCancel={() => {
                closeDraft(record.id);
                setSend(record.id, { status: 'idle' });
              }}
              onDelete={() => confirmDeleteSet(record)}
            />
          ))}
          <Button
            label={deleting ? 'Deleting the workout…' : 'Delete workout'}
            variant="secondary"
            disabled={deleting}
            onPress={confirmDeleteWorkout}
          />
        </View>
      ) : null}

      <View style={styles.section}>
        <Text style={styles.muted}>
          Complexes, supersets, drop sets, Finish workout’s training-max question and Add to your macrocycle are on the
          web for now.
        </Text>
        <Button label="Open this workout on the web" variant="secondary" opensBrowser onPress={() => openWeb(webPath)} />
      </View>

      {picking ? (
        <Modal visible animationType="slide" onRequestClose={() => setPicking(false)}>
          <ScrollView
            style={{ backgroundColor: theme.colorBg }}
            contentContainerStyle={styles.sheet}
            keyboardShouldPersistTaps="handled"
            testID="non-cycle-lift-sheet"
          >
            <Text accessibilityRole="header" style={styles.subtitle}>
              Choose a lift
            </Text>
            <LiftPicker
              catalog={load.catalog}
              owned={load.owned}
              onPick={async (picked) => {
                setLift(picked);
                setError(null);
                setPicking(false);
              }}
              failureMessage={() => 'Couldn’t choose that lift. Try again.'}
            />
            <Button label="Cancel" variant="secondary" onPress={() => setPicking(false)} />
          </ScrollView>
        </Modal>
      ) : null}
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    title: { fontSize: 24, fontWeight: 'bold', color: theme.colorTextHeading },
    subtitle: { fontSize: 20, fontWeight: '600', color: theme.colorTextHeading },
    body: { fontSize: 16, color: theme.colorText },
    muted: { fontSize: 14, color: theme.colorTextMuted },
    error: { fontSize: 14, color: theme.colorErrorText, marginTop: 8 },
    success: { fontSize: 16, fontWeight: '600', color: theme.colorSuccessText },
    section: { gap: 12, marginTop: 24 },
    fields: { flexDirection: 'row', gap: 12 },
    field: { flex: 1 },
    sheet: { gap: 12, padding: 24 },
  });
}
