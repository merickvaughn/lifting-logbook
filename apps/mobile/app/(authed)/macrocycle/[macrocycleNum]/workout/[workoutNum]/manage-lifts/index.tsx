import { manageLiftRows, type ManageLiftRow } from '@lifting-logbook/view-models/manageLifts';
import { writeFailureMessage } from '@lifting-logbook/view-models/writeFailure';
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { useApiClient } from '../../../../../../../api';
import { Button } from '../../../../../../../components/Button';
import { LoadState } from '../../../../../../../components/LoadState';
import { Screen } from '../../../../../../../components/Screen';
import { macrocycleChanged } from '../../../../../../../lib/macrocycleChanged';
import { loadWorkoutLifts, WORKOUT_CHANGED_MESSAGE, type WorkoutLifts } from '../../../../../../../lib/manageLifts';
import { useLatestRequest } from '../../../../../../../lib/useLatestRequest';
import { useTheme, type Theme } from '../../../../../../../theme';

type Params = { macrocycleNum: string; workoutNum: string; added?: string; swapped?: string; saved?: string };

type Load =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'missing' }
  | { status: 'loaded'; data: WorkoutLifts };

/**
 * Manage Lifts on the phone (#3168), as on the web: the workout's lifts, each with Replace and
 * Remove, and Add Lift. Remove takes the lift out of this workout only. Replace and Add Lift open
 * the lift picker, which comes back here saying which lift it added or swapped in (#2555). Edit
 * opens the lift editor, which comes back saying whose settings it saved (#3523).
 */
export default function ManageLiftsScreen() {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const client = useApiClient();
  const router = useRouter();
  const { workoutNum: workoutParam, added, swapped, saved } = useLocalSearchParams<Params>();
  const workoutNum = Number(workoutParam);
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // What the last change did, said to a screen reader too.
  const [said, setSaid] = useState<string | null>(null);
  const requests = useLatestRequest();

  const read = useCallback(
    (quiet = false) => {
      const id = requests.begin();
      // A read again after a change keeps the list on screen.
      if (!quiet) setLoad({ status: 'loading' });
      loadWorkoutLifts(client, workoutNum).then(
        (data) => requests.isLatest(id) && setLoad(data === null ? { status: 'missing' } : { status: 'loaded', data }),
        () => requests.isLatest(id) && setLoad((l) => (quiet && l.status === 'loaded' ? l : { status: 'error' })),
      );
    },
    [client, requests, workoutNum],
  );

  // Read on opening, and again on coming back from the picker, which changed the workout.
  useFocusEffect(
    useCallback(() => {
      read(true);
      return requests.invalidate;
    }, [read, requests]),
  );

  // A pick's notice is shown once: it moves out of the params, so a later Remove or a picker
  // closed without a pick doesn't bring it back.
  useEffect(() => {
    if (!added && !swapped && !saved) return;
    setSaid(added ? `Added ${added}.` : swapped ? `Swapped in ${swapped}.` : `Saved ${saved}’s settings.`);
    router.setParams({ added: undefined, swapped: undefined, saved: undefined });
  }, [added, swapped, saved, router]);

  const remove = (data: WorkoutLifts, row: ManageLiftRow) => {
    const { program, workout } = data;
    setPending(row.key);
    setError(null);
    setSaid(null);
    client
      .upsertLiftOverride(
        program,
        workout.macrocycleNum,
        workout.workoutNum,
        { action: 'remove', lift: row.lift, ...(row.occurrence ? { occurrence: row.occurrence } : {}) },
        workout.macrocycleId,
      )
      .then(
        () => {
          setPending(null);
          setSaid(`Removed ${row.rowName}.`);
          read(true);
        },
        (err: unknown) => {
          setPending(null);
          if (macrocycleChanged(err)) {
            setError(WORKOUT_CHANGED_MESSAGE);
            read(true);
            return;
          }
          setError(writeFailureMessage(err, `Couldn’t remove ${row.rowName}. Check your connection and try again.`));
        },
      );
  };

  const pick = (data: WorkoutLifts, row?: ManageLiftRow) => {
    setSaid(null);
    setError(null);
    router.push({
      pathname: '/macrocycle/[macrocycleNum]/workout/[workoutNum]/manage-lifts/pick',
      params: {
        macrocycleNum: String(data.workout.macrocycleNum),
        workoutNum: String(data.workout.workoutNum),
        program: data.program,
        ...(data.workout.macrocycleId !== undefined && { macrocycleId: data.workout.macrocycleId }),
        ...(row === undefined
          ? { action: 'add' }
          : {
              action: 'replace',
              replacing: row.lift,
              replacingName: row.name,
              ...(row.occurrence ? { occurrence: String(row.occurrence) } : {}),
            }),
      },
    });
  };

  return (
    <Screen testID="manage-lifts-screen" align="start">
      <Stack.Screen options={{ title: 'Manage Lifts' }} />
      {load.status === 'loading' || load.status === 'error' ? (
        <LoadState
          status={load.status}
          loadingLabel="Loading the workout’s lifts"
          errorMessage="Couldn’t load this workout’s lifts. Check your connection and try again."
          onRetry={() => read()}
        />
      ) : load.status === 'missing' ? (
        <View style={styles.section}>
          <Text style={styles.body}>Your program has no workout {workoutParam}.</Text>
          <Button label="Back" variant="secondary" onPress={() => router.back()} />
        </View>
      ) : (
        <Loaded
          data={load.data}
          styles={styles}
          theme={theme}
          pending={pending}
          error={error}
          message={said}
          onRemove={(row) => remove(load.data, row)}
          onReplace={(row) => pick(load.data, row)}
          onAdd={() => pick(load.data)}
          onEdit={(row) => {
            setSaid(null);
            setError(null);
            router.push({
              pathname: '/macrocycle/[macrocycleNum]/workout/[workoutNum]/manage-lifts/edit/[lift]',
              params: {
                macrocycleNum: String(load.data.workout.macrocycleNum),
                workoutNum: String(load.data.workout.workoutNum),
                lift: row.lift,
              },
            });
          }}
        />
      )}
    </Screen>
  );
}

