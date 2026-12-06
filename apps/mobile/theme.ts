import { DEFAULT_THEME, sharedTokens, themes } from '@lifting-logbook/design-tokens';

/**
 * The app's colors, from the shared token source (ADR-050 §5, #1635). Screens read colors
 * from here, never from literals, so the values can't drift from web's.
 *
 * Only the default theme for now. Choosing a theme, and dark mode (#963), will put this
 * behind a theme context.
 */
export const theme = { ...sharedTokens, ...themes[DEFAULT_THEME] };
