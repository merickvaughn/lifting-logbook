import { ClerkProvider } from '@clerk/expo';
import { tokenCache } from '@clerk/expo/token-cache';
import { Stack } from 'expo-router';

import { resolveConfig } from '../config';
import { applyColorMode, readColorMode } from '../lib/colorMode';
import { ThemeProvider } from '../theme';

const { clerkPublishableKey } = resolveConfig();

// Before the first render, so a lifter who chose Light or Dark never sees the phone's setting
// flash first (Settings → Appearance, #3179).
applyColorMode(readColorMode());

/**
 * The root layout (ADR-050 decisions 1 and 2): every screen sits inside Clerk and the theme, so
 * colors follow the device's light or dark setting, or the lifter's choice in Settings →
 * Appearance. The token cache keeps the session in
 * expo-secure-store (the Android Keystore), so a signed-in user stays signed in across restarts.
 * Screens draw their own headers, unless a layout gives one the native header (`(authed)/_layout.tsx`).
 */
export default function RootLayout() {
  return (
    <ClerkProvider publishableKey={clerkPublishableKey} tokenCache={tokenCache}>
      <ThemeProvider>
        <Stack screenOptions={{ headerShown: false }} />
      </ThemeProvider>
    </ClerkProvider>
  );
}
