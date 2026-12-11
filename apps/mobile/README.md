# @lifting-logbook/mobile

The Lifting Logbook mobile app: React Native on Expo (SDK 55, React Native 0.83, React 19.2). It
is a placeholder today. Its one screen, [`app/(authed)/index.tsx`](app/(authed)/index.tsx), says
"Coming soon", and the app
depends only on `@lifting-logbook/types` and `@lifting-logbook/design-tokens`. The strategy is in
[ADR-008](../../docs/adr/ADR-008-mobile-strategy.md), how the app is built (navigation, auth,
storage, sync, theming, shared logic) is in
[ADR-050](../../docs/adr/ADR-050-mobile-client-architecture.md), and the mobile phase's preparatory work is
tracked in [#1617](https://github.com/merickvaughn/lifting-logbook/issues/1617).

## Entry points

| # | Path | What it is |
|---|---|---|
| 1 | [`app/`](app/) | The screens, routed by [Expo Router](https://docs.expo.dev/router/introduction/) from their file paths ([ADR-050](../../docs/adr/ADR-050-mobile-client-architecture.md) decision 1). The package `main` is `expo-router/entry` |
| 2 | [`app/_layout.tsx`](app/_layout.tsx) | The root layout: wraps every screen in the theme |
| 3 | [`app/(authed)/`](app/(authed)/) | Signed-in screens, the same route group as `apps/web/app/(authed)/`; the group adds nothing to the path, so `(authed)/index.tsx` is `/` |
| 4 | [`app.json`](app.json) | Expo app configuration |
| 5 | [`theme.tsx`](theme.tsx) | The theme context: `ThemeProvider` and `useTheme()`, with colors from `@lifting-logbook/design-tokens` that follow the device's light or dark setting |
| 6 | [`jest.config.js`](jest.config.js) | Jest on the `jest-expo` preset |
| 7 | [`scripts/generate-route-types.mjs`](scripts/generate-route-types.mjs) | Writes Expo Router's typed-route declarations for `typecheck` |

Typed routes are on (`experiments.typedRoutes` in `app.json`), so a `<Link>` or `router.push` to a
path with no screen fails `npm run typecheck -w @lifting-logbook/mobile`. The declarations live in
the gitignored `.expo/types/` and `expo-env.d.ts`; `expo start` writes them, and the `typecheck`
script writes them first with `scripts/generate-route-types.mjs`, so CI needs no dev server.

React Native, Expo and Expo Router are hoisted to the repo-root `node_modules`, so the root
`package.json` pins `react` to this app's exact version; otherwise the hoisted packages resolve a
different React from the app's and the bundle loads two. Bump the two pins together.

Start the Expo dev server with `npm run dev -w @lifting-logbook/mobile` (or the `android`, `ios`
and `web` scripts in [`package.json`](package.json)).

## Testing

```bash
npm test -w @lifting-logbook/mobile
npm run lint -w @lifting-logbook/mobile
```

Tests run on [`jest-expo`](https://docs.expo.dev/develop/unit-testing/) with
[React Native Testing Library](https://callstack.github.io/react-native-testing-library/).
`jest-expo` is built on Jest 29, so this workspace has its own Jest 29 rather than the root's
Jest 30. `react-test-renderer` is pinned to exactly the `react` version; bump the two together,
or React Native Testing Library fails with "Incompatible React versions".

`npm run typecheck -w @lifting-logbook/mobile` type-checks the app and its tests through
`tsconfig.typecheck.json`, which resolves `@lifting-logbook/design-tokens` and
`@lifting-logbook/types` to their source so no build is needed first. The root
`npm run typecheck` runs it too.

The app follows the device's light or dark setting through `app.json`'s
`userInterfaceStyle: "automatic"`. Android development and production builds apply that setting
only with `expo-system-ui` installed, which is why it is a dependency
([Expo color themes](https://docs.expo.dev/develop/user-interface/color-themes/)).

The splash screen is set by the
[`expo-splash-screen`](https://docs.expo.dev/versions/latest/sdk/splash-screen/) config plugin in
`app.json`, with a light and a `dark` background. [`splash.test.ts`](splash.test.ts) holds both to
the design tokens' `colorBg`.

## Import rules

The app runs on Hermes, which has no Node built-ins, no `Buffer` and no DOM.

- **Workspace packages built to run on Hermes:** `@lifting-logbook/types`,
  `@lifting-logbook/design-tokens`, `@lifting-logbook/core` (the root barrel),
  `@lifting-logbook/api-client` and `@lifting-logbook/view-models` (screen data built from API
  responses). Add each to `package.json` before importing it; today `types` and `design-tokens`
  are there.
- **Colors come from `useTheme()` in [`theme.tsx`](theme.tsx)**, never a literal in a screen, so
  they can't drift from web's and they follow the device's dark setting ([ADR-050](../../docs/adr/ADR-050-mobile-client-architecture.md) §5).
- **Never import `@lifting-logbook/core/csv`.** It loads `csv-parse`, which needs `Buffer`
  ([#1618](https://github.com/merickvaughn/lifting-logbook/issues/1618)).
- **Never import from `apps/api` or `apps/web`.** Shared code goes in a `packages/*` workspace.
- **Call the API through `@lifting-logbook/api-client`**, passing a `baseUrl` and a
  `getAuthHeaders()` for the mobile app's auth, rather than writing `fetch` calls by hand.
