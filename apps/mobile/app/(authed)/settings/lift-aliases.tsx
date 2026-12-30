import type { LiftAliasResponse } from '@lifting-logbook/types';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { useApiClient } from '../../../api';
import { Button } from '../../../components/Button';
import { Card } from '../../../components/Card';
import { LoadState } from '../../../components/LoadState';
import { Screen } from '../../../components/Screen';
import { useLatestRequest } from '../../../lib/useLatestRequest';
import { useTheme } from '../../../theme';

type Loaded = { status: 'loading' | 'error' } | { status: 'loaded'; aliases: LiftAliasResponse[] };

/**
 * Settings → Lift Aliases on a phone (#3378), the web's `/settings/lift-aliases` (#1574): spellings
 * an import remembered, each with the lift it means. Removing one changes no set already imported.
 */
export default function LiftAliasesScreen() {
  const { scheme } = useTheme();
  const client = useApiClient();
  const requests = useLatestRequest();
  const [state, setState] = useState<Loaded>({ status: 'loading' });

  const load = useCallback(() => {
    const id = requests.begin();
    setState({ status: 'loading' });
    client.fetchLiftAliases().then(
      (aliases) => requests.isLatest(id) && setState({ status: 'loaded', aliases }),
      (e) => {
        console.warn('[settings] lift aliases read failed', e);
        if (requests.isLatest(id)) setState({ status: 'error' });
      },
    );
  }, [client, requests]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <Screen testID="settings-lift-aliases" align="start">
      <Stack.Screen options={{ title: 'Lift Aliases' }} />
      {state.status === 'loaded' ? (
        <AliasesList initial={state.aliases} />
      ) : (
        <LoadState
          status={state.status}
          loadingLabel="Loading your lift aliases"
          errorMessage="Couldn’t load your lift aliases. Check your connection and try again."
          onRetry={load}
        />
      )}
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}

function AliasesList({ initial }: { initial: LiftAliasResponse[] }) {
  const client = useApiClient();
  const { theme } = useTheme();
  const [aliases, setAliases] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  async function remove(alias: LiftAliasResponse) {
    setBusy(true);
    setStatus('');
    setError('');
    try {
      await client.deleteLiftAlias(alias.id);
      setAliases((list) => list.filter((a) => a.id !== alias.id));
      setStatus(`Removed ${alias.name}.`);
    } catch (e) {
      console.warn('[settings] lift alias remove failed', e);
      setError('Couldn’t remove the alias. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <Text accessibilityRole="header" style={{ fontSize: 20, fontWeight: '600', color: theme.colorTextHeading }}>
        Lift Aliases
      </Text>
      <Text style={{ fontSize: 16, color: theme.colorText }}>
        When you import a sheet and tick <Text style={{ fontWeight: '700' }}>Remember for future imports</Text> next to a
        lift, later imports read that spelling as the lift you chose. Removing an alias doesn’t change sets already
        imported.
      </Text>
      {aliases.length === 0 ? (
        <Text style={{ fontSize: 16, color: theme.colorText }}>No aliases yet.</Text>
      ) : (
        <View accessibilityLabel="Your lift aliases" style={{ gap: 12 }}>
          {aliases.map((a) => (
            <View key={a.id} style={{ gap: 4 }}>
              <Text style={{ fontSize: 16, color: theme.colorText }}>
                <Text style={{ fontWeight: '700' }}>{a.name}</Text> means {a.lift}
              </Text>
              <Button label={`Remove ${a.name}`} variant="secondary" disabled={busy} onPress={() => void remove(a)} />
            </View>
          ))}
        </View>
      )}
      <View accessibilityLiveRegion="polite">
        {status !== '' ? <Text style={{ fontSize: 14, color: theme.colorText }}>{status}</Text> : null}
      </View>
      {error !== '' ? (
        <Text accessibilityRole="alert" style={{ fontSize: 14, color: theme.colorErrorText }}>
          {error}
        </Text>
      ) : null}
    </Card>
  );
}
