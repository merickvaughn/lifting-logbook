import type { BarbellComplexResponse, SavedGroupResponse } from '@lifting-logbook/types';
import {
  emptyComplexDraft,
  emptySavedGroupDraft,
  complexDraftOf,
  complexRequestOf,
  copyComplexDraftOf,
  describeComplexComponents,
  describeInterval,
  groupSaveError,
  savedGroupDraftOf,
  savedGroupKindLabel,
  savedGroupRequestOf,
  toCustomLiftName,
  type ComplexDraft,
  type ComplexField,
  type CustomLiftName,
  type SavedGroupDraft,
  type SavedGroupField,
} from '@lifting-logbook/view-models/groupsEditor';
import { usePreventRemove } from '@react-navigation/native';
import { Stack, useNavigation } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';

import { useApiClient } from '../../../api';
import { Button } from '../../../components/Button';
import { Card } from '../../../components/Card';
import { ComplexForm } from '../../../components/ComplexForm';
import { LoadState } from '../../../components/LoadState';
import { SavedGroupForm } from '../../../components/SavedGroupForm';
import { Screen, useShowView } from '../../../components/Screen';
import { useLatestRequest } from '../../../lib/useLatestRequest';
import { useTheme, type Theme } from '../../../theme';

/** A list read on its own, so one that fails leaves the other usable, as on web. */
type List<T> = { status: 'loading' } | { status: 'error' } | { status: 'loaded'; items: T[] };

/** The form open, if any: one at a time on a phone, for a complex or a group, new (`id` null) or saved. */
type Mode =
  | null
  | { kind: 'complex'; id: string | null; initial: ComplexDraft; title: string }
  | { kind: 'group'; id: string | null; initial: SavedGroupDraft; title: string };

/**
 * Settings → Groups on the phone (#3161), as on the web (#1742): the lifter's barbell complexes,
 * the built-in ones to copy, and their saved supersets and circuits, each created, edited and
 * deleted here. The rules (drafts, checks, wording) are web's, from
 * `@lifting-logbook/view-models/groupsEditor`.
 */
