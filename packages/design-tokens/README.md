# @lifting-logbook/design-tokens

The design tokens (colors, type scale, spacing, radius, shadows, transitions) as typed
TypeScript objects, the one source for web and mobile
([ADR-050](../../docs/adr/ADR-050-mobile-client-architecture.md) §5,
[#1635](https://github.com/merickvaughn/lifting-logbook/issues/1635)). `apps/mobile` imports it;
`apps/web` reads the same values from the custom properties in
[`apps/web/app/globals.css`](../../apps/web/app/globals.css).

## Entry points

One entry, `@lifting-logbook/design-tokens`, built from [`src/index.ts`](src/index.ts) to `dist/`.
It re-exports [`src/tokens.ts`](src/tokens.ts):

| # | Export | What it is |
|---|---|---|
| 1 | `sharedTokens` | The `:root` tokens that are the same in every theme |
| 2 | `themes` | `navy`, `iron` and their dark variants `navy-dark`, `iron-dark`, each a `ThemeTokens` object (ADR-057) |
| 3 | `ThemeTokens` | The keys every theme defines; a theme missing one is a type error |
| 4 | `THEME_NAMES`, `ThemeName` | The theme names, as `[data-theme="…"]` writes them |
| 5 | `DEFAULT_THEME` | `navy`, the theme `globals.css` applies to `:root` |

Keys are the camelCase form of the CSS name: `colorTextInverted` is `--color-text-inverted`,
`space10` is `--space-10`. Values are the CSS values as written, so some (`rem` sizes, `oklch()`
colors, shadows) are web-only; mobile uses the hex and `rgba()` colors.

## Keeping globals.css in step

`globals.css` is not generated. [`scripts/check-design-tokens.mjs`](../../scripts/check-design-tokens.mjs)
compares it with `src/tokens.ts` in CI and fails on any token, value or theme that differs. A token
change is made in both files. The CSS was kept hand-written rather than generated so its rationale
comments stay beside the values, and so the guards that read it
(`check-timer-phase-colors.mjs`, `check-macrocycle-status-colors.mjs`,
`check-css-custom-properties.mjs`) and web's build need no generation step.

## Testing

```bash
node scripts/check-design-tokens.mjs
node --test scripts/check-design-tokens.test.mjs
npm run typecheck -w @lifting-logbook/design-tokens
npm run lint -w @lifting-logbook/design-tokens
```

The package has no Jest tests: the check's tests load the real `tokens.ts`.

## Import rules

- **No imports at all in `src/tokens.ts`.** The check transpiles that one file on its own.
- **No DOM, React or Node dependency**, so it runs on React Native's Hermes engine. TypeScript
  enforces the DOM and Node halves: `tsconfig.base.json` sets `"lib": ["ES2020"]`, and
  `tsconfig.json` sets `"types": []`, as `@lifting-logbook/types` does
  ([#1640](https://github.com/merickvaughn/lifting-logbook/issues/1640)).
