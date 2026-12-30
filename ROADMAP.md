# Lifting Logbook — Roadmap

Lifting Logbook is a personal strength training tracker replacing a Google Apps Script /
Google Sheets implementation with a cloud-native web and mobile product. See [`docs/PRD.md`](docs/PRD.md)
for the full product definition.

**This is a human-curated editorial view.** It does not auto-sync from GitHub. New features
are proposed via `/propose`, which creates the proposal doc, the GitHub issue, and the entry
below. Status is updated manually as work progresses.

---

## v0.1 — Foundation `[Shipped]`

Monorepo scaffolding, port interfaces, shared types, and CI/CD. The goal is a working
skeleton where every app and package is wired together and the core hexagonal architecture
is codified.

### Shipped

| Work stream | Description | Issues |
|---|---|---|
| App scaffolding | Scaffold `apps/web` (Next.js App Router) and `apps/mobile` (Expo) | [#9](https://github.com/merickvaughn/lifting-logbook/issues/9), [#10](https://github.com/merickvaughn/lifting-logbook/issues/10) |
| Port interfaces | Define `IAuthProvider`, data repository ports, and `IRepositoryFactory` | [#11](https://github.com/merickvaughn/lifting-logbook/issues/11), [#12](https://github.com/merickvaughn/lifting-logbook/issues/12), [#13](https://github.com/merickvaughn/lifting-logbook/issues/13) |
| Shared types | Domain types and API contract types in `packages/types` | [#14](https://github.com/merickvaughn/lifting-logbook/issues/14), [#15](https://github.com/merickvaughn/lifting-logbook/issues/15) |
| CI/CD foundation | Lint and test on PR; Docker build and push on merge to main | [#16](https://github.com/merickvaughn/lifting-logbook/issues/16), [#17](https://github.com/merickvaughn/lifting-logbook/issues/17) |
| Process infrastructure | ROADMAP and `docs/proposals/` convention | [#58](https://github.com/merickvaughn/lifting-logbook/issues/58) |
| Developer onboarding guide | `docs/onboarding.md` — clone → first PR walkthrough; sequences existing docs and ADRs without duplicating them | [#200](https://github.com/merickvaughn/lifting-logbook/issues/200) |

### Proposals

| Proposal | Description | Issue | Status |
|---|---|---|---|
| [Developer Onboarding Guide](docs/proposals/2026-05-08-onboarding-guide.md) | Single `docs/onboarding.md` walking new engineers from clone to first PR; sequences existing docs and ADRs | [#200](https://github.com/merickvaughn/lifting-logbook/issues/200) | shipped |

---

## v0.2 — Core API `[Shipped]`

A working REST + GraphQL API backed by real adapters. Core module quality gates enforced.
Architecture decisions for data access and security documented.

### Active Work

| Work stream | Description | Issues |
|---|---|---|
| *(all shipped)* | | |

### Shipped

| Work stream | Description | Issues |
|---|---|---|
| Architecture documentation | ADR-014 credential encryption; cache invalidation strategy; Express legacy archival policy | [#38](https://github.com/merickvaughn/lifting-logbook/issues/38), [#39](https://github.com/merickvaughn/lifting-logbook/issues/39), [#42](https://github.com/merickvaughn/lifting-logbook/issues/42) |
| Core module cleanup | Enable strict TypeScript; remove GAS Logger dependency | [#51](https://github.com/merickvaughn/lifting-logbook/issues/51), [#52](https://github.com/merickvaughn/lifting-logbook/issues/52) |
| ADR-015 | GraphQL DataLoader design: scope, batching, and request isolation | [#40](https://github.com/merickvaughn/lifting-logbook/issues/40) |
| ADR-016 | Cycle planning agent: LLM integration, tool schema, and adapter boundary | [#55](https://github.com/merickvaughn/lifting-logbook/issues/55) |

### Proposals

| Proposal | Description | Issue | Status |
|---|---|---|---|
| [Lift Library and Exercise Tagging](docs/proposals/2026-04-13-lift-library-exercise-tagging.md) | First-class `Lift` domain type with compound/accessory classification, movement tags, and configurable program exercise slots | [#64](https://github.com/merickvaughn/lifting-logbook/issues/64) | shipped |
| [Grafana Cloud Observability Stack](docs/proposals/2026-05-08-grafana-cloud-observability-stack.md) | OpenTelemetry tracing, metrics, and logs in `apps/api` and `apps/web` exporting to Grafana Cloud, with RED-style alerts | [#199](https://github.com/merickvaughn/lifting-logbook/issues/199) | shipped |

---

## v0.3 — Client Applications `[Shipped]`

Web and mobile clients functional end-to-end. Key user-facing features implemented.

### Active Work

| Work stream | Description | Issues |
|---|---|---|
| *(all shipped)* | | |

### Shipped

| Work stream | Description | Issues |
|---|---|---|
| Bodyweight exercise tracking | Domain/core layer: `BodyWeightEntry` type, `isBodyweightComponent` flag, catalog metadata, `calculateAddedWeight` utility | [#29](https://github.com/merickvaughn/lifting-logbook/issues/29) |
| Mobile dependency wiring | `@logbook/types` already declared in `apps/mobile/package.json`; hoisted by npm workspaces — no code change needed | [#50](https://github.com/merickvaughn/lifting-logbook/issues/50) |
| Cycle Dashboard Screen | `/cycle` and `/cycle/:cycleNum` — week grid, planned weights, completion status; `tsc-alias` fix for Turbopack | [#104](https://github.com/merickvaughn/lifting-logbook/issues/104) |
| Configurable week grouping | Remove `WeekNumber = 1\|2\|3\|4` type constraint and `MAX_WORKOUT_NUM = 8` API limit; source week from program spec | [#116](https://github.com/merickvaughn/lifting-logbook/issues/116) |
| Strength goal tracking | `StrengthGoal` domain types and `evaluateStrengthTier` utility; system-default Kilgore/Rippetoe standards for Big 4 + chin-up | [#111](https://github.com/merickvaughn/lifting-logbook/issues/111) |
| Training Max Management Screen | PATCH endpoint + `/settings/training-maxes` UI; inline editable 1RMs with validation, Server Action for save, Settings nav link | [#108](https://github.com/merickvaughn/lifting-logbook/issues/108) |
| Initial Training Max Discovery | `WeekType` (`training`/`test`/`deload`), `estimateTrainingMax` (Brzycki), test/deload branches in `generateLiftPlan` and `updateMaxes`, `currentWeekType` in API response | [#129](https://github.com/merickvaughn/lifting-logbook/issues/129) |
| Workout Logging Screen | Per-exercise logging with warm-ups, bodyweight gate, and whole-workout overview toggle; `POST /lift-records`, `PATCH /lift-records/:id`, `GET/POST /body-weight/latest` | [#133](https://github.com/merickvaughn/lifting-logbook/issues/133) |
| Cycle planning — implementation | LLM-powered training cycle recommendations with swappable providers, using design from ADR-016 | [#54](https://github.com/merickvaughn/lifting-logbook/issues/54) |
| A/B comparison documentation | Exit criteria and CI event taxonomy enforcement for Express/NestJS comparison | [#41](https://github.com/merickvaughn/lifting-logbook/issues/41) |
| Per-user repository factory | `IRepositoryFactory` port with `forUser(AuthUser)`, `InMemoryRepositoryFactory` (per-user isolated bundles), `SystemDbRepositoryFactory` (adapter-type dispatch + single-flight cache); all 8 controllers threaded through factory; auth guard isolation E2E test | [#144](https://github.com/merickvaughn/lifting-logbook/issues/144) |
| Workout detail and rescheduling | Per-workout detail screen (date, week, status, planned lifts with set counts, lift history drilldown); per-workout date override with `PATCH .../reschedule` endpoint; cycle dashboard cards now link to detail | [#177](https://github.com/merickvaughn/lifting-logbook/issues/177) |
| Training max history | `training_max_history` table, GET/PATCH endpoints with date and PR filters, MaxHistory component on settings page, ADR-017 documented | [#174](https://github.com/merickvaughn/lifting-logbook/issues/174) |
| Strength goal CRUD | `strength_goal` DB model, CRUD endpoints, `/settings/strength-goals` page with progress bars and quick-access dashboard button | [#175](https://github.com/merickvaughn/lifting-logbook/issues/175) |
| Cycle Program and Plan views | Four quick-access buttons on cycle dashboard; `/cycle/:cycleNum/program` and `/cycle/:cycleNum/plan` pages for program spec and 6-phase plan overview | [#176](https://github.com/merickvaughn/lifting-logbook/issues/176) |
| Manage lifts | Per-workout add/remove/replace overrides stored in `workout_lift_override` table; `GET /workouts/:workoutNum` returns planned lifts for upcoming workouts; manage-lifts and lift-picker web pages | [#178](https://github.com/merickvaughn/lifting-logbook/issues/178) |
| Lift metadata | Per-user, per-lift metadata: muscle groups (`string[]`), substitutions (`string[]`), foundational flag (`boolean`); `GET /lifts/:lift/metadata` + `PATCH /lifts/:lift/metadata`; `LiftEditor` component + edit page + Edit link in manage-lifts | [#179](https://github.com/merickvaughn/lifting-logbook/issues/179) |
| Onboarding program catalog | Full 13-program catalog with `Purpose`/`Goal` union types, experience + goal filters, "View Full Catalog" cross-tier sub-view, rich detail view (purpose tags, Core Lifts, duration/frequency grid, sample schedule), server-side availability guard, `useTransition` + Server Action wiring → `/cycle/1` | [#180](https://github.com/merickvaughn/lifting-logbook/issues/180) |
| Integration tests | Cross-cutting e2e scenarios for strength goals, training max history, rescheduling, manage lifts, and lift metadata; `?isPR=true` filter coverage in DB suite; in-memory adapter wiring audit | [#181](https://github.com/merickvaughn/lifting-logbook/issues/181) |
| Workout Scheduling Override | User-defined fixed or rotating A/B schedule; auto-distributes cycle workout dates; skip/unskip UI with optional reason; schedule-mode confirmation prompt on program switch; Playwright E2E coverage | [#269](https://github.com/merickvaughn/lifting-logbook/issues/269) |
| Program-First Onboarding | Reorder wizard to Method → Program → Lifts → Confirm; seed lifts panel from `PRESET_BASE_SPECS` on program selection; `STEP` constants; `applyFilters` `useCallback`; 3 new navigation tests | [#599](https://github.com/merickvaughn/lifting-logbook/issues/599), [#602](https://github.com/merickvaughn/lifting-logbook/issues/602) |
| Smart Import Phases 2–3 | Phase 2: fuzzy column mapper and MAP_COLUMNS step (PR [#613](https://github.com/merickvaughn/lifting-logbook/pull/613)); Phase 3: interactive REVIEW table with per-row exclusion and lift-override autocomplete, `import_batch` pre-image + undo endpoint, `applyColumnOverrides`, `parseLiftRecordNaturalKey`/`parseProgramSpecNaturalKey` in core (PR [#617](https://github.com/merickvaughn/lifting-logbook/pull/617)) | [#615](https://github.com/merickvaughn/lifting-logbook/issues/615), [#483](https://github.com/merickvaughn/lifting-logbook/issues/483), [#484](https://github.com/merickvaughn/lifting-logbook/issues/484) |

### Proposals

| Proposal | Description | Issue | Status |
|---|---|---|---|
| [Workout Logging Screen](docs/proposals/2026-04-29-workout-logging-screen.md) | Per-exercise logging with warm-ups, bodyweight gate, and whole-workout overview toggle | [#106](https://github.com/merickvaughn/lifting-logbook/issues/106) | shipped |
| [Training Max Management Screen](docs/proposals/2026-04-29-training-max-management.md) | View and edit per-lift 1RMs at `/settings/training-maxes`; drives all working set calculations | [#108](https://github.com/merickvaughn/lifting-logbook/issues/108) | shipped |
| [Strength Goal Tracking](docs/proposals/2026-04-29-strength-goal-tracking.md) | Per-lift, per-tier strength standards (intermediate/advanced/elite) with target and observed dates | [#111](https://github.com/merickvaughn/lifting-logbook/issues/111) | shipped |
| [Initial Training Max Discovery](docs/proposals/2026-04-30-initial-training-max-discovery.md) | Estimation utility (Brzycki) and test-week cycle phase for users with no existing training maxes | [#129](https://github.com/merickvaughn/lifting-logbook/issues/129) | shipped |
| [On-Call Readiness](docs/proposals/2026-05-08-on-call-readiness.md) | Runbooks, SLOs, incident response guide, and severity/escalation framework; sequences after #199 | [#201](https://github.com/merickvaughn/lifting-logbook/issues/201) | shipped |
| [Historical Lift Data Backfill](docs/proposals/2026-05-11-historical-lift-data-backfill.md) | CSV upload endpoint and web UI to ingest historical `LiftRecord` rows with all-or-nothing validation | [#225](https://github.com/merickvaughn/lifting-logbook/issues/225) | declined |
| [Workout Scheduling Override](docs/proposals/2026-05-17-workout-scheduling-override.md) | User-defined preferred workout days (fixed or rotating A/B) + per-program `workoutsPerWeek` override with automatic cycle date distribution | [#267](https://github.com/merickvaughn/lifting-logbook/issues/267) | shipped |
| [Custom User-Created Lifts](docs/proposals/2026-06-03-custom-lifts.md) | Per-user persisted `CustomLift` entity (Prisma model + `ICustomLiftRepository` port + ownership isolation); `resolveLift` prefers custom over catalog; `GET/POST/PATCH/DELETE /lifts/custom`. Foundational for #426 and #427 | [#425](https://github.com/merickvaughn/lifting-logbook/issues/425) | shipped |
| [Onboarding — Any-Lift Max Estimation](docs/proposals/2026-06-03-onboarding-any-lift-max-estimation.md) | Dynamic add/remove lift list in onboarding for any catalog or custom lift; persists confirmed maxes (closes the discard gap in `createFirstCycle`) | [#426](https://github.com/merickvaughn/lifting-logbook/issues/426) | shipped |
| [Lift Movement Profiles](docs/proposals/2026-06-03-lift-movement-profiles.md) | Combined `MovementProfile` (patterns + joint actions + complexity) on `Lift`; preconfigured for the 23 catalog entries, editable for custom lifts | [#427](https://github.com/merickvaughn/lifting-logbook/issues/427) | shipped |
| [Smart File Import Wizard](docs/proposals/2026-06-09-smart-file-import.md) | Auto-detects a CSV's type (lift records, training maxes, program spec, strength goals), maps columns with confidence, reviews/fixes rows, previews before→after, then commits; generalizes #225 to all four data types. All three phases shipped: Phase 1 (MVP) in [#477](https://github.com/merickvaughn/lifting-logbook/issues/477) (PR [#485](https://github.com/merickvaughn/lifting-logbook/pull/485)); Phase 2 (fuzzy column mapper) in PR [#613](https://github.com/merickvaughn/lifting-logbook/pull/613); Phase 3 (REVIEW step, undo, column overrides) in [#615](https://github.com/merickvaughn/lifting-logbook/issues/615) (PR [#617](https://github.com/merickvaughn/lifting-logbook/pull/617)). Hardening tracked by [#486](https://github.com/merickvaughn/lifting-logbook/issues/486)/[#488](https://github.com/merickvaughn/lifting-logbook/issues/488)/[#489](https://github.com/merickvaughn/lifting-logbook/issues/489) | [#477](https://github.com/merickvaughn/lifting-logbook/issues/477) | shipped |
| [Program-First Onboarding with Auto-Seeded Lifts](docs/proposals/2026-06-28-onboarding-program-first-lift-seeding.md) | Reorder wizard to Choose Program before Enter Lifts; seed the lifts panel from `PRESET_BASE_SPECS` when the list is empty; depends on #592 for full RPT coverage | [#599](https://github.com/merickvaughn/lifting-logbook/issues/599) | shipped |
| [On-Demand Release Notes Digest](docs/proposals/2026-07-05-release-notes-digest.md) | Generator turns squash-merge history into a Keep a Changelog `CHANGELOG.md` + matching GitHub Release, plus a `/whats-new` page and a non-blocking staleness nag; manual/on-demand trigger, milestone-based versioning | [#723](https://github.com/merickvaughn/lifting-logbook/issues/723) | draft |

---

## v0.4 — Alpha Release `[Current]`

First deployable version. Styled web app running against a real database, deployed and accessible to known users. The mobile app's foundation (navigation, sign-in, a development build on the owner's phone) has started under [#2046](https://github.com/merickvaughn/lifting-logbook/issues/2046); its feature screens remain v1.0 work.

### Active Work

| Work stream | Description | Issues |
|---|---|---|
| Body-weight history | Weigh-ins per lifter, one per date; past workouts use their own date's weigh-in; a History tab, a scan of bodyweight-lift notes for past weigh-ins, and a calendar line | [#1605](https://github.com/merickvaughn/lifting-logbook/issues/1605) ([#1627](https://github.com/merickvaughn/lifting-logbook/issues/1627), [#1628](https://github.com/merickvaughn/lifting-logbook/issues/1628), [#1629](https://github.com/merickvaughn/lifting-logbook/issues/1629), [#1630](https://github.com/merickvaughn/lifting-logbook/issues/1630), [#1631](https://github.com/merickvaughn/lifting-logbook/issues/1631)) |
| Supersets, circuits, drop sets and rest-pause sets | A set's group and stages on the lift record; a Group column for planning supersets and circuits; drop and rest-pause last sets planned on a program row and logged in the workout logger; saved groups in Settings → Groups; program-day groups; credited catalog programs with completion tests. Next: the + Group control and group card in the logger ([#1744](https://github.com/merickvaughn/lifting-logbook/issues/1744)), day-groups CSV ([#1845](https://github.com/merickvaughn/lifting-logbook/issues/1845)) and a one-workout superset split ([#1846](https://github.com/merickvaughn/lifting-logbook/issues/1846)) | [#1736](https://github.com/merickvaughn/lifting-logbook/issues/1736) |
| Store lifts by stable ID | Every stored lift becomes a catalog ID or a custom lift's UUID, with one resolver for any accepted spelling and names derived at the API; pages that showed an id-stored lift's raw id now show its name | [#1134](https://github.com/merickvaughn/lifting-logbook/issues/1134) |

### Shipped

| Work stream | Description | Issues |
|---|---|---|
| Design system and styling | Global CSS reset, design tokens, and styled screens informed by Claude Design mockups | [#148](https://github.com/merickvaughn/lifting-logbook/issues/148) |
| Deployment infrastructure | Cloud Run or GKE manifests, Terraform shared infra, CI/CD deploy on merge | [#149](https://github.com/merickvaughn/lifting-logbook/issues/149) |
| Real database adapter | Prisma schema, `SystemDbRepositoryFactory` implementations, migration runner | [#150](https://github.com/merickvaughn/lifting-logbook/issues/150) |
| Database integration tests | E2e suite against real Postgres; covers PATCH endpoint gap and row-level isolation | [#151](https://github.com/merickvaughn/lifting-logbook/issues/151) |
| Focus work | Accessory focus blocks on their own timeline: catalog lifts, core domain, persistence and API, setup page, workout-details module, calendar, and logging and timing focus lifts | [#1053](https://github.com/merickvaughn/lifting-logbook/issues/1053) ([#1054](https://github.com/merickvaughn/lifting-logbook/issues/1054)–[#1060](https://github.com/merickvaughn/lifting-logbook/issues/1060)) |
| Assign imported history to macrocycles | Stored past macrocycles and their list, grouping lift history by date, the import wizard's Assign step with optional LLM suggestions, continuing an imported run as current, backups, clear data and export, overwriting stored history with an import, and non-cycle workouts | [#1170](https://github.com/merickvaughn/lifting-logbook/issues/1170) ([#1171](https://github.com/merickvaughn/lifting-logbook/issues/1171)–[#1175](https://github.com/merickvaughn/lifting-logbook/issues/1175), [#1180](https://github.com/merickvaughn/lifting-logbook/issues/1180)–[#1182](https://github.com/merickvaughn/lifting-logbook/issues/1182), [#1184](https://github.com/merickvaughn/lifting-logbook/issues/1184)) |
| Supplements | The lifter's supplement stack by day type: core placements, totals and advisories, per-user storage with a change log, a shared catalog, the Supplements page and detail panel, editing with bulk moves, replacements and mixes, history with "what was I on" and restore, import from Google Sheets, a one-way mirror to a linked sheet, and label lookup and AI suggestions | [#1372](https://github.com/merickvaughn/lifting-logbook/issues/1372) ([#1373](https://github.com/merickvaughn/lifting-logbook/issues/1373)–[#1381](https://github.com/merickvaughn/lifting-logbook/issues/1381)) |
| Barbell complexes | Tag complex sets and keep them out of training-max logic ([#1494](https://github.com/merickvaughn/lifting-logbook/issues/1494)); complex definitions and weakest-link planning ([#1495](https://github.com/merickvaughn/lifting-logbook/issues/1495)); logging a complex on one card ([#1496](https://github.com/merickvaughn/lifting-logbook/issues/1496)) | [#1493](https://github.com/merickvaughn/lifting-logbook/issues/1493) |
| Weekly sets per muscle group and movement pattern | Default and per-lift primary/secondary muscles, and weekly working-set counts by muscle group or movement pattern on the program views and the current week. Core counters ([#1016](https://github.com/merickvaughn/lifting-logbook/issues/1016)) and the overrides API, lift editor and shared volume table ([#1017](https://github.com/merickvaughn/lifting-logbook/issues/1017)) first; then the program views ([#1018](https://github.com/merickvaughn/lifting-logbook/issues/1018)) and the current week ([#1019](https://github.com/merickvaughn/lifting-logbook/issues/1019)) | [#1013](https://github.com/merickvaughn/lifting-logbook/issues/1013) |

### Proposals

| Proposal | Description | Issue | Status |
|---|---|---|---|
| [Download My Data — Full Logbook Export](docs/proposals/2026-08-26-download-my-data-export.md) | One-click `Settings → Data` export: a timestamped `.zip` holding four re-importable CSVs (one per `ImportKind`, so a backup restores through the existing `/import` wizard) plus a complete `logbook.json` bundle covering every user-scoped table | [#947](https://github.com/merickvaughn/lifting-logbook/issues/947) | shipped |
| [Workout Rest Timer](docs/proposals/2026-08-28-workout-rest-timer.md) | Plan-driven `prep → set → rest` countdowns on a workout-scoped timer page and a docked mini-timer on the workout-detail page; durations resolve per-lift override > deload > accessory > preset, and elapsed time is wall-clock so the timer survives a locked phone | [#958](https://github.com/merickvaughn/lifting-logbook/issues/958), [#961](https://github.com/merickvaughn/lifting-logbook/issues/961) | shipped |
| [Weekly Sets per Muscle Group and Movement Pattern](docs/proposals/2026-09-25-weekly-sets-per-muscle-group.md) | Built-in, per-user-overridable primary/secondary muscle groups for every catalog lift. Weekly working-set counts (primary 1, secondary ½) by muscle group or by movement pattern, with patterns classified relative to the torso. Shown on the program Browse/editor views, the Cycle Program page, and the dashboard's current week (planned, net of skips and swaps, vs. done) | [#1013](https://github.com/merickvaughn/lifting-logbook/issues/1013) | shipped |
| [Focus Work — Accessory Focus Blocks](docs/proposals/2026-10-24-focus-work-accessory-blocks.md) | User-configured focus blocks: a month or quarter of accessory work for one of eight muscle areas, on a timeline separate from the program. Layered onto every workout with overlap handling (swap, reduce, skip), an advisory daily set/time guide with trim suggestions, a setup page, a workout-details Focus module, and a Calendar Gantt view. Stored server-side; focus lifts are logged and timed like any other | [#1053](https://github.com/merickvaughn/lifting-logbook/issues/1053) | shipped |
| [Store Lifts by Stable ID](docs/proposals/2026-11-05-stable-lift-ids-migration.md) | Every stored lift becomes a catalog ID or a custom lift's UUID, with one resolver for any accepted spelling and names derived at the API. Seven PRs, including a backed-up migration that merges duplicates, with an owner review of dry-run counts before cutover | [#1134](https://github.com/merickvaughn/lifting-logbook/issues/1134) | shipped |
| [Lift Modifications](docs/proposals/2026-11-05-lift-modifications.md) | A user-defined change to how a lift is performed (Wide grip, Mixed grip), linked to that lift and toggled during a workout, with each logged set recording which were on. A modification can move no max, count toward the lift's max, or keep its own. The import Review step can turn a sheet's modified name into one, and a program slot can start one on | [#1140](https://github.com/merickvaughn/lifting-logbook/issues/1140) | shipped |
| [Assign Imported Lift History to Macrocycles](docs/proposals/2026-11-06-import-macrocycle-assignment.md) | A new Assign step groups imported history into past macrocycles from its dates: breaks over 14 days, restarts, unfinished programs and overruns. Rules produce the suggestions, an optional LLM can add more, and the lifter confirms everything. Past macrocycles get their own table and a read-only list, and a lifter can record a workout outside any macrocycle | [#1170](https://github.com/merickvaughn/lifting-logbook/issues/1170) | shipped |
| [Progression Type per Lift](docs/proposals/2026-11-10-lift-progression-types.md) | Each lift gets a progression type (linear, double, amrap_gated, percent_wave, manual) with its own increment and rep range, set per lift in Manage Lifts, with an optional lifter-wide default for lifts without one. A program row still wins inside its program, and every existing program stays on today's rule. `updateMaxes` dispatches on the type, off-program lifts progress by their own target, import Assign confirms each off-program lift's type, and focus blocks share the vocabulary | [#1206](https://github.com/merickvaughn/lifting-logbook/issues/1206) | shipped |
| [Barbell Complexes](docs/proposals/2026-11-27-barbell-complexes.md) | Complex sets are tagged with their complex and round and never move or estimate a lift's training max. A lifter defines a complex, a program plans it at a percentage of its weakest component's max, or of the complex's own training max when it has one ([#1571](https://github.com/merickvaughn/lifting-logbook/issues/1571)), and it is logged on one card: the weight once, a tap per round, in a program's workout or a non-cycle one | [#1493](https://github.com/merickvaughn/lifting-logbook/issues/1493) | shipped |
| [Offer to Set Up a Training Max for a Lift That Has None](docs/proposals/2026-11-12-missing-training-max-setup.md) | When a lift has logged sets but no training max, the app offers to set one up, prefilled from its best recent set (90% of a Brzycki estimate). It asks in Settings → Training Maxes, on finishing a workout, in the import result, and in progression's skipped list once that screen exists. "Don't ask again" is saved per lift | [#1246](https://github.com/merickvaughn/lifting-logbook/issues/1246) | accepted |
| [Supplements — Track the Stack by Day Type](docs/proposals/2026-11-18-supplements-module.md) | A Supplements page that is the source of truth for the lifter's stack, by user-defined day type: a Workout card split pre/intra/post, an Every day card by time of day, items with several doses and optional mixes, a supplemental-protein total, and gentle sourced advisories (caffeine, late stimulants, potassium). Detail panel with label facts, overlaps and where to buy; editing with bulk moves and replacements; a change log for "what was I on" and restore; three-tier suggestions (shared catalog, NIH label database, unverified AI); import from and one-way mirror to Google Sheets | [#1372](https://github.com/merickvaughn/lifting-logbook/issues/1372) | shipped |
| [Diet and Training Phases](docs/proposals/2026-12-03-diet-and-training-phases.md) | Two lifter settings recorded as dated stretches that every workout, non-cycle included, picks up by its date: a diet phase (Cut, Bulk, Recomp, Maintenance) and a training phase (Hypertrophy, Strength, Power, Peaking, Maintenance). Set and back-dated on a Settings page, shown on the workout page, History and the calendar, exported, and offered as catalog-program defaults when a macrocycle starts. A label, not nutrition tracking | [#1560](https://github.com/merickvaughn/lifting-logbook/issues/1560) | accepted |
| [Workout-in-Progress Bar](docs/proposals/2026-12-10-workout-in-progress-bar.md) | While a rest-timer run is active, a slim bar under the nav on every signed-in page shows the workout's name and the time left in the current phase, and links back to the workout. One line on a phone, the name truncating first; hidden on the workout's own pages | [#1785](https://github.com/merickvaughn/lifting-logbook/issues/1785) | shipped |
| [Body-Weight History](docs/proposals/2026-12-03-body-weight-history.md) | Weigh-ins move from per program to per lifter, one per date, with list, edit and delete endpoints and "latest" meaning latest date. A History → Body weight tab (chart and editable list) and a calendar weight line under the Diet phase row; past workouts subtract their own date's weigh-in for bodyweight lifts. A "Find weigh-ins in my notes" scan turns the owner's weights in bodyweight-lift set notes into weigh-ins after the lifter confirms them | [#1605](https://github.com/merickvaughn/lifting-logbook/issues/1605) | shipped |
| [Supersets, Circuits, Drop Sets and Rest-Pause Sets](docs/proposals/2026-12-06-grouped-and-staged-sets.md) | Supersets, circuits and complexes become three kinds of one "group" in the app: one + Group control, one card, Settings → Groups for saved ones. Complexes keep their storage and max rules underneath. Grouped sets carry a group label and move maxes as usual. They are planned by a program row's Group letter, paired on the spot, or remembered for every Day N of a program. Drop and rest-pause sets are one logged set with its later stages listed on it, planned on a row's last set with a `first` or `all` stage rule for the max | [#1736](https://github.com/merickvaughn/lifting-logbook/issues/1736) | shipped |
| [Body Measurement Tracking](docs/proposals/2026-12-08-body-measurement-tracking.md) | Dated circumferences, clothing measurements (inseam, sleeve, pant waist), height, arm span and body-fat %, with optional left and right limbs, recorded and charted on a History → Measurements tab that replaces Body weight. One measurements table holds weight too, behind an unchanged body-weight API. Chest, waist and hips are stored around the body, with an Around / Flat toggle for size charts that use flat spans, and a separate in/cm setting | [#1853](https://github.com/merickvaughn/lifting-logbook/issues/1853) | shipped |
| [Conditioning Intent](docs/proposals/2026-12-10-conditioning-intent.md) | Conditioning work (battle ropes, a light thruster finisher, a row) is logged as conditioning rather than strength. A Conditioning training phase for blocks aimed at work capacity; a lift measure (reps, time, distance or calories) with new set columns; and a conditioning intent on a lift, a program row and a logged set. Conditioning sets never move or estimate a training max, stay out of weekly sets per muscle (shown as their own weekly total), and get PRs by measure and a "last time" line | [#2083](https://github.com/merickvaughn/lifting-logbook/issues/2083) | draft |
| [Weight Projection](docs/proposals/2026-12-10-weight-projection.md) | A card on History → Measurements projecting trend weight N weeks, months, quarters or years out (up to 3 years) with a widening range and the fat and lean split of the change, from a dynamic energy-balance model rather than 3500 kcal/lb. Weigh-ins first; Garmin energy via Android Health Connect and one optional "what if" calorie target follow once mobile sign-in lands. Seven PRs, #2036–#2042 | [#1871](https://github.com/merickvaughn/lifting-logbook/issues/1871) | accepted |
| [Timed Groups — Density Zones and Every-Interval Work](docs/proposals/2026-12-10-timed-groups.md) | A program group can be timed: a time cap (`cap 15m`) done round after round until the clock runs out, or an interval (`every 60s x10`). Planned by a row's `Group Timing` column. A capped group's members progress by a new `density` type, rising when the zone's total reps beat the last zone's by 20%; interval groups progress like any group | [#1820](https://github.com/merickvaughn/lifting-logbook/issues/1820) | shipped |
| [Load Amounts on Lift Modifications](docs/proposals/2026-12-10-modification-load-amounts.md) | A modification (a weighted vest, chains, bands) can take an amount, and each set records how much was used beside the bar weight, for example `135 × 8 · Vest 20 lb`. History only: no max, plan, estimate or volume changes, and a bodyweight lift's vest stays its added load | [#2085](https://github.com/merickvaughn/lifting-logbook/issues/2085) | shipped |
| [Body-Fat Percentage Projection by Method](docs/proposals/2026-12-10-body-fat-projection-by-method.md) | Projected body-fat % with a likely range on the Weight Projection card, from one measurement method at a time (tape formulas, calipers, DEXA and others) | [#2069](https://github.com/merickvaughn/lifting-logbook/issues/2069) | draft |
| [Tabata-Style Work/Rest Timing](docs/proposals/2026-12-11-tabata-work-rest-timing.md) | A third group-timing kind, `20s on 10s off x8`, allowed on one lift or a group. Planned in a row's `Group Timing` column and the editor Timing select, run by the rest timer with its own work and rest seconds, logged as one rep stepper per round (stored as ordinary sets), progressed by the existing `linear` rule with a per-round reps target. Built after timed groups' logger and timer (#2066) | [#2150](https://github.com/merickvaughn/lifting-logbook/issues/2150) | shipped |
| [AI Supplement Recommendations — Review My Stack](docs/proposals/2026-12-13-ai-supplement-recommendations.md) | A Review my stack action on the Supplements page asks an AI model for stack changes (gaps, overlaps, timing, drops) and new compounds from the shared catalog only. A preview shows what will be sent, every run; the server drops compounds outside the catalog and doses above a new sourced upper bound; each card carries the advisory and medication flags and opens the item form when accepted. Sonnet 5.5 behind its own setting, off by default, 5 runs a day, nothing stored | [#2217](https://github.com/merickvaughn/lifting-logbook/issues/2217) | draft |
| [Physique Explorer](docs/proposals/2026-12-13-physique-explorer.md) | A Physique page (web and mobile) that reads measurements, flags lagging areas by four checks (left/right difference, proportion to frame, ratios between areas, change over time) and offers to start a focus block for each, today or at the next macrocycle, with the lifter confirming. Adds flexed arm, back width, mid-thigh, wrist and ankle kinds, Jackson-Pollock seven-site skinfolds, and Quads, Hamstrings and Forearms focus areas | [#2218](https://github.com/merickvaughn/lifting-logbook/issues/2218) | shipped |
| [How-To Video Links for Lifts](docs/proposals/2026-12-13-lift-how-to-video-links.md) | A labelled "How to" link beside each lift's name in the cycle logger, + Workout and the lift detail page, opening a short captioned form video outside the app: one curated video per catalog lift, a YouTube search link where there is none, and the lifter's own link on any lift taking precedence. No embedded player; curated links are checked weekly against YouTube's oEmbed endpoint | [#2284](https://github.com/merickvaughn/lifting-logbook/issues/2284) | shipped |
| [Available Equipment](docs/proposals/2026-12-13-available-equipment.md) | A lifter ticks their equipment from a fixed 15-item checklist (Settings → Equipment, optional in onboarding); each catalog lift lists alternative setups and is doable when one is fully owned. Programs mark lifts the lifter can't do and suggest doable swaps, saved to `substitutions` when accepted; focus pools, + Workout Lift and the planning agent respect it. No saved list means everything is available. Five parts | [#2285](https://github.com/merickvaughn/lifting-logbook/issues/2285) | accepted: parts 1–4 shipped; part 5 ([#2290](https://github.com/merickvaughn/lifting-logbook/issues/2290)) held |
| [Strength Qualities](docs/proposals/2026-12-13-strength-quality-focus.md) | Eight strength qualities (maximal, power, isometric, eccentric, endurance, grip, unilateral and stability, rotational) tagged on every catalog lift; a focus block can target a quality instead of a muscle area, with a default pool of lifts tagged with it; a Strength, Peaking or Power training phase offers a matching focus block in the phase form and as a dismissable Focus-page card, with the lifter confirming | [#2306](https://github.com/merickvaughn/lifting-logbook/issues/2306) | shipped |
| [Proposed Additions](docs/proposals/2026-12-23-proposed-additions.md) | A per-lifter list of lifts kept apart from any program's plan, each with an optional program, day and note. Managed in a Proposed additions section of the program editor, where an entry can be promoted into a day and a planned row moved out to the list (both on Save); listed read-only under each custom program in My Programs → Edit Custom (Browse lists only built-in programs, [#2854](https://github.com/merickvaughn/lifting-logbook/issues/2854)). Workouts, the planner, set counts and suggestions ignore it | [#2846](https://github.com/merickvaughn/lifting-logbook/issues/2846) | shipped |
| [Maintenance Body-Weight Range](docs/proposals/2026-12-23-maintenance-weight-range.md) | One per-lifter maintenance range (bottom and top, lb or kg) set on Physique settings: a band on the History → Measurements weight chart, a flag on Physique and under the chart when the smoothed trend weight is outside it, a dismissible Cut or Bulk suggestion, and a target on the weight projection card | [#2867](https://github.com/merickvaughn/lifting-logbook/issues/2867) | accepted |
| [Program Compliance Tracking](docs/proposals/2026-12-30-program-compliance-tracking.md) | The share of workouts due in a rolling quarter that were done, against a per-user goal (90% by default): one line on the dashboard and the Today tab, and on History the count of each skip reason across programs, with a note when a legitimate reason (injury, excessive fatigue, illness) recurs in 2 or more macrocycles. Skipping asks for a reason from a fixed list | [#3339](https://github.com/merickvaughn/lifting-logbook/issues/3339) | accepted |

---

## Maintenance

- **Adding an item:** run `/propose <idea>` — it creates the proposal doc, the GitHub issue,
  and the entry in the appropriate milestone section above.
- **Updating status:** edit this file directly when work starts, completes, or is deferred.
  No special workflow required for status changes.
- **Milestone scope changes:** material changes (moving items between milestones, dropping
  items) follow the same PR process as `docs/PRD.md` material changes — explicit statement
  of what changed and why.
