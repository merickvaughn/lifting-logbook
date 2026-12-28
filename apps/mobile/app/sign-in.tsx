import { useAuth } from '@clerk/expo';
import { AuthView } from '@clerk/expo/native-components';
import { Redirect, useLocalSearchParams, type Href } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { resolveConfig } from '../config';
import { returnPath } from '../lib/return-path';
import { openInBrowser } from '../open-in-browser';
import { useTheme, type Theme } from '../theme';

// The web app has no sign-up page of its own: its sign-in page offers Clerk's sign-up.
const signUpUrl = `${resolveConfig().webUrl}/sign-in`;

/**
 * Sign-in with a link sent by email (#3104): the lifter types their email in Clerk's native
 * sign-in view and taps the link Clerk emails. Clerk's JavaScript custom flows can't take an email
 * link on native, so the view is Clerk's own (`AuthView`, imported from `@clerk/expo/native-components`
 * and backed by the `@clerk/expo-native-components` native module),
 * coloured from the app's tokens through `clerk-theme.json`. No password is typed or kept on the
 * device. Sign-up stays on the web app, so the view only signs in.
 *
 * Clerk's view doesn't say what its email holds, so the footer does, and it links to sign-up
 * rather than naming the web app (the #3104 usability run).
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
        <AuthView mode="signIn" isDismissible={false} preferredEmailStrategy="email_link" />
      </View>
      <View style={styles.footer}>
        <Text style={styles.hint}>We email you a sign-in link. Open it on this phone to come back signed in.</Text>
        <Pressable
          accessibilityRole="link"
          onPress={() => openInBrowser(signUpUrl)}
          style={styles.linkTarget}
        >
          <Text style={styles.link}>New to Lifting Logbook? Create your account on the web</Text>
        </Pressable>
      </View>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </SafeAreaView>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    fill: { flex: 1, backgroundColor: theme.colorBg },
    footer: { paddingHorizontal: 24, paddingBottom: 8 },
    hint: { fontSize: 14, color: theme.colorTextMuted },
    // At least 48 dp tall, like the app's buttons, so it is easy to tap.
    linkTarget: { minHeight: 48, justifyContent: 'center' },
    link: { fontSize: 14, color: theme.colorAccentText, textDecorationLine: 'underline' },
  });
}
