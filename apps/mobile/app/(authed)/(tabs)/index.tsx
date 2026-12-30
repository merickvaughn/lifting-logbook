import type { BodyWeightResponse } from '@lifting-logbook/types';
import { usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useApiClient } from '../../../api';
import { Button } from '../../../components/Button';
import { Card } from '../../../components/Card';
import { LoadState } from '../../../components/LoadState';
import { Screen } from '../../../components/Screen';
import { WeighInForm } from '../../../components/WeighInForm';
import { openWeb } from '../../../lib/openWeb';
import { useLatestRequest } from '../../../lib/useLatestRequest';
import { useUserSettings } from '../../../lib/useUserSettings';
import { useTheme, type Theme } from '../../../theme';

type Latest =
  | { status: 'loading' }
  | { status: 'loaded'; weighIn: BodyWeightResponse | null }
  | { status: 'error' };

/**
 * The card's body keeps this height in every state, its error with Retry being the tallest, so
 * what is under the card doesn't move when the weigh-in arrives (#3122).
 */
const WEIGH_IN_BODY_MIN_HEIGHT = 112;

/**
 * The Today tab, the signed-in home screen. Its one read, the latest weigh-in, proves the app
 * reaches the API as the signed-in user (#2049); the dashboard comes with the Dashboard and
 * macrocycle work (#3127). The workout and Physique are tabs, and Sign out is under More (#3128).
 * The weigh-in card records a weigh-in itself, where a lifter first looks for it (#2998), today's
 * or an earlier day's (#3001).
 */
export default function HomeScreen() {
  const { theme, scheme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const client = useApiClient();
  const [latest, setLatest] = useState<Latest>({ status: 'loading' });
  const requests = useLatestRequest();
  // The form saves in the lifter's unit, so it waits for it rather than guess.
  const settings = useUserSettings();

  const load = useCallback(() => {
    const id = requests.begin();
    setLatest({ status: 'loading' });
    client.fetchLatestBodyWeight().then(
      (weighIn) => requests.isLatest(id) && setLatest({ status: 'loaded', weighIn }),
      () => requests.isLatest(id) && setLatest({ status: 'error' }),
    );
  }, [client, requests]);

  // Read again on coming back from another screen: home stays mounted under the other tabs, and
  // Physique records weigh-ins (#2882). Another screen's path doesn't read.
  const shown = usePathname() === '/';
  useEffect(() => {
    if (!shown) return;
    load();
    return requests.invalidate;
  }, [load, shown, requests]);

  // The unit too, since Settings → Units can change it (#3179). The hook reads it on mount, so
  // only a return reads it again: being shown after having been hidden, which includes a first
  // showing when Today mounted under another screen (a link straight to Settings → Units).
  const { reload: reloadSettings } = settings;
  const wasHidden = useRef(false);
  useEffect(() => {
    if (!shown) {
      wasHidden.current = true;
      return;
    }
    if (wasHidden.current) reloadSettings();
    wasHidden.current = false;
  }, [shown, reloadSettings]);

  return (
    <Screen testID="home-screen" align="start">
      <Card testID="weigh-in-card" style={styles.card}>
        <Text style={styles.label}>Latest weigh-in</Text>
        <View testID="weigh-in-body" style={styles.cardBody}>
          {latest.status !== 'loaded' ? (
            <LoadState
              status={latest.status}
              loadingLabel="Loading your latest weigh-in"
              errorMessage="Couldn’t load your latest weigh-in. Check your connection and try again."
              onRetry={load}
            />
          ) : latest.weighIn ? (
            <Text style={styles.value}>
              {latest.weighIn.weight} {latest.weighIn.unit} on {latest.weighIn.date}
            </Text>
          ) : (
            <Text style={styles.body}>No weigh-ins yet.</Text>
          )}
        </View>
        {settings.status === 'loaded' ? (
          <WeighInForm unit={settings.unit} onSaved={load} active={shown} />
        ) : (
          <LoadState
            status={settings.status}
            loadingLabel="Loading your weight unit"
            errorMessage="Couldn’t load your weight unit, so you can’t record a weigh-in yet. Check your connection and try again."
            onRetry={settings.reload}
          />
        )}
      </Card>
      <Text style={styles.muted}>Your dashboard is coming to the app. Until then, it’s on the web.</Text>
      <View style={styles.nav}>
        <Button label="Open your dashboard on the web" variant="secondary" opensBrowser onPress={() => openWeb('/')} />
      </View>
      {/* Light status-bar content on the dark theme, dark content on the light one. */}
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    body: { fontSize: 16, color: theme.colorText },
    muted: { fontSize: 14, color: theme.colorTextMuted },
    card: { marginBottom: 24 },
    cardBody: { minHeight: WEIGH_IN_BODY_MIN_HEIGHT, justifyContent: 'center' },
    label: { fontSize: 14, fontWeight: '600', color: theme.colorTextMuted },
    value: { fontSize: 20, fontWeight: '600', color: theme.colorText },
    nav: { marginTop: 12, gap: 12 },
  });
}
