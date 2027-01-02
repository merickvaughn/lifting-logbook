# ADR-050: Mobile Client Architecture — Navigation, Auth, Storage, Sync, Theming and Shared Logic

**Status:** Accepted
**Date:** 2026-12-05
**Issue:** [#1622](https://github.com/merickvaughn/lifting-logbook/issues/1622) (part of [#1617](https://github.com/merickvaughn/lifting-logbook/issues/1617), finding 24)
**Related:** [ADR-005](ADR-005-authentication-strategy.md) (Clerk, `IAuthProvider`), [ADR-008](ADR-008-mobile-strategy.md) (React Native first, then Kotlin; this ADR amends its navigation bullet), [ADR-032](ADR-032-cloud-run-api-public-invoker.md) (the API answers clients directly), [ADR-035](ADR-035-client-side-rest-timer-state.md) (rest timer state)

---

## Context

`apps/mobile` is an Expo SDK 55 / React Native 0.83 shell with the New Architecture on. It has one
screen, "Coming soon", and depends only on `@lifting-logbook/types`. [ADR-008](ADR-008-mobile-strategy.md)
chose React Native with Expo for the first mobile client, but it doesn't say how the app is built.
Without a decision, the first feature PRs would each make these choices on the spot:

- how screens are routed;
- how the app signs in and hands a token to `createApiClient` in `packages/api-client`;
- where local state is stored, given that the rest timer needs a storage interface
  ([#1617](https://github.com/merickvaughn/lifting-logbook/issues/1617) finding 4);
- whether sets can be logged offline, which needs API primitives that don't exist yet (finding 9);
- how screens get colors, when the design tokens exist only as CSS in `apps/web/app/globals.css`
  (finding 5);
- which logic mobile shares with web, when about 4,000 lines of pure view-model logic live in
  `apps/web` (finding 3).

Phase 1 of #1617 has made the shared packages usable from Hermes: `csv-parse` is off `packages/core`'s
root barrel ([#1618](https://github.com/merickvaughn/lifting-logbook/issues/1618)), `packages/api-client`
no longer assumes the DOM ([#1619](https://github.com/merickvaughn/lifting-logbook/issues/1619)), and
the API is getting a list of Clerk authorized parties
([#1620](https://github.com/merickvaughn/lifting-logbook/issues/1620)).

## Decision

### 1. Navigation: Expo Router

Screens are files under `apps/mobile/app/`, routed by [Expo Router](https://docs.expo.dev/router/introduction/).
Route groups mirror `apps/web/app/` where a screen exists on both, for example `(authed)/` for
signed-in screens, so the same feature has the same path on web and mobile. Every screen is
deep-linkable without a hand-written linking table, and typed routes catch a broken link at
`tsc` time. The Expo Router entry (`expo-router/entry`) replaces `index.ts` and `App.tsx`.

**Rejected: React Navigation configured in code**, as ADR-008 originally listed. It works, but it
needs a navigator tree and a linking config kept by hand, and the two drift: a screen added to the tree but not to the linking config is
reachable in the app and not from a link. A file-based router also matches how `apps/web` is laid
out, so a contributor finds a screen in the same place on both. This ADR amends ADR-008's "Uses
React Navigation for routing" bullet.

**As built (#2047):** the home screen is `app/(authed)/index.tsx`, at `/`, inside the root layout's
`ThemeProvider`. Typed routes are generated before `tsc` by `apps/mobile/scripts/generate-route-types.mjs`,
which calls the generator `expo start` uses, so CI type-checks links without a dev server. Expo Router
and React Native hoist to the repo root, so the root `package.json` pins `react` to the app's version;
without that pin npm gives the hoisted packages a newer React and the bundle carries two.

**Amendment (#3128, 2026-12-27): bottom tabs under a stack.** For feature parity with the web
([#3127](https://github.com/merickvaughn/lifting-logbook/issues/3127)), the signed-in app is five
bottom tabs, the layout the owner chose: Today, Workout, History, Physique and More. More lists
Programs, Calendar, Supplements, Import, Settings and Glossary, then Sign out. `(authed)/_layout.tsx`
is a stack whose first screen is the `(tabs)` group ([Expo Router tabs](https://docs.expo.dev/router/advanced/tabs/));
a screen opened from a tab, such as one in More's list, is pushed over the tabs with a header that
goes back. The tab screens sit in `(authed)/(tabs)/`, and every screen keeps the web page's path
(`/workout`, `/physique`, `/programs`), since groups add nothing to the path: App Links (#3117) and
the placeholders' Open on the web both rely on that. A place not built yet is a placeholder naming
its parity stream, listed in `apps/mobile/lib/sections.ts`.

- **Rejected: four tabs** (History under More) and **Programs in place of Physique.** Both were put
  to the owner with a mockup. Five is the most a bottom bar holds
  ([Material 3 navigation bar](https://m3.material.io/components/navigation-bar/guidelines)), so
  promoting a place later means demoting one.
- **Rejected: More's screens as hidden tabs** (`href: null`). They would keep the tab bar but get no
  back header, and Android's Back would leave More's list.
- **Rejected: a stack inside the More tab** (`/more/programs`). Its paths would differ from the web's,
  which App Links and Open on the web need to match.

### 2. Auth: `@clerk/expo` feeding `getAuthHeaders`

The app signs in with Clerk's Expo SDK, [`@clerk/expo`](https://clerk.com/docs/quickstarts/expo)
(the package formerly published as `@clerk/clerk-expo`). `ClerkProvider` gets the `tokenCache` from
`@clerk/expo/token-cache`, which keeps the session in the device keychain or keystore through
`expo-secure-store`.

The app creates one api-client with `createApiClient({ baseUrl, getAuthHeaders })`.
`getAuthHeaders` calls Clerk's `getToken()` on each request and returns
`{ Authorization: 'Bearer <token>' }`, or `{}` when signed out, the same scheme the web browser path
uses (the API is publicly invocable, [ADR-032](ADR-032-cloud-run-api-public-invoker.md), so mobile
needs no Cloud Run identity token). Because `getToken` comes from a hook, a provider component at
the root of the app hands it to the client; screens never read tokens themselves. `getToken`
serves a cached token and makes a network request only once that token has expired (Clerk's
[Session object](https://clerk.com/docs/expo/reference/objects/session.md)), so the client never
caches one itself.

The API side is unchanged: the `IAuthProvider` adapter ([ADR-005](ADR-005-authentication-strategy.md))
verifies the token, and the mobile client is one more authorized party in the list #1620 adds.

**Rejected: our own token handling**, for example storing a session token in AsyncStorage and
calling Clerk's Frontend API with `fetch`. It would put a credential in unencrypted storage and
reimplement refresh, which ADR-005 chose a managed provider to avoid. **Also rejected: signing in
through a WebView that loads the web app's sign-in page**, which would reuse web's cookies but gives
a native app no token it can send, and Clerk's native SDK is the supported path.

**As built (#2049):** the client comes from a `useApiClient()` hook in `apps/mobile/api.ts`, not a
provider component: it reads `getToken` from Clerk's `useAuth()` and memoizes one client on it, so
screens still never see a token. The API needed no change. A token from a native app carries no
`azp` claim, and Clerk's verification accepts such a token whatever the authorized-party list says,
so there is no mobile entry to add. Sign-in is a one-time code sent by email, the only email first
factor the Clerk instances have on, so the app never handles a password. Which deployed environment
a build talks to is `apps/mobile/config.ts`, picked by `EXPO_PUBLIC_APP_ENV` and holding only public
values; staging is the only entry until production's Clerk instance is checked for native sign-in.
Clerk's packages ask for React `~19.2.3` while Expo SDK 55 ships 19.2.0, so the root pins
`react-dom` to 19.2.0 beside `react`: `@clerk/react` imports `react-dom` when it loads, and React
refuses to run beside a `react-dom` of another version.

**Amendment (#3104, 2026-12-26): sign-in by email link, through Clerk's native view.** The owner
asked for a link to tap in the email instead of a code to type. Clerk's JavaScript custom flows don't
take an email link on native, so the sign-in screen now renders Clerk's prebuilt `AuthView` (from
`@clerk/expo/native-components`, backed by the `@clerk/expo-native-components` module and the Clerk
Android SDK) in `signIn` mode, preferring the link. The link opens Clerk's Frontend API in the
browser, which verifies it and offers "Return to app" through `clerk://<package>.callback`. The
Android SDK registers that intent filter, and production allowlists it as a redirect URL. The SDK
then exchanges the verified sign-in for a session that `@clerk/expo` sees, so `useAuth()`, the
token cache and the API client are unchanged. The code stays one tap away ("Use another method").
The view takes its colours from `apps/mobile/clerk-theme.json`, which the `@clerk/expo` config
plugin copies into the build. A test regenerates it from the design tokens and fails when it drifts,
so decision 5's single token source still holds. Both Clerk instances list `email_link` as a sign-in
strategy, so the web sign-in also sends a link first. The owner approved that for production, and
renamed the production Clerk application to "Lifting Logbook", which the view shows as its heading.
Production keeps Clerk's default "Require the same device and browser" setting for email links (read
in the dashboard on 2026-12-26), so a sign-in someone else starts with the lifter's address can't
finish on their device when the lifter taps the link. The plugin runs with `appleSignIn: false`, since
the app has no Apple sign-in and the entitlement would only make iOS signing fail. The view's
JavaScript wrapper (`@clerk/expo`) and its native module (`@clerk/expo-native-components`, pinned
exactly) are upgraded together, and the link sign-in is checked on the emulator after each upgrade:
the unit tests replace the view with a mock, so only that run exercises it. A change to either
package, or to `clerk-theme.json`, needs a new build, since the module and theme are native.
**Rejected:** an App Link on `liftinglogbook.com` that fills the code, which needs Clerk's paid
email templates; native Google sign-in, left for #3105; and clipboard autofill of the code, which
still takes three or four taps. Clerk's view brings its own layout, wording and "Secured by Clerk"
footer, which the app can theme but not rewrite.

**Amendment (#3207, 2026-12-28): the sign-in view makes accounts too.** For parity with the web,
whose Clerk `<SignIn />` offers sign-up, the native view now runs in `signInOrUp` mode: an email
with no account makes one, so a new lifter can start in the app (#3073). Both Clerk instances
already have sign-up mode `public` (read 2026-12-28), so this opens no door the web doesn't. Their
sign-up settings, shared with the web, require a password and confirm the address with an emailed
code only (`auth_password.required`, `auth_email.verification_strategies: ["email_code"]`), so a
new account types a password once in Clerk's view; Clerk keeps it, the phone doesn't, and later
sign-ins take the link. A link-only sign-up would need both instances changed, for the web too.
The footer's link to the web's sign-in page goes, and its words say what a new email asks for. **Rejected:** a separate sign-up screen in `signUp` mode, which makes
a lifter choose before Clerk can tell them whether the address has an account; and keeping the web
link, which sends a new lifter out of the app and back.

**Amendment (#2997, 2026-12-27): web pages the app opens are signed in.** The app still opens some
web pages in the phone's browser (the measurement form, Physique settings, focus setup), and that
browser has no session, so each started at the sign-in page. Before opening one, the app now asks
the API for a Clerk sign-in token (`POST /web-sign-in-tokens`), which the API creates with its secret
key through the Backend API for the user whose session token it has just verified, valid for 60
seconds and redeemable once
([Clerk: sign-in tokens](https://clerk.com/docs/reference/backend-api/tag/Sign-in-Tokens)). The app
opens `/sign-in/from-app?to=<path>#ticket=<token>` on the web. That public page takes the token from
the fragment, which the browser never sends to a server, so it stays out of Cloud Run's request logs;
removes it from the address bar; redeems it with the `ticket` strategy; and goes on to `to`, which
must be a path on the same site, checked after the URL is parsed. A refused or missing token, or a
Clerk script that hasn't loaded in 10 seconds, opens the sign-in page, which returns to `to`. When the
app can't get a token within 5 seconds, it opens the page as before. A sign-in token skips every
sign-in factor, which is safe only because the route takes no user id (it signs in the caller, who
already holds a session) and only the app may call it: a session token carrying an authorized party
(`azp`), which is a browser's, is refused, so a leaked browser token, which lives about a minute,
can't be turned into a new week-long web session.
*(Superseded for a signed-in browser by the #3321 amendment below, which asks which account to
use.)* A browser already signed in goes straight on and keeps its account, even when it differs from the
app's. That is deliberate: it means no link can switch a signed-in browser to another account (login
cross-site request forgery). Its cost is that a lifter whose browser is signed in to a second
account lands in that one. A browser that is signed out can still be signed in to whichever account
a link's token is for. Someone with their own account could mint a token and send it within the
minute it lives, and the victim would then be working in the sender's account. That risk is
accepted: the web app shows which account is signed in on every page, nothing of the victim's is
exposed, and ruling it out would need a step on every hand-off (binding the token to the phone that
asked for it, or a "Continue as" confirmation).
**Rejected:** native screens for each destination, which would rebuild a 1,268-line measurement
tab, a 494-line settings form and about 2,000 lines of focus setup, and leave every later web link
with the same problem; and an in-app web view, which has no session either.

**Amendment (#3321, 2026-12-30): a signed-in browser asks which account.** The cost accepted above
showed up in use: a tester signed in to the app as a new account tapped Import on the web, and the
phone's browser, still signed in to another account, opened that account's dashboard, where an
import would have gone into the wrong account. The owner chose to ask the lifter rather than keep
the browser's account silently. The app now adds its user's Clerk user id to the fragment as an
account hint (`#ticket=<token>&user=<id>`), which, like the token, never reaches a server and leaves
the address bar with it. When a signed-in browser receives a ticket, the page compares its own
user with the hint. If they match, it goes straight on as before. If they differ, or there is no
hint, it asks "Continue as <the browser's email address>" or "Switch to the account signed in to
the app". Continuing never redeems the ticket. Switching signs the browser out without leaving the
page (Clerk's `signOut` with a callback instead of a redirect), redeems the ticket and goes on; if
the redeem fails, it opens the sign-in page, never the old account. A link still can't switch a
signed-in browser without the lifter choosing to, so the protection against login cross-site
request forgery stands. The hint is not authenticated, but a forged one can only skip the question
when it names the browser's own account, which keeps that account. A lifter with one account never
sees the question.
**Rejected:** switching silently, which lets anyone who sends a signed-in lifter a fresh link switch
that browser to the sender's account; a banner naming the account the page opened in, which leaves
the wrong-account action one tap away; and binding the token to the phone that asked for it, which
needs device registration.

**Amendment (#3117, 2026-12-27): `liftinglogbook.com/physique` opens the app.** The owner asked
that site links open the app when it is installed. A production build declares a verified Android
App Link ([Android: verify App Links](https://developer.android.com/training/app-links/verify-android-applinks))
for `https://liftinglogbook.com/physique` only, through the `plugins/with-app-links.js` config
plugin, and the web app serves the matching Digital Asset Links file at
`/.well-known/assetlinks.json`, public in its middleware, naming the package and the release key's
SHA-256 fingerprint ([Google: Digital Asset Links](https://developers.google.com/digital-asset-links/v1/getting-started)).
Expo Router routes the incoming path to the screen of the same name. A signed-out visit to a
signed-in screen now goes to sign-in with the page in `to`, and sign-in returns there, following
only a path inside the app (`lib/return-path.ts`); before, it always landed on Today, which lost the
link's page (found in the #3117 emulator check). The app claims only paths it
shows and never opens in the browser itself: it sends lifters to the web home page to set up a
program and to the web workout page for lifts it can't log, so claiming `/` or the workout pages
would loop those buttons back into the app (owner decision). A path joins the list when its screen
no longer sends lifters to the same page on the web. Only a production build declares the link:
staging and production release builds share the package name and signing key, so a staging build
would otherwise verify too and open production links on staging data (owner decision). A new
signing key means a new fingerprint in the web file and a web deploy. If verification fails,
Android opens the link in the browser, as before.
**Rejected:** claiming `/` and the workout pages, with the app's own web buttons opening a Chrome
Custom Tab, which App Links don't intercept (more links open the app, but every web page the app
opens sits in an in-app tab); letting both builds claim the link; and a route handler for the
file, whose content never changes per request.

### 3. Local storage: AsyncStorage, behind an async key-value port

Non-secret local state (timer settings, the in-flight timer run, an unsubmitted workout draft) goes
through one port, exported from `packages/core`'s root barrel (core has no `ports/` directory
today; #1634 picks the module):

```typescript
interface KeyValueStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}
```

Mobile implements it with [`@react-native-async-storage/async-storage`](https://docs.expo.dev/versions/latest/sdk/async-storage/),
and web implements it over `localStorage`, resolving at once. Keys keep ADR-035's versioned names
(`ll.timer.v1`), so the same normalizer reads either platform's data. Callers keep ADR-035's rule
that a storage failure fails open and doesn't go through `logClientError`. Secrets never go through
this port: the Clerk session lives in `expo-secure-store` (decision 2).

Extracting the timer onto this port is [#1634](https://github.com/merickvaughn/lifting-logbook/issues/1634).
Moving timer settings to the server, which would make this port matter less for them, stays
[#962](https://github.com/merickvaughn/lifting-logbook/issues/962).

**Rejected: [MMKV](https://github.com/margelo/react-native-mmkv).** It's much faster and synchronous,
but this app stores a few small JSON values, where the speed doesn't show. It is native code, so it
needs a development build rather than Expo Go for every contributor from the first screen. And a
synchronous port would not fit `expo-secure-store` or a future SQLite queue, which are both async.
If a measured hot path ever needs synchronous reads, an MMKV implementation of the same port can
replace AsyncStorage without touching callers.

### 4. Offline logging and sync: online-only writes for now; sync gets its own ADR

The first mobile releases write only while online. A set the API hasn't accepted stays on screen
with an error and a retry, and the unsubmitted inputs are kept as a draft through the storage port
(as web does, [#878](https://github.com/merickvaughn/lifting-logbook/issues/878)), so closing the app
loses nothing. There is no background queue that replays writes.

Offline logging is deferred to its own ADR, [#1632](https://github.com/merickvaughn/lifting-logbook/issues/1632).
It needs API primitives that don't exist: client-generated record IDs, `updatedAt` and `deletedAt`
(tombstones), idempotency keys on writes, a delta endpoint, and pagination for `lift-records`. Where
the client queue is stored ([`expo-sqlite`](https://docs.expo.dev/versions/latest/sdk/sqlite/) is the
likely choice) is part of that ADR, not this one. [ADR-051](ADR-051-offline-logging-and-sync.md)
now decides all of these, `expo-sqlite` for the queue included.

**Rejected: a client outbox now, against the current API.** Without idempotency keys, replaying a
`POST /lift-records` after a timeout whose request did reach the server logs the set twice, and
without tombstones a client can't learn that a record was deleted elsewhere. Retrofitting those
rules onto data a client already queued would be harder than designing them first.

### 5. Theming: one TypeScript source for the tokens

Design tokens get a TypeScript source in a shared workspace module that exports each theme (`navy`,
`iron`) as a typed object. Mobile reads those objects into `StyleSheet` values through a theme
context; web's `globals.css` theme blocks are generated from them, or checked against them in CI.
The existing guards (`check-timer-phase-colors.mjs`, `check-macrocycle-status-colors.mjs`,
`check-css-custom-properties.mjs`) keep reading `globals.css`, so they cover both platforms once the
CSS comes from the shared source. The work is [#1635](https://github.com/merickvaughn/lifting-logbook/issues/1635);
dark mode stays [#963](https://github.com/merickvaughn/lifting-logbook/issues/963), and the system
scheme is read with React Native's [`useColorScheme`](https://reactnative.dev/docs/appearance) when
it lands.

Until #1635 lands, every color in `apps/mobile` comes from one theme module in the app, never a
literal in a screen, so replacing that module's body with the shared source is a one-file change.

**As built (#1635):** the module is `packages/design-tokens`, and `apps/mobile/theme.ts` reads it.
`globals.css` is checked, not generated: `scripts/check-design-tokens.mjs` fails CI when its token
blocks differ from the TypeScript source. Generating it would have moved the token blocks, and the
rationale comments beside them, out of `globals.css`, and given web's build and the three guards a
generation step to depend on.

**As built (#1802):** `apps/mobile/theme.tsx` is the theme context. Its `ThemeProvider` reads
`useColorScheme()` and supplies `navy-dark` when the device is dark and `navy` otherwise (a `null`
scheme counts as light); screens read colors with `useTheme()`. `app.json` sets
`userInterfaceStyle` to `automatic`, without which `useColorScheme()` always reports light. There is
no in-app override yet, because mobile has no settings screen.

**Dark mode (#1801):** web's dark modes are themes of their own, `navy-dark` and `iron-dark`, in the
same module. See [ADR-057](ADR-057-color-mode-as-dark-theme-variants.md).

**Rejected: copying the values into a mobile constants file.** The copy would drift, and none of the
guards above would see it. **Also rejected: a cross-platform styling library** (for example
NativeWind or Tamagui). Web styles with CSS modules, not utility classes, so it would add a compiler
step and a second styling model to mobile without sharing anything with web.

### 6. Shared logic: `core`, `api-client`, `types`, and a view-model package

Mobile takes:

- **`packages/types`**: the wire types, as today.
- **`packages/api-client`**: every API call, through the one client from decision 2. Mobile never
  calls `fetch` against the API itself.
- **`packages/core`**: domain rules (progression, training-max math, the catalog, the timer's pure
  half in `src/timer/`) and the storage port from decision 3. CSV parsing stays on its subpath,
  `@lifting-logbook/core/csv`, which mobile doesn't import.
- **A shared view-model package** (for example `packages/view-models`): the pure functions that turn
  API responses into what a screen shows, which today live in `apps/web/lib` (`workoutPlan`,
  `programs`, `supplementsView`, `focusWorkout`, `timerPlan` and others). Each module **moves** there
  from `apps/web`, with its tests, when mobile first needs it, and web imports it from the package.
  The package has no React or DOM dependency. This is [#1633](https://github.com/merickvaughn/lifting-logbook/issues/1633).

React hooks and components are not shared: each app keeps its own UI and calls the shared pure
functions. Mobile never imports from `apps/web`.

**Rejected: copying a module from `apps/web/lib` into `apps/mobile`** when a screen needs it. It is
the quickest path for one screen, and with 4,000 lines in play it is how the two apps' rules would
diverge. **Also rejected: putting view-model logic in `packages/core`.** Core holds domain rules that
don't depend on the API's wire shapes; view models are built from those shapes and change with the
screens, so they would make core change for every UI tweak.

### 7. Native code the app owns: local Expo modules (amendment, #3082, 2027-01-01)

**Context.** The workout timer has to keep running, vibrating and showing its phase with the app in
the background and the screen off (#3068, #3082). React Native pauses JavaScript timers in the
background. Android 14 lets a lifter swipe away any ongoing notification that isn't a foreground
service's. No Expo SDK library runs a foreground service.

**Decision.** When the app needs Android behaviour that no Expo library gives, it writes a
**local Expo module** in `apps/mobile/modules/<name>/`, in Kotlin, through the
[Expo Modules API](https://docs.expo.dev/modules/overview/). It's autolinked, so it adds no npm
dependency and no config plugin. The first is `modules/workout-timer`:
- a [foreground service](https://developer.android.com/develop/background-work/services/fgs) of type
  `specialUse`, with a partial wake lock capped at 4 hours;
- an ongoing notification, whose countdown Android draws itself, and whose buttons come back to
  JavaScript as events.

**The native side holds no timer logic.** It sends JavaScript a one-second heartbeat while the app
isn't in front, and JavaScript runs the same `core` timer it runs in the foreground (decision 6). A
module is native code, so a change to it needs a new development build. Tests cover its JavaScript
side, with the module mocked, and an emulator check covers the Kotlin.

**Rejected:**
- **[Notifee](https://notifee.app/react-native/docs/android/foreground-service)**, a third-party
  notification library with a foreground service. It's one more native dependency tied to the Expo
  SDK version, and it isn't in Expo's SDK. The timer needs only a small part of it.
- **`expo-notifications` on its own.** It posts notifications but can't run a foreground service,
  so the notification could be swiped away and the JavaScript timer would still stop in the
  background.
- **A native schedule of phase ends.** The Kotlin side would compute when each phase ends and fire
  the alerts itself. That is a second timer state machine to keep in step with `core`'s, and every
  timer feature would need it twice.

**Amendment: the timer's sounds (#3082, 2027-01-01).** The same module plays the rest timer's
sounds. The tones stay data in `packages/view-models` (`TIMER_SOUND_RECIPES`): each cue is a list of
oscillators with a pitch, start, length, peak and shape, which the web renders with Web Audio
oscillators and the module renders to 16-bit PCM and plays through an
[`AudioTrack`](https://developer.android.com/reference/android/media/AudioTrack). The module draws
the web's envelope (a 10 ms rise, then an exponential ring-down, or a held peak and a 20 ms release),
and a band-limited square wave, so a cue sounds the same on both. JavaScript still decides every cue,
from `core`'s `timerTickCue` on the tick; in the background the service's heartbeat runs that tick,
as it does for the vibration, and the service keeps the process alive and awake. JavaScript passes
the volume and the With music playing setting, which maps to
[audio focus](https://developer.android.com/media/optimize/audio-focus): mix asks for none, lower the
music asks to duck it, and pause the music asks for transient focus. Focus is taken once the track
is built and kept for 1.5 s after a cue, so a countdown's ticks and the end sound after them lower or
pause the music once rather than every second. A failed track gives focus back. Each cue is
rendered once per volume and kept. The sounds play at the media
volume. The phase said aloud (#3396, through `expo-speech`) waits for the end sound that leads into
it, or takes its place with Keep the beep off, as on the web.

Rejected for the sounds:
- **`expo-audio` playing recorded files.** It is one more native dependency, the tones would be
  recorded twice (once per pitch and length), and a change to a recipe would mean new files.
- **The service playing each phase end by itself**, from the `endsAt` it already has. It would need
  each phase's countdown, tick and end sounds and the last phase's done sound, which is `core`'s
  `timerTickCue` again in Kotlin: the second state machine rejected above.

## Consequences

### Positive

- The first mobile feature PRs inherit each choice, so reviews are about the feature.
- Web and mobile share one client, one set of domain rules and, as modules move, one set of
  view-model rules; a fix lands on both.
- The token never sits in unencrypted storage, and nothing in the app reimplements refresh.
- Online-only writes can't double-log a set, and the sync ADR designs its rules before any client
  data depends on them.

### Negative / Risks

- Mobile can't log a set without a connection until #1632 and the API changes it calls for ship. A
  lifter in a gym with no signal keeps a draft and retries.
- Every mobile feature that needs web view-model logic first moves that logic, which makes the first
  PRs bigger and touches web.
- An async storage port changes ADR-035's synchronous `localStorage` reads on web; #1634 has to keep
  the timer's restore after a reload and avoid a hydration mismatch.
- Expo Router and `@clerk/expo` are two more dependencies tied to the Expo SDK version, so an SDK
  upgrade has to move them together.
- None of this TypeScript sharing helps ADR-008's Kotlin phase, which reuses only the API contract.

## References

- [Android — Verify Android App Links](https://developer.android.com/training/app-links/verify-android-applinks) — the verified link that opens `/physique` in the app (#3117 amendment).
- [Google — Digital Asset Links: getting started](https://developers.google.com/digital-asset-links/v1/getting-started) — the `assetlinks.json` file the web app serves to verify it (#3117 amendment).
- [Clerk Backend API — Sign-in Tokens](https://clerk.com/docs/reference/backend-api/tag/Sign-in-Tokens) — the one-time token the app's web pages are opened with (#2997 amendment).
- [Expo — Introduction to Expo Router](https://docs.expo.dev/router/introduction/) — file-based routing in `app/`, and every screen deep-linkable by default (decision 1).
- [React Navigation — Getting Started](https://reactnavigation.org/docs/getting-started) — the navigation library configured in code, the option rejected (decision 1).
- [Expo — JavaScript tabs](https://docs.expo.dev/router/advanced/tabs/) — the `Tabs` layout, and a stack around a tabs group for screens opened over the tabs (decision 1, #3128 amendment).
- [Material Design 3 — Navigation bar guidelines](https://m3.material.io/components/navigation-bar/guidelines) — three to five destinations in a bottom navigation bar (decision 1, #3128 amendment).
- [Clerk — Expo Quickstart](https://clerk.com/docs/quickstarts/expo) — installing `@clerk/expo`, `ClerkProvider` and the `tokenCache` from `@clerk/expo/token-cache` (decision 2).
- [Clerk — Expo SDK reference](https://clerk.com/docs/references/expo/overview) — the SDK's hooks and components (decision 2).
- [Clerk — Sign-up and sign-in options (Expo)](https://clerk.com/docs/guides/configure/auth-strategies/sign-up-sign-in-options.md?sdk=expo) — email links on native work only through the native `AuthView`, not JavaScript custom flows (decision 2, #3104 amendment).
- [Clerk — AuthView (Expo)](https://clerk.com/docs/expo/reference/native-components/auth-view.md) — the native sign-in view, its `mode` and `preferredEmailStrategy` props (decision 2, #3104 amendment).
- [Clerk — Session object (Expo)](https://clerk.com/docs/expo/reference/objects/session.md) — `getToken()` serves a cached token and fetches a new one only once it has expired (decision 2).
- [Expo — SecureStore](https://docs.expo.dev/versions/latest/sdk/securestore/) — encrypted key-value storage in the keychain or keystore, where the session token is kept (decisions 2 and 3).
- [Expo — AsyncStorage](https://docs.expo.dev/versions/latest/sdk/async-storage/) — unencrypted, persistent, async key-value storage, included in Expo Go (decision 3).
- [react-native-mmkv](https://github.com/margelo/react-native-mmkv) — the synchronous native store rejected (decision 3).
- [Expo — Introduction to development builds](https://docs.expo.dev/develop/development-builds/introduction/) — what native modules outside Expo Go require (decision 3).
- [Expo — SQLite](https://docs.expo.dev/versions/latest/sdk/sqlite/) — the likely store for an offline queue, left to #1632 (decision 4).
- [Expo — Expo Modules API: overview](https://docs.expo.dev/modules/overview/) — the local module the app writes for native behaviour no library gives (decision 7).
- [Android — Foreground services overview](https://developer.android.com/develop/background-work/services/fgs) — the service that keeps the timer running and its notification up with the app in the background (decision 7).
- [Notifee — Android foreground service](https://notifee.app/react-native/docs/android/foreground-service) — the third-party library rejected (decision 7).
- [Android — AudioTrack](https://developer.android.com/reference/android/media/AudioTrack) — plays the timer's tones as PCM the module renders (decision 7, #3082 sounds amendment).
- [Android — Manage audio focus](https://developer.android.com/media/optimize/audio-focus) — how the timer's sounds lower or pause other apps' music (decision 7, #3082 sounds amendment).
- [Expo — Audio (expo-audio)](https://docs.expo.dev/versions/latest/sdk/audio/) — the audio library rejected for the timer's sounds (decision 7, #3082 sounds amendment).
- [React Native — Appearance](https://reactnative.dev/docs/appearance) — `useColorScheme`, for when dark mode lands (decision 5).
- [React Native — Introduction](https://reactnative.dev/docs/0.83/getting-started) — React Native 0.83, the version `apps/mobile` uses.
- [Expo — Documentation](https://docs.expo.dev) — the Expo SDK 55 managed workflow `apps/mobile` is built on.
