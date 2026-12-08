/**
 * The design tokens, one TypeScript source for web and mobile (ADR-050 §5, #1635).
 *
 * Each key is the camelCase form of a CSS custom property in
 * `apps/web/app/globals.css`: `colorTextInverted` is `--color-text-inverted`, `space10` is
 * `--space-10`, `fontSize2xl` is `--font-size-2xl`. Values are the CSS values verbatim, so
 * `scripts/check-design-tokens.mjs` can compare the two and fail CI when they differ.
 * Change a value here and in `globals.css` together.
 *
 * This file has no imports, and must keep none: the check transpiles it on its own.
 * It has no DOM or React dependency, so React Native reads it directly.
 *
 * Some values are CSS-only (`rem` sizes, `oklch()` colors, shadows, transitions). React
 * Native can't use those as they are; mobile reads the hex and `rgba()` colors.
 */

/** The `:root` tokens that are the same in every theme. */
export const sharedTokens = {
  // AI-suggested, unverified supplement fields (#1381).
  colorAi: '#7c3aed',
  // Typography
  fontSans:
    '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  fontSizeXs: '0.75rem',
  fontSizeSm: '0.875rem',
  fontSizeBase: '1rem',
  fontSizeLg: '1.125rem',
  fontSizeXl: '1.375rem',
  fontSize2xl: '1.75rem',
  fontWeightNormal: '400',
  fontWeightMedium: '500',
  fontWeightSemibold: '600',
  fontWeightBold: '700',
  lineHeightBase: '1.5',
  // Spacing scale (4px base)
  space1: '0.25rem',
  space2: '0.5rem',
  space3: '0.75rem',
  space4: '1rem',
  space5: '1.25rem',
  space6: '1.5rem',
  space8: '2rem',
  space10: '2.5rem',
  space12: '3rem',
  space16: '4rem',
  // Radius
  radiusSm: '4px',
  radiusMd: '6px',
  radiusLg: '8px',
  radiusFull: '9999px',
  // Shadows
  shadowSm: '0 1px 3px rgba(0, 0, 0, 0.08)',
  shadowMd: '0 4px 12px rgba(0, 0, 0, 0.12)',
  // Transitions
  transitionFast: '0.2s ease',
  transitionBase: '0.3s ease',
} as const;

/** The default theme; `globals.css` applies it to `:root` and `[data-theme="navy"]`. */
const navy = {
  colorText: '#1a1a1a',
  colorError: '#dc2626',
  colorWarnText: '#856404',
  colorTextInverted: '#fff',
  colorOnAccent: '#fff',
  colorOnSuccess: '#fff',
  colorBg: '#fafaf8',
  colorSurface: '#f8f9fa',
  colorSurfaceAlt: '#ecf0f1',
  colorBorder: '#ecf0f1',
  colorBorderStrong: '#ddd',
  colorTextMuted: '#7f8c8d',
  colorTextHeading: '#2c3e50',
  colorHeaderFrom: '#2c3e50',
  colorHeaderTo: '#34495e',
  colorAccent: '#3498db',
  colorAccentHover: '#2980b9',
  colorAccentGlow: 'rgba(52, 152, 219, 0.3)',
  colorAccentSoft: '#eef7fd',
  // Rest-timer phase colors (#958, #960): set (accent), rest, prep, activation and
  // overrun (error) must stay distinct within a theme.
  colorRest: '#27ae60',
  colorPrep: '#e0a800',
  colorActivation: '#8e44ad',
  // Macrocycle statuses at the import's Assign step (#1256).
  colorStatusCompleted: '#1e8449',
  colorStatusInProgress: '#2471a3',
  colorStatusOverran: '#b9770e',
  colorStatusAbandoned: '#5f6b6d',
  colorStatusUnknown: '#6c3483',
  colorStatusUnset: '#c0392b',
  // Phase types on the macrocycle plan (#1800); a deload phase uses the warn tokens.
  colorPhaseTraining: '#1d4ed8',
  colorPhaseTrainingBg: '#dbeafe',
  colorPhaseTest: '#b91c1c',
  colorPhaseTestBg: '#fee2e2',
  // Focus-work areas (#1058).
  colorAreaShoulders: 'oklch(0.5 0.13 245)',
  colorAreaBiceps: 'oklch(0.5 0.13 150)',
  colorAreaTriceps: 'oklch(0.5 0.13 25)',
  colorAreaBack: 'oklch(0.5 0.13 300)',
  colorAreaChest: 'oklch(0.5 0.13 200)',
  colorAreaCalves: 'oklch(0.5 0.13 70)',
  colorAreaGlutes: 'oklch(0.5 0.13 350)',
  colorAreaCore: 'oklch(0.5 0.13 115)',
  colorSuccess: '#27ae60',
  colorSuccessText: '#00b894',
  colorSuccessBg: '#a8e6cf',
  colorSuccessBorder: '#c3e6cb',
  colorErrorText: '#c0392b',
  colorErrorBg: '#fff5f5',
  colorWarnBg: '#fff3cd',
  colorWarnBorder: '#ffeaa7',
  colorInfoBg: '#ecf0f1',
  colorInfoText: '#2471a3',
  colorCompletedBg: '#f0fff0',
  colorUpcomingBg: '#fffdf0',
  colorUpcomingText: '#d63031',
  colorMissedBg: '#fff5f5',
  colorMissedBorder: '#f5c6cb',
} as const;