export default function GroupsSettingsScreen() {
  const { theme, scheme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const client = useApiClient();
  const latestComplexes = useLatestRequest();
  const latestGroups = useLatestRequest();
  const latestLifts = useLatestRequest();
  const [complexes, setComplexes] = useState<List<BarbellComplexResponse>>({ status: 'loading' });
  const [groups, setGroups] = useState<List<SavedGroupResponse>>({ status: 'loading' });
  const [customLifts, setCustomLifts] = useState<CustomLiftName[]>([]);
  const [liftsMissing, setLiftsMissing] = useState(false);
  const [mode, setMode] = useState<Mode>(null);
  // Each opening of a form starts it afresh, even on the same complex or group.
  const [formKey, setFormKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<{ message: string; field?: ComplexField | SavedGroupField } | null>(null);
  // A failed delete, or a save of something deleted elsewhere, shown at its section once the form is gone.
  const [sectionError, setSectionError] = useState<{ kind: 'complex' | 'group'; message: string } | null>(null);
  // The last change, said to a screen reader and shown in its section, where the form was.
  const [said, setSaid] = useState<{ kind: 'complex' | 'group'; text: string } | null>(null);
  // Whether the open form has been changed since it opened, so leaving would lose something.
  const [edited, setEdited] = useState(false);
  const navigation = useNavigation();

  // Each list has its own read and its own Retry, so retrying one never resets the other or a form
  // open in it.
  const loadComplexes = useCallback(() => {
    const id = latestComplexes.begin();
    setComplexes({ status: 'loading' });
    client.fetchBarbellComplexes().then(
      (items) => latestComplexes.isLatest(id) && setComplexes({ status: 'loaded', items }),
      () => latestComplexes.isLatest(id) && setComplexes({ status: 'error' }),
    );
  }, [client, latestComplexes]);

  const loadGroups = useCallback(() => {
    const id = latestGroups.begin();
    setGroups({ status: 'loading' });
    client.fetchSavedGroups().then(
      (items) => latestGroups.isLatest(id) && setGroups({ status: 'loaded', items }),
      () => latestGroups.isLatest(id) && setGroups({ status: 'error' }),
    );
  }, [client, latestGroups]);

  useEffect(() => {
    loadComplexes();
    loadGroups();
    // Custom lifts only widen the lift choices, so the forms still work with the catalog's when
    // they can't be read. Deleted ones too, which name a stored member but are never offered (#1293).
    const id = latestLifts.begin();
    client.fetchCustomLifts({ includeArchived: true }).then(
      (lifts) => {
        if (!latestLifts.isLatest(id)) return;
        setCustomLifts(lifts.map(toCustomLiftName));
        setLiftsMissing(false);
      },
      () => latestLifts.isLatest(id) && setLiftsMissing(true),
    );
  }, [client, latestLifts, loadComplexes, loadGroups]);

  function open(next: NonNullable<Mode>) {
    setMode(next);
    setFormKey((k) => k + 1);
    setFormError(null);
    setSectionError(null);
    setSaid(null);
    setEdited(false);
  }

  function close() {
    setMode(null);
    setFormError(null);
    setEdited(false);
  }

  function onEdit() {
    setFormError(null);
    setEdited(true);
  }

  const own = complexes.status === 'loaded' ? complexes.items.filter((c) => !c.builtIn) : [];
  // Built-in complexes (#1818) come with the app and can't be changed: they are listed apart and copied.
  const builtIns = complexes.status === 'loaded' ? complexes.items.filter((c) => c.builtIn) : [];

  /** Saves a complex or group, new (`id` null) or edited, and puts the API's copy in its list. */
  async function save<T extends { id: string; name: string }>(
    kind: 'complex' | 'group',
    id: string | null,
    send: () => Promise<{ ok: true; data: T } | { ok: false; conflictMessage: string }>,
    setList: Dispatch<SetStateAction<List<T>>>,
  ) {
    setBusy(true);
    setFormError(null);
    try {
      const result = await send();
      if (!result.ok) return setFormError({ message: result.conflictMessage, field: 'name' });
      const saved = result.data;
      setList((s) =>
        s.status !== 'loaded' ? s
        : id === null ? { ...s, items: [...s.items, saved] }
        : { ...s, items: s.items.map((x) => (x.id === saved.id ? saved : x)) },
      );
      close();
      setSaid({ kind, text: `Saved ${saved.name}.` });
    } catch (err) {
      const { message, gone } = groupSaveError(err, kind, id !== null);
      if (gone) {
        // Deleted elsewhere, such as on the web: a retry can't succeed, so it leaves the list.
        setList((s) => (s.status === 'loaded' ? { ...s, items: s.items.filter((x) => x.id !== id) } : s));
        close();
        setSectionError({ kind, message });
      } else setFormError({ message });
    } finally {
      setBusy(false);
    }
  }

  function saveComplex(id: string | null, draft: ComplexDraft) {
    const body = complexRequestOf(draft);
    if ('message' in body) return setFormError(body);
    void save(
      'complex',
      id,
      () => (id === null ? client.createBarbellComplex(body) : client.updateBarbellComplex(id, body)),
      setComplexes,
    );
  }

  function saveGroup(id: string | null, draft: SavedGroupDraft) {
    const body = savedGroupRequestOf(draft, customLifts);
    if ('message' in body) return setFormError(body);
    void save('group', id, () => (id === null ? client.createSavedGroup(body) : client.updateSavedGroup(id, body)), setGroups);
  }

  /** Asks first, since a tap lands on the wrong button more easily than a click. */
  function confirmDelete(kind: 'complex' | 'group', item: { id: string; name: string }) {
    Alert.alert(
      `Delete ${item.name}?`,
      kind === 'complex' ? 'Programs that plan it will show it as deleted.' : 'This deletes the saved group.',
      [
        { text: 'Keep it', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => void remove(kind, item) },
      ],
    );
  }

  async function remove(kind: 'complex' | 'group', item: { id: string; name: string }) {
    setBusy(true);
    setSectionError(null);
    setSaid(null);
    try {
      if (kind === 'complex') {
        await client.deleteBarbellComplex(item.id);
        setComplexes((s) => (s.status === 'loaded' ? { ...s, items: s.items.filter((c) => c.id !== item.id) } : s));
      } else {
        await client.deleteSavedGroup(item.id);
        setGroups((s) => (s.status === 'loaded' ? { ...s, items: s.items.filter((g) => g.id !== item.id) } : s));
      }
      setSaid({ kind, text: `Deleted ${item.name}.` });
    } catch {
      setSectionError({ kind, message: `Couldn’t delete the ${kind}. Try again.` });
    } finally {
      setBusy(false);
    }
  }

  // A form locks the rest of the screen only while it is on screen: its list is loaded and still
  // holds what it edits. A form that can't be drawn would leave every button disabled with no Cancel.
  const formShown = (() => {
    if (mode === null) return false;
    const list = mode.kind === 'complex' ? complexes : groups;
    return list.status === 'loaded' && (mode.id === null || list.items.some((x) => x.id === mode.id));
  })();
  const locked = busy || formShown;

  // Leaving with a changed form open asks first, by Back, a swipe or the header's arrow, as the
  // program editor does; a form left unchanged, or just saved, goes without asking.
  usePreventRemove(formShown && edited, ({ data }) => {
    Alert.alert('Leave without saving?', `Your changes to this ${mode?.kind ?? 'complex'} aren’t saved yet.`, [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Leave', style: 'destructive', onPress: () => navigation.dispatch(data.action) },
    ]);
  });
  const sectionErrorLine = (kind: 'complex' | 'group') =>
    sectionError?.kind === kind ? (
      <Text accessibilityRole="alert" style={styles.error}>
        {sectionError.message}
      </Text>
    ) : null;
  const saidLine = (kind: 'complex' | 'group') => (
    <StatusLine text={said?.kind === kind ? said.text : ''} style={styles.said} />
  );

  const complexForm = (id: string | null) =>
    mode?.kind === 'complex' && mode.id === id ? (
      <ComplexForm
        key={formKey}
        title={mode.title}
        initial={mode.initial}
        customLifts={customLifts}
        busy={busy}
        error={formError}
        onEdit={onEdit}
        onSubmit={(d) => saveComplex(id, d)}
        onCancel={close}
      />
    ) : null;

  const groupForm = (id: string | null) =>
    mode?.kind === 'group' && mode.id === id ? (
      <SavedGroupForm
        key={formKey}
        title={mode.title}
        initial={mode.initial}
        customLifts={customLifts}
        busy={busy}
        error={formError}
        onEdit={onEdit}
        onSubmit={(d) => saveGroup(id, d)}
        onCancel={close}
      />
    ) : null;

  /** An item's Edit and Delete, named for it. */
  const actions = (kind: 'complex' | 'group', item: { id: string; name: string }, onEdit: () => void) => (
    <View style={styles.actions}>
      <View style={styles.action}>
        <Button label="Edit" accessibilityLabel={`Edit ${item.name}`} variant="secondary" disabled={locked} onPress={onEdit} />
      </View>
      <View style={styles.action}>
        <Button
          label="Delete"
          accessibilityLabel={`Delete ${item.name}`}
          variant="secondary"
          disabled={locked}
          onPress={() => confirmDelete(kind, item)}
        />
      </View>
    </View>
  );

  return (
    <Screen testID="groups-settings-screen" align="start">
      {/* Its header title, as web's Settings names the section, set here so the shared stack layout isn't edited. */}
      <Stack.Screen options={{ title: 'Complexes & Groups' }} />
      <View style={styles.page}>
        {liftsMissing ? (
          <Text style={styles.text}>Couldn’t read your custom lifts, so only catalog lifts are offered.</Text>
        ) : null}

        <Card style={styles.section}>
          <Text accessibilityRole="header" style={styles.heading}>
            Complexes
          </Text>
          <Text style={styles.text}>
            A complex is a run of lifts done back to back with one bar, such as a Bear. Add one to a program day from
            the program editor; it is planned from the lowest training max among its lifts, or from a training max you
            give the complex itself.
          </Text>
          {complexes.status !== 'loaded' ? (
            <LoadState
              status={complexes.status}
              loadingLabel="Loading your complexes"
              errorMessage="Couldn’t load your complexes. Check your connection and try again."
              onRetry={loadComplexes}
            />
          ) : (
            <>
              {own.length === 0 ? <Text style={styles.text}>No complexes of your own yet.</Text> : null}
              {own.map((c) =>
                mode?.kind === 'complex' && mode.id === c.id ? (
                  <View key={c.id}>{complexForm(c.id)}</View>
                ) : (
                  <View key={c.id} style={styles.item}>
                    <Text style={styles.name}>{c.name}</Text>
                    <Text style={styles.text}>{describeComplexComponents(c.components)}</Text>
                    {c.interval != null ? <Text style={styles.detail}>{describeInterval(c.interval)}</Text> : null}
                    {c.trainingMax != null ? (
                      <Text style={styles.detail}>{`Training max ${c.trainingMax} lbs`}</Text>
                    ) : null}
                    {actions('complex', c, () => open({ kind: 'complex', id: c.id, initial: complexDraftOf(c), title: `Edit ${c.name}` }))}
                  </View>
                ),
              )}
              {mode?.kind === 'complex' && mode.id === null ? (
                complexForm(null)
              ) : (
                <Button
                  label="New complex"
                  disabled={locked}
                  onPress={() => open({ kind: 'complex', id: null, initial: emptyComplexDraft(), title: 'New complex' })}
                />
              )}
              {sectionErrorLine('complex')}
              {saidLine('complex')}
              {builtIns.length > 0 ? (
                <>
                  <Text accessibilityRole="header" style={styles.subheading}>
                    Built-in complexes
                  </Text>
                  <Text style={styles.text}>
                    These come with the app, for the programs that plan them, and are planned from the lowest training
                    max among their lifts. They can’t be changed: to change one, copy it and save the copy as a complex
                    of your own.
                  </Text>
                  {builtIns.map((c) => (
                    <View key={c.id} style={styles.item}>
                      <Text style={styles.name}>{c.name}</Text>
                      <Text style={styles.text}>{describeComplexComponents(c.components)}</Text>
                      <Button
                        label="Copy"
                        accessibilityLabel={`Copy ${c.name}`}
                        variant="secondary"
                        disabled={locked}
                        onPress={() =>
                          open({ kind: 'complex', id: null, initial: copyComplexDraftOf(c, own), title: 'New complex' })
                        }
                      />
                    </View>
                  ))}
                </>
              ) : null}
            </>
          )}
        </Card>

        <Card style={styles.section}>
          <Text accessibilityRole="header" style={styles.heading}>
            Supersets and circuits
          </Text>
          <Text style={styles.text}>
            Save lifts you do in turn, round by round: two make a superset, three or more a circuit. Each lift keeps
            its own weight.
          </Text>
          {groups.status !== 'loaded' ? (
            <LoadState
              status={groups.status}
              loadingLabel="Loading your supersets and circuits"
              errorMessage="Couldn’t load your supersets and circuits. Check your connection and try again."
              onRetry={loadGroups}
            />
          ) : (
            <>
              {groups.items.length === 0 ? <Text style={styles.text}>No supersets or circuits yet.</Text> : null}
              {groups.items.map((g) =>
                mode?.kind === 'group' && mode.id === g.id ? (
                  <View key={g.id}>{groupForm(g.id)}</View>
                ) : (
                  <View key={g.id} style={styles.item}>
                    <Text style={styles.name}>{g.name}</Text>
                    <Text style={styles.text}>
                      {`${savedGroupKindLabel(g.lifts.length)}: ${g.lifts.map((l) => l.name).join(', ')}`}
                    </Text>
                    {actions('group', g, () => open({ kind: 'group', id: g.id, initial: savedGroupDraftOf(g), title: `Edit ${g.name}` }))}
                  </View>
                ),
              )}
              {mode?.kind === 'group' && mode.id === null ? (
                groupForm(null)
              ) : (
                <Button
                  label="New group"
                  disabled={locked}
                  onPress={() => open({ kind: 'group', id: null, initial: emptySavedGroupDraft(), title: 'New group' })}
                />
              )}
              {sectionErrorLine('group')}
              {saidLine('group')}
            </>
          )}
        </Card>
      </View>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}

/**
 * A section's status line: always there, so a screen reader hears each change, and scrolled into
 * sight when it says something, since a save or delete leaves the lifter lower down the page.
 */
function StatusLine({ text, style }: { text: string; style: object }) {
  const view = useRef<View>(null);
  const showView = useShowView();
  useEffect(() => {
    if (text !== '' && view.current) showView(view.current);
  }, [text, showView]);
  return (
    <View ref={view}>
      <Text accessibilityLiveRegion="polite" style={style}>
        {text}
      </Text>
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    page: { gap: 16 },
    text: { fontSize: 16, color: theme.colorText },
    detail: { fontSize: 14, color: theme.colorTextMuted },
    said: { fontSize: 14, color: theme.colorText },
    error: { fontSize: 14, color: theme.colorErrorText },
    section: { gap: 16 },
    heading: { fontSize: 18, fontWeight: 'bold', color: theme.colorTextHeading },
    subheading: { fontSize: 16, fontWeight: 'bold', color: theme.colorTextHeading },
    item: { gap: 4 },
    name: { fontSize: 16, fontWeight: '600', color: theme.colorText },
    actions: { flexDirection: 'row', gap: 8, marginTop: 4 },
    action: { flex: 1 },
  });
}
