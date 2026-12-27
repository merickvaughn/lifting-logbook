import type { ProposedAdditionResponse } from '@lifting-logbook/types';
import {
  proposedAdditionGroups,
  proposedAdditionText,
  type ProposedAdditionGroup,
} from '@lifting-logbook/view-models/proposedAdditions';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, Linking, StyleSheet, Text, View } from 'react-native';

import { useApiClient } from '../../api';
import { Button } from '../../components/Button';
import { Screen } from '../../components/Screen';
import { resolveConfig } from '../../config';
import { useTheme, type Theme } from '../../theme';

const { webUrl } = resolveConfig();
/** Where the web app lists custom programs and their proposed additions (My Programs → Edit Custom). */
const PROGRAMS_URL = `${webUrl}/programs`;

type Groups = ProposedAdditionGroup<ProposedAdditionResponse>[];
type State = { status: 'loading' } | { status: 'loaded'; groups: Groups } | { status: 'error' };

/**
 * The lifter's proposed additions on the phone (#2881): read-only, each under the custom program it
 * names, as the web lists them under My Programs → Edit Custom (#2854), then those naming no
 * program. Adding, editing, promoting and moving happen in the web program editor, so the button
 * opens it, and coming back to the app reads the list again.
 */
export default function ProposedAdditionsScreen() {
  const { theme, scheme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const client = useApiClient();
  const [state, setState] = useState<State>({ status: 'loading' });
  // Only the newest request may set state, as on the home screen.
  const request = useRef(0);

  const load = useCallback(() => {
    const id = ++request.current;
    setState({ status: 'loading' });
    Promise.all([client.fetchProposedAdditions(), client.fetchCustomPrograms()]).then(
      ([entries, programs]) =>
        id === request.current && setState({ status: 'loaded', groups: proposedAdditionGroups(entries, programs) }),
      () => id === request.current && setState({ status: 'error' }),
    );
  }, [client]);

  useEffect(() => {
    load();
    // `inactive` (iOS's app switcher, a permission prompt) isn't leaving the app.
    let left = false;
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'background') left = true;
      if (next === 'active' && left) {
        left = false;
        load();
      }
    });
    return () => {
      subscription.remove();
      request.current++;
    };
  }, [load]);

  function openWeb() {
    Linking.openURL(PROGRAMS_URL).catch(() =>
      Alert.alert('Couldn’t open your browser', `You can go to this page yourself: ${PROGRAMS_URL}`),
    );
  }

  return (
    <Screen testID="proposed-additions-screen">
      <View style={styles.page}>
        <Text style={styles.text}>
          Lifts you might add to a custom program, kept beside it. Add, change or bring them into a program in the
          program editor on the web.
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
        ) : state.groups.length === 0 ? (
          <Text style={styles.text}>No proposed additions yet.</Text>
        ) : (
          state.groups.map((group) => (
            <View key={group.program?.id ?? 'none'} style={styles.section}>
              <Text accessibilityRole="header" style={styles.heading}>
                {group.program?.name ?? 'No program'}
              </Text>
              {group.entries.map((entry) => (
                <View key={entry.id} style={styles.entry}>
                  <Text style={styles.lift}>{proposedAdditionText(entry)}</Text>
                  {entry.note ? <Text style={styles.note}>{entry.note}</Text> : null}
                </View>
              ))}
            </View>
          ))
        )}
        <Button label="Edit on the web" variant="secondary" onPress={openWeb} />
      </View>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    page: { gap: 16 },
    text: { fontSize: 16, color: theme.colorText },
    notice: { gap: 12 },
    error: { fontSize: 14, color: theme.colorErrorText },
    section: {
      backgroundColor: theme.colorSurface,
      borderColor: theme.colorBorder,
      borderWidth: 1,
      borderRadius: 8,
      padding: 16,
      gap: 12,
    },
    heading: { fontSize: 18, fontWeight: 'bold', color: theme.colorTextHeading },
    entry: { gap: 2 },
    lift: { fontSize: 16, fontWeight: '600', color: theme.colorText },
    note: { fontSize: 14, color: theme.colorTextMuted },
  });
}