/** The tokens every theme defines. A theme missing one, or adding one, is a type error. */
export type ThemeTokens = { readonly [K in keyof typeof navy]: string };

const iron: ThemeTokens = {
  colorText: '#1a1a1a',
  colorError: '#dc2626',
  colorWarnText: '#856404',
  colorTextInverted: '#fff',
  colorOnAccent: '#1a1a1a',
  colorOnSuccess: '#1a1a1a',
  colorBg: '#ffffff',
  colorSurface: '#f5f5f5',
  colorSurfaceAlt: '#eeeeee',
  colorBorder: '#dddddd',
  colorBorderStrong: '#cccccc',
  colorTextMuted: '#6b7280',
  colorTextHeading: '#1a1a1a',
  colorHeaderFrom: '#1a1a1a',
  colorHeaderTo: '#2d2d2d',
  colorAccent: '#22c55e',
  colorAccentHover: '#16a34a',
  colorAccentGlow: 'rgba(34, 197, 94, 0.3)',
  colorAccentSoft: '#f0fdf4',
  // Blue, not green: this theme's accent is green (#958).
  colorRest: '#0284c7',
  colorPrep: '#d97706',
  // Violet: the one hue family the other dial phases leave free here (#960).
  colorActivation: '#7c3aed',
  colorStatusCompleted: '#15803d',
  colorStatusInProgress: '#0369a1',
  colorStatusOverran: '#b45309',
  colorStatusAbandoned: '#52525b',
  colorStatusUnknown: '#6d28d9',
  colorStatusUnset: '#dc2626',
  colorPhaseTraining: '#1d4ed8',
  colorPhaseTrainingBg: '#dbeafe',
  colorPhaseTest: '#b91c1c',
  colorPhaseTestBg: '#fee2e2',
  colorAreaShoulders: 'oklch(0.5 0.13 245)',
  colorAreaBiceps: 'oklch(0.5 0.13 150)',
  colorAreaTriceps: 'oklch(0.5 0.13 25)',
  colorAreaBack: 'oklch(0.5 0.13 300)',
  colorAreaChest: 'oklch(0.5 0.13 200)',
  colorAreaCalves: 'oklch(0.5 0.13 70)',
  colorAreaGlutes: 'oklch(0.5 0.13 350)',
  colorAreaCore: 'oklch(0.5 0.13 115)',
  colorSuccess: '#22c55e',
  colorSuccessText: '#16a34a',
  colorSuccessBg: '#f0fdf4',
  colorSuccessBorder: '#bbf7d0',
  colorErrorText: '#dc2626',
  colorErrorBg: '#fef2f2',
  colorWarnBg: '#fef9c3',
  colorWarnBorder: '#fde047',
  colorInfoBg: '#f5f5f5',
  colorInfoText: '#0369a1',
  colorCompletedBg: '#f0fdf4',
  colorUpcomingBg: '#fef9c3',
  colorUpcomingText: '#dc2626',
  colorMissedBg: '#fef2f2',
  colorMissedBorder: '#fecaca',
};

/** The theme names, as `globals.css` writes them in `[data-theme="…"]`. */
export const THEME_NAMES = ['navy', 'iron'] as const;
export type ThemeName = (typeof THEME_NAMES)[number];

/** The theme applied when none is chosen. */
export const DEFAULT_THEME: ThemeName = 'navy';

export const themes: { readonly [T in ThemeName]: ThemeTokens } = { navy, iron };
