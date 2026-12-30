import { LIFT_CATALOG } from '@lifting-logbook/core';
import type { CustomProgramSummaryResponse, ProposedAdditionResponse } from '@lifting-logbook/types';
import { PROPOSED_ADDITION_LIMITS } from '@lifting-logbook/types/values';
import {
  PROPOSED_ADDITIONS_FULL,
  proposedAdditionError,
  proposedAdditionGone,
  proposedAdditionGroups,
  proposedAdditionText,
  proposedLiftChoices,
  savedProgramDays,
  type ProposedLiftChoice,
} from '@lifting-logbook/view-models/proposedAdditions';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, StyleSheet, Text, View } from 'react-native';

import { useApiClient } from '../../api';
import { Button } from '../../components/Button';
import { ProposedAdditionForm, type ProgramDays, type ProposedDraft } from '../../components/ProposedAdditionForm';
import { Screen } from '../../components/Screen';
import { onProgramsChanged } from '../../lib/programsChanged';
import { useTheme, type Theme } from '../../theme';

const CATALOG_NAMES: readonly string[] = LIFT_CATALOG.map((l) => l.name as string);

type Loaded = {
  entries: ProposedAdditionResponse[];
  programs: CustomProgramSummaryResponse[];
  liftChoices: ProposedLiftChoice[];
  /** The custom lifts couldn't be read, so the picker offers catalog lifts only. */
  liftsMissing: boolean;
};
type State = { status: 'loading' } | ({ status: 'loaded' } & Loaded) | { status: 'error' };
/** The form open, if any: adding, or editing the entry with this id. */
type Mode = null | { kind: 'add' } | { kind: 'edit'; id: string };

const BLANK: ProposedDraft = { lift: '', liftName: '', programId: null, day: null, note: '' };

const draftOf = (e: ProposedAdditionResponse): ProposedDraft => ({
  lift: e.lift,
  liftName: e.liftName,
  programId: e.programId,
  day: e.day,
  note: e.note ?? '',
});

/**
 * The lifter's proposed additions on the phone (#2881): each under the custom program it names, as
 * the web lists them under My Programs → Edit Custom (#2854), then those naming no program. Adding,
 * editing and removing an entry is kept at once, as on web. Bringing one into a program, or moving
 * a lift out of one, changes the program, so it's done in the program editor (#3327), reached
 * through My Programs; coming back to this screen, or to the app, reads the list again.
 */
