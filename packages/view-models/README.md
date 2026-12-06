# @lifting-logbook/view-models

Pure functions that turn API responses into what a screen shows, shared by the web app and the
mobile app. [ADR-050](../../docs/adr/ADR-050-mobile-client-architecture.md) decision 6 created this
package ([#1633](https://github.com/merickvaughn/lifting-logbook/issues/1633)): view-model modules
**move** here from `apps/web` with their tests, one at a time as mobile needs them, and both apps
import them from the package. Mobile never imports from `apps/web`.

Domain rules that don't depend on the API's wire shapes belong in `packages/core`, not here.
React hooks and components stay in each app.

## Entry points

One entry, `@lifting-logbook/view-models`, built from [`src/index.ts`](src/index.ts), which
re-exports every module:

| # | Module | What it holds |
|---|---|---|
| 1 | [`workoutPlan.ts`](src/workoutPlan.ts) | A workout's planned sets and lift details, and macrocycle progress (`computePlannedSets`, `buildLiftDetails`, `computeMacrocycleProgress`) |
| 2 | [`programs.ts`](src/programs.ts) | The program catalog shown on the programs and onboarding screens (`PROGRAMS`) |
| 3 | [`focusSetup.ts`](src/focusSetup.ts) | Focus-block setup labels and checks (`FOCUS_PROGRESSION_LABELS`, `OVERLAP_LABELS`, `runLabel`) |
| 4 | [`glossary.ts`](src/glossary.ts) | The in-app glossary at `/glossary`; mirrors [`docs/glossary.md`](../../docs/glossary.md) |
| 5 | [`tmAtTime.ts`](src/tmAtTime.ts) | The training max that was in effect at a given time (`buildTmAtTimeIndex`) |
| 6 | [`progression.ts`](src/progression.ts) | Progression-type labels and the progression form's draft parsing (`PROGRESSION_LABELS`) |
| 7 | [`workoutLogger/`](src/workoutLogger/index.ts) | The workout logger's data and rules, moved out of `WorkoutLogger.tsx` ([#1666](https://github.com/merickvaughn/lifting-logbook/issues/1666)): set keys and weight display (`sets.ts`), the day's added and dropped sets (`dayEdits.ts`), modification toggles and the `own`-max re-plan (`modifications.ts`), and Finish workout's max resets (`finish.ts`) |

## Still in `apps/web`

These modules from #1633's list haven't moved yet:

| # | Module | Why it's still there |
|---|---|---|
| 1 | `apps/web/lib/timerPlan.ts`, `apps/web/lib/timerLabels.ts` | Handled by the timer extraction, [#1634](https://github.com/merickvaughn/lifting-logbook/issues/1634) |
| 2 | `apps/web/lib/calendarDay.ts` | Handled by the shared date module in core, [#1663](https://github.com/merickvaughn/lifting-logbook/issues/1663) |
| 3 | `apps/web/lib/focusWorkout.ts` | Its test fixture, `apps/web/lib/__tests__/focusPlanFixture.ts`, is shared with many web tests, so moving it means deciding where shared fixtures live |
| 4 | `apps/web/lib/supplementsView.ts`, `apps/web/lib/supplementForm.ts` | `supplementsView` reads `new URL(link).hostname`, and `URL` isn't in this package's ES2020 lib; it needs a check that React Native's `URL` supports it first |
| 5 | `apps/web/app/(authed)/import/assignDraft.ts`, `apps/web/app/(authed)/programs/programSpecMapping.ts` | Route-local to the import wizard and program builder, which mobile doesn't have yet |

Rows 3 to 5 are tracked in [#1672](https://github.com/merickvaughn/lifting-logbook/issues/1672).

## Testing

```bash
npm test -w @lifting-logbook/view-models
npm run typecheck -w @lifting-logbook/view-models
npm run lint -w @lifting-logbook/view-models
```

The tests sit next to the modules (`src/*.test.ts`) and resolve `@lifting-logbook/core` and
`@lifting-logbook/types` to their source, so they need no upstream build.

## Import rules

- **Dependencies:** `@lifting-logbook/core` and `@lifting-logbook/types` only.
- **No platform globals.** [`tsconfig.json`](tsconfig.json) sets `"lib": ["ES2020"]` and
  `"types": []`, so neither the DOM nor Node types are loaded, and a browser or Node global is a
  type error. The code runs in the browser, in Node (the web app's server) and on React Native.
- **No framework imports.** No `react`, `react-dom`, `react-native` or `next`.
