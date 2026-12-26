# Proposal: Diet and Training Phases

**Status:** `accepted`
**Date:** 2026-12-03
**Issue:** [#1560](https://github.com/merickvaughn/lifting-logbook/issues/1560) ([#1562](https://github.com/merickvaughn/lifting-logbook/issues/1562)–[#1565](https://github.com/merickvaughn/lifting-logbook/issues/1565))

> **2026-12-23:** parts 1–3 shipped ([#1562](https://github.com/merickvaughn/lifting-logbook/issues/1562), [#1563](https://github.com/merickvaughn/lifting-logbook/issues/1563), [#1564](https://github.com/merickvaughn/lifting-logbook/issues/1564)): the phase API in `apps/api/src/phases/`, the Settings → Phases page and the calendar bands. Part 4 ([#1565](https://github.com/merickvaughn/lifting-logbook/issues/1565)) and the tracking issue [#1560](https://github.com/merickvaughn/lifting-logbook/issues/1560) are open, so the status stays `accepted` until they close ([#2738](https://github.com/merickvaughn/lifting-logbook/issues/2738)).

---

## Problem

A lifter's results depend on what they are eating and what they are training for. A training max
that stalls during a cut, or a run of high-rep work during a hypertrophy stretch, reads very
differently once you know that context. The app has nowhere to record it: nothing in the schema,
types or docs says whether a lifter was cutting, bulking or maintaining, or what their training
was aimed at, on a given date. The nearest things mean something else. A strength goal
(`StrengthGoal`, `/settings/strength-goals`) is a per-lift target, a focus block (`FocusBlock`,
`/focus/blocks`) is accessory work for one muscle area, and the glossary defines a **phase** ("a
goal-defined stretch (hypertrophy, strength, peaking)") without the app storing one.

The owner wants to mark both going forward and for past dates, from 2024 on, and wants them to
apply to every workout on a date, including non-cycle workouts.

## Proposed Solution

Add two separate lifter settings, each recorded as **dated stretches** that a workout picks up by
its date:

- **Diet phase**: Cut, Bulk, Recomp or Maintenance.
- **Training phase**: what the training is aimed at: Hypertrophy, Strength, Power (plyometric),
  Peaking or Maintenance, which holds strength and size on reduced training rather than building
  either.

Both settings have a Maintenance value, by the owner's choice (2026-12-03). The word is the same
because it means the same thing in each, keeping what you have. Where a value appears without
its setting's name (the workout and History tag below), Maintenance is written with it, "Diet
maintenance" or "Training maintenance", so a date in both reads "Diet maintenance · Training
maintenance" rather than "Maintenance · Maintenance". The other values belong to only one
setting, so they stand alone.

They are separate because they often apply at once ("Cut · Strength"). Small, specific targets
such as grip strength stay with focus blocks, not a third setting.

**Stretches.** A stretch has a start date and an optional end date, both inclusive. Within one
setting, stretches never overlap, and gaps are allowed: a date has at most one diet phase and one
training phase, and a date no stretch covers has none. An open-ended stretch runs until it is
ended; starting a new stretch in the same setting after an open one's start ends the open one the
day before. Any past date can be marked. The settings belong to the lifter, not a program or a
macrocycle, so switching programs changes nothing and non-cycle workouts pick them up the same
way.

**A workout's date.** A cycle workout is an ordinal that the schedule dates
([ADR-037](../adr/ADR-037-schedule-dates-program-days.md)), while each logged set carries the
date it was logged, and the two differ when a workout is done on another day. The logged date
wins: a set is covered by the stretches around its own date, a workout with logged sets uses the
date they were logged on, and a workout with none yet uses its scheduled date.

**Where they show.**

- **Settings** gets a Phases page that lists each setting's stretches, newest first, with add,
  edit and delete.
- **Workout page**: the cycle workout detail page and the non-cycle workout page show a small
  "Cut · Strength" tag for the workout's date, or just the one that applies.
- **History**: each Lift History row carries the same tag for the row's date, beside the
  supplements link that already shows the stack for that day.
- **Calendar**: two new rows, Diet phase and Training phase, draw each stretch as a band on the
  Gantt beside the program and focus-block rows.

**Catalog defaults.** Each catalog program names the training phase it mostly trains, and
Leangains, an intermittent-fasting recomposition protocol, also names a diet phase. When a
lifter starts a macrocycle of a catalog program and no stretch of that setting covers its first
workout's date, the app **offers** a stretch from that date to the macrocycle's last scheduled
workout, ending earlier if a later stretch begins first. One tap accepts it and the lifter can
edit it afterwards; nothing is written without that tap, and an existing stretch is never changed.
A program whose mesocycles differ can name a default per mesocycle, and the offer is then one
stretch per run of mesocycles with the same default. Custom programs offer nothing.

| # | Program | Training phase | Diet phase | Why |
|---|---|---|---|---|
| 1 | Starting Strength | Strength | — | Novice linear progression on 3×5 |
| 2 | StrongLifts 5×5 | Strength | — | Linear progression on 5×5 |
| 3 | Reverse Pyramid Training | Strength | — | Heavy top set of 4–6, then lighter back-off sets |
| 4 | Push / Pull / Legs | Hypertrophy | — | Body-part volume split |
| 5 | Upper / Lower | Hypertrophy | — | Usually run for size with moderate reps |
| 6 | 5/3/1 | Strength | — | Percentage waves off a training max |
| 7 | 5/3/1 Boring But Big | Hypertrophy | — | 5×10 supplemental work is the point of the template |
| 8 | 5/3/1 Forever | Strength | — | Leader and anchor templates vary; Strength is the common case |
| 9 | Leangains | Strength | Recomp | Reverse-pyramid training paired with a fasting protocol built for recomposition |
| 10 | Westside Conjugate | Strength | — | Max-effort work leads; dynamic-effort days alone don't make it a Power phase |
| 11 | Smolov (Squat) | Strength | — | Squat specialization toward a new max |
| 12 | Juggernaut Method | Hypertrophy for the 10s and 8s waves, Strength for the 5s and 3s | — | The waves move from volume to intensity |
| 13 | Creeping Death II | Strength | — | High-frequency squat program off a training max |

None defaults to Power, Peaking or Maintenance: no catalog program is a plyometric,
meet-peaking or maintenance program.

**Export.** Download My Data ([#947](https://github.com/merickvaughn/lifting-logbook/issues/947))
includes the stretches in its JSON bundle. The import wizard does not read them: no sheet holds
them today, so past dates are entered in Settings.

**Names.** The owner found a bare "Phase" too vague, so both settings are qualified, and they
pair: "Diet phase" and "Training phase". Both match what lifters meet elsewhere: JuggernautAI
builds a plan from "Hypertrophy, Strength and Peaking phases", and FitnessVolt's planner records a
"phase" of Fat Loss, Maintenance, Lean Bulk or Recomp. The glossary's existing Phase definition
becomes the training-phase setting. The alternatives weighed, the sources, and every existing term
they could collide with are in the [naming taxonomy](assets/2026-12-03-diet-and-training-phases-naming.md).

So that "phase" has one meaning on screen, the two places the UI now uses it for spans of a
program change:

- the plan page heads a repeating program's list **"Weeks"** instead of "Phases", linking to the
  glossary's week (microcycle) entry;
- the calendar's selected-span card is labelled **"Selected program span"** instead of "Selected
  program phase".

The program's code names (`phaseStyle`, `ProgramPhase`, `PhaseType`, `deriveProgramPhases`,
`datedProgramPhases`) describe program structure, are never shown, and stay. New code names the
stored values `DietPhase` and `TrainingPhase`, which don't collide with them.

Neither setting uses "goal", which means a per-lift strength goal, or "macro"/"micro", which read
as macrocycle/microcycle or, next to diet, macronutrients.

**How a diet phase differs from nutrition tracking.** [`docs/PRD.md`](../PRD.md) lists nutrition
tracking ("caloric or macro logging") as a non-goal. A diet phase records one of four words over a
date range. It holds no calories, macronutrients, foods, meals or targets, and the app computes
nothing from it. It is context for reading training history, like a workout note, so the non-goal
stands and the PRD is unchanged.

## Acceptance Criteria

- [ ] `packages/types` exports `DietPhase` (`'cut' | 'bulk' | 'recomp' | 'maintenance'`) and
  `TrainingPhase` (`'hypertrophy' | 'strength' | 'power' | 'peaking' | 'maintenance'`), and the
  web labels them Cut, Bulk, Recomp, Maintenance and Hypertrophy, Strength, Power (plyometric),
  Peaking, Maintenance: a label test in `apps/web` covers every value of each union.
- [ ] Maintenance is accepted in both settings at once: an API e2e test creates a diet-phase
  Maintenance stretch and a training-phase Maintenance stretch over the same dates and reads both
  back for a date inside them.
- [ ] A Prisma migration adds the stretch storage, keyed by user (no `program` column), with
  date-only start and end columns: `apps/api/prisma/migrations/` has the new migration and
  `schema.prisma` the model.
- [ ] Stretches are created and read back per user: an API DB e2e test creates diet phase Cut
  2026-01-05 to 2026-03-30 and training phase Strength from 2026-02-01 (open-ended), reads
  2026-02-10 back as Cut and Strength, reads 2026-04-15 back as no diet phase and Strength, and
  gets none of them back as a second user.
- [ ] Overlap within one setting is refused and across settings is allowed: the same e2e test
  gets a 409 naming the existing stretch for a second diet-phase stretch covering 2026-03-01, and
  a 201 for a training-phase stretch over the same dates.
- [ ] Starting a stretch after an open one's start ends the open one: an e2e test with an open
  diet phase Cut from 2026-01-05, then Bulk from 2026-04-01, reads Cut back as ending 2026-03-31.
- [ ] A past date can be marked: an e2e test creates a stretch starting 2024-05-10 and reads it
  back.
- [ ] The Settings Phases page lists, adds, edits and deletes stretches: a component test adds a
  stretch, edits its end date, deletes it, and shows the API's 409 message on an overlapping add.
- [ ] The workout page shows the tag: component tests show "Cut · Strength" on a cycle workout's
  detail page and on a non-cycle workout dated inside both stretches, "Cut" alone when only a
  diet phase covers the date, and no tag when neither does.
- [ ] The tag names the setting for Maintenance: a component test shows "Diet maintenance ·
  Training maintenance" for a date in a Maintenance stretch of each, and "Cut · Training
  maintenance" for a Cut with training Maintenance.
- [ ] A workout's date is its logged date: a component test of a cycle workout scheduled for
  2026-03-30 (inside a Cut stretch) whose sets were logged 2026-03-31 (outside it) shows no tag,
  and the same workout with no logged sets shows "Cut".
- [ ] History shows the tag on each Lift History row: a History test with two rows, one dated
  inside a Cut stretch and one outside any, shows the tag on the first only.
- [ ] The calendar draws Diet phase and Training phase rows: a calendar test renders a band
  labelled with each stretch's value and dates, and an open-ended stretch runs to the edge of the
  view.
- [ ] Download My Data includes the stretches: the export test's JSON bundle has them, without
  `userId`, as it does for focus blocks.
- [ ] "Phase" has one meaning on screen: the plan page test for a repeating program finds the
  heading "Weeks" and no "Phases", and the calendar test finds "Selected program span".
- [ ] The glossary defines both settings: `docs/glossary.md` and `apps/web/lib/glossary.ts` have
  Diet phase and Training phase entries, and the Phase row under Overloaded terms points at the
  training phase rather than the plan page heading.
- [ ] `docs/domain-model.md` says where the stretches sit: beside the program ladder, like focus
  blocks, and keyed by date, not by workout.
- [ ] ADR-038, which owns the app's training vocabulary, records the change:
  `docs/adr/ADR-038-training-time-vocabulary.md` has a dated amendment naming Diet phase and
  Training phase and the "Phases" to "Weeks" rename.
- [ ] Every catalog program names its default phases: a test fails if a program in the catalog
  (`apps/web/lib/programs.ts`, available or not) has no training-phase default, and checks
  Leangains defaults to Strength and Recomp and Juggernaut's 10s wave to Hypertrophy and 3s wave
  to Strength.
- [ ] Starting a macrocycle offers the defaults and never overwrites: tests show the offer for an
  RPT macrocycle with no training-phase stretch, show none when a stretch already covers the
  first workout, end the offered stretch the day before a later stretch begins, write nothing
  until the offer is accepted, and offer nothing for a custom program.

## Out of Scope

- **Nutrition tracking.** No calories, macronutrients, foods, meals or diet targets (PRD
  non-goal, unchanged).
- **Any effect on training math.** Neither setting changes a planned weight, progression, max
  change or macrocycle plan. A later proposal may use them, for example to explain a max
  reduction during a cut.
- **Importing stretches** from a sheet or CSV.
- **Body weight history.** The `body_weight` table has record and latest endpoints but no history
  view or import; the owner's past weigh-ins sit in chin-up notes (68 entries, 2024-05-10 to
  2026-10-29). That is a separate proposal.
- **Per-lift or per-muscle targets.** Those stay with strength goals and focus blocks.
- **A stored value per workout.** A workout's phases are always read from the stretches covering
  its date, so editing a stretch updates every workout in it.
- **Defaults for custom programs.** A custom program could later carry its own default; not here.
- **Renaming the program-structure code** (`phaseStyle`, `ProgramPhase` and the rest). Only the
  two on-screen strings change.

## References

- [Naming taxonomy for this proposal](assets/2026-12-03-diet-and-training-phases-naming.md): the
  terms weighed, the four arrangements and their sources.
- [`docs/glossary.md`](../glossary.md) → Overloaded terms → Phase, and its source: Bompa, T. O.,
  & Buzzichelli, C. (2018). *Periodization: Theory and Methodology of Training* (6th ed.). Human
  Kinetics.
- [`docs/PRD.md`](../PRD.md) → Non-Goals (nutrition tracking).
- [ADR-038](../adr/ADR-038-training-time-vocabulary.md): the training-time vocabulary this
  extends.
- [ADR-039](../adr/ADR-039-focus-block-persistence.md): focus blocks, the existing dated timeline
  beside the program.
- [Prisma schema reference: `DateTime` and `@db.Date`](https://www.prisma.io/docs/orm/reference/prisma-schema-reference#datetime).
