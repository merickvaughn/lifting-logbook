import { useAuth } from '@clerk/expo';
import { Redirect, Stack, usePathname } from 'expo-router';
import { ActivityIndicator, View } from 'react-native';

import { MORE_SECTIONS } from '../../lib/sections';
import { useTheme } from '../../theme';

// A screen opened straight from a link (`/settings`) still has the tabs under it to go back to.
export const unstable_settings = { initialRouteName: '(tabs)' };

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