type LoadedProps = {
  data: WorkoutLifts;
  styles: ReturnType<typeof makeStyles>;
  theme: Theme;
  pending: string | null;
  error: string | null;
  message: string | null;
  onRemove: (row: ManageLiftRow) => void;
  onReplace: (row: ManageLiftRow) => void;
  onAdd: () => void;
  onEdit: (row: ManageLiftRow) => void;
};

function Loaded({ data, styles, theme, pending, error, message, onRemove, onReplace, onAdd, onEdit }: LoadedProps) {
  const { workout, complexes, customLifts } = data;
  const rows = manageLiftRows(workout.lifts, complexes, customLifts);
  return (
    <View style={styles.section}>
      <Text style={styles.muted}>
        Workout {workout.workoutNum} · Week {workout.week}
      </Text>
      {message === null ? null : (
        <Text accessibilityLiveRegion="polite" style={styles.said}>
          {message}
        </Text>
      )}
      {error === null ? null : (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      {rows.length === 0 ? (
        <Text style={styles.body}>No lifts planned for this workout.</Text>
      ) : (
        <>
          <Text style={styles.muted}>
            Remove takes a lift out of this workout only. To bring it back, add it again with Add Lift.
          </Text>
          <View accessibilityRole="list" accessibilityLabel="This workout’s lifts">
            {rows.map((row) => (
              <View key={row.key} style={styles.row} testID={`lift-row-${row.key}`}>
                <View style={styles.rowHead}>
                  <Text style={styles.name}>{row.name}</Text>
                  {/* No set logged yet: "planned" read as if its sets were planned (#3330). */}
                  {row.planned ? <Text style={styles.tag}>not started</Text> : null}
                </View>
                <View style={styles.actions}>
                  {row.editable ? (
                    <SmallButton
                      label="Edit"
                      accessibilityLabel={`Edit ${row.name}`}
                      disabled={pending !== null}
                      onPress={() => onEdit(row)}
                      theme={theme}
                    />
                  ) : null}
                  <SmallButton
                    label="Replace"
                    accessibilityLabel={`Replace ${row.rowName}`}
                    disabled={pending !== null}
                    onPress={() => onReplace(row)}
                    theme={theme}
                  />
                  <SmallButton
                    label={pending === row.key ? 'Removing' : 'Remove'}
                    accessibilityLabel={`Remove ${row.rowName} from this workout`}
                    danger
                    busy={pending === row.key}
                    disabled={pending !== null}
                    onPress={() => onRemove(row)}
                    theme={theme}
                  />
                </View>
              </View>
            ))}
          </View>
        </>
      )}
      <Button label="Add Lift" disabled={pending !== null} onPress={onAdd} />
    </View>
  );
}

type SmallButtonProps = {
  label: string;
  accessibilityLabel: string;
  onPress: () => void;
  disabled: boolean;
  theme: Theme;
  danger?: boolean;
  busy?: boolean;
};

/** One of a row's actions: an outlined button at least 48 dp tall, side by side with the others. */
function SmallButton({ label, accessibilityLabel, onPress, disabled, theme, danger, busy }: SmallButtonProps) {
  const color = disabled ? theme.colorTextMuted : danger ? theme.colorErrorText : theme.colorText;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled, busy: busy === true }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 48,
        minWidth: 48,
        flexGrow: 1,
        flexDirection: 'row',
        gap: 6,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 12,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: danger && !disabled ? theme.colorErrorText : theme.colorBorderStrong,
        backgroundColor: pressed ? theme.colorSurfaceAlt : 'transparent',
      })}
    >
      {busy ? <ActivityIndicator color={color} /> : null}
      <Text style={{ fontSize: 16, fontWeight: '600', color }}>
        {label}
      </Text>
    </Pressable>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    section: { gap: 16 },
    body: { fontSize: 16, color: theme.colorText },
    muted: { fontSize: 14, color: theme.colorTextMuted },
    said: { fontSize: 14, color: theme.colorText, fontWeight: '600' },
    error: { fontSize: 14, color: theme.colorErrorText },
    row: { gap: 8, paddingVertical: 12, borderBottomWidth: 1, borderColor: theme.colorBorder },
    rowHead: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
    name: { fontSize: 16, fontWeight: '600', color: theme.colorText },
    tag: {
      fontSize: 12,
      color: theme.colorTextMuted,
      borderWidth: 1,
      borderColor: theme.colorBorder,
      borderRadius: 4,
      paddingHorizontal: 6,
      paddingVertical: 2,
    },
    actions: { flexDirection: 'row', gap: 8 },
  });
}
