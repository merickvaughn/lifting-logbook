import * as SecureStore from 'expo-secure-store';
import { Appearance } from 'react-native';

/**
 * The lifter's light or dark choice on this phone (#3179), the web's Settings → Appearance
 * (`apps/web/lib/color-mode.ts`): `auto` follows the phone, `light` and `dark` override it. Like
 * the web's, the choice stays on the device and isn't sent to the API.
 *
 * It overrides the phone's setting for the whole app through React Native's `Appearance`, so
 * `useColorScheme()`, and with it `useTheme()`, native dialogs and the keyboard, all follow it.
 */
export const COLOR_MODES = ['auto', 'light', 'dark'] as const;
export type ColorMode = (typeof COLOR_MODES)[number];

/** The key in expo-secure-store; the web keeps its choice under the same name. */
const KEY = 'color-mode';

/** The stored choice, or `auto` when there is none, it is unknown, or the store can't be read. */
export function readColorMode(): ColorMode {
  try {
    const stored = SecureStore.getItem(KEY);
    return COLOR_MODES.find((mode) => mode === stored) ?? 'auto';
  } catch (e) {
    console.warn('[color-mode] could not read the stored choice; following the phone', e);
    return 'auto';
  }
}

/** Makes the app wear `mode`: `auto` hands the choice back to the phone. */
export function applyColorMode(mode: ColorMode): void {
  Appearance.setColorScheme(mode === 'auto' ? 'unspecified' : mode);
}

/**
 * Applies `mode` at once and keeps it for the next start. Returns false when it couldn't be kept,
 * so the screen can say it will be lost on restart; the app wears it either way.
 */
export function chooseColorMode(mode: ColorMode): boolean {
  applyColorMode(mode);
  try {
    SecureStore.setItem(KEY, mode);
    return true;
  } catch (e) {
    console.warn('[color-mode] could not keep the choice', e);
    return false;
  }
}
