import { useAuth } from '@clerk/expo';
import { Redirect, Stack } from 'expo-router';
import { ActivityIndicator, View } from 'react-native';

import { useTheme } from '../../theme';

/**
 * Signed-in screens, the same route group as apps/web/app/(authed)/ (ADR-050 decision 1). A
 * group adds nothing to the path, so `(authed)/index.tsx` is `/`. A signed-out visit to any
 * screen here goes to the sign-in screen.
 */
export default function AuthedLayout() {
  const { isLoaded, isSignedIn } = useAuth();
  const { theme } = useTheme();
  if (!isLoaded) {
    return (
      <View
        testID="auth-loading"
        style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colorBg }}
      >
        <ActivityIndicator color={theme.colorAccent} accessibilityLabel="Loading" />
      </View>
    );
  }
  if (!isSignedIn) return <Redirect href="/sign-in" />;
  return (
    <Stack screenOptions={{ headerShown: false }}>
      {/* A long page opened from home: the header names it, goes back, and keeps it clear of the status bar. */}
      <Stack.Screen
        name="physique"
        options={{
          headerShown: true,
          title: 'Physique',
          headerStyle: { backgroundColor: theme.colorSurface },
          headerTintColor: theme.colorTextHeading,
        }}
      />
      <Stack.Screen
        name="workout"
        options={{
          headerShown: true,
          title: 'Workout',
          headerStyle: { backgroundColor: theme.colorSurface },
          headerTintColor: theme.colorTextHeading,
        }}
      />
      <Stack.Screen
        name="proposed-additions"
        options={{
          headerShown: true,
          title: 'Proposed additions',
          headerStyle: { backgroundColor: theme.colorSurface },
          headerTintColor: theme.colorTextHeading,
        }}
      />
    </Stack>
  );
}
