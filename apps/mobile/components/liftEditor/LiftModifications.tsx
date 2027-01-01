import { ApiClientError } from '@lifting-logbook/api-client';
import type { LiftModificationMaxMode, LiftModificationResponse } from '@lifting-logbook/types';
import { MODIFICATION_MAX_MODES, modificationSave } from '@lifting-logbook/view-models';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';

import { useApiClient } from '../../api';
import { useSingleFlight } from '../../lib/useSingleFlight';
import { useTheme, type Theme } from '../../theme';
import { Button } from '../Button';
import { ChoiceSheet } from '../ChoiceSheet';
import { SectionHeading } from '../DataRow';
import { TextField } from '../TextField';

type Loaded = { modifications: LiftModificationResponse[]; maxes: Record<string, number> };

/**
 * A lift's modifications, the web's `LiftModificationsEditor` on the phone (#3523): each one's
 * name, description, which max it plans from and moves, whether it takes an amount and its
 * default, and, for one with its own max, that max in this program (#1153), saved row by row.
 * Adding one stays in the logger, where a variation comes up; removing one is out of scope, as on
 * the web.
 */
export function LiftModifications({ program, lift, liftName }: { program: string; lift: string; liftName: string }) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const client = useApiClient();
  // `null` while loading; 'failed' when either read failed, since a blank max field could
  // otherwise read as "no max yet" and invite overwriting one.
  const [loaded, setLoaded] = useState<Loaded | 'failed' | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoaded(null);
    Promise.all([client.fetchLiftModifications(lift), client.fetchModificationMaxes(program)]).then(
      ([modifications, maxes]) => {
        if (!cancelled) setLoaded({ modifications, maxes: Object.fromEntries(maxes.map((m) => [m.modificationId, m.weight])) });
      },
      (err: unknown) => {
        console.warn('[lift editor] modifications read failed', err);
        if (!cancelled) setLoaded('failed');
      },
    );
    return () => {
      cancelled = true;
    };
  }, [client, program, lift, attempt]);

  return (
    <View style={styles.section}>
      <SectionHeading title="Modifications" />
      {loaded === null ? <Text style={styles.hint}>Loading modifications…</Text> : null}
      {loaded === 'failed' ? (
        <>
          <Text accessibilityRole="alert" style={styles.error}>
            Modifications didn’t load.
          </Text>
          <Button label="Try again" variant="secondary" onPress={() => setAttempt((a) => a + 1)} />
        </>
      ) : null}
      {loaded !== null && loaded !== 'failed' && loaded.modifications.length === 0 ? (
        <Text style={styles.hint}>No modifications yet. Add one from the workout logger.</Text>
      ) : null}
      {loaded !== null && loaded !== 'failed'
        ? loaded.modifications.map((m) => (
            <ModificationRow key={m.id} program={program} liftName={liftName} initial={m} initialMax={loaded.maxes[m.id]} styles={styles} theme={theme} />
          ))
        : null}
    </View>
  );
}

type Styles = ReturnType<typeof makeStyles>;

