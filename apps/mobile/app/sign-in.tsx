import { useAuth } from '@clerk/expo';
import { AuthView } from '@clerk/expo/native-components';
import { Redirect, useLocalSearchParams, type Href } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { returnPath } from '../lib/return-path';
import { useTheme, type Theme } from '../theme';

/**
 * Sign-in with a link sent by email, and sign-up (#3104, #3207): the lifter types their email in
 * Clerk's native view and taps the link Clerk emails. An email with no account makes one, so a
 * lifter who finds the app first can start here rather than on the web (#3073); Clerk's sign-up
 * settings, the same as the web's, ask for a password and confirm the email with a typed code.
 * Clerk's JavaScript custom flows can't take an email link on native, so the view is Clerk's own
 * (`AuthView`, imported from `@clerk/expo/native-components` and backed by the
 * `@clerk/expo-native-components` native module), coloured from the app's tokens through
 * `clerk-theme.json`. No password is kept on the device.
 *
 * Clerk's view doesn't say what its email holds, so the footer does (the #3104 usability run).
 */
export default function SignInScreen() {
  const { isSignedIn } = useAuth();
  const { to } = useLocalSearchParams<{ to?: string }>();
  const { theme, scheme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);

  // returnPath only lets through a path inside the app; typed routes can't check a runtime string.
  if (isSignedIn) return <Redirect href={returnPath(to) as Href} />;

  return (
    <SafeAreaView testID="sign-in-screen" style={styles.fill}>
      <View style={styles.fill}>
        <AuthView mode="signInOrUp" isDismissible={false} preferredEmailStrategy="email_link" />
      </View>
      <View style={styles.footer}>
        <Text style={styles.hint}>
          New to Lifting Logbook? Enter your email above to make an account: you choose a password,
          then type a code we email you. Already have an account? We email you a sign-in link; open
          it on this phone.
        </Text>
      </View>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </SafeAreaView>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    fill: { flex: 1, backgroundColor: theme.colorBg },
    footer: { paddingHorizontal: 24, paddingBottom: 16 },
    hint: { fontSize: 14, color: theme.colorTextMuted },
  });
}
