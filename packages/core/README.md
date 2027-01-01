# @lifting-logbook/core

Pure domain logic for Lifting Logbook: the lift catalog, training-max and workout calculations,
program presets, the rest timer, focus blocks, supplements, body measurement kinds, and the mappers and parsers that move
data between CSV rows and domain models. It has no infrastructure dependencies (no database, HTTP
server, HTTP client, auth or cloud SDK), so the same code runs in the API, in the web app and on
React Native. See [ADR-002](../../docs/adr/ADR-002-ports-and-adapters.md) for the
ports-and-adapters boundary it sits inside.

## Entry points

The package is consumed through its compiled `dist`, so build it before a consumer can see a
source change (`npm run dev` at the repo root does this for you; see the root
[`CLAUDE.md`](../../CLAUDE.md) → Worktree Setup).

| # | Import | Source | What it holds |
|---|---|---|---|
| 1 | `@lifting-logbook/core` | [`src/index.ts`](src/index.ts) | Everything except CSV parsing: `catalog/` (built-in lifts, aliases, muscles, slot maps, and the built-in barbell complexes in `complexes.ts`, [#1818](https://github.com/merickvaughn/lifting-logbook/issues/1818), and the empty bar a barbell lift never plans below in `emptyBar.ts`, [#2094](https://github.com/merickvaughn/lifting-logbook/issues/2094)), `constants/`, `models/`, `presets/` (program templates), `services/` (body weight, dashboard, maxes, sets (grouped and staged sets, and warm-ups: their text, named ramps and what they are of, in `warmUp.ts`, [#2697](https://github.com/merickvaughn/lifting-logbook/issues/2697)), strength goals, volume, workouts), `timer/` (clock, phase queue, run reducer, storage, alerts interface, and in `voice.ts` the voice pick both apps share, a male voice by name by default, [#3396](https://github.com/merickvaughn/lifting-logbook/issues/3396)), `ports/` (the async `KeyValueStore` a client implements), `utils/` (mappers, import helpers, weight units), `focus/`, `supplements/`, `measurements/` (the body measurement catalog, the check of values against it, in `bodyFat.ts` the US Navy and Relative Fat Mass formulas and each body-fat method's cited reading error, [#2070](https://github.com/merickvaughn/lifting-logbook/issues/2070), and the Jackson-Pollock seven-site method, and in `physique.ts` the physique analysis: its four checks, the measurement-to-focus-area mapping and the fat corrections, [#2274](https://github.com/merickvaughn/lifting-logbook/issues/2274), and the all-areas table and the reading of stored Physique settings, [#2275](https://github.com/merickvaughn/lifting-logbook/issues/2275), and in `maintenanceRange.ts` the rule a maintenance body-weight range must meet and its limits in each unit, which the API and the Physique settings form share, [#2874](https://github.com/merickvaughn/lifting-logbook/issues/2874)), `projection/` (`projectWeight`, the weight projection model, [#2037](https://github.com/merickvaughn/lifting-logbook/issues/2037), with projected body-fat percentage from a reading of one method, #2070; its tuning constants and sources are in `projection/constants.ts`) |
| 2 | `@lifting-logbook/core/csv` | [`src/csv.ts`](src/csv.ts) | `parseCsvText`, `serializeCsvText`, `stringifyCsv` and the export helpers. These load [`csv-parse`](https://csv.js.org/parse/), whose CommonJS build calls the global `Buffer` |

The `/csv` subpath exists because React Native's Hermes engine has no `Buffer`
([#1618](https://github.com/merickvaughn/lifting-logbook/issues/1618)). The root barrel must not
reach `src/csv.ts` or anything it imports;
[`tests/core/rootBarrelWithoutBuffer.test.ts`](tests/core/rootBarrelWithoutBuffer.test.ts) loads
the barrel in a child process with `Buffer` removed and fails if it throws or loads `csv-parse`.
Today only `apps/api` and `apps/web` import `/csv`.

## Testing

```bash
npm test -w @lifting-logbook/core
npm run typecheck -w @lifting-logbook/core
npm run lint -w @lifting-logbook/core
```

Tests live in [`tests/`](tests/) and next to their source as `*.test.ts`. Jest maps
`@lifting-logbook/types` to its TypeScript source ([`jest.config.js`](jest.config.js)), so the
tests need no prior build. A test that needs a different host time zone spawns a child process;
see the root [`CLAUDE.md`](../../CLAUDE.md) → Testing.

## Import rules

- **No Node built-ins or DOM globals in non-test `src` code.** No `fs`, `path`, `crypto`,
  `process`, `Buffer`, `window` or `document`, so the root barrel runs on Hermes. Test files
  (`*.test.ts`) may use Node. TypeScript enforces both halves in `npm run typecheck`:
  `tsconfig.base.json` sets `"lib": ["ES2020"]`, so a DOM global is a type error, and
  `tsconfig.typecheck.json` checks non-test source with no `@types`, so a Node global or built-in
  is one too ([#1640](https://github.com/merickvaughn/lifting-logbook/issues/1640)). Globals core
  may use on every platform beyond ES2020 are declared in
  [`platform-globals.d.ts`](platform-globals.d.ts). The two files that import `csv-parse`, whose
  types load Node's, are left out of that check. The tests are checked separately, with Node's
  and Jest's types, by `tsconfig.spec.json`. The `rootBarrelWithoutBuffer` test also catches a
  dependency that calls `Buffer`, which types can't see.
- **Dependencies:** `@lifting-logbook/types`, plus `csv-parse` behind the `/csv` subpath only.
- **Never import an app workspace** (`@lifting-logbook/api`, `web`, `mobile`), a database or ORM
  package, an HTTP server or client, an auth library or a cloud SDK. The `no-restricted-imports`
  rule in [`eslint.config.js`](eslint.config.js) fails lint on each (ADR-002).
- **Inside `src`, import by sub-path** (`@src/core/models`, `@src/core/utils/dates`), never the
  root barrel `@src/core`. A circular barrel import once ran Jest workers out of memory
  ([#89](https://github.com/merickvaughn/lifting-logbook/issues/89)); lint enforces this too.
- **No `console` calls.** Core has no logger; callers log. Lint enforces `no-console`.
