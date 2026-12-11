import { Stack } from 'expo-router';

import { ThemeProvider } from '../theme';

/**
 * The root layout (ADR-050 decision 1): every screen sits inside the theme, so colors follow the
 * device's light or dark setting. Screens draw their own headers for now.
 */
export default function RootLayout() {
  return (
    <ThemeProvider>
      <Stack screenOptions={{ headerShown: false }} />
    </ThemeProvider>
  );
}
