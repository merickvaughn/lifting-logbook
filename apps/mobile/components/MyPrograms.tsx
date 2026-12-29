import type { CustomProgramSummaryResponse } from '@lifting-logbook/types';
import { PROGRAMS } from '@lifting-logbook/view-models/programEditor';
import { writeFailureMessage } from '@lifting-logbook/view-models/writeFailure';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, View } from 'react-native';

import { useApiClient } from '../api';
import { onProgramsChanged, programsChanged } from '../lib/programsChanged';
import { useLatestRequest } from '../lib/useLatestRequest';
import { useTheme, type Theme } from '../theme';
import { Button } from './Button';
import { Card } from './Card';
import { ChoiceSheet } from './ChoiceSheet';
import { ErrorRetry } from './LoadState';

type State = { status: 'loading' } | { status: 'loaded'; programs: CustomProgramSummaryResponse[] } | { status: 'error' };

const TEMPLATES = PROGRAMS.map((p) => ({ value: p.id, label: p.name }));

/**
 * My Programs on the phone (#3251), as the web's Programs → My Programs: the lifter's own programs,
 * each to edit or delete, a new one, and a copy of a built-in one. Each opens the program editor
 * on its own screen; a save there reads this list again.
 */
export function MyPrograms({ active }: { active: string | null }) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const client = useApiClient();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [template, setTemplate] = useState(TEMPLATES[0]?.value ?? '');
  const [deleting, setDeleting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Only the newest read may set the list.
  const requests = useLatestRequest();
  const confirming = useRef(false);
  // One editor at a time: a second tap before the first shows replaces it rather than stacking
  // another on top (both are new, so nothing typed is lost).
  const openEditor = (params: { mode: 'new' } | { mode: 'edit'; id: string } | { mode: 'clone'; template: string }) =>
    router.push({ pathname: '/program-editor', params }, { dangerouslySingular: true });

  const load = useCallback(() => {
    const id = requests.begin();
    client.fetchCustomPrograms().then(
      (programs) => {
        if (requests.isLatest(id)) setState({ status: 'loaded', programs });
      },
      () => {
        if (requests.isLatest(id)) setState({ status: 'error' });
      },
    );
  }, [client, requests]);

  useEffect(() => {
    load();
    return onProgramsChanged(load);
  }, [load]);

  function confirmDelete(p: CustomProgramSummaryResponse) {
    if (confirming.current) return;
    confirming.current = true;
    const answered = () => {
      confirming.current = false;
    };
    setError(null);
    Alert.alert(
      `Delete ${p.name}?`,
      'The program is deleted for good. Workouts you logged with it stay in your history.',
      [
        { text: 'Cancel', style: 'cancel', onPress: answered },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            answered();
            void runDelete(p);
          },
        },
      ],
      { onDismiss: answered },
    );
  }

  async function runDelete(p: CustomProgramSummaryResponse) {
    setDeleting(p.id);
    try {
      await client.deleteCustomProgram(p.id);
      programsChanged();
    } catch (e) {
      setError(writeFailureMessage(e, `Couldn’t delete ${p.name}. Check your connection and try again.`));
    } finally {
      setDeleting(null);
    }
  }

  return (
    <View testID="my-programs" style={styles.section}>
      <Text accessibilityRole="header" style={styles.heading}>
        My Programs
      </Text>
      {state.status === 'loading' ? (
        <ActivityIndicator color={theme.colorAccent} accessibilityLabel="Loading your programs" />
      ) : state.status === 'error' ? (
        <ErrorRetry message="Couldn’t load your programs. Check your connection and try again." onRetry={load} />
      ) : state.programs.length === 0 ? (
        <Text style={styles.text}>No programs of your own yet. Start a new one, or copy a built-in program.</Text>
      ) : (
        state.programs.map((p) => (
          <Card key={p.id} testID={`my-program-${p.id}`}>
            <View style={styles.cardHeader}>
              <Text accessibilityRole="header" style={styles.name}>
                {p.name}
              </Text>
              {p.id === active ? <Text style={styles.badge}>Active</Text> : null}
            </View>
            {p.description ? <Text style={styles.muted}>{p.description}</Text> : null}
            <View style={styles.actions}>
              <Button
                label="Edit"
                accessibilityLabel={`Edit ${p.name}`}
                variant="secondary"
                disabled={deleting !== null}
                onPress={() => openEditor({ mode: 'edit', id: p.id })}
              />
              <Button
                label={deleting === p.id ? 'Deleting…' : 'Delete'}
                accessibilityLabel={`Delete ${p.name}`}
                variant="secondary"
                disabled={deleting !== null}
                onPress={() => confirmDelete(p)}
              />
            </View>
          </Card>
        ))
      )}
      {error !== null ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
      <Button label="New program" onPress={() => openEditor({ mode: 'new' })} />
      <Text style={styles.text}>A built-in program can’t be changed. Copy one, and the copy is yours to edit.</Text>
      <ChoiceSheet label="Program to copy" options={TEMPLATES} value={template} onChange={setTemplate} />
      <Button
        label="Copy program"
        variant="secondary"
        onPress={() => openEditor({ mode: 'clone', template })}
      />
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    section: { gap: 12 },
    heading: { fontSize: 18, fontWeight: 'bold', color: theme.colorTextHeading },
    text: { fontSize: 16, color: theme.colorText },
    muted: { fontSize: 14, color: theme.colorTextMuted },
    error: { fontSize: 14, color: theme.colorErrorText },
    cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    name: { flex: 1, fontSize: 18, fontWeight: '600', color: theme.colorTextHeading },
    badge: {
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 4,
      overflow: 'hidden',
      fontSize: 12,
      fontWeight: '600',
      backgroundColor: theme.colorAccent,
      color: theme.colorOnAccent,
    },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  });
}
