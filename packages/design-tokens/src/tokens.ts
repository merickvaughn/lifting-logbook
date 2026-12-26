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
  // White on a fill that is dark enough in every theme: the wizard banner, a program's purpose
  // tag and a switch knob (#1801). `colorTextInverted` flips with the color mode; this doesn't.
  colorOnFill: '#fff',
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
  // The edge of an input, select or textarea: 3:1 on every surface (SC 1.4.11, #2231).
  colorBorderField: '#7b8a8b',
  colorTextMuted: '#5f6b6d',
  colorTextHeading: '#2c3e50',
  colorHeaderFrom: '#2c3e50',
  colorHeaderTo: '#34495e',
  // The gradient of the "Lifting Logbook" wordmark, which is text on the page (#1801).
  colorBrandFrom: '#2c3e50',
  colorBrandTo: '#34495e',
  // AI-suggested, unverified supplement fields (#1381).
  colorAi: '#7c3aed',
  colorAccent: '#2471a3',
  colorAccentText: '#2471a3',
  // A non-text mark (focus ring, selected edge, progress, dot, stroke): 3:1 on the page, SC 1.4.11 (#1946).
  colorAccentMark: '#2471a3',
  colorAccentHover: '#1f618d',
  colorAccentGlow: 'rgba(36, 113, 163, 0.3)',
  colorAccentSoft: '#eef7fd',
  // Rest-timer phase colors (#958, #960, #3064): set (accent), rest, prep, activation, lift change and
  // overrun (error) must stay distinct within a theme.
  colorRest: '#27ae60',
  colorPrep: '#e0a800',
  colorActivation: '#8e44ad',
  colorLiftChange: '#c2185b',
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
  colorAreaShoulders: 'oklch(0.45 0.13 245)',
  colorAreaBiceps: 'oklch(0.45 0.13 150)',
  colorAreaTriceps: 'oklch(0.45 0.13 25)',
  colorAreaBack: 'oklch(0.45 0.13 300)',
  colorAreaChest: 'oklch(0.45 0.13 200)',
  colorAreaCalves: 'oklch(0.45 0.13 70)',
  colorAreaGlutes: 'oklch(0.45 0.13 350)',
  colorAreaCore: 'oklch(0.45 0.13 115)',
  colorAreaQuads: 'oklch(0.45 0.13 47)',
  colorAreaHamstrings: 'oklch(0.45 0.13 272)',
  colorAreaForearms: 'oklch(0.45 0.13 325)',
  colorAreaQuality: 'oklch(0.45 0.03 260)',
  colorSuccess: '#1e8449',
  colorSuccessText: '#14633a',
  colorSuccessMark: '#1e8449',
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
  colorError: '#c11d1d',
  colorWarnText: '#856404',
  colorTextInverted: '#fff',
  colorOnAccent: '#1a1a1a',
  colorOnSuccess: '#1a1a1a',
  colorBg: '#ffffff',
  colorSurface: '#f5f5f5',
  colorSurfaceAlt: '#eeeeee',
  colorBorder: '#dddddd',
  colorBorderStrong: '#cccccc',
  colorBorderField: '#858585',
  colorTextMuted: '#5f6673',
  colorTextHeading: '#1a1a1a',
  colorHeaderFrom: '#1a1a1a',
  colorHeaderTo: '#2d2d2d',
  colorBrandFrom: '#1a1a1a',
  colorBrandTo: '#2d2d2d',
  colorAi: '#7c3aed',
  colorAccent: '#22c55e',
  colorAccentText: '#15703a',
  // A non-text mark (focus ring, selected edge, progress, dot, stroke): 3:1 on the page, SC 1.4.11 (#1946).
  colorAccentMark: '#15803d',
  colorAccentHover: '#16a34a',
  colorAccentGlow: 'rgba(34, 197, 94, 0.3)',
  colorAccentSoft: '#f0fdf4',
  // Blue, not green: this theme's accent is green (#958).
  colorRest: '#0284c7',
  colorPrep: '#d97706',
  // Violet: the one hue family the other dial phases leave free here (#960).
  colorActivation: '#7c3aed',
  colorLiftChange: '#db2777',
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
  colorAreaShoulders: 'oklch(0.45 0.13 245)',
  colorAreaBiceps: 'oklch(0.45 0.13 150)',
  colorAreaTriceps: 'oklch(0.45 0.13 25)',
  colorAreaBack: 'oklch(0.45 0.13 300)',
  colorAreaChest: 'oklch(0.45 0.13 200)',
  colorAreaCalves: 'oklch(0.45 0.13 70)',
  colorAreaGlutes: 'oklch(0.45 0.13 350)',
  colorAreaCore: 'oklch(0.45 0.13 115)',
  colorAreaQuads: 'oklch(0.45 0.13 47)',
  colorAreaHamstrings: 'oklch(0.45 0.13 272)',
  colorAreaForearms: 'oklch(0.45 0.13 325)',
  colorAreaQuality: 'oklch(0.45 0.03 260)',
  colorSuccess: '#22c55e',
  colorSuccessText: '#15703a',
  colorSuccessMark: '#15803d',
  colorSuccessBg: '#f0fdf4',
  colorSuccessBorder: '#bbf7d0',
  colorErrorText: '#c11d1d',
  colorErrorBg: '#fef2f2',
  colorWarnBg: '#fef9c3',
  colorWarnBorder: '#fde047',
  colorInfoBg: '#f5f5f5',
  colorInfoText: '#0369a1',
  colorCompletedBg: '#f0fdf4',
  colorUpcomingBg: '#fef9c3',
  colorUpcomingText: '#c11d1d',
  colorMissedBg: '#fef2f2',
  colorMissedBorder: '#fecaca',
};

