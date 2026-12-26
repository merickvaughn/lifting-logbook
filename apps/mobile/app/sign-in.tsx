import { useAuth } from '@clerk/expo';
import { AuthView } from '@clerk/expo/native-components';
import { Redirect } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useTheme, type Theme } from '../theme';

/**
 * Sign-in with a link sent by email (#3104): the lifter types their email in Clerk's native
 * sign-in view and taps the link Clerk emails. Clerk's JavaScript custom flows can't take an email
 * link on native, so the view is Clerk's own (`AuthView`, from `@clerk/expo-native-components`),
 * coloured from the app's tokens through `clerk-theme.json`. No password is typed or kept on the
 * device. Sign-up stays on the web app, so the view only signs in.
 */
export default function SignInScreen() {
  const { isSignedIn } = useAuth();
  const { theme, scheme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);

  if (isSignedIn) return <Redirect href="/" />;

  return (
    <SafeAreaView testID="sign-in-screen" style={styles.fill}>
      <View style={styles.fill}>
        <AuthView mode="signIn" isDismissible={false} preferredEmailStrategy="email_link" />
      </View>
      <Text style={styles.hint}>New to Lifting Logbook? Create your account on the web app first.</Text>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </SafeAreaView>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    fill: { flex: 1, backgroundColor: theme.colorBg },
    hint: { paddingHorizontal: 24, paddingVertical: 16, fontSize: 14, color: theme.colorTextMuted },
  });
}
