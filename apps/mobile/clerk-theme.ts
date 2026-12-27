import { themes, type ThemeTokens } from '@lifting-logbook/design-tokens';

/**
 * The colours of Clerk's native sign-in view (#3104), from the same tokens as the rest of the app
 * (ADR-050 §5). Clerk's config plugin reads them from a JSON file at prebuild, so `clerk-theme.json`
 * holds this function's output; `clerk-theme.test.ts` fails when the two differ. Regenerate it with
 * `UPDATE_CLERK_THEME=1 npx jest clerk-theme` from `apps/mobile`.
 */
export function clerkTheme() {
  return {
    colors: clerkColors(themes.navy),
    darkColors: clerkColors(themes['navy-dark']),
    // The app's buttons and fields round their corners by 8 dp.
    design: { borderRadius: 8 },
  };
}

function clerkColors(t: ThemeTokens) {
  return {
    primary: hex(t.colorAccent),
    primaryForeground: hex(t.colorOnAccent),
    background: hex(t.colorBg),
    foreground: hex(t.colorText),
    mutedForeground: hex(t.colorTextMuted),
    input: hex(t.colorSurface),
    inputForeground: hex(t.colorText),
    // A field's edge shows it is there, so it takes the 3:1 field border (SC 1.4.11).
    border: hex(t.colorBorderField),
    ring: hex(t.colorAccent),
    danger: hex(t.colorErrorText),
    muted: hex(t.colorSurfaceAlt),
    neutral: hex(t.colorBorderStrong),
    secondaryButtonBackground: hex(t.colorSurfaceAlt),
    secondaryButtonForeground: hex(t.colorText),
  };
}

/** Clerk accepts only six- or eight-digit hex, so `#fff` becomes `#ffffff`. */
export function hex(color: string): string {
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(color);
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toLowerCase();
  if (/^#([0-9a-f]{6}|[0-9a-f]{8})$/i.test(color)) return color.toLowerCase();
  throw new Error(`Clerk's theme takes hex colours only, not ${color}`);
}
