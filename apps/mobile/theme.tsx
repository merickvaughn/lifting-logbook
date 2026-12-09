import { sharedTokens, themes, type ThemeTokens } from '@lifting-logbook/design-tokens';
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';

/**
 * The app's colors, from the shared token source (ADR-050 §5, #1635). Screens read colors
 * from `useTheme()`, never from literals, so the values can't drift from web's.
 *
 * The theme follows the device's light or dark setting (#1802): `navy-dark` when the device is
 * dark, `navy` otherwise. There is no in-app override yet, and no accent choice.
 */
export type Theme = typeof sharedTokens & ThemeTokens;

type Scheme = 'light' | 'dark';

type ThemeContextValue = { theme: Theme; scheme: Scheme };

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  // Anything but an explicit `dark` is light, including the `unspecified` (or, on older React
  // Native, `null`) a device reports when it has no setting.
  const scheme: Scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const value = useMemo(
    () => ({
      theme: { ...sharedTokens, ...themes[scheme === 'dark' ? 'navy-dark' : 'navy'] },
      scheme,
    }),
    [scheme],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const value = useContext(ThemeContext);
  if (value === null) {
    throw new Error('useTheme() must be called inside <ThemeProvider>');
  }
  return value;
}