export default function ProposedAdditionsScreen() {
  const { theme, scheme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const client = useApiClient();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [mode, setMode] = useState<Mode>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The last change, said to a screen reader and shown under the list's heading.
  const [said, setSaid] = useState('');
  // Each program's saved days, read once per load of the list, when a form first names it.
  const [days, setDays] = useState<Record<string, ProgramDays>>({});
  const asked = useRef(new Set<string>());
  // Only the newest request may set state, as on the home screen; a program's days too.
  const request = useRef(0);
  // A read on coming back to the app waits while a form is open, so a draft isn't thrown away, and
  // while a change is saving or a removal is being confirmed, so an older list can't come back over
  // it. It runs once they're done; the open form's program days are read again at once.
  const held = mode !== null || busy;
  const holdReload = useRef(false);
  holdReload.current = held;
  const confirming = useRef(false);
  const reloadPending = useRef(false);
  const rereadDays = useRef(() => {});

  const load = useCallback(() => {
    const id = ++request.current;
    setState({ status: 'loading' });
    setDays({});
    asked.current.clear();
    // Custom lifts only feed the picker, so a failed read of them leaves the list usable; the form
    // then says only catalog lifts are offered.
    const customLifts = client.fetchCustomLifts().catch(() => null);
    Promise.all([client.fetchProposedAdditions(), client.fetchCustomPrograms(), customLifts]).then(
      ([entries, programs, lifts]) =>
        id === request.current &&
        setState({
          status: 'loaded',
          entries,
          programs,
          liftChoices: proposedLiftChoices(CATALOG_NAMES, lifts ?? []),
          liftsMissing: lifts === null,
        }),
      () => id === request.current && setState({ status: 'error' }),
    );
  }, [client]);

  // Coming back to the list from the web, or a save in the app's program editor (#3327), reads it again.
  const comeBack = useRef(() => {});
  comeBack.current = () => {
    if (holdReload.current || confirming.current) {
      reloadPending.current = true;
      rereadDays.current();
    } else load();
  };

  useEffect(() => {
    load();
    // `inactive` (iOS's app switcher, a permission prompt) isn't leaving the app.
    let left = false;
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'background') left = true;
      if (next === 'active' && left) {
        left = false;
        comeBack.current();
      }
    });
    return () => {
      subscription.remove();
      request.current++;
    };
  }, [load]);

  // A program saved in the app's editor may have promoted an entry or moved a lift onto the list.
  useEffect(() => onProgramsChanged(() => comeBack.current()), []);

  const readDays = useCallback(
    (programId: string) => {
      if (asked.current.has(programId)) return;
      asked.current.add(programId);
      const id = request.current;
      setDays((d) => ({ ...d, [programId]: { status: 'loading' } }));
      client.fetchCustomProgram(programId).then(
        (program) =>
          id === request.current &&
          setDays((d) => ({ ...d, [programId]: { status: 'loaded', days: savedProgramDays(program.specs) } })),
        () => {
          if (id !== request.current) return;
          // Picking the program again tries again.
          asked.current.delete(programId);
          setDays((d) => ({ ...d, [programId]: { status: 'error' } }));
        },
      );
    },
    [client],
  );
  const daysOf = useCallback((programId: string) => days[programId], [days]);
  // The lifter may have saved a program on the web meanwhile, so the days already read are read again.
  rereadDays.current = () => {
    const read = [...asked.current];
    asked.current.clear();
    read.forEach(readDays);
  };

  const releaseReload = useCallback(() => {
    if (reloadPending.current && !holdReload.current && !confirming.current) {
      reloadPending.current = false;
      load();
    }
  }, [load]);
  useEffect(() => {
    if (!held) releaseReload();
  }, [held, releaseReload]);

  function setEntries(update: (prev: ProposedAdditionResponse[]) => ProposedAdditionResponse[]) {
    setState((s) => (s.status === 'loaded' ? { ...s, entries: update(s.entries) } : s));
  }

  /** Runs a change; `entryId` names the entry it acts on, dropped from the list if it's gone (404). */
  async function run(action: string, change: () => Promise<void>, entryId?: string) {
    setBusy(true);
    setError(null);
    setSaid('');
    try {
      await change();
    } catch (err) {
      if (entryId !== undefined && proposedAdditionGone(err)) {
        setEntries((prev) => prev.filter((e) => e.id !== entryId));
        setMode(null);
      }
      setError(proposedAdditionError(err, action));
    } finally {
      setBusy(false);
    }
  }

  const place = (d: ProposedDraft) => ({ programId: d.programId, day: d.programId === null ? null : d.day });
  const noteOf = (d: ProposedDraft) => (d.note.trim() === '' ? null : d.note.trim());

  function add(d: ProposedDraft) {
    void run('add the lift', async () => {
      const created = await client.createProposedAddition({ lift: d.lift, ...place(d), note: noteOf(d) });
      setEntries((prev) => [...prev, created]);
      setMode(null);
      setSaid(`Added ${created.liftName} to proposed additions.`);
    });
  }

  function save(entry: ProposedAdditionResponse, d: ProposedDraft) {
    // The place is sent only when it changed, so the API checks it only then: a note edit keeps a
    // day the program has since been saved without. (Web holds back only a day it can't list.)
    const to = place(d);
    const moved = to.programId !== entry.programId || to.day !== entry.day;
    void run(
      'save the change',
      async () => {
        const updated = await client.updateProposedAddition(entry.id, {
          ...(d.lift !== entry.lift && { lift: d.lift }),
          ...(moved && to),
          note: noteOf(d),
        });
        setEntries((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
        setMode(null);
        setSaid(`Saved the change to ${updated.liftName}.`);
      },
      entry.id,
    );
  }

  function remove(entry: ProposedAdditionResponse) {
    // A tap on a phone lands on the wrong button more easily than a click, so removing asks first.
    confirming.current = true;
    const answered = () => {
      confirming.current = false;
      releaseReload();
    };
    Alert.alert(
      `Remove ${entry.liftName}?`,
      'This takes it off your proposed additions.',
      [
        { text: 'Cancel', style: 'cancel', onPress: answered },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: () => {
            confirming.current = false;
            // The client treats a 404 as done: an entry removed on another device is removed.
            void run('remove the lift', async () => {
              await client.deleteProposedAddition(entry.id);
              setEntries((prev) => prev.filter((e) => e.id !== entry.id));
              setSaid(`Removed ${entry.liftName} from proposed additions.`);
            });
          },
        },
      ],
      { onDismiss: answered },
    );
  }

  const form = (name: string, initial: ProposedDraft, submitLabel: string, onSubmit: (d: ProposedDraft) => void) =>
    state.status === 'loaded' ? (
      <>
        {state.liftsMissing ? (
          <Text style={styles.text}>Couldn’t read your custom lifts, so only catalog lifts are listed.</Text>
        ) : null}
        <ProposedAdditionForm
          name={name}
          initial={initial}
          liftChoices={state.liftChoices}
          programs={state.programs}
          daysOf={daysOf}
          readDays={readDays}
          submitLabel={submitLabel}
          busy={busy}
          onSubmit={onSubmit}
          onCancel={() => {
            setMode(null);
            setError(null);
          }}
        />
      </>
    ) : null;

  const full = state.status === 'loaded' && state.entries.length >= PROPOSED_ADDITION_LIMITS.MAX_ENTRIES;
  const errorLine = error ? (
    <Text accessibilityRole="alert" style={styles.error}>
      {error}
    </Text>
  ) : null;

  return (
    <Screen testID="proposed-additions-screen" align="start">
      <View style={styles.page}>
        <Text style={styles.text}>
          Lifts you might add to a program later. To bring one into a program, edit the program from My Programs and
          use Promote; Move to proposed additions there takes a lift out.
        </Text>
        <Text accessibilityLiveRegion="polite" style={styles.said}>
          {said}
        </Text>
        {state.status === 'loading' ? (
          <ActivityIndicator color={theme.colorAccent} accessibilityLabel="Loading your proposed additions" />
        ) : state.status === 'error' ? (
          <View style={styles.notice}>
            <Text accessibilityRole="alert" style={styles.error}>
              Couldn’t load your proposed additions. Check your connection and try again.
            </Text>
            <Button label="Retry" onPress={load} />
          </View>
        ) : (
          <>
            {mode?.kind === 'add' ? (
              <View style={styles.section}>
                <Text accessibilityRole="header" style={styles.heading}>
                  Add a proposed addition
                </Text>
                {form('New', BLANK, 'Add to proposed additions', add)}
                {errorLine}
              </View>
            ) : (
              <>
                {full ? <Text style={styles.text}>{PROPOSED_ADDITIONS_FULL}</Text> : null}
                <Button
                  label="Add a proposed addition"
                  disabled={busy || mode !== null || full}
                  onPress={() => {
                    setError(null);
                    setSaid('');
                    setMode({ kind: 'add' });
                  }}
                />
                {mode === null ? errorLine : null}
              </>
            )}
            {state.entries.length === 0 ? <Text style={styles.text}>No proposed additions yet.</Text> : null}
            {proposedAdditionGroups(state.entries, state.programs).map((group) => (
              <View key={group.program?.id ?? 'none'} style={styles.section}>
                <Text accessibilityRole="header" style={styles.heading}>
                  {group.program?.name ?? 'No program'}
                </Text>
                {group.entries.map((entry) =>
                  mode?.kind === 'edit' && mode.id === entry.id ? (
                    <View key={entry.id} style={styles.entry}>
                      <Text accessibilityRole="header" style={styles.lift}>
                        {`Edit ${entry.liftName}`}
                      </Text>
                      {form(`Edit ${entry.liftName}`, draftOf(entry), 'Save change', (d) => save(entry, d))}
                      {errorLine}
                    </View>
                  ) : (
                    <View key={entry.id} style={styles.entry}>
                      <Text style={styles.lift}>{proposedAdditionText(entry)}</Text>
                      {entry.note ? <Text style={styles.note}>{entry.note}</Text> : null}
                      {/* An entry's own actions; promoting it changes a program, so that's in the program editor (#3327). */}
                      <View style={styles.actions}>
                        <View style={styles.action}>
                          <Button
                            label="Edit"
                            accessibilityLabel={`Edit ${entry.liftName}`}
                            variant="secondary"
                            disabled={busy || mode !== null}
                            onPress={() => {
                              setError(null);
                              setSaid('');
                              setMode({ kind: 'edit', id: entry.id });
                            }}
                          />
                        </View>
                        <View style={styles.action}>
                          <Button
                            label="Remove"
                            accessibilityLabel={`Remove ${entry.liftName}`}
                            variant="secondary"
                            disabled={busy || mode !== null}
                            onPress={() => remove(entry)}
                          />
                        </View>
                      </View>
                    </View>
                  ),
                )}
              </View>
            ))}
          </>
        )}
        <Button label="My Programs" variant="secondary" onPress={() => router.push({ pathname: '/programs', params: { view: 'mine' } })} />
      </View>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    page: { gap: 16 },
    text: { fontSize: 16, color: theme.colorText },
    said: { fontSize: 14, color: theme.colorText },
    notice: { gap: 12 },
    error: { fontSize: 14, color: theme.colorErrorText },
    section: {
      backgroundColor: theme.colorSurface,
      borderColor: theme.colorBorder,
      borderWidth: 1,
      borderRadius: 8,
      padding: 16,
      gap: 16,
    },
    heading: { fontSize: 18, fontWeight: 'bold', color: theme.colorTextHeading },
    entry: { gap: 4 },
    lift: { fontSize: 16, fontWeight: '600', color: theme.colorText },
    note: { fontSize: 14, color: theme.colorTextMuted },
    actions: { flexDirection: 'row', gap: 8, marginTop: 4 },
    action: { flex: 1 },
  });
}
