# ADR-057: Color Mode Is a Set of Dark Theme Variants

**Status:** Accepted
**Date:** 2026-12-08
**Issue:** [#1801](https://github.com/merickvaughn/lifting-logbook/issues/1801) (part of [#963](https://github.com/merickvaughn/lifting-logbook/issues/963))
**Related:** [ADR-050](ADR-050-mobile-client-architecture.md) §5 (one TypeScript source for the tokens)

---

## Context

`apps/web` had two light themes, `navy` and `iron`, which differ by accent and are selected by
`<html data-theme="…">`. It ignored the device's dark setting. Adding dark mode raises a second
axis, light or dark, beside the accent.

## Decision

1. **Each dark mode is a theme of its own**, named `<accent>-dark`: `navy-dark` and `iron-dark`,
   with a `[data-theme="…"]` block in `globals.css` that sets
   [`color-scheme: dark`](https://developer.mozilla.org/en-US/docs/Web/CSS/color-scheme), and a
   matching entry in `packages/design-tokens`. The token and color guards walk those blocks, so
   they check the dark themes without being rewritten.
2. **The page follows the device by default** through
   [`prefers-color-scheme`](https://www.w3.org/TR/mediaqueries-5/#prefers-color-scheme). Settings →
   Appearance overrides it with Auto, Light or Dark.
3. **The choice is kept in `localStorage`** (`color-mode`, beside the accent's `theme`). There is
   no API change and no sync between devices.
4. **An inline `<head>` script applies the theme before first paint** and again when the device
   setting changes. `apps/web/lib/color-mode.ts` holds the rule; the script repeats it, and a unit
   test runs both over every combination.
5. **A color that must not flip with the mode has its own token.** `--color-text-inverted` is the
   opposite of the text color, so it is dark in a dark theme. White on a fill that is dark in every
   theme uses `--color-on-fill`.

## Rejected

| # | Alternative | Why it lost |
|---|---|---|
| 1 | `[data-theme="navy"][data-color-scheme="dark"]` compound selectors | Every guard's block parser would need changing, and `check-timer-phase-colors.mjs` would read the compound block as a second `navy` |
| 2 | CSS [`light-dark()`](https://www.w3.org/TR/css-color-5/#light-dark) in each token | Two values per token in `tokens.ts`, which mobile can't consume as they are, and the guards would have to parse the function |
| 3 | One dark palette replacing the accent | A lifter using `iron` would lose the green accent in dark |
| 4 | `@media (prefers-color-scheme: dark)` with no script | Can't express an explicit Light or Dark without repeating every block |

## Consequences

- A new token goes in four theme blocks. `check-design-tokens.mjs` and
  `check-css-custom-properties.mjs` fail on a missing or mismatched one.
- The server can't know the choice, so the theme is set in the browser only.
- Components Clerk draws (sign-in, the user menu) keep Clerk's own light styling.
- Mobile still reads `DEFAULT_THEME` until
  [#1802](https://github.com/merickvaughn/lifting-logbook/issues/1802).

## References

- [Media Queries Level 5 — `prefers-color-scheme`](https://www.w3.org/TR/mediaqueries-5/#prefers-color-scheme)
- [MDN — `color-scheme`](https://developer.mozilla.org/en-US/docs/Web/CSS/color-scheme)
- [CSS Color Module Level 5 — `light-dark()`](https://www.w3.org/TR/css-color-5/#light-dark)
- [WCAG 2.2 — 1.4.3 Contrast (Minimum)](https://www.w3.org/TR/WCAG22/#contrast-minimum) and [1.4.11 Non-text Contrast](https://www.w3.org/TR/WCAG22/#non-text-contrast)
