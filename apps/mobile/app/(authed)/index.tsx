import { useAuth, useUser } from '@clerk/expo';
import type { BodyWeightResponse } from '@lifting-logbook/types';
import { router, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { useApiClient } from '../../api';
import { Button } from '../../components/Button';
import { Screen } from '../../components/Screen';
import { useTheme, type Theme } from '../../theme';

type Latest =
  | { status: 'loading' }
  | { status: 'loaded'; weighIn: BodyWeightResponse | null }
  | { status: 'error' };

/**
 * The signed-in home screen. Its one read, the latest weigh-in, proves the app reaches the API as
 * the signed-in user (#2049); the real home screen comes with the screens that follow.
 */
export default function HomeScreen() {
  const { theme, scheme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const { signOut } = useAuth();
  const { user } = useUser();
  const email = user?.primaryEmailAddress?.emailAddress;
  const client = useApiClient();
  const [latest, setLatest] = useState<Latest>({ status: 'loading' });
  const [signOutFailed, setSignOutFailed] = useState(false);
  // Only the newest request may set state: each load takes the next number, and unmounting or a
  // new client moves the counter on, so a slower earlier request (from Retry too) is ignored.
  const request = useRef(0);

  const load = useCallback(() => {
    const id = ++request.current;
    setLatest({ status: 'loading' });
    client.fetchLatestBodyWeight().then(
      (weighIn) => id === request.current && setLatest({ status: 'loaded', weighIn }),
      () => id === request.current && setLatest({ status: 'error' }),
    );
  }, [client]);

  // Read again on coming back from another screen: home stays mounted under the Physique screen,
  // which records weigh-ins (#2882). Another screen's path doesn't read.
  const shown = usePathname() === '/';
  useEffect(() => {
    if (!shown) return;
    load();
    return () => {
      request.current++;
    };
  }, [load, shown]);

  async function handleSignOut() {
    setSignOutFailed(false);
    try {
      await signOut();
    } catch {
      setSignOutFailed(true);
    }
  }

  return (
    <Screen testID="home-screen">
      <Text accessibilityRole="header" style={styles.title}>
        Lifting Logbook
      </Text>
      {/* The address on its own line, so a long one isn't split mid-word (#2201). */}
      {email ? (
        <Text style={styles.body}>
          Signed in as{'\n'}
          <Text style={styles.email}>{email}</Text>
        </Text>
      ) : (
        <Text style={styles.body}>Signed in as you</Text>
      )}
      <View style={styles.card}>
        <Text style={styles.label}>Latest weigh-in</Text>
        {latest.status === 'loading' ? (
          <ActivityIndicator color={theme.colorAccent} accessibilityLabel="Loading your latest weigh-in" />
        ) : latest.status === 'error' ? (
          <>
            <Text accessibilityRole="alert" style={styles.error}>
              Couldn’t load your latest weigh-in. Check your connection and try again.
            </Text>
            <Button label="Retry" onPress={load} />
          </>
        ) : latest.weighIn ? (
          <Text style={styles.value}>
            {latest.weighIn.weight} {latest.weighIn.unit} on {latest.weighIn.date}
          </Text>
        ) : (
          <Text style={styles.body}>No weigh-ins yet.</Text>
        )}
      </View>
      <View style={styles.nav}>
        <Button label="Current workout" onPress={() => router.push('/workout')} />
        <Button label="Physique" variant="secondary" onPress={() => router.push('/physique')} />
        <Button label="Proposed additions" variant="secondary" onPress={() => router.push('/proposed-additions')} />
      </View>
      {signOutFailed ? (
        <Text accessibilityRole="alert" style={[styles.error, styles.signOutError]}>
          Couldn’t sign out. Check your connection and try again.
        </Text>
      ) : null}
      <Button label="Sign out" variant="secondary" onPress={handleSignOut} />
      {/* Light status-bar content on the dark theme, dark content on the light one. */}
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    title: {
      fontSize: 24,
      fontWeight: 'bold',
      marginBottom: 8,
      color: theme.colorTextHeading,
    },
    body: {
      fontSize: 16,
      color: theme.colorText,
    },
    email: { fontWeight: '600' },
    card: {
      backgroundColor: theme.colorSurface,
      borderColor: theme.colorBorder,
      borderWidth: 1,
      borderRadius: 8,
      padding: 16,
      marginVertical: 24,
      gap: 12,
    },
    label: { fontSize: 14, fontWeight: '600', color: theme.colorTextMuted },
    value: { fontSize: 20, fontWeight: '600', color: theme.colorText },
    error: { fontSize: 14, color: theme.colorErrorText },
    nav: { marginBottom: 12, gap: 12 },
    signOutError: { marginBottom: 12 },
  });
}
