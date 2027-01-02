import { getClerkInstance, useAuth } from '@clerk/expo';
import { Redirect, Stack, usePathname } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { LoadState } from '../../components/LoadState';
import { MORE_SECTIONS } from '../../lib/sections';
import { cancelWorkoutReminders, useReminderTaps } from '../../lib/workoutReminders';
import { useTheme } from '../../theme';

// A screen opened straight from a link (`/settings`) still has the tabs under it to go back to.
export const unstable_settings = { initialRouteName: '(tabs)' };

/**
 * How long the spinner waits for Clerk before saying the app can't connect (#3133). Offline,
 * Clerk's load never finishes, so the lifter saw a spinner and nothing else. Under 10 seconds, so
 * the message is up within 10 seconds of launch.
 */
export const AUTH_LOAD_TIMEOUT_MS = 8000;

export const CANT_CONNECT_MESSAGE = 'Can’t connect to Lifting Logbook. Check your connection. The app keeps trying, or you can retry now.';

/**
 * Asks Clerk to load again. A failed load doesn't retry by itself when the connection comes back
 * (seen on the emulator, #3133). This is the call `@clerk/expo` makes to finish a failed load
 * (`createClerkInstance`); once it succeeds, Clerk reports ready and the screens open. It is
 * Clerk's internal method, so an upgrade of `@clerk/expo` needs this Retry checked on a device.
 */
function reloadClerk({ quiet = false } = {}) {
  const clerk = getClerkInstance() as { __internal_reloadInitialResources?: () => Promise<void> };
  // Still offline: the wait runs out again and the message comes back. The automatic tries below
  // fail every 10 seconds while offline, so only a tapped Retry's failure is logged.
  clerk.__internal_reloadInitialResources?.().catch((err: unknown) => {
    if (!quiet) console.warn('[auth] Clerk reload failed', err);
  });
}

/**
 * While the message shows, how often the app asks Clerk to load again by itself, so it opens once
 * the connection is back without a tap. In the usability test, a Retry tapped as the connection
 * came back failed, and the message looked the same as before (#3133).
 */
export const AUTO_RETRY_MS = 10_000;

/**
 * Signed-in screens, the same route group as apps/web/app/(authed)/ (ADR-050 decision 1). A
 * group adds nothing to the path, so `(authed)/(tabs)/index.tsx` is `/`. A signed-out visit to any
 * screen here goes to the sign-in screen, which returns to that screen once signed in.
 *
 * A stack with the tab bar (`(tabs)/_layout.tsx`) at its bottom (#3128): a screen opened from a
 * tab, such as one in the More list, is pushed over the tabs with a header that goes back.
 */
export default function AuthedLayout() {
  const { isLoaded, isSignedIn } = useAuth();
  const { theme } = useTheme();
  const pathname = usePathname();
  // Each Retry asks Clerk to load again and starts the wait again; the screens appear once it loads.
  const [attempt, setAttempt] = useState(0);
  const [waitedOut, setWaitedOut] = useState(false);
  // A tapped unfinished-workout reminder opens the Workout tab once signed in (#3440).
  useReminderTaps(isLoaded && isSignedIn === true);
  // Signed out, the reminders about that account's workout go, so none goes off for, or opens the
  // Workout tab of, whoever signs in next (#3440).
  useEffect(() => {
    if (isLoaded && isSignedIn === false) void cancelWorkoutReminders();
  }, [isLoaded, isSignedIn]);
  useEffect(() => {
    if (isLoaded) return;
    setWaitedOut(false);
    const timer = setTimeout(() => setWaitedOut(true), AUTH_LOAD_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [isLoaded, attempt]);
  useEffect(() => {
    if (isLoaded || !waitedOut) return;
    const timer = setInterval(() => reloadClerk({ quiet: true }), AUTO_RETRY_MS);
    return () => clearInterval(timer);
  }, [isLoaded, waitedOut]);
  if (!isLoaded) {
    return (
      <View
        testID="auth-loading"
        style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: theme.colorBg }}
      >
        <LoadState
          status={waitedOut ? 'error' : 'loading'}
          loadingLabel="Loading"
          errorMessage={CANT_CONNECT_MESSAGE}
          onRetry={() => {
            // The spinner shows on the tap's own render, not a frame later from the effect.
            setWaitedOut(false);
            setAttempt((a) => a + 1);
            reloadClerk();
          }}
        />
      </View>
    );
  }
  // The page asked for comes back after sign-in (#3117), so a link opened signed out isn't lost.
  if (!isSignedIn) return <Redirect href={pathname === '/' ? '/sign-in' : { pathname: '/sign-in', params: { to: pathname } }} />;
  return (
    <Stack
      screenOptions={{
        headerShown: true,
        headerStyle: { backgroundColor: theme.colorSurface },
        headerTintColor: theme.colorTextHeading,
      }}
    >
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      {MORE_SECTIONS.map(({ path, title }) => (
        <Stack.Screen key={path} name={path.slice(1)} options={{ title }} />
      ))}
      <Stack.Screen name="onboarding" options={{ title: 'Get Started' }} />
    </Stack>
  );
}
