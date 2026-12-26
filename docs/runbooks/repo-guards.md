# Runbook: repository guard scripts

**Triggers:** a CI step in `ci.yml` → `lint-and-test` that runs one of the `scripts/check-*.mjs` guards fails
**Default severity:** N/A: CI signal only
**Dashboard:** GitHub Actions → CI workflow runs

When to run each guard, and its command, is the table in [`CLAUDE.md` → Repository guards](../../CLAUDE.md#repository-guards). Each section below says what the guard checks, why it exists and what it cannot see, moved from `CLAUDE.md` by [#850](https://github.com/merickvaughn/lifting-logbook/issues/850).

## Turbo version pin sync (Dockerfile ↔ package.json)

`apps/web/Dockerfile`'s installer stage pins `npx turbo@<version> prune` to an exact version — `node_modules` is dockerignored ahead of that step, so a bare `npx turbo` has no local install to prefer and would fetch whatever the registry currently tags `latest`. That pin must match the root `package.json`'s `devDependencies.turbo` exactly, or the prune step and the later `npm ci`/build step in the same image run under two different turbo versions with nothing to catch the drift until an uncached Docker build. See [#674](https://github.com/merickvaughn/lifting-logbook/issues/674) / [#692](https://github.com/merickvaughn/lifting-logbook/issues/692).

**Run before pushing whenever `apps/web/Dockerfile` or the root `package.json`'s `turbo` devDependency changes:**

```bash
node scripts/check-turbo-version-sync.mjs
```

This also runs as a CI step (`ci.yml` → `lint-and-test` → "Verify turbo version pin sync"), so a drifting PR fails either way — running it locally just catches the mismatch before waiting on CI.

## Grafana OTLP/Loki endpoint single source

The Grafana Cloud OTLP/Loki ingest endpoints live in exactly one file — [`infra/observability/grafana-endpoints.env`](../../infra/observability/grafana-endpoints.env) — and every consumer derives them from it: `deploy.yml` sources it for the Cloud Run sidecar inject and passes it to the GKE `otel-collector` Helm chart via `--set-string`. This is the fix for the endpoint-drift class behind the no-telemetry incident [#781](https://github.com/merickvaughn/lifting-logbook/issues/781): a region/gateway change is now a one-line edit there, and re-hardcoding a literal endpoint anywhere else is a CI failure.

**Run before pushing whenever you change an OTLP/Loki endpoint or touch its wiring (`deploy.yml`, the `*-otel-collector.yaml` values files, or the Cloud Run collector config):**

```bash
node scripts/check-grafana-endpoint-sources.mjs
```

This also runs as a CI step (`ci.yml` → `lint-and-test` → "Verify Grafana OTLP/Loki endpoints have a single source"), so a drifting PR fails either way — running it locally just catches a re-hardcoded endpoint before waiting on CI. See [#785](https://github.com/merickvaughn/lifting-logbook/issues/785).

## otel-collector config sync (Cloud Run ↔ GKE)

The Cloud Run collector sidecar and the GKE DaemonSet must run the **same** pipeline (the premise of [#782](https://github.com/merickvaughn/lifting-logbook/pull/782)). The Cloud Run config [`infra/cloud-run/otel-collector-config.yaml`](../../infra/cloud-run/otel-collector-config.yaml) is kept identical — below its comment header — to the `config.yaml` block scalar embedded in the GKE [`infra/kubernetes/charts/otel-collector/templates/configmap.yaml`](../../infra/kubernetes/charts/otel-collector/templates/configmap.yaml). A guard fails CI if the two diverge, instead of relying on a "keep in sync" comment.

**Run before pushing whenever you edit either collector config (the Cloud Run file or the GKE configmap's `config.yaml` block):**

```bash
node scripts/check-otel-config-sync.mjs
```

This also runs as a CI step (`ci.yml` → `lint-and-test` → "Verify Cloud Run otel-collector config matches the GKE configmap"), so a drifting PR fails either way — running it locally just catches the divergence before waiting on CI. See [#788](https://github.com/merickvaughn/lifting-logbook/issues/788).

## Board-ID cache sync (CLAUDE.md ↔ `.claude/*.json`)

The GitHub Project board IDs are duplicated across three files because each has a separate consumer: the **Epic options** table and the `gh` snippets in [`CLAUDE.md`](../../CLAUDE.md#github-project--epic-assignment), the `epics` array in [`.claude/propose.json`](../../.claude/propose.json) (read by `/propose`), and the `epic_options` map plus field IDs in [`.claude/hook-config.json`](../../.claude/hook-config.json) (read by the `post-tool-use.py` project-board hook). A single `updateProjectV2Field` mutation — or an org transfer — re-cuts the project node ID, the field IDs and every Epic option ID at once, so a **partial** refresh is the dangerous outcome: the board hook silently writes to a dead field, exactly as it did after the 2026-05-10 mutation ([#627](https://github.com/merickvaughn/lifting-logbook/issues/627)). A guard now fails CI on any divergence.

**Run before pushing whenever you touch a board ID in any of the three files — and always as step 3 of the [Backup-and-restore procedure](../../CLAUDE.md#github-project--epic-assignment) in `CLAUDE.md`:**

```bash
node scripts/check-board-id-sync.mjs
```

It compares the project node ID, the Epic/Status field IDs, all 10 Epic option IDs, the owner, the project number, the Done option ID and the milestone titles, and additionally verifies `CLAUDE.md` agrees with *itself* (the node ID alone appears six times, so a partial hand-edit is easy to make). It is a **drift** check, not a **liveness** check — three caches stale in lockstep pass by design; confirming they match the live API remains the manual step in the Backup-and-restore procedure. This also runs as a CI step (`ci.yml` → `lint-and-test` → "Verify board-ID caches are in sync (CLAUDE.md ↔ .claude/*.json)"), so a drifting PR fails either way. See [#865](https://github.com/merickvaughn/lifting-logbook/issues/865).

## Turbo dev workspace-library build (`turbo.json`)

`turbo.json`'s `dev` task depends on `^build`, so `turbo run dev` builds `packages/core`,
`packages/types`, `packages/api-client`, `packages/view-models` and `packages/design-tokens` before
starting any dev target. Each resolves through
`"main": "dist/index.js"`, so without that dependency the dev servers load whatever compiled output
is already on disk — arbitrarily stale, with nothing surfaced to say so. A checkout once ran a
seven-week-old `packages/core` that still emitted a lift-import validation message
[#912](https://github.com/merickvaughn/lifting-logbook/pull/912) had already deleted, producing a
user-visible error current source cannot generate. Background: [Worktree Setup](../../CLAUDE.md#worktree-setup).

**Run before pushing whenever `turbo.json`'s `dev` task changes:**

```bash
node scripts/check-turbo-dev-build-dep.mjs
```

This also runs as a CI step (`ci.yml` → `lint-and-test` → "Verify turbo dev task builds workspace
libraries"), so a drifting PR fails either way — running it locally just catches the regression
before waiting on CI. See [#944](https://github.com/merickvaughn/lifting-logbook/issues/944).

## Turbo lint/build inputs (`turbo.json`)

When a task declares `inputs`, Turborepo hashes only the files those globs match, so a change to a
file outside them replays the cached result and the task never runs on it. `lint.inputs` and
`build.inputs` once omitted `apps/web`'s `lib/` and `components/`, so a change there silently
skipped web's lint in CI and could restore a stale `.next`. The guard derives what each task reads
from the repo itself: for lint, every tracked file under the paths each workspace's
`eslint <paths>` script names; for build, every tracked source file in a workspace with a `build`
script, minus the tests and tool configs listed in its `NOT_BUILD_INPUTS`.

**Run before pushing whenever you change `turbo.json`'s `lint`/`build` inputs, a workspace's
`lint` script, or add a source directory or root file to a workspace:**

```bash
node scripts/check-turbo-task-inputs.mjs && node --test scripts/check-turbo-task-inputs.test.mjs
```

Both also run as CI steps (`ci.yml` → `lint-and-test`). It does not check inputs outside a
workspace: `lint.inputs` reaches the root `eslint.config.js`, the rule files in
`tools/eslint-rules/`, and the test files `no-uncovered-error-fallback` scans across `apps/` and
`packages/` through `$TURBO_ROOT$` globs, and the guard cannot see any of those. When a custom
rule starts reading files from somewhere new, add them to `lint.inputs` by hand. See
[#845](https://github.com/merickvaughn/lifting-logbook/issues/845).

## Rest-timer dial phase colors (`TimerDial.module.css` ↔ `globals.css`)

The countdown ring paints exactly one of **six** states — set, rest, prep, activation, setup, overrun — so
if any two resolve to the same value inside a theme, the ring silently stops carrying information
for that pair. Nothing else catches it: both are valid tokens, the page renders, and every test
passes. The timer originally used `--color-success` for rest, correct under `navy` but identical to
the accent under `iron`, where the accent is itself green ([#958](https://github.com/merickvaughn/lifting-logbook/issues/958)).

**Run before pushing whenever you add a theme, retune an accent, add a dial phase, or change what
the dial strokes:**

```bash
node scripts/check-timer-phase-colors.mjs && node --test scripts/check-timer-phase-colors.test.mjs
```

Both also run as CI steps (`ci.yml` → `lint-and-test`). The guard reads **both** halves of the
pairing from source — which custom property paints each phase from
[`apps/web/components/timer/TimerDial.module.css`](../../apps/web/components/timer/TimerDial.module.css),
and what each resolves to from [`apps/web/app/globals.css`](../../apps/web/app/globals.css), last-wins to
match the cascade — so repointing a phase at a colliding token cannot pass.

**It cannot see whether the component applies the class at all.** It reads the *stylesheet*.
`TimerDial.tsx`'s phase→class lookup is an exhaustive `Record<TimerPhaseKind, string>` — as are the
queue badge and sub-label copy in `packages/core/src/timer/labels.ts` — so a phase kind added without an
entry is a **type error**, not a phase that silently paints accent-colored
([#977](https://github.com/merickvaughn/lifting-logbook/issues/977)). What the type cannot catch is two
kinds mapped to the *same* class;
[`apps/web/components/timer/TimerDial.test.tsx`](../../apps/web/components/timer/TimerDial.test.tsx) covers
that half by asserting every phase kind resolves to a *distinct* class. Adding a seventh phase means
touching the class map and the copy records (compile-enforced), the per-phase sound records
(`DEFAULT_SOUNDS` in `packages/core/src/timer/settings.ts`, and `PHASE_SOUND_COPY` and `clone` in
the timer's `TimerSettingsPanel.tsx`; compile-enforced, [#1584](https://github.com/merickvaughn/lifting-logbook/issues/1584)), `KIND_RANK` in
`packages/core/src/timer/anchor.ts` (compile-enforced for presence; its *value* — where the kind
sits in a set's emission order, which re-anchoring depends on — is checked by `anchor.test.ts`), a
`.<kind> { stroke: … }` rule in `TimerDial.module.css`, `DIAL_PHASES` in the guard, and a new token in
**each** theme block; the tests' per-kind tables are derived from `TIMER_PHASE_KINDS` and pick it up
automatically. Some kind decisions are not compiler-checked; these are known, but the list may
not be complete, so search `packages/core/src/timer` for `kind ===` too
([#3064](https://github.com/merickvaughn/lifting-logbook/issues/3064)):

- whether the kind leads in to a set without being part of it, as the activation and the lift
  change do: `isLeadIn` in `packages/core/src/timer/clock.ts`, which a set's ▶ and an interval
  round's worked time read;
- whether ±30s applies to it: `nudgeable`, beside it;
- whether the header counts it as before a set: `workoutProgressLabel` in `labels.ts`;
- whether logging a set moves past it: `finishSet` in `machine.ts`, which treats only the
  activation as not the set's. See [#960](https://github.com/merickvaughn/lifting-logbook/issues/960),
[#977](https://github.com/merickvaughn/lifting-logbook/issues/977) and
[ADR-035](../../docs/adr/ADR-035-client-side-rest-timer-state.md).

## Macrocycle status colors (`AssignStep.module.css` ↔ `globals.css`)

The import's Assign step marks each macrocycle with one of six statuses: the five
`MACROCYCLE_STATUSES` plus `unset`, a status the lifter still has to choose. Each status is also
written out, but two sharing a color in one theme make the list harder to scan, and nothing else
would catch it. The guard reads the statuses from `packages/types/src/domain.ts`, which token paints
each from the `.status-<name>` rules in
[`apps/web/app/(authed)/import/AssignStep.module.css`](../../apps/web/app/(authed)/import/AssignStep.module.css),
and what each token resolves to from `globals.css`, reusing the timer guard's theme readers.

**Run before pushing whenever you add a theme or a status, or retune a `--color-status-*` token:**

```bash
node scripts/check-macrocycle-status-colors.mjs && node --test scripts/check-macrocycle-status-colors.test.mjs
```

Both also run as CI steps (`ci.yml` → `lint-and-test`). See
[#1256](https://github.com/merickvaughn/lifting-logbook/issues/1256).

## Undefined CSS custom properties (`apps/web`)

`var(--x, fallback)` with an undefined `--x` renders fine and passes every test, but the fallback is
a fixed value that ignores the theme, and without a fallback the property silently takes its
initial value. [#1062](https://github.com/merickvaughn/lifting-logbook/issues/1062) and
[#1064](https://github.com/merickvaughn/lifting-logbook/issues/1064) found ten such tokens. The
guard reads every `--name:` declaration in the `.css` files git tracks under `apps/web` (and
`'--name':` keys in `.ts`/`.tsx` style objects), then fails on any `var(--name` in those files that
names none of them, fallback or not. Block comments are skipped, but `//` comments in TS/TSX are
still read, so a line comment naming an undefined token fails it. It fails rather than pass if it
reads no stylesheets, definitions or uses, or nothing from `globals.css`.

**Run before pushing whenever you add or rename a `var(--…)` use or a token in `globals.css`:**

```bash
node scripts/check-css-custom-properties.mjs && node --test scripts/check-css-custom-properties.test.mjs
```

Both also run as CI steps (`ci.yml` → `lint-and-test`). A new token belongs in every theme block of
[`apps/web/app/globals.css`](../../apps/web/app/globals.css), or in `:root` if it doesn't vary by theme.

## Keyboard focus ring (`apps/web`)

`outline: none` removes the ring that shows which control has keyboard focus
([WCAG 2.2 SC 2.4.7](https://www.w3.org/WAI/WCAG22/Understanding/focus-visible.html)), and nothing
looks broken with a mouse. Seventeen rules did that before
[#2279](https://github.com/merickvaughn/lifting-logbook/pull/2279) gave every field one ring in
`globals.css`. The check fails on any `outline`, `outline-style` or `outline-width` that removes
it, on any selector, unless the same line says what shows focus instead
([#2280](https://github.com/merickvaughn/lifting-logbook/issues/2280)):

```css
outline: none; /* focus shown by: the box around the field */
```

```bash
node scripts/check-focus-outline.mjs && node --test scripts/check-focus-outline.test.mjs
```

It doesn't see a ring hidden another way, such as by `overflow` or a color that matches the page.

## Page titles (`apps/web`)

A page with no title of its own shows only the root layout's "Lifting Logbook" in the tab, the
history list and a screen reader, so pages can't be told apart
([WCAG 2.2 SC 2.4.2](https://www.w3.org/WAI/WCAG22/Understanding/page-titled.html)). Eighteen did
before [#2523](https://github.com/merickvaughn/lifting-logbook/issues/2523). The check fails on any
`page.tsx` under `apps/web/app` that exports neither `metadata` nor `generateMetadata`. Write the
title with `pageTitle` from `apps/web/lib/page-title.ts`: the page's name first, then what contains
it, then the app ("Timer — Workout 3 — Lifting Logbook"). A page that only redirects says so on a
line of its own instead:

```ts
// page title: redirects only
```

```bash
node scripts/check-page-titles.mjs && node --test scripts/check-page-titles.test.mjs
```

It checks that a title is exported, not what it says; `apps/web/e2e/page-titles.spec.ts` opens every
page and reads its title.

## Design tokens (`globals.css` ↔ `packages/design-tokens`)

The tokens' source is [`packages/design-tokens/src/tokens.ts`](../../packages/design-tokens/src/tokens.ts),
which `apps/mobile` imports ([ADR-050](../adr/ADR-050-mobile-client-architecture.md) §5). Web
still reads the hand-written custom properties in `globals.css`, so the guards above see the same
values mobile does only while the two files agree. The check compares `:root` with `sharedTokens`
and each `[data-theme]` block with `themes`, both ways, and fails on any token, value or theme in
one and not the other ([#1635](https://github.com/merickvaughn/lifting-logbook/issues/1635)).

**Run before pushing whenever you change a token in either file, or add a theme:**

```bash
node scripts/check-design-tokens.mjs && node --test scripts/check-design-tokens.test.mjs
```

Both also run as CI steps (`ci.yml` → `lint-and-test`). Change a token in both files; a new
theme goes in `THEME_NAMES`, `themes` and a `[data-theme]` block.

## Theme text contrast (`globals.css`)

Every theme's text colors must reach 4.5:1 on the backgrounds they're drawn on
([WCAG 2.2 SC 1.4.3](https://www.w3.org/TR/WCAG22/#contrast-minimum),
[#1318](https://github.com/merickvaughn/lifting-logbook/issues/1318)). The check holds the list of
text/background token pairs (`PAIRS`); a new text or surface token needs a pair there.

`--color-accent` and `--color-success` are for fills behind text. Colored **text** uses
`--color-accent-text` and `--color-success-text`, because iron's bright accent is about 2.3:1 on
white. A non-text mark, one the eye needs to see a state or a control's edge, uses
`--color-accent-mark` or `--color-success-mark`. That covers focus rings and focus borders,
selected borders, progress fills, step dots, chart strokes, `accent-color` and the timer dial.
The check holds the mark tokens to 3:1 on the page
([SC 1.4.11](https://www.w3.org/TR/WCAG22/#non-text-contrast),
[#1946](https://github.com/merickvaughn/lifting-logbook/issues/1946)), and `--color-accent-mark`
also on `--color-surface-alt`, the fill under the + Workout Lift list's arrow-key bar
([#2196](https://github.com/merickvaughn/lifting-logbook/issues/2196)). A selected fill keeps
`--color-accent` behind its `--color-on-accent` text, and gains a `--color-accent-mark` edge. The
check can't see which token a rule uses.

The focus area colors (`--color-area-*`) are `oklch()` values that differ only in hue. Each must reach
4.5:1 on `--color-bg`, `--color-surface` and `--color-surface-alt`, on a 14% tint of itself over each
of those (the workout page's area tag), and under `--color-text-inverted` (a filled calendar bar's
label). The tint is the strictest: it caps a light theme's lightness at about 0.45
([#2325](https://github.com/merickvaughn/lifting-logbook/issues/2325)). The check finds these tokens
by their prefix, so a new area needs no new pair.

```bash
node scripts/check-theme-contrast.mjs && node --test scripts/check-theme-contrast.test.mjs
```

Both also run as CI steps. The test also checks white text on the program purpose badges.

## OpenAPI spec (`apps/api/openapi/v1.json`)

The committed spec is what a client outside the monorepo, the mobile app among them, is checked
against, so it must describe the API that ships
([ADR-055](../adr/ADR-055-generated-openapi-spec.md),
[#1660](https://github.com/merickvaughn/lifting-logbook/issues/1660)). The check builds the app with
`configureApp`, regenerates the spec from the routes and the TypeScript types each handler takes and
returns, and fails if the committed file differs. The failure names each path and schema that
changed and the command that fixes it.

**Run before pushing whenever you change a route, a DTO, or a `packages/types` type a route takes
or returns:**

```bash
npm run openapi -w @lifting-logbook/api   # regenerate, then commit apps/api/openapi/v1.json
npm run openapi:check -w @lifting-logbook/api
```

The check runs as a CI step (`ci.yml` → `lint-and-test`). It takes under a minute (43 s
measured on Windows), since ts-node compiles the app and the type checker reads every controller.

## Board queries that truncate (`scripts/`, `CLAUDE.md`, `.claude/`, `.github/`, `docs/`)

```bash
node scripts/check-board-enumeration.mjs && node --test scripts/check-board-enumeration.test.mjs
```

The project board outgrew a hardcoded page size four times (#601, #632, #852, #857), and each fix
raised the number until the board passed it again. This guard fails on the two patterns that did
it: `gh project item-list`, which returns at most `--limit` items (30 without it), and GraphQL
`items(first: N)` without `after:`, which reads one page. Look up one item with
`issue(number:){projectItems}`, page a full read with `gh api graphql --paginate` and
`items(first: 100, after: $endCursor)`, and count with `items { totalCount }` (#950).

In Markdown it reads only fenced code blocks, so prose can still name a bad pattern to warn
against it. The board snapshots in `.claude/backups/` are data and are skipped. Its tests flag
lines that shipped and truncated, taken from git history, and pass the fixed forms in `CLAUDE.md`.

It doesn't check that the cached board IDs are live: `check-board-id-sync.mjs` checks the caches
agree with each other, and a scheduled check against the live board is tracked separately.

## Library build info inside dist (`packages/*/tsconfig.json`)

```bash
node --test scripts/check-library-build-info.test.mjs
```

The five workspace libraries other code loads from `dist` set `composite: true`, so `tsc` keeps
build info and skips writing outputs the build info says are current. Turbo caches and replays
only `dist/**`, so build info at the package root could describe a newer build than the replayed
`dist` beside it: `tsc` then kept the stale declarations, and the shared turbo cache stored that
build under the new source hash for every worktree (#2356). Docker copied a checkout's build info
without its `dist` the same way (#2447). Each library sets `tsBuildInfoFile` to
`dist/tsconfig.tsbuildinfo`, so the two are cached, replayed and deleted together.

The test checks each library's `tsBuildInfoFile` is inside its `outDir`. It then builds a copy of
`packages/types` twice in a temporary folder, puts the first build's `dist` back, as a cache hit
would, and builds again: with the build info at the package root the declarations stay stale, which
shows the test can fail, and with `packages/types`'s own tsconfig they match the source. A new
library loaded from `dist` goes into its `LIBRARIES` list.

## Jest cache read EPERM patch (`patches/`)

```bash
node --test scripts/check-jest-transform-cache-read.test.mjs
```

On Windows, a Jest worker reading a transform cache file while another worker renames a new copy
over it can get `EPERM`. Jest 30.2.0 treats only `ENOENT` there as a cache miss, so an `EPERM`
failed a whole API suite with `jest: failed to read cache file` (#3077).
[`patches/@jest+transform+30.2.0.patch`](../../patches/@jest+transform+30.2.0.patch), applied by
the root `postinstall`, backports [jestjs/jest#16535](https://github.com/jestjs/jest/pull/16535),
which treats both codes as a miss so Jest transforms the file again.

The test transforms a file into a fresh cache, then transforms it again with every cache read
failing as on Windows. With `EPERM` it expects the file to be transformed again; with `EACCES` it
expects the old failure, which shows the stubbed read reaches Jest's cache code. It fails if the
patch stops applying, for example after a Jest upgrade. Once the root `jest` is on a release that
includes #16535, delete the patch, the root `postinstall` and `patch-package` entry, this test and
its CI step.

## Specification traceability (`docs/spec/`, tests)

```bash
node scripts/check-spec-traceability.mjs
node --test scripts/check-spec-traceability.test.mjs
```

The [specification catalogue](../spec/README.md) says what the app must do, and a test names the
entries it checks in a `// spec: requirement-37, rule-4` comment above its `describe`, `it` or
`test`; a repository guard (`scripts/check-*.mjs`) that measures an entry names it the same way in
its header comment. The script reads every test file and guard git tracks outside `archive/`, and
reports:

1. a table of accepted entries per kind: cited by a test, checked by review, and uncited;
2. the accepted entries no test cites, and those checked by review instead;
3. citations of IDs that don't exist, and of entries that aren't accepted (a proposed entry a test
   already measures is listed, so the citation is seen when its status changes);
4. `<!-- cite rule-N once accepted -->` notes in the catalogue whose entry is now accepted;
5. shape problems in the catalogue: a heading without a valid status line, IDs that don't run 1 to
   N or appear twice, a reference label used but not defined or defined but not used, a link to a
   missing file or entry, a rule without a `Code:` line or with a missing `Code:` path, a quality
   entry without a `**Measured by:**` line, and a use case without an `**Exercises:**` line.

It reports and never blocks ([ADR-060](../adr/ADR-060-specification-catalogue.md) decision 8): it
exits 0 whatever it finds, and fails only when a catalogue file is missing or has no entries, or it
reads no test files, which would mean it read the wrong place. Making it block is #2825, which needs the uncited entries cited
first (#2824) and a calibration measured on the catalogue as it is then.

**Calibration so far.** The unit test builds catalogues that are right and catalogues with each
problem above, and checks each is reported. With three checks turned off (duplicate IDs, entries
checked by review, pending notes), 8 of its 18 tests failed; with the label-case, empty-file and
statement checks turned off, the 3 tests for them failed. So the tests can fail. On the
repository when #2650 was written it read 592 entries and found one real problem, a requirement ID
used twice (#2795 renumbered it); no other shape check fired on the catalogue. Uncited entries are
expected until #2824.

## Lift how-to video links (weekly)

```bash
npx turbo run build --filter=@lifting-logbook/core
node scripts/check-lift-demo-links.mjs https://www.youtube.com/watch?v=00000000000
node --test scripts/check-lift-demo-links.test.mjs
```

Not a PR guard. [`.github/workflows/lift-demo-links.yml`](../../.github/workflows/lift-demo-links.yml)
runs every Monday at 08:23 UTC and by hand. It asks YouTube's oEmbed endpoint about every catalog
`demo.url` in [`packages/core/src/catalog/lifts.ts`](../../packages/core/src/catalog/lifts.ts): a
404 is "gone", a 401 or 403 is "private or embedding turned off: check by hand", and any other
answer or no answer is "could not check". It is the only workflow that calls oEmbed, so a YouTube
outage can't turn a PR red; PR CI runs only the offline format check and the script's unit test,
which mocks every response (#2294, decision 5 of
[the proposal](../proposals/2026-12-13-lift-how-to-video-links.md)).

It reports through one open issue labelled `lift-demo-link-check`, titled "Lift how-to video links
need attention": a run that finds a gone or check-by-hand link opens it, or rewrites its list if it
is already open, and a run that finds no problems closes it. A lone "could not check" (a timeout, a
429 or a 5xx) neither opens nor closes it, so one bad run doesn't make it flap: it shows only in the
run log, or refreshes the list of an issue already open. An open issue means a catalog PR should replace or remove the
listed lifts' `demo` entries; without one, the app links a YouTube search instead. It blocks nothing.

Locally the script only prints; `--sync-issue` is what touches the issue, and the workflow passes
it. To test the issue handling, run the workflow with a dead link (`00000000000` answers 404; some
made-up ids answer 400, which reads as "could not check"):

```bash
gh workflow run lift-demo-links.yml --repo merickvaughn/lifting-logbook -f extra_url=https://www.youtube.com/watch?v=00000000000
```

The first run opens the issue and a second updates it. A run without `extra_url` then closes it,
as long as every catalog link is still public.

