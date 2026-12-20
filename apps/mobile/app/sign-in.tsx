import { useAuth, useSignIn } from '@clerk/expo';
import { Redirect } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { Button } from '../components/Button';
import { Screen } from '../components/Screen';
import { useTheme, type Theme } from '../theme';

/**
 * Sign-in with a one-time code sent by email (ADR-050 decision 2), the first factor the Clerk
 * instances have on. No password is typed or kept on the device. Sign-up stays on the web app.
 */
export default function SignInScreen() {
  const { isSignedIn } = useAuth();
  const { signIn, fetchStatus } = useSignIn();
  const { theme, scheme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false);
  const busy = submitting || fetchStatus === 'fetching';

  if (isSignedIn) return <Redirect href="/" />;

  // Under the field it is about, above the button, so the keyboard doesn't hide it. Editing the
  // field clears it, so an old error never sits under a new entry.
  const errorText = error ? (
    <Text accessibilityRole="alert" style={styles.error}>
      {error}
    </Text>
  ) : null;

  // The keyboard's submit key calls these too, so they make the same checks as the buttons. Clerk
  // can throw (an empty address) as well as return an error, so both end up on screen.
  // `inFlight` is a ref because two presses in one frame both see the same render's `busy`.
  async function submit(value: string, action: () => Promise<void>) {
    if (inFlight.current || busy || value.trim() === '') return;
    inFlight.current = true;
    setError(null);
    setSubmitting(true);
    try {
      await action();
    } catch (thrown) {
      setError(messageOf(thrown));
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  }

  const sendCode = () =>
    submit(email, async () => {
      const { error: sendError } = await signIn.emailCode.sendCode({ emailAddress: email.trim() });
      if (sendError) return setError(messageOf(sendError));
      setStep('code');
    });

  const verifyCode = () =>
    submit(code, async () => {
      const { error: verifyError } = await signIn.emailCode.verifyCode({ code: code.trim() });
      if (verifyError) return setError(messageOf(verifyError));
      if (signIn.status !== 'complete') {
        // A second factor (or any other step) isn't supported here yet; retrying the code can't
        // get past it, so start over with a message that says why.
        await signIn.reset();
        setCode('');
        setStep('email');
        return setError('This account needs a sign-in step the app doesn’t support yet. Sign in on the web app.');
      }
      const { error: finalizeError } = await signIn.finalize();
      if (finalizeError) setError(messageOf(finalizeError));
    });

  async function changeEmail() {
    await signIn.reset();
    setCode('');
    setError(null);
    setStep('email');
  }

  return (
    <Screen testID="sign-in-screen">
      <Text accessibilityRole="header" style={styles.title}>
        Sign in to Lifting Logbook
      </Text>
      {step === 'email' ? (
        <>
          {/* Above the field, so the keyboard never covers it. */}
          <Text style={styles.hint}>New to Lifting Logbook? Create your account on the web app first.</Text>
          <Text style={styles.label} nativeID="email-label">
            Email
          </Text>
          <TextInput
            accessibilityLabelledBy="email-label"
            accessibilityLabel="Email"
            autoCapitalize="none"
            autoComplete="email"
            inputMode="email"
            keyboardType="email-address"
            onChangeText={(text) => {
              setEmail(text);
              setError(null);
            }}
            onSubmitEditing={sendCode}
            placeholderTextColor={theme.colorTextMuted}
            style={styles.input}
            value={email}
          />
          {errorText}
          <Button label="Email me a code" onPress={sendCode} disabled={busy || email.trim() === ''} />
        </>
      ) : (
        <>
          {/* The address on its own line, so a long one isn't split mid-word (#2201). */}
          <Text style={styles.body}>
            We sent a code to{'\n'}
            <Text style={styles.email}>{email.trim()}</Text>
          </Text>
          <Text style={styles.label} nativeID="code-label">
            Code
          </Text>
          <TextInput
            accessibilityLabelledBy="code-label"
            accessibilityLabel="Code"
            autoComplete="one-time-code"
            inputMode="numeric"
            keyboardType="number-pad"
            onChangeText={(text) => {
              setCode(text);
              setError(null);
            }}
            onSubmitEditing={verifyCode}
            style={styles.input}
            value={code}
          />
          {errorText}
          <Button label="Sign in" onPress={verifyCode} disabled={busy || code.trim() === ''} />
          <View style={styles.gap} />
          <Button label="Use a different email" variant="secondary" onPress={changeEmail} disabled={busy} />
        </>
      )}
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </Screen>
  );
}

/** Clerk's own wording, which names the problem ("Couldn't find your account."). */
function messageOf(error: unknown): string {
  const { longMessage, message } = (error ?? {}) as { longMessage?: string; message?: string };
  return longMessage || message || 'Something went wrong. Try again.';
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    title: { fontSize: 24, fontWeight: 'bold', marginBottom: 24, color: theme.colorTextHeading },
    label: { fontSize: 14, fontWeight: '600', marginBottom: 6, color: theme.colorText },
    body: { fontSize: 16, marginBottom: 16, color: theme.colorText },
    email: { fontWeight: '600' },
    input: {
      minHeight: 48,
      borderWidth: 1,
      // A field's edge is what shows it is there, so it needs 3:1 (SC 1.4.11); the web's fields
      // use the same token (#2231, #2543).
      borderColor: theme.colorBorderField,
      borderRadius: 8,
      paddingHorizontal: 12,
      fontSize: 16,
      marginBottom: 16,
      color: theme.colorText,
      backgroundColor: theme.colorSurface,
    },
    gap: { height: 12 },
    error: { marginTop: -8, marginBottom: 16, fontSize: 14, color: theme.colorErrorText },
    hint: { marginBottom: 16, fontSize: 14, color: theme.colorTextMuted },
  });
}