function ModificationRow({
  program,
  liftName,
  initial,
  initialMax,
  styles,
  theme,
}: {
  program: string;
  /** The lift by name, never a custom lift's id. */
  liftName: string;
  initial: LiftModificationResponse;
  initialMax: number | undefined;
  styles: Styles;
  theme: Theme;
}) {
  const client = useApiClient();
  const [saved, setSaved] = useState(initial);
  const [savedMax, setSavedMax] = useState(initialMax);
  const [name, setName] = useState(initial.name);
  const [description, setDescription] = useState(initial.description);
  const [maxMode, setMaxMode] = useState(initial.maxMode);
  const [takesAmount, setTakesAmount] = useState(initial.takesAmount);
  const [defaultInput, setDefaultInput] = useState(initial.defaultAmount === null ? '' : String(initial.defaultAmount));
  const [maxInput, setMaxInput] = useState(initialMax === undefined ? '' : String(initialMax));
  const { busy: saving, run } = useSingleFlight();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const editedSinceSave = useRef(false);

  // Any edit means what's showing is no longer what was saved.
  const edit =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      editedSinceSave.current = true;
      setDone(false);
      set(value);
    };

  async function save() {
    // The fields stay editable while saving; a second press, even a quick double tap, does nothing
    // until the first save ends (#3306).
    if (saving) return;
    const result = modificationSave(saved, {
      name,
      description,
      maxMode,
      takesAmount,
      defaultAmount: defaultInput,
      max: maxInput,
    });
    if ('error' in result) {
      setError(result.error);
      return;
    }
    const { changes, weight } = result;
    await run(async () => {
      setError(null);
      setDone(false);
      editedSinceSave.current = false;
      // The mode goes first: the API takes a max only for a modification that has its own.
      let op = 'update';
      try {
        if (Object.keys(changes).length > 0) {
          const res = await client.updateLiftModification(saved.id, changes);
          if (!res.ok) {
            setError(res.conflictMessage);
            return;
          }
          setSaved(res.data);
        }
        if (weight !== undefined && weight !== savedMax) {
          op = 'max';
          setSavedMax((await client.putModificationMax(program, saved.id, { weight })).weight);
        } else if (weight === undefined && changes.maxMode === 'own') {
          // A max it had before its mode changed is still stored, and plans again now.
          op = 'max read';
          const restored = (await client.fetchModificationMaxes(program)).find((m) => m.modificationId === saved.id);
          if (restored) {
            setSavedMax(restored.weight);
            setMaxInput(String(restored.weight));
          }
        }
        if (!editedSinceSave.current) setDone(true);
      } catch (err) {
        console.warn(`[lift editor] modification ${op} failed`, err);
        setError(err instanceof ApiClientError && err.status === 400 ? err.message : 'Failed to save. Please try again.');
      }
    });
  }

  return (
    <View style={styles.row} accessibilityLabel={saved.name}>
      <Text accessibilityRole="header" style={styles.rowTitle}>
        {saved.name}
      </Text>
      <TextField label="Name" accessibilityLabel={`${saved.name}: name`} value={name} onChangeText={edit(setName)} />
      <TextField
        label="Description"
        accessibilityLabel={`${saved.name}: description`}
        value={description}
        onChangeText={edit(setDescription)}
      />
      <ChoiceSheet
        label="Max"
        options={MODIFICATION_MAX_MODES}
        value={maxMode}
        onChange={(mode) => edit(setMaxMode)(mode as LiftModificationMaxMode)}
      />
      <Pressable
        accessibilityRole="switch"
        accessibilityLabel={`${saved.name}: takes an amount`}
        accessibilityState={{ checked: takesAmount }}
        onPress={() => edit(setTakesAmount)(!takesAmount)}
        style={styles.switchRow}
      >
        <Text style={styles.switchLabel}>Takes an amount</Text>
        <Switch
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
          value={takesAmount}
          onValueChange={edit(setTakesAmount)}
          trackColor={{ true: theme.colorAccent, false: theme.colorBorderStrong }}
        />
      </Pressable>
      <Text style={styles.hint}>A set records how much (a vest’s 20 lb). It changes no max or plan.</Text>
      {takesAmount ? (
        <TextField
          label="Default amount (lbs)"
          accessibilityLabel={`${saved.name}: default amount in pounds`}
          value={defaultInput}
          onChangeText={edit(setDefaultInput)}
          keyboardType="decimal-pad"
        />
      ) : null}
      {maxMode === 'own' ? (
        <>
          <TextField
            label="Own max (lbs)"
            accessibilityLabel={`${saved.name}: own max in pounds`}
            value={maxInput}
            onChangeText={edit(setMaxInput)}
            keyboardType="decimal-pad"
          />
          {savedMax === undefined ? (
            <Text style={styles.hint}>No max yet: sets plan from {liftName}’s until one is entered or logged.</Text>
          ) : null}
        </>
      ) : null}
      {error !== null ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
      {/* Empty until there's news, so a screen reader announces "Saved." when it comes. */}
      <Text accessibilityLiveRegion="polite" style={styles.hint}>
        {done ? 'Saved.' : ''}
      </Text>
      <Button
        label={saving ? 'Saving…' : 'Save'}
        accessibilityLabel={`Save ${saved.name}`}
        variant="secondary"
        onPress={() => void save()}
      />
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    section: { gap: 12 },
    row: { gap: 8, paddingVertical: 12, borderTopWidth: 1, borderColor: theme.colorBorder },
    rowTitle: { fontSize: 16, fontWeight: '700', color: theme.colorText },
    hint: { fontSize: 14, color: theme.colorTextMuted },
    error: { fontSize: 14, color: theme.colorErrorText },
    switchRow: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12 },
    switchLabel: { flex: 1, fontSize: 16, color: theme.colorText },
  });
}
