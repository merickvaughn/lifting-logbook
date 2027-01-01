# @lifting-logbook/mobile

The Lifting Logbook mobile app: React Native on Expo (SDK 55, React Native 0.83, React 19.2). It
signs in with Clerk and reads from the API: the sign-in screen, [`app/sign-in.tsx`](app/sign-in.tsx),
signs in with a link sent by email. Signed in, five bottom tabs
([`app/(authed)/(tabs)/_layout.tsx`](app/(authed)/(tabs)/_layout.tsx), #3128) hold Today (the Up next workout,
the latest weigh-in and the macrocycle's weeks), the current Workout, History, Physique and More, which lists the rest and Sign out.
History shows Lift History, TM Timeline and Macrocycles (#3148), with a set's edit and delete and an import's undo (#3267); its Measurements view and most places in More are placeholders until their mobile parity stream builds them;
Settings is a hub of the web's settings sections (#3160), each now a screen in the app: Units,
Weight Rounding and Appearance (#3179), Schedule, Progression and Equipment (#3375), and Physique
and Lift Aliases (#3378), with the rest built by the streams that own them
([#3127](https://github.com/merickvaughn/lifting-logbook/issues/3127)). The strategy is in
[ADR-008](../../docs/adr/ADR-008-mobile-strategy.md), how the app is built (navigation, auth,
storage, sync, theming, shared logic) is in
[ADR-050](../../docs/adr/ADR-050-mobile-client-architecture.md), and the mobile phase's preparatory work is
tracked in [#1617](https://github.com/merickvaughn/lifting-logbook/issues/1617).

## Entry points

| Path | What it is |
|---|---|
| [`app/`](app/) | The screens, routed by [Expo Router](https://docs.expo.dev/router/introduction/) from their file paths ([ADR-050](../../docs/adr/ADR-050-mobile-client-architecture.md) decision 1). The package `main` is `expo-router/entry` |
| [`app/_layout.tsx`](app/_layout.tsx) | The root layout: wraps every screen in Clerk (session kept in `expo-secure-store`) and the theme, and applies the color mode chosen in Settings → Appearance before the first screen draws (#3179) |
| [`app/(authed)/`](app/(authed)/) | Signed-in screens, the same route group as `apps/web/app/(authed)/`; groups add nothing to the path, so `(authed)/(tabs)/index.tsx` is `/`. Its layout sends a signed-out visit to `/sign-in`, and is a stack: the tabs at its bottom, and screens opened from a tab (`programs.tsx`, `settings.tsx` and the rest of More) pushed over them with a header that goes back. Each screen's path is the web page's, so a placeholder opens the same page on the web |
| [`app.json`](app.json) | Expo app configuration |
| [`theme.tsx`](theme.tsx) | The theme context: `ThemeProvider` and `useTheme()`, with colors from `@lifting-logbook/design-tokens` that follow the device's light or dark setting, or the Light or Dark chosen in Settings → Appearance |
| [`jest.config.js`](jest.config.js) | Jest on the `jest-expo` preset |
| [`scripts/generate-route-types.mjs`](scripts/generate-route-types.mjs) | Writes Expo Router's typed-route declarations for `typecheck` |
| [`app/sign-in.tsx`](app/sign-in.tsx) | Sign-in with a link sent by email, in Clerk's native view (`AuthView`, #3104), coloured from `clerk-theme.json`; no password is typed or stored |
| [`config.ts`](config.ts) | Which environment a build talks to: its API URL, web app URL and Clerk publishable key, all public values, picked by `EXPO_PUBLIC_APP_ENV` (default `staging`) |
| [`auth.ts`](auth.ts), [`api.ts`](api.ts) | The auth-header strategy (the Clerk session token as a bearer header) and `useApiClient()`, the one API client |
| [`components/Button.tsx`](components/Button.tsx) | The shared button, at least 48 dp tall. A disabled one is drawn in grey, not faded, so its label stays readable in both themes ([#2201](https://github.com/merickvaughn/lifting-logbook/issues/2201)). `accessibilityLabel` names the item a short label acts on, such as Edit beside a lift ([#2881](https://github.com/merickvaughn/lifting-logbook/issues/2881)) |
| [`components/Screen.tsx`](components/Screen.tsx) | The frame every screen draws in: themed background, padding, centred content that moves above the keyboard and scrolls. Wrap a new screen in it rather than a bare `View`, so its form buttons stay visible with the keyboard open. A view inside asks it to scroll that view into sight with `useShowView()` ([#2528](https://github.com/merickvaughn/lifting-logbook/issues/2528)); [`lib/showInScroll.ts`](lib/showInScroll.ts) works out how far |
| [`app/(authed)/(tabs)/physique.tsx`](app/(authed)/(tabs)/physique.tsx) | The Physique page ([#2277](https://github.com/merickvaughn/lifting-logbook/issues/2277)): the web page's findings from the same view-model, list first. A finding's focus button opens Focus work in the app. The app has no measurement form or Physique settings yet, so those buttons open the web pages at `config.ts`'s `webUrl`, signed in through `open-web.ts`, and coming back to the app reads the findings again |
| [`components/PhysiqueBodyMap.tsx`](components/PhysiqueBodyMap.tsx) | The simplified body map: front and back figures drawn with plain views, hidden from screen readers, and a labelled button for every area they draw, saying its state in words ([#2529](https://github.com/merickvaughn/lifting-logbook/issues/2529)). Choosing an area opens its newest sizes and findings under its button and scrolls them into view |
| [`scripts/build-android-release.mjs`](scripts/build-android-release.mjs), [`scripts/apk-bundle-env.js`](scripts/apk-bundle-env.js) | The Android release build (`npm run android:release`), and the check it runs afterwards: `apk-bundle-env.js` reads which environment an APK's bundle was built for, and you can also run it on any APK ([#3102](https://github.com/merickvaughn/lifting-logbook/issues/3102)) |
| [`app/(authed)/(tabs)/workout.tsx`](app/(authed)/(tabs)/workout.tsx), [`workout.ts`](workout.ts) | The Workout screen ([#3054](https://github.com/merickvaughn/lifting-logbook/issues/3054)): the last workout logged while it isn't ended (under way, #2850), else Up next, with each lift's warm-ups and working sets from `@lifting-logbook/view-models/logger`, and a Log per set. Open the timer, at the top, times the workout (`components/timer/`). Online only (ADR-050 §4): a failed Log keeps the set with its reason and resends under the same idempotency key. `workout.ts` makes the reads and decides which lifts the phone can log. Modifications and drop or rest-pause sets log on a lift's card, a superset or circuit on one group card round by round, and a complex on its own card ([#3107](https://github.com/merickvaughn/lifting-logbook/issues/3107)). A lift's own card adds a set past the plan with Add a set, the web's + Set, held while the screen shows the workout ([#3330](https://github.com/merickvaughn/lifting-logbook/issues/3330)); the rest (a group with a time cap, extra lifts outside the day's program, and a bodyweight lift with no weigh-in) link to the workout on the web |
| [`components/SetRow.tsx`](components/SetRow.tsx) | One working set on the Workout screen: its plan, weight and reps fields opened at the plan, and its Log, Retry or logged state |
| [`workoutApi.stub.ts`](workoutApi.stub.ts) | The stubbed API the Workout screen's tests run against: a small program, its dashboard and the answers to a Log |
| [`app/(authed)/(tabs)/`](app/(authed)/(tabs)/) | The five tabs (#3128): `index.tsx` (Today), `workout.tsx`, `history.tsx`, `physique.tsx` and `more.tsx`. A tab bar holds five at most; a new place goes in More's list, [`lib/sections.ts`](lib/sections.ts) |
| [`components/`](components/) `Card`, `TextField`, `SegmentedControl`, `ListRow`, `LoadState` (`ErrorRetry`), `Placeholder`, `TabIcon`, `SettingsForm`, `EquipmentChoice`, `RadioOption` | The shared building blocks (#3128). `RadioOption` is one option of a radio group, with an optional hint (#3449). Use them in a new screen rather than restyling a panel, field, choice, list row or load state. A `ListRow` or `Button` that opens a web page takes `opensBrowser` (link role, ↗). `SettingsForm` is one settings card with its Save, saving, Saved. and error states (#3179); `savedText` and `afterSaved` say more than "Saved." when a save does more (#3375). `EquipmentChoice` is the "I have everything" or "Only what I tick" checklist, the web's component of the same name (#3375) |
| [`lib/`](lib/) `useLatestRequest`, `useUserSettings`, `openWeb`, `sections`, `settings`, `colorMode`, `useVolumeInputs` | Only the newest read may set state; the lifter's settings and weight unit; open a web page by its path; the places not built yet, with the stream that builds each; the Settings hub's rows (#3160); and the Auto, Light or Dark override, kept in `expo-secure-store` on this phone only, as the web keeps it in the browser (#3179). A settings section built in the app has its screen at `app/(authed)/settings/<slug>.tsx` (beside the hub's `settings.tsx`, setting its own header title) and its full path in `IN_APP_SETTINGS`; a test fails if a listed path has no screen. `useVolumeInputs` reads the lifter's muscle settings and custom lifts for weekly set counts, with the web's time limit, once a program's details open ([#3241](https://github.com/merickvaughn/lifting-logbook/issues/3241)) |
| [`open-web.ts`](open-web.ts), [`open-in-browser.ts`](open-in-browser.ts) | Opening a web page in the phone's browser. `useOpenWeb()` opens one of the lifter's own pages signed in: it asks the API for a one-time sign-in token and opens the web's `/sign-in/from-app` page with it ([#2997](https://github.com/merickvaughn/lifting-logbook/issues/2997)), or the plain page when no token can be had; the Physique screen uses it, and the other screens' `lib/openWeb` links move to it in [#3131](https://github.com/merickvaughn/lifting-logbook/issues/3131). `openInBrowser()` opens any address, giving it in an alert when no browser opens |
| [`app/(authed)/proposed-additions.tsx`](app/(authed)/proposed-additions.tsx) | The Proposed additions screen ([#2881](https://github.com/merickvaughn/lifting-logbook/issues/2881)), opened from the More tab: the lifter's proposed additions under the custom program each names, then those naming none, grouped by `@lifting-logbook/view-models/proposedAdditions` as the web lists them. Adding, editing and removing an entry is kept at once, as on web; removing asks first. Promoting an entry into a program and moving a lift out of one are the program editor's (`program-editor.tsx`), which My Programs opens; a save there, or coming back to the app, reads the list again |
| [`components/ProposedAdditionForm.tsx`](components/ProposedAdditionForm.tsx) | Adding or editing a proposed addition: a lift found by typing part of its name (the catalog and the lifter's custom lifts), a program or none, one of that program's saved days or any day, and a note |
| [`plugins/with-app-links.js`](plugins/with-app-links.js) | The App Link ([#3117](https://github.com/merickvaughn/lifting-logbook/issues/3117)): a production build opens `https://liftinglogbook.com/physique` in the app; a staging build claims no link, since both builds share the package and key. A new path joins `APP_LINK_PATHS` only once its screen no longer sends lifters to that page on the web, or the button would reopen the app. The web app serves the matching `/.well-known/assetlinks.json`, which names the release key's SHA-256 fingerprint |
| [`app/(authed)/(tabs)/history.tsx`](app/(authed)/(tabs)/history.tsx), [`lib/useHistory.ts`](lib/useHistory.ts) | The History tab ([#3148](https://github.com/merickvaughn/lifting-logbook/issues/3148)): Lift History with search and a lift filter, TM Timeline and Macrocycles for a chosen program, shaped by `@lifting-logbook/view-models/history` as on web. `useHistory` makes the reads; a failed optional read or refresh keeps what is shown and says so. Measurements is `WeighInsView.tsx` and `MeasurementCharts.tsx`, with their charts |
| [`components/ChoiceSheet.tsx`](components/ChoiceSheet.tsx), [`components/history/HistoryItems.tsx`](components/history/HistoryItems.tsx) | `ChoiceSheet`: a button that opens a bottom sheet of radio choices, for a list too long for a segmented control. `HistoryItems`: the History tab's set, training-max and macrocycle cards, and the PR badge |
| [`app/(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/manage-lifts/`](app/(authed)/macrocycle/) | Manage Lifts for one workout ([#3168](https://github.com/merickvaughn/lifting-logbook/issues/3168)): `index.tsx` lists the day's lifts, each with Replace and Remove, and Add Lift; `pick.tsx` is the picker those open, which saves the pick and returns with what changed. Each write sends the macrocycle's id; Add Lift and Replace also send an idempotency key kept for a retry, and Remove sends none, as on the web. Edit opens the lift's settings on the web until the mobile lift editor |
| [`components/LiftPicker.tsx`](components/LiftPicker.tsx) | The reusable lift picker: a search over the lifts given, matching any spelling, with the lifts the lifter's equipment allows first and what each other one needs. Its `onPick` saves; while it runs the rows are disabled, and a failure is shown with the rows open to pick again. It knows nothing about workouts, so another screen can pass its own `onPick` |
| [`lib/manageLifts.ts`](lib/manageLifts.ts), [`lib/program.ts`](lib/program.ts), [`lib/macrocycleChanged.ts`](lib/macrocycleChanged.ts) | `manageLifts` makes Manage Lifts' reads (the workout and the complexes and custom lifts it names, the lift catalog and the lifter's equipment). `program` is the one place the lifter's program is worked out (`programOf`, `readProgram`, falling back to 5-3-1 as the web does), and `macrocycleChanged` the one list of refusals that say a workout's macrocycle changed since it was read: every screen uses these rather than its own copy ([#3183](https://github.com/merickvaughn/lifting-logbook/issues/3183)) |
| [`lib/idempotencyKeys.ts`](lib/idempotencyKeys.ts) | Idempotency keys for writes a lifter may retry (#1662), as web's `lib/idempotencyKeys.ts`: one per whole request, kept for the app's life so a retry from a screen opened again sends the same key, dropped on success or a 422, and ignored after 10 minutes. A closed app forgets them |
| [`components/VolumeSummary.tsx`](components/VolumeSummary.tsx) | Weekly working sets with a Muscles / Patterns control, the web's `VolumeSummary` on a phone, from `@lifting-logbook/view-models/volume`; each row is one line for TalkBack, such as "Chest, Sets / week: 9" ([#3241](https://github.com/merickvaughn/lifting-logbook/issues/3241)) |
| [`app/(authed)/non-cycle/[workoutNum].tsx`](app/(authed)/non-cycle/), [`components/NonCycleSetItem.tsx`](components/NonCycleSetItem.tsx) | A non-cycle workout ([#3240](https://github.com/merickvaughn/lifting-logbook/issues/3240)), at the web's paths: `/non-cycle/new` and `/non-cycle/N` are one screen file. The first set saved starts the workout and the screen changes its route parameter to the number, as the web replaces its address; later sets send an idempotency key. Opened from the Workout tab and from History's non-cycle links. Finish workout waits for the write in flight, then asks the training-max question (`MaxResetSheet`); Add to your macrocycle moves the workout into the current macrocycle and opens the Workout tab ([#3265](https://github.com/merickvaughn/lifting-logbook/issues/3265)). Groups, complexes and drop sets are on the web for now ([#3239](https://github.com/merickvaughn/lifting-logbook/issues/3239)) |
| [`app/(authed)/settings/training-maxes.tsx`](app/(authed)/settings/training-maxes.tsx), [`lib/useTrainingMaxes.ts`](lib/useTrainingMaxes.ts), [`components/trainingMaxes/`](components/trainingMaxes/) | Settings → Training Maxes ([#3163](https://github.com/merickvaughn/lifting-logbook/issues/3163)): the web page's cards in its order (lifts without a max, the maxes, imports with an Undo asked first, the max history, the rep-max calculator), from `@lifting-logbook/view-models/trainingMaxes`. Maxes are saved unrounded in each max's stored unit |
| [`components/MissingMaxRow.tsx`](components/MissingMaxRow.tsx) | One lift without a training max: its estimate or last logged set, a field opened at it, and Set up, Don't ask again or Ask again. Built to be reused wherever the app offers to set a missing max |
| [`app/(authed)/settings/strength-goals.tsx`](app/(authed)/settings/strength-goals.tsx), [`lib/useStrengthGoals.ts`](lib/useStrengthGoals.ts), [`components/strengthGoals/`](components/strengthGoals/) | Settings → Strength Goals ([#3165](https://github.com/merickvaughn/lifting-logbook/issues/3165)): the web page's parts in its order (the body weight with Record new weight, a goal card per lift with a training max, the goals no card reaches), from `@lifting-logbook/view-models/strengthGoals`. A goal saves and removes under the lift spelling it is stored by (#1135) |
| [`app/(authed)/settings/data.tsx`](app/(authed)/settings/data.tsx), [`components/data/`](components/data/), [`lib/shareFile.ts`](lib/shareFile.ts) | Settings → Data ([#3233](https://github.com/merickvaughn/lifting-logbook/issues/3233)): Download my data and Download sets, from `@lifting-logbook/view-models/dataExport`. `shareFile` writes a download to the app's cache and opens the share sheet (`expo-sharing`), since a phone has no downloads folder; the screen says so when the phone can't share. `TrainingDataCards` clears training data and lists its backups (restore, share a backup's sets, delete) ([#3234](https://github.com/merickvaughn/lifting-logbook/issues/3234)). `GoogleSheetCard` links a Google Sheet through the web's start route and reads the link again when the app comes back ([#3235](https://github.com/merickvaughn/lifting-logbook/issues/3235)) |
| [`app/(authed)/program-editor.tsx`](app/(authed)/program-editor.tsx) | The custom program editor ([#3251](https://github.com/merickvaughn/lifting-logbook/issues/3251)), opened from My Programs to start a new program, copy a built-in one or edit one: name, description, length, workout days and each lift's sets, reps, increment, load and back-off percentages, AMRAP and holds-max, one week at a time. It saves through `editorSave` from `@lifting-logbook/view-models/programEditor`, with the web's checks and messages, and carries the fields it doesn't edit yet unchanged. Its Proposed additions section promotes an entry into a day, and each lift's Move to proposed additions takes it out ([#3327](https://github.com/merickvaughn/lifting-logbook/issues/3327)); both wait for the save, after which `planListChanges` and `runListPlan` update the list as the web editor does. Its leave prompt uses `usePreventRemove` from `@react-navigation/native`, a direct dependency only for that import: keep its range in `package.json` equal to expo-router's own, or a second copy installs and the prompt stops working |
| [`components/MyPrograms.tsx`](components/MyPrograms.tsx) | My Programs on the Programs screen (#3251): the lifter's own programs with the active one marked, each to edit or delete after a confirm, a new program, and a copy of a built-in one |
| [`lib/programsChanged.ts`](lib/programsChanged.ts) | Says that the lifter's programs, or which is active, changed, so the Programs screen under the editor reads them again after a save (#3251) |
| [`app/(authed)/settings/phases.tsx`](app/(authed)/settings/phases.tsx), [`lib/usePhases.ts`](lib/usePhases.ts), [`components/phases/`](components/phases/) | Settings → Phases ([#3166](https://github.com/merickvaughn/lifting-logbook/issues/3166)): a card each for the diet and training phases, newest first with Add, Edit and Delete (asked first), the focus block a saved training phase suggests (created only on Start, under one idempotency key), and the suggestion lead time, from `@lifting-logbook/view-models/phases` and `/phaseFocus` |
| [`physique.stub.ts`](physique.stub.ts) | The Physique screen's test response and a stubbed API answering its reads, shared by `physique.test.tsx` and the theme and readability tests ([#3111](https://github.com/merickvaughn/lifting-logbook/issues/3111)) |
| [`lib/dashboard.ts`](lib/dashboard.ts), [`components/UpNextCard.tsx`](components/UpNextCard.tsx), [`components/MacrocycleGrid.tsx`](components/MacrocycleGrid.tsx), [`components/WorkoutStatusBadge.tsx`](components/WorkoutStatusBadge.tsx) | The Today tab's dashboard ([#3195](https://github.com/merickvaughn/lifting-logbook/issues/3195)): `loadDashboard` reads the current macrocycle, its program and the lifter's maxes and shapes them with `@lifting-logbook/view-models/dashboard`, as web does. The Up next card names the Workout tab's workout, the one under way or else the next, and its Start opens that tab; the grid lists the weeks, and every other workout's Details opens on the web until the Workout tab can open any workout ([#3199](https://github.com/merickvaughn/lifting-logbook/issues/3199)). An open week ends with its Planned and Done working sets in `VolumeSummary`, counted by the web's rules (`weeksWithVolume`), and above the grid `quickLinks` lists the web dashboard's quick links, each opening the app's own screen or else the web page ([#3198](https://github.com/merickvaughn/lifting-logbook/issues/3198)) |
| [`app/(authed)/settings/groups.tsx`](app/(authed)/settings/groups.tsx), [`components/ComplexForm.tsx`](components/ComplexForm.tsx), [`components/SavedGroupForm.tsx`](components/SavedGroupForm.tsx) | Settings → Complexes & Groups ([#3181](https://github.com/merickvaughn/lifting-logbook/issues/3181)): the lifter's complexes, the built-in ones to copy, and saved supersets and circuits, each created, edited and deleted (asked first), with the rules from `@lifting-logbook/view-models/groupsEditor`. Each list has its own read and Retry; one form is open at a time, in place of what it edits |
| [`components/LiftSearch.tsx`](components/LiftSearch.tsx) | One lift of a complex or group: the chosen lift by name with Change, or a search over the catalog and the lifter's custom lifts. A stored lift the search doesn't offer, such as a deleted custom lift, is named as the web names it |
| [`components/MeasurementsForm.tsx`](components/MeasurementsForm.tsx) | Physique's Record measurements form ([#3210](https://github.com/merickvaughn/lifting-logbook/issues/3210)), opened under its button. It follows the web form's rules, which live in `@lifting-logbook/view-models/measurements` (`collectMeasurements`, `measurementFormSections`), so the two can't drift. The lifter's own kinds come first and open, every other group stays closed until chosen, and a calculated body-fat method asks for the formula. Tested in `measurementsForm.test.tsx` |
| [`components/MaxResetSheet.tsx`](components/MaxResetSheet.tsx), [`components/AttachToMacrocycle.tsx`](components/AttachToMacrocycle.tsx) | `MaxResetSheet`: Finish workout's training-max question, a full-screen sheet with No, keep and Yes, set per row and Not now. Its writes come from the caller through `answer` (view-models' `answerMaxReset`), so a program workout's question can reuse it ([#3265](https://github.com/merickvaughn/lifting-logbook/issues/3265)). `AttachToMacrocycle`: Add to your macrocycle's target picker on the non-cycle screen |
| [`app/(authed)/import.tsx`](app/(authed)/import.tsx), [`lib/useImportWizard.ts`](lib/useImportWizard.ts), [`components/import/`](components/import/) | More → Import ([#3281](https://github.com/merickvaughn/lifting-logbook/issues/3281)): a CSV picked with `expo-document-picker`, then the web wizard's steps (what the file is, its columns, Review, Preview, Done with Undo asked first), run by the handlers the web uses, from `@lifting-logbook/view-models/importWizard`. `useImportWizard` supplies the phone's ports: a CSV the wizard rebuilds is written to the app's cache (`expo-file-system`) and sent as a `{ uri, name, type }` file. A lift-history file that needs grouping into macrocycles gets the web's Assign step ([#3290](https://github.com/merickvaughn/lifting-logbook/issues/3290), `components/import/AssignStep.tsx`, with its wording from `@lifting-logbook/view-models/import`), and a Google Sheet is read through the same handlers: `components/import/SheetTabs.tsx` lists its tabs, previews each checked one, and the wizard imports them one at a time ([#3291](https://github.com/merickvaughn/lifting-logbook/issues/3291)) |
| [`components/history/WeighInsView.tsx`](components/history/WeighInsView.tsx), [`components/history/WeightChart.tsx`](components/history/WeightChart.tsx), [`lib/useWeighIns.ts`](lib/useWeighIns.ts), [`lib/useScrollToEditedRow.ts`](lib/useScrollToEditedRow.ts) | History → Measurements' weigh-ins ([#3284](https://github.com/merickvaughn/lifting-logbook/issues/3284)): the body-weight chart, laid out by `@lifting-logbook/view-models/measurements` as on web, with a readout moved by a tap or Earlier and Later; then each weigh-in newest first, corrected in its card or deleted after the system dialog. `useWeighIns` reads when the view first opens and when the tab comes back. `useScrollToEditedRow` brings the row being edited above the keyboard, for Lift History too |
| [`components/timer/`](components/timer/) `WorkoutTimerEntry`, `WorkoutTimerSheet`, `TimerDial`, `TimerSettingsView` | The workout timer ([#3110](https://github.com/merickvaughn/lifting-logbook/issues/3110)), opened by Open the timer on the Workout screen. `WorkoutTimerEntry` reads the plan and decides where Start begins: at the first set not logged, among the lifts the Workout screen logs. `WorkoutTimerSheet` is the full-screen timer, with a Log for the work set it is on that sends what that set's fields show (a drop or rest-pause set logs on its row instead, where its stages show); `TimerDial` is its countdown ring. Its Timer settings button opens `TimerSettingsView` in the same sheet ([#3374](https://github.com/merickvaughn/lifting-logbook/issues/3374)): the web's Timer settings tab, built from `@lifting-logbook/view-models/timer`'s `timerSettingsForm`, with the Notification switch on Android, less the sounds and voice, which link to the web for now. Tested in `timerSettings.test.tsx` |
| [`lib/useWorkoutTimer.ts`](lib/useWorkoutTimer.ts), [`lib/timerStorage.ts`](lib/timerStorage.ts), [`lib/timerPlan.ts`](lib/timerPlan.ts) | The timer's state, storage and plan. `useWorkoutTimer` runs core's `reduceTimerRun` and `timerTickCue` on a 200 ms tick, vibrates the countdown and keeps the screen on while a run goes; another workout starts it from nothing. Its `updateSettings` saves a settings change and applies it to the run, once the saved settings and the account's copy are read (`settingsReady`). `timerStorage` keeps core's `ll.timer.v1` blob in a file, so a run carries on after the app closes, and syncs the settings with the server. `timerPlan` makes the reads and builds the plan with `@lifting-logbook/view-models/timer`, as the web does |
| [`lib/useTimerNotification.ts`](lib/useTimerNotification.ts), [`modules/workout-timer/`](modules/workout-timer/) | The timer's ongoing Android notification ([#3082](https://github.com/merickvaughn/lifting-logbook/issues/3082)). `modules/workout-timer` is the app's own Expo module (Kotlin, autolinked from `modules/`, so a change to it needs a new development build): a foreground service that shows the phase, a countdown Android draws itself, and Pause or Resume, Skip and +30s on a rest or lift change; while a phase counts down it holds a partial wake lock and, with the app in the background, sends JS a heartbeat once a second, since React Native pauses JS timers in the background. All the timer's logic stays in JS: `useTimerNotification` shows what view-models' `phoneTimerNotification` says, applies the buttons, runs the tick on each heartbeat while the app is in the background, and asks Android's permission at the first Start. Tested in `timerNotification.test.tsx` with the module mocked; the native side is checked on the emulator |
| [`components/WeighInNoteScan.tsx`](components/WeighInNoteScan.tsx) | Physique's Find weigh-ins in my notes ([#3211](https://github.com/merickvaughn/lifting-logbook/issues/3211)), under the weigh-in form. It lists the weigh-ins read from the notes on the lifter's bodyweight lifts as full-width tick boxes, and saves the ticked ones in one request. Which start ticked, one weight per date, and the words come from `@lifting-logbook/view-models/weighInNotes`, which web History uses too. Tested in `weighInNoteScan.test.tsx` |
| [`app/(authed)/supplements.tsx`](app/(authed)/supplements.tsx), [`app/(authed)/supplements/`](app/(authed)/supplements/), [`components/supplements/`](components/supplements/), [`lib/useSupplements.ts`](lib/useSupplements.ts), [`lib/supplementsChanged.ts`](lib/supplementsChanged.ts) | More → Supplements ([#3305](https://github.com/merickvaughn/lifting-logbook/issues/3305), [#3306](https://github.com/merickvaughn/lifting-logbook/issues/3306)): the stack for a day type, an item's details (`[itemId].tsx`, with Confirm, Keep and Split), the Add, Edit and Replace form (`form.tsx`, `SupplementForm`), Edit stack on the list (tick rows to Start, Mark active or pending, Remove asked first, or Move and Combine in `BulkSheets.tsx`), and History (`history.tsx`: the stack as of a date and the change log, with Restore; `/supplements?history=YYYY-MM-DD` opens it), from `@lifting-logbook/view-models/supplements` as on web. A write calls `supplementsChanged` with what it did; every mounted `useSupplements` reads the stack again without a spinner, and the list shows the message. Edit days, Import and Export are screens too (`days.tsx`, `import.tsx`, `export.tsx`, [#3307](https://github.com/merickvaughn/lifting-logbook/issues/3307)): Export writes its CSV with `lib/shareFile.ts` and keeps its columns in `lib/exportColumns.ts`, and Import reads a CSV with view-models' `parseDelimitedText`, since core's CSV reader needs `Buffer`. A failed write or lookup logs one `[supplements] <operation> failed` line. Tested in `supplements.test.tsx`, `supplementsEdit.test.tsx`, `supplementsStack.test.tsx` and `supplementsTools.test.tsx` |
| [`components/history/MeasurementCharts.tsx`](components/history/MeasurementCharts.tsx), [`components/history/ChartReadout.tsx`](components/history/ChartReadout.tsx), [`lib/useBodyMeasurements.ts`](lib/useBodyMeasurements.ts) | History → Measurements' body measurements ([#3353](https://github.com/merickvaughn/lifting-logbook/issues/3353)), under the weigh-ins: a chart of one measurement at a time, one line per side with a legend, body fat one method at a time (a calculated method read from the API), a readout moved by a tap or Earlier and Later (`ChartReadout`, which the weight chart uses too), and the values by date. What it offers and how it is laid out come from `@lifting-logbook/view-models/measurements`, as on web. Read only: recording is on Physique. `useBodyMeasurements` reads when the view first opens and when the tab comes back |
| [`components/ComplexCard.tsx`](components/ComplexCard.tsx) | A complex on the Workout screen ([#3107](https://github.com/merickvaughn/lifting-logbook/issues/3107)), as the web's card logs it: one weight in lbs, rounds added with each lift's reps, saved as one set per lift per round at `complexSetKey`, and a logged round removed after a confirm |
| [`app/(authed)/macrocycle/[macrocycleNum]/length.tsx`](app/(authed)/macrocycle/[macrocycleNum]/length.tsx), [`lib/macrocycleLength.ts`](lib/macrocycleLength.ts), [`components/LengthCard.tsx`](components/LengthCard.tsx) | Change the length of the macrocycle in progress ([#3449](https://github.com/merickvaughn/lifting-logbook/issues/3449)), from the Today tab's Length card: the web card's rules and words from `macrocycleLength` in view-models, a dry run once typing stops, the schedule choice, Keep or Move, and a re-check when a save is refused as stale |
| [`app/(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/index.tsx`](app/(authed)/macrocycle/), [`workoutPlan.ts`](workoutPlan.ts) | A workout's detail screen ([#3420](https://github.com/merickvaughn/lifting-logbook/issues/3420)), opened by Details on Today's Up next card and grid cards: its day, week, phases, status and skip reason, a summary, and each planned lift's sets with the logged ones marked, as the web's detail page shows them. `workoutPlan.ts` makes the web loader's reads for any workout and plans it with `buildLiftDetails`; it is separate from `workout.ts`, which plans the Workout tab's workout for logging. Start or Continue Logging shows only for the Workout tab's workout, which the loader works out from the dashboard as the Workout tab does (until #3199). Focus work, reschedule, skip and the duplicate-lift advisory stay on the web (#3438). Tested in `workoutDetail.test.tsx` |
| [`app/(authed)/programs/focus.tsx`](app/(authed)/programs/focus.tsx), [`components/focus/`](components/focus/), [`lib/useFocusSetup.ts`](lib/useFocusSetup.ts), [`lib/focusLetItEnd.ts`](lib/focusLetItEnd.ts), [`lib/areaColor.ts`](lib/areaColor.ts) | Focus work ([#3377](https://github.com/merickvaughn/lifting-logbook/issues/3377)), the web's `/programs/focus`, opened from Programs, a Physique finding (`?area=` fills in a new block, saved only on Save; `?block=` opens one) and Settings → Phases. `useFocusBlocks` keeps the web's save queue: saves run in order, edits carry the version they were made against, creates keep one idempotency key, and the screen re-reads once the last save lands. "Let it end" answers live in a file on the phone. A block's lifts are still changed on the web until [#3376](https://github.com/merickvaughn/lifting-logbook/issues/3376), and coming back from there reads the blocks again. `areaColor` turns the design tokens' oklch area colors into hex, which React Native can draw. Tested in `focus.test.tsx` |
| [`components/CompactButton.tsx`](components/CompactButton.tsx), [`components/ErrorText.tsx`](components/ErrorText.tsx), [`lib/useSingleFlight.ts`](lib/useSingleFlight.ts), [`lib/routeParam.ts`](lib/routeParam.ts) | Small shared pieces ([#3306](https://github.com/merickvaughn/lifting-logbook/issues/3306)): a button only as wide as its label, at least 48 dp tall, for a row of actions (`Button` is the full-width one); a failure message announced as an alert; `useSingleFlight`, which runs one write at a time so a quick double tap sends one request; and `one`, a route parameter as one string. Tested in `lib/lib.test.tsx` and the screens' tests |

## Environments

A build talks to the environment `EXPO_PUBLIC_APP_ENV` names when the bundle is built, and to
staging when it is unset. Two exist: `staging` and `production`. [`config.ts`](config.ts) holds only
public values: the API checks the Clerk token itself, and a publishable key is on every sign-in
page. Never put a secret key there.

To build for production, set the variable when Metro bundles the app, and clear Metro's cache so a
bundle built for staging isn't reused. From `apps/mobile`, in Git Bash:

```bash
EXPO_PUBLIC_APP_ENV=production npx expo start --dev-client --clear
```

or, in PowerShell, `$env:EXPO_PUBLIC_APP_ENV='production'; npx expo start --dev-client --clear`.
PowerShell keeps that variable for the rest of the terminal session, so run
`Remove-Item Env:EXPO_PUBLIC_APP_ENV` before going back to staging there. The same variable works with `npx expo run:android`. Expo inlines `EXPO_PUBLIC_*` variables into the
bundle ([Expo environment variables](https://docs.expo.dev/guides/environment-variables/)), so the
installed development build needs no rebuild to switch: restart Metro with the other value. A
development build made before #3104 has no Clerk sign-in view and needs rebuilding, and so does any
change to `clerk-theme.json` or the Clerk packages, which go into the native build. A
production build signs in to the real accounts and reads and writes real data. Production's Clerk
instance is a production instance with the Native API on; it sends a real email link, and a
`+clerk_test` address doesn't work there.

To sign in on an emulator against staging, type `mobile-signin+clerk_test@example.com`, tap
**Use another method**, choose the email code and enter `424242`. No link is sent to a test address.
Staging's Clerk instance is a development instance, where a `+clerk_test` address takes that fixed
code and no email is sent
([Clerk test emails](https://clerk.com/docs/guides/development/testing/test-emails-and-phones)). That
user has no password. The address and code are public on purpose: it is a test account in a Clerk
development instance and holds nothing private. Anyone can sign in as it and change its data, so
nothing may depend on that data staying as it is; add a weigh-in yourself if you need one to show.
A pull request's staging run that resets staging's PR database seeds this account again with a
macrocycle under way, and one that changes only this app or docs leaves staging alone
([what emulator tests can rely on](../../docs/runbooks/ci-and-merge-queue.md#which-database-each-run-migrates), #3215).

Typed routes are on (`experiments.typedRoutes` in `app.json`), so a `<Link>` or `router.push` to a
path with no screen fails `npm run typecheck -w @lifting-logbook/mobile`. The declarations live in
the gitignored `.expo/types/` and `expo-env.d.ts`; `expo start` writes them, and the `typecheck`
script writes them first with `scripts/generate-route-types.mjs`, so CI needs no dev server.

React Native, Expo and Expo Router are hoisted to the repo-root `node_modules`, so the root
`package.json` pins `react` and `react-dom` to this app's exact versions; otherwise the hoisted
packages resolve a different React from the app's and the bundle loads two. `react-dom` matters
because Clerk's `@clerk/react` imports it when it loads, and React refuses to run beside a
`react-dom` of another version. Bump the pins together.

Start the Expo dev server from the repo root with `npx turbo run dev --filter=@lifting-logbook/mobile`.
The app loads `@lifting-logbook/api-client`, `types`, `view-models`, `core` (through `view-models`)
and `design-tokens` from their built `dist`, and
Turbo builds them first. `npm run dev -w @lifting-logbook/mobile` (and the `web` script in
[`package.json`](package.json)) start `expo start` directly, and the `android` and `ios` scripts
run `expo run:android` and `expo run:ios`, which build the native app first; before any of them, run
`npx turbo run build --filter=@lifting-logbook/mobile^...`, or a fresh worktree can't
find those packages and an old one runs a stale build.

## Running on a phone

The Android package name is `com.merickvaughn.liftinglogbook`. For development the app runs as a
development build with `expo-dev-client`, built locally by `npx expo run:android`, which loads its
JavaScript from Metro. For daily use, `npm run android:release` builds a release APK with the
JavaScript bundled in, for production, signed with a key named in `~/.gradle/gradle.properties` by
the config plugin [`plugins/with-release-signing.js`](plugins/with-release-signing.js) (#3053). The
generated `android/` folder and every keystore stay out of git. The steps from a clean checkout to
either build on a phone are in
[`docs/runbooks/mobile-android-dev-build.md`](../../docs/runbooks/mobile-android-dev-build.md).

The app's name on the phone is "Lifting Logbook". `assets/icon.png` and `assets/adaptive-icon.png`
are the barbell from the web app's `apps/web/app/icon.svg`: the full icon on the header navy
(`colorHeaderFrom`), and the adaptive icon's foreground scaled into Android's safe zone, over that
navy as `adaptiveIcon.backgroundColor`. The launch screen's `assets/splash-icon.png` is the same
barbell on a navy circle with a transparent surround, so it suits both the light and dark splash
backgrounds.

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
`tsconfig.typecheck.json`, which resolves `@lifting-logbook/design-tokens`, `types`, `api-client`,
`view-models` and `core` to their source so no build is needed
first.

Tests never reach a deployed API: [`jest.setup.ts`](jest.setup.ts) replaces `fetch` with a request
that never settles, so a test that reads from the API stubs `fetch` itself. Clerk is replaced by
the manual mock in [`__mocks__/@clerk/expo.tsx`](__mocks__/@clerk/expo.tsx), which a test steers
through its `clerk` object. The root
`npm run typecheck` runs it too.

`jest.setup.ts` also loads every react-native component the app imports before each test file's
tests run. React Native loads each one lazily, the first time it is read, and on a cold Jest cache
that load used to land inside one test's 15 s limit and time it out on CI
([#2324](https://github.com/merickvaughn/lifting-logbook/issues/2324)). When the app imports a new
name from `react-native`, add it to `APP_REACT_NATIVE_IMPORTS` there; `jest.setup.test.ts` fails
until you do. It loads React Native's renderer for the same reason: the first test to draw a header
used to pay for it ([#2431](https://github.com/merickvaughn/lifting-logbook/issues/2431)).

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
  responses). Add each to `package.json` before importing it; today all five
  are there.
- **Colors come from `useTheme()` in [`theme.tsx`](theme.tsx)**, never a literal in a screen, so
  they can't drift from web's and they follow the device's dark setting ([ADR-050](../../docs/adr/ADR-050-mobile-client-architecture.md) §5).
- **Never import `@lifting-logbook/core/csv`.** It loads `csv-parse`, which needs `Buffer`
  ([#1618](https://github.com/merickvaughn/lifting-logbook/issues/1618)).
- **Never import from `apps/api` or `apps/web`.** Shared code goes in a `packages/*` workspace.
- **Import one entry of `view-models`, such as `@lifting-logbook/view-models/physique`,** and map it
  in `tsconfig.typecheck.json` (`jest.config.js` maps them all).
- **Call the API through `useApiClient()` in [`api.ts`](api.ts)**, the one
  `@lifting-logbook/api-client` instance, rather than writing `fetch` calls by hand.
- **Never log a token.** Nothing in `auth.ts` or `api.ts` writes to the console, and
  [`auth.test.tsx`](auth.test.tsx) fails if a log call carries the session token.