/**
 * The dark variant of `navy` (#1801, ADR-057). A color mode is a theme of its own, named
 * `<accent>-dark`, so every guard that walks the `[data-theme]` blocks checks it too.
 */
const navyDark: ThemeTokens = {
  colorText: '#e8eaed',
  colorError: '#f87171',
  colorWarnText: '#f0cf70',
  colorTextInverted: '#14181d',
  colorOnAccent: '#0f1419',
  colorOnSuccess: '#0f1419',
  colorBg: '#14181d',
  colorSurface: '#1b2027',
  colorSurfaceAlt: '#252c35',
  colorBorder: '#2c343f',
  colorBorderStrong: '#3d4754',
  colorBorderField: '#6b7a8c',
  colorTextMuted: '#9aa5b1',
  colorTextHeading: '#f1f3f5',
  colorHeaderFrom: '#243342',
  colorHeaderTo: '#2f4256',
  colorBrandFrom: '#dbe4ee',
  colorBrandTo: '#a9bdd2',
  colorAi: '#b794f6',
  colorAccent: '#4aa3e0',
  colorAccentText: '#4aa3e0',
  // A non-text mark (focus ring, selected edge, progress, dot, stroke): 3:1 on the page, SC 1.4.11 (#1946).
  colorAccentMark: '#4aa3e0',
  colorAccentHover: '#6bb7ea',
  colorAccentGlow: 'rgba(74, 163, 224, 0.35)',
  colorAccentSoft: '#17303f',
  colorRest: '#4cc47a',
  colorPrep: '#e8b931',
  colorActivation: '#bd85d6',
  colorLiftChange: '#f06292',
  colorStatusCompleted: '#4cc47a',
  colorStatusInProgress: '#5aaee6',
  colorStatusOverran: '#e0a030',
  colorStatusAbandoned: '#9aa8ab',
  colorStatusUnknown: '#b794d8',
  colorStatusUnset: '#f0766a',
  colorPhaseTraining: '#93c5fd',
  colorPhaseTrainingBg: '#1e2f4f',
  colorPhaseTest: '#fca5a5',
  colorPhaseTestBg: '#45201f',
  colorAreaShoulders: 'oklch(0.76 0.12 245)',
  colorAreaBiceps: 'oklch(0.76 0.12 150)',
  colorAreaTriceps: 'oklch(0.76 0.12 25)',
  colorAreaBack: 'oklch(0.76 0.12 300)',
  colorAreaChest: 'oklch(0.76 0.12 200)',
  colorAreaCalves: 'oklch(0.76 0.12 70)',
  colorAreaGlutes: 'oklch(0.76 0.12 350)',
  colorAreaCore: 'oklch(0.76 0.12 115)',
  colorAreaQuads: 'oklch(0.76 0.12 47)',
  colorAreaHamstrings: 'oklch(0.76 0.12 272)',
  colorAreaForearms: 'oklch(0.76 0.12 325)',
  colorAreaQuality: 'oklch(0.76 0.03 260)',
  colorSuccess: '#4cc47a',
  colorSuccessText: '#4fd1b0',
  colorSuccessMark: '#4cc47a',
  colorSuccessBg: '#1d4434',
  colorSuccessBorder: '#2c5c45',
  colorErrorText: '#f8877c',
  colorErrorBg: '#331b1b',
  colorWarnBg: '#33290f',
  colorWarnBorder: '#6b5618',
  colorInfoBg: '#252c35',
  colorInfoText: '#7cc0ee',
  colorCompletedBg: '#16261d',
  colorUpcomingBg: '#2b2713',
  colorUpcomingText: '#ff8a80',
  colorMissedBg: '#331b1b',
  colorMissedBorder: '#6a3030',
};

/**
 * The dark variant of `iron`: neutral greys and the green accent. A key not listed here is
 * `navy-dark`'s, and `globals.css` spells it out, so changing one means editing both CSS blocks.
 */
const ironDark: ThemeTokens = {
  ...navyDark,
  colorText: '#ececec',
  colorTextInverted: '#121212',
  colorOnAccent: '#0f1a12',
  colorOnSuccess: '#0f1a12',
  colorBg: '#121212',
  colorSurface: '#1c1c1c',
  colorSurfaceAlt: '#262626',
  colorBorder: '#303030',
  colorBorderStrong: '#444444',
  colorBorderField: '#757575',
  colorTextMuted: '#a1a1aa',
  colorTextHeading: '#fafafa',
  colorHeaderFrom: '#242424',
  colorHeaderTo: '#333333',
  colorBrandFrom: '#fafafa',
  colorBrandTo: '#c9c9c9',
  colorAccent: '#22c55e',
  colorAccentText: '#22c55e',
  // A non-text mark (focus ring, selected edge, progress, dot, stroke): 3:1 on the page, SC 1.4.11 (#1946).
  colorAccentMark: '#22c55e',
  colorAccentHover: '#4ade80',
  colorAccentGlow: 'rgba(34, 197, 94, 0.35)',
  colorAccentSoft: '#14271b',
  // Blue, not green, as in `iron`: the accent is green (#958).
  colorRest: '#38bdf8',
  colorPrep: '#fbbf24',
  colorActivation: '#a78bfa',
  colorLiftChange: '#f472b6',
  colorStatusCompleted: '#4ade80',
  colorStatusInProgress: '#38bdf8',
  colorStatusOverran: '#f59e0b',
  colorStatusAbandoned: '#a1a1aa',
  colorStatusUnknown: '#a78bfa',
  colorStatusUnset: '#f87171',
  colorSuccess: '#22c55e',
  colorSuccessText: '#4ade80',
  colorSuccessMark: '#22c55e',
  colorSuccessBg: '#14311f',
  colorSuccessBorder: '#1f5134',
  colorInfoBg: '#262626',
  colorCompletedBg: '#14271b',
};

/** The theme names, as `globals.css` writes them in `[data-theme="…"]`. */
export const THEME_NAMES = ['navy', 'iron', 'navy-dark', 'iron-dark'] as const;
export type ThemeName = (typeof THEME_NAMES)[number];

/** The theme applied when none is chosen. */
export const DEFAULT_THEME: ThemeName = 'navy';

export const themes: { readonly [T in ThemeName]: ThemeTokens } = {
  navy,
  iron,
  'navy-dark': navyDark,
  'iron-dark': ironDark,
};
