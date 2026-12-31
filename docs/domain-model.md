# Training Domain Model

**Status:** Active — descriptive. This documents the model **as built**, not a target state.
**Verified against:** `main` @ 2026-09-22. Counts and citations below were checked at that
point; re-verify before relying on one in an argument. CI-enforcing the mechanically
derivable ones is tracked in
[#1012](https://github.com/merickvaughn/lifting-logbook/issues/1012).

> **The one thing to know.** The ladder is
> `Program → Macrocycle → Mesocycle → Week → Workout → Lift slot → Set`, and **only the leaf is a row.**
> `LiftRecord` carries the whole `(program, macrocycleNum, workoutNum, date, lift, occurrence, setNum)`
> coordinate; every level above it is recomputed per request from the program spec plus a
> handful of override rows. Section 1 explains why; if you only need the model, start at
> section 3.

## Contents

1. [Why the model is shaped this way](#1-why-the-model-is-shaped-this-way)
2. [The lift taxonomy](#2-the-lift-taxonomy)
3. [The training-structure taxonomy](#3-the-training-structure-taxonomy)
4. [Prescribed vs. logged](#4-prescribed-vs-logged)
5. [Class diagram](#5-class-diagram)
6. [Known divergences](#6-known-divergences)

This repo has no single file you can read to learn what a workout *is*. The answer is
spread across `packages/types/src/domain.ts` (the lift taxonomy),
`packages/types/src/api.ts` (the structural hierarchy, as transport DTOs),
[`packages/core/src/presets/programLengths.ts`](../packages/core/src/presets/programLengths.ts)
(program length and periodization), [`packages/view-models/src/workoutPlan.ts`](../packages/view-models/src/workoutPlan.ts)
(the week/workout/set view models), and
[`apps/api/prisma/schema.prisma`](../apps/api/prisma/schema.prisma) (what is actually
stored). This document states the model in one place and — more importantly — marks
which parts of it are **rows** and which are **recomputed on every request**.

There are two taxonomies here, modeled in opposite ways.

---

## 1. Why the model is shaped this way

`packages/core` began as the domain layer of a Google Apps Script logbook that read
and wrote workout grids in Google Sheets. The grid builders and sheet mappers were
archived on 2026-09-04 ([#979](https://github.com/merickvaughn/lifting-logbook/issues/979),
see [`archive/`](../archive)), but the shape they implied survived — and
[`packages/core/src/constants/schema.ts`](../packages/core/src/constants/schema.ts)
still holds the original column headers verbatim:

| Sheet | Columns |
|---|---|
| `LiftRecord` | `Program`, `Macrocycle #` (legacy `Cycle #` accepted), `Workout #`, `Date`, `Lift`, `Set #`, `Weight`, `Reps`, `Notes` |
| `TrainingMax` | `Date Updated`, `Lift`, `Weight` |
| `LiftingProgramSpec` | `Week`, `Offset`, `Lift`, `Increment`, `Order`, `Sets`, `Reps`, `AMRAP?`, `Warm-Up %`, `WT Decrement %`, `Weight %`, `Activation`, `Week Type`, `Load %`, `Holds Max?`, `Group`, `Ascending?`, `Set Reps`, `Warm-Up Of` |

A sheet states its per-set drop as **either** `WT Decrement %` (one number) or `Weight %`
(a per-set list like `1,.95,.9`, which the parser reads as the decrement it implies); `Week`
is optional, and a sheet without it is a one-week block repeated, so every row is week 1.
`Load %` is optional too: the share of the lift's max a row plans from (`0.85`, or a sheet's
`85%`), for a lighter volume slot or a complex (#1526). A blank cell is the whole max; a sheet
without the column keeps the load percentage each stored row already has.
`Holds Max?` is optional the same way: `TRUE` for a row whose logged sets don't move the
lift's max, such as a volume slot beside the lift's main slot (#1527). A blank cell or `FALSE`
moves it, and a sheet without the column keeps each stored row's value. Where a day plans a lift
twice, only its first slot's sets move the max anyway (#1027), so the setting matters there.
`Ascending?` and `Set Reps` are optional the same way (#1819). `Ascending?` is `TRUE` for a row
whose sets climb: the same weights, lightest first, so the top set is the last. `Set Reps` gives
each working set its own rep target in the order done (`5,3,1`), one per set. A blank cell is a
descending row, or `Reps` on every set.
`Warm-Up %` plans the row's warm-up sets (#2697). It reads `None` (or a blank cell), a named
ramp — `Light` (50%×5, 70%×3), `Medium` (40%×5, 60%×3, 80%×2) or `Heavy` (40%×5, 55%×3, 70%×2,
85%×1) — or a list of sets like `40x5, 50x4, 60x3`: a percentage and its reps, where a set without
reps gets 5, 4, 3 … by position. A number of 1 or less without `%` is read as a fraction, so the
older `.4,.5,.6` still reads as 40%, 50%, 60%. Anything else is a row error, and an export writes
the readable form. The percentages are of the row's top working set unless `Warm-Up Of` says
`training max`; it is one value for the whole program, so rows that disagree are a row error, and a
sheet without the column keeps the program's stored setting.
`Group` is optional the same way: one letter, `A` to `Z`, for a row done together with the
other rows of its day that have the same letter (#1739, see [groups](#a-day-can-group-its-lifts)).
It is read in either case and stored uppercase. A blank cell is no group, a sheet without the
column keeps each stored row's group, and a letter only one row of a day has is a row error that
names the day.
`Group Timing` is optional the same way, and times a group (#2064, see
[timed groups](#a-group-can-be-timed)): `cap 15m`, `cap 90s`, `every 60s x10` or
`20s on 10s off x8` (#2150), the one timing a lone row's group may have. Every row of a
group gives the same value; a group whose rows disagree, a timing on a row with no `Group`, and a
timing out of bounds are row errors. A sheet without the column keeps each stored row's timing while
the row stays in a group.
`Last Set`, `Stages`, `Stage Reps`, `Drop %`, `Stage Rest` and `Stage Rule` are optional the same
way, and plan the row's last working set as drop or rest-pause stages (#1740, see
[last-set plans](#a-row-can-plan-its-last-set)). The six travel together: a sheet without `Last Set`
keeps each stored row's plan, a blank `Last Set` cell clears it and refuses the row if any of the
other five is filled, and a plan with a missing or contradictory field is a row error that names
the field. A blank `Stage Rule` is `first`, and a rest-pause plan's blank `Stage Rest` is 15 seconds.

That is the whole model: **one prescription table and one log table, joined by integer
coordinates.** Reading the rest of this document with that in mind explains most of
what would otherwise look like an omission — the structural levels are spreadsheet
*columns*, so they never became objects.

---

## 2. The lift taxonomy

A **lift** is any named movement a user trains and logs, accessories included; the UI never
says "exercise" ([glossary.md → Lift](glossary.md#lift)).

This half is modeled deliberately and well. `packages/types/src/domain.ts` defines
**four orthogonal axes**, and the source comments state the orthogonality explicitly:

| Axis | Type | Values | Describes |
|---|---|---|---|
| Role | `LiftClassification` | `compound` \| `accessory` | Its job in the program |
| Pattern | `MovementProfile.patterns: MovementTag[]` | `push`, `pull`, `vertical`, `horizontal`, `hinge`, `carry`, `squat` | Kinesiological pattern |
| Joint action | `MovementProfile.jointActions: JointAction[]` | `flexion`, `extension`, `internal-rotation`, `external-rotation`, `abduction`, `adduction` | What the joints do |
| Complexity | `MovementProfile.complexity` | `simple` \| `compound` | Single- vs multi-joint mechanics |

Pattern tags **combine** rather than enumerate: `push + vertical` is the overhead-press
pattern, `pull + horizontal` is the row pattern. **Vertical and horizontal are measured relative
to the torso**, not the floor ([ADR-036](adr/ADR-036-muscle-group-defaults-and-fractional-set-counts.md)).
So a bench press is a horizontal push even though the lifter lies down, and a dip is a vertical
push because the hands drive down along the torso. An upright row is a vertical pull. Incline
pressing stays horizontal: at 45° or less it presses at least as close to perpendicular to the
torso as to parallel, and what it mainly changes is chest emphasis.

Role and complexity are the pair most easily confused, and `domain.ts` calls this out
directly: a **Goblet Squat is movement-`compound`** (knees and hips) **yet
role-`accessory`**. The two axes are independent and must stay that way.

[`packages/core/src/catalog/lifts.ts`](../packages/core/src/catalog/lifts.ts) carries all
four axes for most built-in lifts, grouped by pattern with conditioning and accessories groups
after them, then a strength-qualities group ([#2298](https://github.com/merickvaughn/lifting-logbook/issues/2298))
and the wrist curls for the Forearms focus area ([#2273](https://github.com/merickvaughn/lifting-logbook/issues/2273)),
both kept last because catalog order breaks ties between a focus area's default lifts. The rest leave one axis deliberately empty:
- `farmers-carry`, `suitcase-carry`, `isometric-mid-thigh-pull` and the holds (`plank`,
  `dead-hang`, `barbell-hold`) have no `jointActions`. A loaded carry or a hold has no prime
  mover driven through a range of motion, and the source comments say so explicitly.
- The raises, `cable-fly`, the wrist curls, the core lifts, `battle-ropes`, `copenhagen-adduction`, the holds and
  the rotational lifts (`cable-woodchop`, `pallof-press`, `landmine-rotation`,
  `med-ball-rotational-throw`) have no `patterns`. A raise or fly neither pushes nor pulls, a
  battle rope is moved up and down, and there is no rotation tag: a lift that turns carries hip
  rotation in `jointActions` and no pattern, and `pallof-press`, which resists turning, carries
  only its arms' press. There is no jump tag either: a
  jump carries the squat or hinge pattern of its takeoff.

The curls (`cable-curl`, `leg-curl`) keep a lone `pull` tag, since they flex a joint toward the
body, but no direction. So neither a raise nor a curl earns a push/pull direction row.

`isBodyweightComponent` marks the three where body weight contributes to the load (dip, chin-up,
pull-up).

### A fifth axis: muscle groups, defaulted in the catalog, overridden per user

Every catalog entry is a `CatalogLift`: a `Lift` plus `muscles: MuscleTargets`. That field holds
**default** `primary` and `secondary` muscle groups from the 17-name `MUSCLE_GROUPS` vocabulary in
`packages/types`. Weekly set counts credit 1 per primary and ½ per secondary
([ADR-036](adr/ADR-036-muscle-group-defaults-and-fractional-set-counts.md)). The shared `Lift` type
does not carry muscles: a custom lift under its own name has no defaults, and the API never
returns catalog muscles.

Per-user overrides still live in `LiftMetadata` (`muscleGroups` for primary muscles,
`secondaryMuscleGroups`, `substitutions`, `foundational`). That is a **separate per-user table keyed
by lift *name***, while `CustomLift` is keyed by uuid.
- An override on an exact lift name replaces the defaults for that name. Overrides do not follow
  aliases: one on "Squat" leaves "Back Squat" on its defaults.
- Both muscle lists empty means "use the defaults". The lift editor saves lists equal to the
  defaults that way, so the lift follows any later change to them.
- Before #1017 the lift editor stored a multi-word lift under its URL-encoded name
  ("Bench%20Press"). The resolver reads such a row under the real name until the real name has
  a row. Saving the real name retires the row stored under exactly `encodeURIComponent(lift)`,
  carrying its values forward (ADR-036 Amendment 4).
- `muscleGroups` is still an unconstrained `String[]`. Readers canonicalize it
  case-insensitively against the vocabulary and keep unknown text as its own row
  (`buildMuscleTargetResolver`, `packages/core/src/catalog/muscles.ts`).
- Per-user lift attributes still live in two unrelated stores under two different keys. That is why
  a custom-lift rename orphans its overrides (D3).

### A default progression per built-in lift

Each `CatalogLift` also carries a `progression: CatalogProgression`, its default progression type
from the shared `PROGRESSION_TYPES` vocabulary in `packages/types`, with a rep range where the type
needs one. It is chosen by role classification: `compound` lifts default to `linear` at 5 reps,
`accessory` lifts to `double` at 8–12, and Farmer's Carry to `manual`. It never names `rpe` and
carries no increment.

`resolveProgression` (`packages/core/src/services/maxes/resolveProgression.ts`) uses it as the
fourth source for a lift's type and rep range, after the program's spec row, the lift's own value
and the lifter's default, and before the `amrap_gated` fallback. `updateMaxes` dispatches on its
result and the workout logger plans by it
([#1211](https://github.com/merickvaughn/lifting-logbook/issues/1211); see
[Progression](#progression)). Every built-in program row names its type (`amrap_gated` for
Leangains, RPT and 5/3/1; `linear` for the 10×10; `percent_wave` and `manual` for Boring But Big),
so these defaults apply to custom rows left blank and to lifts with no spec row
([proposal](proposals/2026-11-10-lift-progression-types.md)).

### Equipment: the setups a built-in lift can be done with

Each `CatalogLift` also carries `equipment`: one or more **setups**, each a list of items from the
equipment checklist (`EQUIPMENT_ITEMS` in `packages/types/src/equipment.ts`: barbell, rack,
benches, bars, cables, dumbbells, kettlebells, bands, battle ropes, a medicine ball and three
machines). A setup
needs all of its items, and a lift needs any one of its setups: Lat Pulldown is
`[cable-single]` or `[lat-pulldown-machine]`. An empty setup needs nothing (Reverse Lunge, Calf
Raise). An adjustable bench counts as a flat bench, and a dual cable as a single stack
(`EQUIPMENT_IMPLIES`).

`isLiftDoable(lift, owned)` (`packages/core/src/catalog/equipment.ts`) answers whether a lifter
owning `owned` can do a lift. `owned` undefined, a lifter who hasn't saved a list, owns
everything, and a custom lift or complex has no setups, so it is always doable.
`suggestSwaps(lift, owned)` lists the doable catalog lifts sharing a primary muscle with it,
those sharing movement-pattern tags first. Both are recomputed per call. Using a lifter's
equipment in focus pools, the lift picker and the planning agent are later parts of [#2285](https://github.com/merickvaughn/lifting-logbook/issues/2285)
([proposal](proposals/2026-12-13-available-equipment.md)). `equipment` is separate from the
`barbell` flag, which only says whether a planned weight includes the bar.

The lifter saves what they have in Settings → Equipment or the optional onboarding step
([#2287](https://github.com/merickvaughn/lifting-logbook/issues/2287)). It is one nullable JSON
column, `user_settings.equipment`, read and replaced whole by `GET` and `PUT /equipment`. **Null is
no saved list, so the lifter has everything; `[]` is a saved list with nothing ticked,** so only
lifts with an empty setup are doable. Callers pass a null list to core as undefined.
`readStoredEquipment` drops an id that has left the checklist. Download My Data writes a saved list
to `equipment.csv`, every checklist item with `Have` Yes or No, and leaves the file out when none is
saved. `/import` reads it as the `equipment` kind: each row sets its item and an item the file
doesn't name keeps its state, which is ticked when no list was saved. Undo puts back the earlier
list, or none, unless it changed since. Clear data keeps it.

**Standing swaps** ([#2288](https://github.com/merickvaughn/lifting-logbook/issues/2288),
[ADR-059](adr/ADR-059-standing-equipment-swaps.md)). While a lifter can't do a planned lift, the
first of its `substitutions` they can do takes its slot in every workout with nothing logged, in
every program. It is worked out on each read as a `replace` lift override, and stored as one when
the workout's first set is logged or its lifts are changed, so a logged workout keeps its plan. A
slot the lifter swapped by hand in that workout is left alone. A workout lift's `standingSwap` says
whether one took its slot (`applied`) or would (`open`).

### Strength qualities: what kind of strength a built-in lift trains

Each `CatalogLift` also carries `qualities`: the strength qualities it trains from
`STRENGTH_QUALITIES` (`packages/types/src/strength-qualities.ts`), the one it is mainly for first.
The list may be empty (Cable Curl). The [glossary](glossary.md#strength-quality) defines the eight.
A quality is a tag beside the muscles, not a muscle: weekly set counts, overlap checks and import
don't read it, and a custom lift has none. A focus block that targets a quality starts with lifts
tagged with it ([§3](#focus-blocks-sit-beside-the-ladder-not-on-it),
[proposal](proposals/2026-12-13-strength-quality-focus.md)).

### Modifications change how a lift is performed

A **modification** is a user-defined change to how a lift is performed, such as Wide grip on Cable
Curl. The set stays a set of that lift, and records which modifications were on. An alternative name
(`OH Press-HV`) is the same lift performed the same way and stores nothing new; a substitution is a
different lift ([#1133](https://github.com/merickvaughn/lifting-logbook/issues/1133)). See the
[proposal](proposals/2026-11-05-lift-modifications.md) and
[ADR-041](adr/ADR-041-lift-modification-storage.md).

- `lift_modification` holds them per user, unique on `(userId, lift, name)`. `lift` is a catalog id or
  a custom lift's uuid, written through `lookupLift`, with no foreign key because catalog lifts aren't
  rows. `maxMode` is `none`, `lift` or `own`: what it does to training maxes. `updateMaxes` reads it
  (see [Progression](#progression)).
- `lift_modification_max` holds an `own` modification's max, per user, program and modification,
  beside `training_max` rather than in it, so the readers that look a max up by lift stay as they
  are ([#1153](https://github.com/merickvaughn/lifting-logbook/issues/1153)). Its foreign key
  cascades from `lift_modification`. When progression moves one, the change goes to
  `training_max_history` with `modificationId` set; a manual set through the `PUT` writes no
  history. Every history read filters those rows out, so a lift's chart is unchanged, but the data
  export includes them and the history `PATCH` reaches one by id.
  Deleting a macrocycle clears a program's own maxes with its training maxes; the modifications stay.
  The routes are `GET /programs/:program/modification-maxes` and
  `PUT /programs/:program/modification-maxes/:id`, which takes a max only for an `own` modification.
- A modification can take an amount, such as a weight vest's 20 lb or a chain's 40 lb
  ([#2085](https://github.com/merickvaughn/lifting-logbook/issues/2085)). `lift_modification` holds
  `takesAmount` and an optional `defaultAmount`; `lift_record.modificationAmounts` is a JSON object
  from modification id to the amount that set used. The amount is a record, not an input: it never
  adds into `weight`, and no max, plan, estimate, personal record or volume figure reads it. A set
  keeps an amount only for a modification it names that takes one, and an update that removes a
  modification drops its amount. Turning `takesAmount` off clears the default and leaves stored
  amounts as logged. Whether the number is per side or total is the modification's description.
- `missing_max_dismissal` holds a lifter's "Don't ask again" answer to the offer to set up a training
  max for a lift with logged sets and none, per user, program and lift id (`liftIdFor`), with no
  foreign key ([#1246](https://github.com/merickvaughn/lifting-logbook/issues/1246)). It survives a
  macrocycle delete, since it is the lifter's answer about the lift. The routes are
  `PUT` and `DELETE /programs/:program/training-maxes/missing/:liftId/dismissal`, and
  `GET /programs/:program/training-maxes/missing` reports it as `dismissed`.
  A mode change keeps the max stored, but the `GET` returns only maxes of modifications whose mode
  is `own`, so the logger never plans from one left behind.
  The Edit Lift page edits a lift's modifications and their own maxes.
- `lift_record.modifications` holds the ids on for a set, and isn't part of its natural key or id.
  Writes check that each id belongs to the user and the set's lift, with at most one `own`
  (`assertSetModifications`). `LiftRecordResponse` and `SetResponse` name each as `{ id, name }`.
- Delete removes a modification no set names, and otherwise archives it: gone from the list, still
  named on those sets. Creating its name again brings the same row back.
- The routes are under `/lifts/modifications`. The logger reads every lift's list in one request
  (`/lifts/modifications/by-lift`, keyed by the name each lift was asked under;
  [#1242](https://github.com/merickvaughn/lifting-logbook/issues/1242)), refreshes one lift's list
  when a set names a modification removed elsewhere, and shows them as toggles under the lift name,
  with an inline **Add**
  ([#1152](https://github.com/merickvaughn/lifting-logbook/issues/1152)). A toggle applies to the
  occurrence's sets not yet logged. It starts from a toggle changed on this device since the
  occurrence's last log there, then from its last logged set. A failed read hides the toggles and says so, and sets still
  log without modifications.
- Turning on an `own` modification turns off any other `own` one and re-plans the occurrence's
  warm-ups and unlogged sets from its max, through `planLift`, the function the detail page and the
  timer plan with. A weight the lifter typed stays. With no own max yet, or when the maxes didn't
  load, it plans from the lift's max and says why. Focus lifts and lifts with no spec row don't re-plan.

### Complexes are sets of their component lifts

A **barbell complex** is several lifts done back to back with one bar and one weight, for a number
of rounds. Each component's set is stored as a set of that lift, so per-lift history and volume see
it, with `lift_record.complex` naming the complex and `lift_record.complexRound` its round, from 1
([#1494](https://github.com/merickvaughn/lifting-logbook/issues/1494); see the
[proposal](proposals/2026-11-27-barbell-complexes.md)). Both are null for an ordinary set and
neither is part of the natural key or id.

- The complex's weight is limited by its weakest lift, so a complex set never moves or estimates a
  training max: `movesLiftMax` leaves it out, as it does a later occurrence (see
  [Progression](#progression)). It isn't a lift's last session either: neither the workout's
  (`getLastSessions`) nor a `double` focus block's (`recordLastSessions`) counts it, and the
  import's set-order guess leaves it out.
- Lift-record import reads optional `Complex` and `Round` columns from any file, and the export
  writes them. The import's Map columns step recognizes both, and a lifter can point a column
  with another name at either ([#1591](https://github.com/merickvaughn/lifting-logbook/issues/1591)).
  Import compares a complex set only with stored sets of the same complex, and gives the lift's own
  sets their occurrence first, so a complex set sharing a set number takes the next
  one. `LiftRecordResponse` and `SetResponse` carry `complex` and `complexRound` when set.

**Definitions and planning** ([#1495](https://github.com/merickvaughn/lifting-logbook/issues/1495)):

- Built-in complexes are code shared by every lifter (`COMPLEX_CATALOG`,
  [#1818](https://github.com/merickvaughn/lifting-logbook/issues/1818)): Javorek's Complex 1 and 2,
  with fixed ids (`javorek-1`, `javorek-2`) that a built-in program row names. `GET
  /lifts/complexes` lists them after the lifter's own, marked `builtIn`. They are read-only, have no
  timing or max of their own, and their names are taken. A lifter's own complex that already held a
  built-in's name keeps it and is what that name finds; the built-in stays listed and found by its id.
- A complex is defined once per lifter, as a `barbell_complex` row: a name, unique per lifter
  ignoring case, and 2 to 8 components in order (`COMPLEX_LIMITS`), each a lift and its reps per round. A catalog lift
  is stored by name and a custom lift by its id, where its training max lives
  ([#1291](https://github.com/merickvaughn/lifting-logbook/issues/1291)), so a rename doesn't
  break it. The API answers each component with a `name` to show: a deleted custom lift keeps its
  name in the complex, saved group and program day group routes
  ([#1293](https://github.com/merickvaughn/lifting-logbook/issues/1293)), and Settings marks it
  `(deleted)`. `Deleted lift` is left for an id no lift has, and the import previews still show it
  for a deleted lift ([#2568](https://github.com/merickvaughn/lifting-logbook/issues/2568)). A complex can't take a lift's name, and a custom lift can't take a complex's name
  or start with `complex:`. Both checks ignore case
  ([#1506](https://github.com/merickvaughn/lifting-logbook/issues/1506)). Creating or renaming a
  complex to another of the account's complexes' names in any case answers 409
  ([#1532](https://github.com/merickvaughn/lifting-logbook/issues/1532)). The check is the API's:
  the database index on the name is case-sensitive, so an account named before it can still hold
  `Bear` and `bear`, and an edit that keeps a complex's own name isn't checked.
- Download My Data writes the definitions to `logbook.json` as `barbellComplexes`, and to
  `complexes.csv`, one row per component (`Complex`, `Component`, `Lift`, `Reps`) with a custom
  lift by name. Each row also repeats the complex's interval timing and own training max
  (`Work Seconds`, `Rest Seconds`, `Rounds`, `Training Max`), blank when it has none
  ([#1558](https://github.com/merickvaughn/lifting-logbook/issues/1558)); a file without those
  columns imports as complexes without them. `/import` reads that file back as a fifth kind, `complexes`
  ([#1514](https://github.com/merickvaughn/lifting-logbook/issues/1514)): each component resolves
  to a catalog lift or the importing account's custom lift of that name, as the editor resolves
  it, else through one of the lifter's lift aliases. A complex whose name is a lift's or one of
  the account's complexes' (ignoring case), or that names a lift the account lacks, is a skip in
  the preview, saying why, so the rest still import; one the account already has with the same
  lifts is skipped silently. A lift the account lacks is also listed for Review, which maps it to
  a lift, and the complex then imports with that lift
  ([#1575](https://github.com/merickvaughn/lifting-logbook/issues/1575)). Importing
  `custom-lifts.csv` first gives a new account the custom lifts a complex names (#1531). Rows group by the
  name as written, since an account can hold `Bear` and `bear`; the account's complex of the same
  spelling is matched first, and a second complex in the file differing only in case is skipped. A
  complex is account-wide, so the program the import is made in only files its batch, whose undo
  deletes the complexes it created and keeps one changed since, or one the account's other data
  now names, as a program row's `complex:<id>` or by its bare id, flagged `complex in use since
  import` ([#1547](https://github.com/merickvaughn/lifting-logbook/issues/1547)). A separate file, not program-spec rows carrying definitions, because a
  complex no program plans still has to come back. Clear data keeps complexes, so a snapshot
  doesn't hold them. The missing-max list (`GET .../training-maxes/missing`) names lifts with logged sets and
  no max, so it leaves out a component that has none; the workout page asks for it instead
  ([#1506](https://github.com/merickvaughn/lifting-logbook/issues/1506)).
- A program row plans a complex by naming it in `lift` as `complex:<id>` (`complexLift`,
  `complexIdOf` in `packages/core`). The rest of the row (sets, reps, percentages, increment) means
  what it does for a lift. An export's `program-spec.csv` writes the row as `complex:<name>`, since
  the id means nothing on another account, and a program-spec import stores `complex:<x>` as the
  account's complex whose id is `x`, or else whose name is `x`, then `x` ignoring case. A row naming neither
  is stored as written, plans nothing, and says so in the preview, so `complexes.csv` imports
  first (#1514).
- **Weakest-link rule.** The row's percentages are of the lowest training max among the complex's
  lifts (`complexMax`), rounded as any planned set is. That lift is shown as limiting. While any of
  its lifts has no max it plans nothing and asks for the missing ones. A complex has no
  progression of its own.
- **Its own training max** ([#1571](https://github.com/merickvaughn/lifting-logbook/issues/1571)).
  A complex may have one, `barbell_complex.trainingMax` in lbs, set in Settings → Complexes & Groups or by
  answering Yes at Finish workout (see [Progression](#progression)).
  When set it replaces the weakest-link max: the row's percentages apply to it, and its lifts'
  maxes don't matter. No logged set changes it on its own.
- **Outside a program** (#1571). A non-cycle workout adds a complex from **+ Group** (#1745),
  logs it on the same card, starting at its own max, and times a timed complex's rounds on that page.
- **Delete.** Deleting a complex leaves the rows that name it. They plan nothing and read as a
  deleted complex (`Unknown complex` where a workout is planned) until the row is changed.

**Logging** ([#1496](https://github.com/merickvaughn/lifting-logbook/issues/1496)):

- A complex slot is logged on one card in the workout logger: the weight once, prefilled from the
  planned weight, then a round per tap, each listing every component with its reps from the
  definition, editable until saved. Saving writes one set per component per round through
  `POST /programs/:p/lift-records`, with `lift` the component as stored, the card's weight, the
  round's reps, `complex` the complex's **name** and `complexRound` the round. The name, not the
  id, is what an imported set carries and what an export writes, so logged and imported sets are
  tagged alike; a complex renamed later keeps its earlier sets under the old name.
- **Where a set goes.** The natural key has no complex, so a complex set takes a place of its own
  (`complexSetKey`): occurrence `20 − n` for the day's n-th complex slot from 0, the top of the
  range the API accepts, which no day's own repeats of a lift reach; and set number
  `(round − 1) × components + component + 1`, so a lift that appears twice in a complex still has a
  set of its own each round. A round that would pass set number 50 can't be added.
- A round a failure stopped part way keeps the sets it saved, which aren't sent again, and the
  weight and those sets' reps can't change until the round is saved.
- **Reading it back.** `toWorkoutResponse` lists a tagged set with a round under the complex slot
  it was logged in: the day's n-th `complex:<id>` slot for occurrence `20 − n` when that slot's
  complex has the set's name, and otherwise, as for an imported set, the day's first slot of that
  complex. It carries `lift` on each set, in set-number order (round order, for the card's sets),
  and is left out of the lift's own sets, including when that lift is removed from the day. A
  tagged set matching no planned slot (a renamed or deleted complex, or one the day doesn't plan)
  stays with its lift, as an imported one without a round does.
- Removing a logged round deletes its sets one by one through `DELETE /programs/:p/lift-records/:id`.
  A 404 for the set means it's already gone, so a retry after a lost answer succeeds.
- An import's extra own set of a lift takes the occurrence after the lift's own sets', not after a
  complex set's, and skips any occurrence a complex set holds, so it stays in range.

### Two name registries, one bridge

| Registry | Count | Purpose |
|---|---|---|
| `LIFT_NAMES` (`domain.ts`) | 12 | The preset names lift pickers have always offered |
| `PICKER_LIFT_NAMES` (`core/catalog/pickerNames.ts`) | one per catalog lift | What every lift picker offers: `LIFT_NAMES`, then each catalog lift none of them names (#2117) |
| `LIFT_CATALOG` (`core/catalog/lifts.ts`) | 50 | The real catalog: the four axes plus default muscles |
| `CatalogLift.aliases` (per entry) | 11 | Names that are neither catalog nor slot names: ones presets and sheets use (`Weighted Pull-ups`, `Incline DB Press`, `Calf Raises`, `Lateral Raises`, `Incline Bench P.`, `Wide-Grip CBL Curls`, `Spider Curls`), and how lifters write a lift (`Flat Bench Press`, `Barbell Thruster`, `Clean & Press`, `Barbell Clean and Press`) |

They share 7 names exactly and diverge on 5 — `Squat`/`Back Squat`, `Dips`/`Dip`,
`Face Pulls`/`Face Pull`, `Cable Curls`/`Cable Curl`, `Cable Lat Raise`/`Lateral Raise`.
`DEFAULT_SLOT_MAP` (32 alias keys, [`core/catalog/slotMaps.ts`](../packages/core/src/catalog/slotMaps.ts))
is the reconciliation layer and resolves all of them for import. `GET /programs/:program/lifts`
and the onboarding fallback serve `PICKER_LIFT_NAMES`, so a picker keeps the preset spelling
(`Squat`) and offers each other catalog lift by its catalog name; the pickers match a typed name
against every spelling of a lift (`liftSpellings`), so an alias finds it too.

`builtInLiftFor(name)` (`core/catalog/builtInLift.ts`) is the one lookup that accepts every form a
built-in goes by:
- catalog display name;
- catalog id;
- per-entry alias;
- slot name.

Lift classification, default muscles, movement patterns and the logger's bodyweight detection all
resolve through it, so Leangains' and RPT's `Weighted Pull-ups` is a bodyweight-component lift. The
per-entry aliases and the presets' catalog display names are deliberately **not** in
`DEFAULT_SLOT_MAP`: its names are reserved against custom lifts, and a lifter may already have a
custom lift under one of them (ADR-036 Amendment 3,
[#1015](https://github.com/merickvaughn/lifting-logbook/issues/1015)).

Import also accepts every catalog display name and id, through `buildImportSlotMap`, without adding
them to `DEFAULT_SLOT_MAP` ([#1116](https://github.com/merickvaughn/lifting-logbook/issues/1116)).
Precedence is `DEFAULT_SLOT_MAP`, then the user's custom lifts, then the user's lift aliases, then
the catalog. A catalog lift
outside `DEFAULT_SLOT_MAP` is stored under its **display name**, the string a program's `lift` holds
and the one training maxes and history are matched against. A `DEFAULT_SLOT_MAP` key still stores
its catalog id. That id does not match a program's display name, so those rows don't join by exact
string ([#1118](https://github.com/merickvaughn/lifting-logbook/issues/1118)).

A **lift alias** (`lift_alias`, [#1574](https://github.com/merickvaughn/lifting-logbook/issues/1574))
is a lifter's own spelling of a lift, kept per lifter rather than added to the catalog. Ticking
**Remember for future imports** at Review saves one when the import commits (the `rememberLifts`
form field), and Settings → Lift Aliases lists and removes them. An alias stores the lift's **id**
(a catalog id or a custom lift's uuid), or a built-in name where import keeps that name as written
(a per-entry alias, or a name like `Back Squat`), and resolves through `liftAliasTargets` to what
import stores for that lift, so a row named by an alias is stored exactly as a row named by its
lift. A spelling that already resolves (a catalog name, id or per-entry alias, a slot name, one of
the lifter's custom lifts, or a `complex:` row) is never saved as an alias. Deleting a custom lift removes the aliases meaning it, and a custom lift taking
an alias's name removes that alias. Removing an alias leaves rows already imported as they are.

Every import that names lifts reads aliases: lift records, training maxes, strength goals, program
specs and complexes ([#1575](https://github.com/merickvaughn/lifting-logbook/issues/1575)). For a
program spec, strength goals or complexes, the preview lists each name the account doesn't know,
and Review maps each spelling to a lift once (the `liftNames` form field). A program row or complex
component named by an alias or mapped at Review stores a catalog lift under its display name, the
form a plan and the complexes editor use, so a later import of a remembered spelling stores the
same string. A program row naming a lift its program's spec already stores, or a goal naming a lift
its program already has a goal for, is kept as written, so a re-import updates that row; a row
mapped or aliased onto a lift the spec already plans takes the spec's spelling of it. A program row
or goal naming no lift fails the commit rather than being stored as written (ADR-049 Amendment 1).

Import accepts the per-entry aliases too, stored **as written**, because a preset's plan and training
maxes match on that string and Download My Data has to bring those rows back
([#947](https://github.com/merickvaughn/lifting-logbook/issues/947)). A set already logged under
another spelling of the lift, or listed under one earlier in the same file
([#1191](https://github.com/merickvaughn/lifting-logbook/issues/1191)), counts as a duplicate when
weight and reps also match, so re-importing a file doesn't double it. Weight and reps have to match
because one day can hold `Pull-up` and `Weighted Pull-ups` as two slots of the catalog's `pull-up`.

Every file Download My Data writes names a custom lift by its name, since its uuid means nothing on
another account, and an import resolves that name only against the importing account's own custom
lifts. So the export also writes `custom-lifts.csv`, one row per lift (`Custom Lift`,
`Classification`, `Patterns`, `Joint Actions`, `Complexity`, `Bodyweight`; the two lists separated by
`;`), and `/import` reads it back as a sixth kind, `custom-lifts`
([#1531](https://github.com/merickvaughn/lifting-logbook/issues/1531)). It has to be imported before
the files that name its lifts, which the Download My Data page says. A lift whose name the account
already has as a custom lift (ignoring case), that the file names twice, or that the custom-lift API
refuses (a built-in alias, `complex:…`, or one of the account's complexes' names) is a skip in the
preview, saying why, and so is one named like a custom lift the lifter deleted, which stays deleted
([#1293](https://github.com/merickvaughn/lifting-logbook/issues/1293)), and the account's own lift is kept as it is; one the account has exactly as the
file defines it is skipped silently. Custom lifts are account-wide, so the program the import is made
in only files its batch, whose undo deletes the lifts it created. It keeps one changed since, and one
the account's other data now names by id (a set, a max, a complex's component, or anything else
stored), such as the sets a later import of the same export resolved to it. Supplements and focus blocks are written only to `logbook.json`, which no import reads, and
the page says so.

Every schema column references a lift by **name string**, not by `Lift.id` — see divergence
D3. But the column is not single-vocabulary: the import path can persist a canonical
catalog or custom-lift **id** into that same column when a row is pre-resolved through
`liftOverrides`, which is why `DEFAULT_SLOT_MAP` self-maps canonical ids and why
[`catalog/builtInLift.ts`](../packages/core/src/catalog/builtInLift.ts) opens by stating that
four forms reach its lookup — slot names, catalog names, catalog ids and per-entry aliases.
Import can also store a custom lift's **uuid**, which is why `lookupLift` matches custom lifts
by name *or* id. Code reading a `lift` value must tolerate all of these. To compare two of them,
use the helpers in [`catalog/liftIdentity.ts`](../packages/core/src/catalog/liftIdentity.ts), not
`===`. `lookupByLift` and `currentMaxLookup` cross any two spellings, for what a lift has one of.
`lookupByStoredId` and `storedIdListing` cross only through the catalog id, for what a user sets per
name (strength goals, timer overrides, muscle overrides) and for listing or totalling history (history
pages, focus block summaries), so two names a program plans separately stay apart
([#1135](https://github.com/merickvaughn/lifting-logbook/issues/1135)).
A query by lift expands through `liftSpellings`. Focus picks and trims stay exact, because only the
pool's own names reach them. `OH Press-HV` is the same lift
as `OH Press`; a lighter slot's load is [#1141](https://github.com/merickvaughn/lifting-logbook/issues/1141).
The helpers take no custom lifts, so a custom lift named after a catalog name compares equal to the
built-in until the resolver in [#1134](https://github.com/merickvaughn/lifting-logbook/issues/1134).
Import still stores the 12 `DEFAULT_SLOT_MAP` lifts by id.

When a name belongs to both a built-in and one of the user's custom lifts, `lookupLift` settles
it. A **reserved** name (a `DEFAULT_SLOT_MAP` slot name, which the custom-lift guard refuses)
always means the built-in. Any other name prefers the custom lift, whose classification and
patterns the user recorded. Default muscles are the one exception: they attach to the *name*, so
a same-named custom lift reads them until it is overridden.

---

## 3. The training-structure taxonomy

The conceptual ladder is:

```
Program → Macrocycle → Mesocycle → Week → Workout → Lift slot → Set
```

The names follow periodization vocabulary ([ADR-038](adr/ADR-038-training-time-vocabulary.md)): a
**macrocycle** is one full run through a program, a **mesocycle** ("block" in UI labels) is the
repeating unit of weeks, and a week is a microcycle. Lifting writing uses "cycle" for both of the
first two; [glossary.md](glossary.md) maps the overloaded terms.

Only the leaf and the macrocycle are rows. `LiftRecord` carries the **entire coordinate** on every
logged set, and each level between them is reassembled per request.

| Level | Represented as | Stored? |
|---|---|---|
| **Program** | `string` id, plus `ProgramLengthMeta {lengthWeeks, mesocycleWeeks, phaseStyle}` | Registry for built-ins; `custom_program` row for user programs |
| **Macrocycle** | `macrocycleNum: number`, denormalized onto seven child tables | One `macrocycle` row per macrocycle, past and current, with its dates, status and origin ([ADR-042](adr/ADR-042-macrocycle-table-and-numbering.md)). `macrocycle_dashboard` is `@@unique([userId, program])` and points at the current one. Once renumbering is on ([#1199](https://github.com/merickvaughn/lifting-logbook/issues/1199), switched on by [#1200](https://github.com/merickvaughn/lifting-logbook/issues/1200)), the numbers run 1 to N in start-date order, and the row's id is what stays fixed |
| **Mesocycle** (Block) | `mesocycleWeeks` arithmetic + `phaseStyle: 'repeating' \| 'mesocycle'` | **No entity.** A mesocycle boundary is `ceil(week / mesocycleWeeks)` |
| **Week** | `week: number` + `WeekType` | **Derived** by tiling (`expandSpecToLength`) |
| **Workout** | `(program, macrocycleNum, workoutNum)`; `workoutNum` is a **global ordinal** over the macrocycle, from `programWorkoutKeys`, with or without a schedule | **Derived.** Typed exactly once, as `TimerWorkoutKey` |
| **Lift slot** | spec row keyed `(week, offset, lift, order)`; `lift` can also be `complex:<id>`, a [complex](#complexes-are-sets-of-their-component-lifts) | `custom_program_spec` row |
| **Set** | `PlannedSet` (prescribed) / `LiftRecord` (logged) | One `lift_record` row per completed set |

`offset` is the day-within-week slot; `order` is the position within that day.

### Programs are one mesocycle, tiled

A stored spec holds **one repeating mesocycle** (block), expanded to the full program length at read
time — never in storage, so reverting is a pure code change.

| Program | Macrocycle length | Mesocycle | Style |
|---|---|---|---|
| `leangains` | 12 wk | 1 wk | `repeating` (autoregulated, AMRAP-driven) |
| `rpt` | 8 wk | 1 wk | `repeating` |
| `5-3-1` | 12 wk | 3 wk | `mesocycle` (4 mesocycles) |
| `gvt-10x10` | 6 wk | 1 wk | `repeating` (linear: planned weight +5 lb when every set reaches its reps) |
| `531-bbb` | 12 wk | 4 wk | `mesocycle` (3 mesocycles, each ending in a deload week) |
| custom | `custom_program.lengthWeeks`, never less than the block; one block when null | its spec's weeks (the editor writes 3) | `repeating` |

A built-in row of 8 or more reps plans a share of the training max (its `loadPct`): 85% at 8 or 9
reps, 75% at 10 or 11, and 70% at 12 to 14, unless the program states its own. The training max is
90% of a one-rep max, which can't be lifted for that many reps
([#1843](https://github.com/merickvaughn/lifting-logbook/issues/1843)). The 10×10 states its own:
75% on its lower days and two thirds on its upper days
([#1841](https://github.com/merickvaughn/lifting-logbook/issues/1841)). When a row with a share
progresses, the max rises far enough that the planned weight gains one increment
([#1840](https://github.com/merickvaughn/lifting-logbook/issues/1840)). Custom programs plan what
their rows say.

A custom program's length belongs to the program, but the spec repository copies it onto every
row it returns (`LiftingProgramSpec.lengthWeeks`, `withLengthWeeks`), and the spec endpoint passes
it on. So every `programLengthWeeks(program, spec)` reader, in the API and on the web, tiles a
custom block to the same length without a separate lookup ([#1552](https://github.com/merickvaughn/lifting-logbook/issues/1552)).

One macrocycle can run a length of its own, chosen when it starts and stored as
`macrocycle.lengthWeeks` (null runs the program's length). It rides on that macrocycle's spec rows as
`macrocycleLengthWeeks` (`withMacrocycleLength`), which `programLengthWeeks` reads before the table
above, still never below the block. The API reads a macrocycle's spec through
`macrocycleProgramSpec`, and the web applies the `lengthWeeks` the macrocycle responses carry. A
chosen length is whole blocks, at most 52 weeks ([#2675](https://github.com/merickvaughn/lifting-logbook/issues/2675),
ADR-048 Amendment 1). The macrocycle in progress can change its length from its dashboard
(`POST /programs/:program/macrocycles/:macrocycleNum/length`): workout numbers stay, the added ones
follow the last, and workouts logged past a shortened end are kept outside the schedule or moved onto
its last unlogged days, as the lifter chooses ([#2726](https://github.com/merickvaughn/lifting-logbook/issues/2726),
Amendment 2).

`programLengths.ts` owns the canonical mapping and the helpers that keep the web grid
and the API in lockstep: `expandSpecToLength`, `mesocycleWeekForProgramWeek`,
`programWorkoutKeys` (the `workoutNum ↔ (week, offset)` mapping: the tiled program's
distinct days, in week-then-offset order), `noScheduleWorkoutDateUTC`, and `specRowsForWorkoutDay` (one workout day's rows: the
block week its program week tiles from, at its `offset`). A workout carries its
**program** week, but the spec endpoint serves the untiled block, so a lookup must go
through the block week and the day's offset. `WorkoutResponse` carries the `offset` for
that reason (#1014).

> **Three registries must agree:** `PRESET_BASE_SPECS`, `PROGRAM_LENGTHS`, and
> `apps/api`'s `PROGRAM_DEFAULTS`. `programLengths.test.ts` holds the reciprocal guard.

### Overrides stand in for the missing Workout row

Because no workout row exists, an instance diverges from its template through
side-tables keyed `(userId, program, macrocycleNum, workoutNum)`:

| Table | Purpose |
|---|---|
| `workout_date_override` | Rescheduled to a new date |
| `workout_skip_override` | Explicitly skipped |
| `workout_end_mark` | Ended by the lifter (Finish workout or End workout) or by an import, so a workout with sets and no mark is partly logged ([#2797](https://github.com/merickvaughn/lifting-logbook/issues/2797), [#2850](https://github.com/merickvaughn/lifting-logbook/issues/2850)) |
| `workout_lift_override` | `action: add \| remove \| replace \| combine \| keep \| ungroup` (`ungroup` opts the workout out of a [program-day group](#a-day-can-group-its-lifts), #1743) (+ `replacedBy`, and `occurrence`: which occurrence of the lift an `add` stands for, #1109, or a `replace` or `remove` acts on, #1637; and `replacedByOccurrence`: which occurrence of the replacement a `replace` made the slot, #1637) |
| `macrocycle_scheduled_workout` | The generated schedule: one date per program day, in the program's order (no HTTP route at all). A schedule dates workouts and never numbers them, so readers take a workout's week and day from its `workoutNum` ([ADR-037](adr/ADR-037-schedule-dates-program-days.md)). Each row also keeps `firstDueDate`, the day the workout fell due, which a re-date doesn't move once that day has passed; only the [workout log completion rate](runbooks/prd-metrics.md) reads it ([#2840](https://github.com/merickvaughn/lifting-logbook/issues/2840)) |

This is the clearest structural evidence of the absent entity: four tables exist to
describe changes to a thing that is not itself stored.

**A `replace` swaps the movement, not the slot.** On the workout pages (detail, timer
and logger), the replacement keeps the slot's position and its logged sets: sets logged
under any earlier name of the slot, through a chain of swaps, are grouped under its
current lift. It also keeps the slot's prescription: sets, reps, AMRAP, warm-up and
decrement percentages, increment and activation. Only the weights change, because they
are priced from the replacement's own training max. `applyLiftOverrides`
(`packages/core`) is the one definition of these rules. It applies a workout's overrides
in the order each was last written, which is how the repositories return them (saving an
override again re-creates it at the end). Each occurrence of a lift keeps one override of each
kind — its `add` or `remove`, and its `replace` — so replacing a lift added through Manage Lifts
keeps the add, and the replacement takes the added lift's place and sets (#1026). The
store keeps the add rather than `applyLiftOverrides` inferring it, because a replace of
a lift the plan doesn't show is routine once re-saves reorder a chain of swaps: treating
it as an add would list a lift twice when a chain is redone after an undo. The
workout response names the slot on the replacement's `replaces`, so clients resolve the
prescription without the override table (#1014). It marks a lift an `add` put in the day as
`added`, and the replacement of an added lift too, since the slot stays added (#1578). The day's
plan has no slot for such a lift, so its sets are logged held (see [Progression](#progression)).
The logger writes the same overrides from inside the workout: `Swap`, `Remove`, `+ Lift`, and
`+ Group`, which adds a `complex:<id>` slot for a complex (#1579, #1744; it replaced `+ Complex`,
and what else it does is [below](#the-logger-logs-a-group-on-one-card)). Its `+ Set` and `Drop` change only the
day's list, kept on the device: neither writes until a set is logged, and a dropped set is never
stored, so the device keeps the dropped list after Finish workout. A set added past the plan is
logged held. The phone's Workout tab has the same `+ Set` as **Add a set** on a lift's own card,
held only while the screen shows the workout (#3330; keeping it on the device is #3437).
An `add` stands for one occurrence of its lift (`occurrence`) and appends the lift unless an entry
of the day already is that occurrence; the API numbers a new add so it always appends, even a
planned lift, while a row stored before the column (occurrence 0) keeps its old meaning. When the day then lists a
lift more often than the spec plans it, the workout response reports it in `duplicateLifts` and the
detail page asks whether to Combine the occurrences or Leave them as-is; the answer is a `combine`
or `keep` override, and a later add or swap that lists the lift again asks again. Combine plans
the occurrences the spec plans (at least one) and lists the extra occurrences' logged sets under
the last of them; progression still reads only the
first stored occurrence.
Each planned lift has an occurrence that identifies it, not its position (#1637): a spec lift is
its nth row of that lift, an add the occurrence it was saved with, and a lift swapped in is the
occurrence chosen when the swap was saved and stored on the `replace` row (`replacedByOccurrence`):
a lift the slot has been before is that occurrence again, so a swap and its undo, or a slot swapped
round several lifts again and again, reuse their numbers rather than climb, and any other is
numbered past every occurrence of it the day has had or a stored row names. Lifts use occurrences
up to `MAX_LIFT_OCCURRENCE` (10) and complexes the band above it, so a save that would number a
lift past that is refused with a 409 `lift-override-limit`. Adding back a removed occurrence
deletes its `remove` when that alone brings the slot back, and otherwise stores an `add` of that
occurrence (`restoration`). Every override write takes a per-user transaction lock first, so two
saves at once can't give one number to two slots. A
swap or remove names the occurrence it acts on, so on a day that lists a lift twice it changes
that one only, and every occurrence keeps the sets logged under its number. A number is never
given to a different occurrence: a stored row names an occurrence by number, and re-saves reorder
the rows, so a reused number would let one occurrence's swap overwrite another's (the bug #1637
fixes). The number is stored rather than worked out by replaying the rows because saving an
override deletes the rows it supersedes, and replay would then number the later rows' lifts
differently. A `replace` or `remove` row stored before #1637 is occurrence 0, so it now acts on the
lift's first occurrence only, where it used to act on every occurrence; a `replace` stored before
it has no `replacedByOccurrence` and is numbered by replay. Before #1637 a planned lift's number
was its position (the nth of that lift in the plan), and its sets were stored under it. A one-time
script backfills each such replace's number and moves the logged sets whose slot's number changed
([runbook](runbooks/renumber-override-occurrences.md)).
The step from a swap to a prescription
is `packages/core`'s `services/workout/dayPrescriptions.ts`. `plannedLiftRows` is the
page rule: a lift takes its own row in the day, or for a replacement the row of the slot
it `replaces`; the workout pages resolve a lift's prescription with it.
`resolveDayPrescriptions` applies a day's overrides and maps each stored lift name to its
row; the workout endpoint plans a day's lifts with it and `updateMaxes` resolves a logged
set's prescription with it, so the set progresses the replacement's own training max by
the slot's rules. It adds two rules only progression needs, since only progression sees
sets stored under names the plan no longer shows: sets logged under a slot's earlier name
take the slot's row, and a removed lift keeps its own row. Progression doesn't regroup
those sets: they progress their own lift's max (#1028).

A day can plan one lift twice, such as a main slot and extra volume after the hypertrophy
work. Each **occurrence** is its own slot. `plannedLiftRows` gives a lift's second slot its
second row, and the workout response lists the lift twice, the later entry carrying
`occurrence: 1`. A `LiftRecord`'s `occurrence` says which one a set was logged against,
from 0 (the planned entry's `occurrence`, an identity rather than a position: see above),
so each occurrence keeps its own sets and its record id ends in `<setNum>~<occurrence>`
past the first. Progression reads only a lift's first occurrence: a later one has its own
prescription and its own set 1 (#1027). A swap, remove or add acts on one occurrence
(#1109, #1637).

### A day can group its lifts

A program row's optional **`group`** is one letter, `A` to `Z`
([#1739](https://github.com/merickvaughn/lifting-logbook/issues/1739)). Rows of one day (the
same `week` and `offset`) with the same letter are done together, round by round, in row order:
two make a **superset** and three or more a **circuit**. One row alone in a group is refused by
the spec import and the custom-program API alike (`singletonGroups`). Each member is still its
own slot, with its own prescription, training max and set numbers, so a grouped row progresses
its max exactly as it would alone; a program that wants a member to leave the max alone sets
`Holds Max?`. The column is `custom_program_spec."specGroup"`. Built-in programs are code
(`PRESET_BASE_SPECS`): the 10×10 plans a superset on each upper day, and no built-in program plans a
circuit yet ([#1823](https://github.com/merickvaughn/lifting-logbook/issues/1823)). `resolveDayPrescriptions` gives each planned lift its row's group by the page rule, so a
swapped-in lift keeps its slot's group and an added lift has none, and it drops a group the day's
overrides (a remove, or a Combine) leave with one member. The workout response carries the result
as `WorkoutLiftResponse.group`. A logged set's own group is `lift_record.setGroup` (below). The
design is [`docs/proposals/2026-12-06-grouped-and-staged-sets.md`](proposals/2026-12-06-grouped-and-staged-sets.md).

#### A group can be timed

A row group can be **timed** ([#2064](https://github.com/merickvaughn/lifting-logbook/issues/2064)),
by the optional `groupTiming` on each of its rows (`GroupTiming` in `packages/types`): a **cap**
(`{ kind: 'cap', seconds }`, 1 to 60 minutes), the members done in turn until the time runs out, or
an **interval** (`{ kind: 'interval', seconds, rounds }`, up to `MAX_INTERVAL_SECONDS` and
`MAX_ROUNDS`, the complex limits), a round every interval, or a **work/rest** timing
(`{ kind: 'workrest', workSeconds, restSeconds, rounds }`, each of work and rest 1 second to
`MAX_INTERVAL_SECONDS`, up to `MAX_ROUNDS` rounds;
[#2150](https://github.com/merickvaughn/lifting-logbook/issues/2150)), Tabata-style rounds of work
then rest. Work/rest is the one timing a group of a single row may have: `singletonGroups` keeps it,
and the workout keeps its group and timing. Every row of a group carries the same
timing, and a row in no group carries none; the spec import and the custom-program API both refuse
anything else (core `groupTimingConflicts`). It is stored as text in
`custom_program_spec."groupTiming"`, in the form a spec file writes (`cap 15m`, `every 60s x10`,
core `formatGroupTiming`), and a write that leaves it out keeps the stored timing only while the
row stays in a group (`keptGroupTiming`). `resolveDayPrescriptions` hands each member its row's
timing with its group, so the workout response names it as `WorkoutLiftResponse.groupTiming`, and a
group the overrides drop or a workout splits loses its timing too. A program-day group is never
timed. The program editor sets it with one Timing select per group
([#2067](https://github.com/merickvaughn/lifting-logbook/issues/2067)), written to every slot of the
group on every week. The design is
[`docs/proposals/2026-12-10-timed-groups.md`](proposals/2026-12-10-timed-groups.md).

The logger runs a timed group ([#2066](https://github.com/merickvaughn/lifting-logbook/issues/2066)).
A capped group's card counts the zone down from its first logged set, a start kept on the device
(`useZoneClocks`). It offers the next set, and **Add a round** once every set shown is logged, then
marks the group done when the zone ends. A set logged after that is stored with
`lift_record.overTime`, which the workout returns. A round added in a zone isn't held, since a cap
has no set count to pass. An interval group runs the rounds its timing names: each member plans
one work set a round (`groupIntervalRounds`), repeating its last planned work set or cutting the
extras. The rest timer starts those rounds every interval. Each round rests for what its planned
phases leave of the interval, not counting a lift's activation (`TimerLiftPlan.groupInterval`).
After the last round the group rests before the next lift as any group does.

A work/rest lift or group ([#2150](https://github.com/merickvaughn/lifting-logbook/issues/2150))
plans its timing's rounds at one weight, its row's first work set's (`groupIntervalRounds`), with no
last-set plan. Each round opens at the reps the lift's last session logged in that round when that
session had as many sets as the timing has rounds (`workRestPrefill`), else at the row's reps. The
rest timer runs each member's set on the timing's work seconds and follows it with the timing's
rest, with no "Get set" and ahead of the lifter's presets, moving on by itself between rounds, as a
timed complex does. The rounds are stored as ordinary sets. A `linear` row moves its max when every
round reaches the row's reps: `updateMaxes` counts the timing's rounds as the row's sets.
The design is [`docs/proposals/2026-12-11-tabata-work-rest-timing.md`](proposals/2026-12-11-tabata-work-rest-timing.md).

A lifter can also **save a group by name** in Settings → Complexes & Groups, beside their complexes
([#1742](https://github.com/merickvaughn/lifting-logbook/issues/1742)). A `saved_group` row holds
the name and its lifts in order, each stored as a complex component's lift is: a catalog lift by
name, a custom lift by id. Its kind isn't stored: two lifts are a superset, three to ten a circuit
(`groupKindOf`), and a lift may appear once (`savedGroupLiftsProblem`, which the API, the import
and the Settings form all call). A saved group's name can't be another saved group's or a complex's,
ignoring case, and a complex can't take a saved group's (409). Download My Data writes them to
`groups.csv`, one row per lift (`Saved Group`, `Position`, `Lift`), and `/import` reads that file
back as the `groups` kind, skipping a group whose name is taken or whose lift the account lacks, as
`complexes.csv` does. Undo deletes the groups an import created unless changed since. Clear data
keeps saved groups.

A lifter can also group lifts on **every Day *N* of a program**, which is how a preset program,
whose rows can't be edited, gets a superset
([#1743](https://github.com/merickvaughn/lifting-logbook/issues/1743)). A `program_day_group` row
(`/programs/:program/day-groups`) holds the program, the day's `offset` in the program week (the
offset of the workout's `(week, offset)` key, so every week and macrocycle of the program), and 2 to
10 members, each a lift stored as a complex component's is and its `occurrence` on the day
(`savedGroupLiftsProblem` again, so a lift is in it once). The offset must be a day of the program,
and a member another group of that day has at the same occurrence is refused (409), whichever
spelling either names the lift by; members aren't checked against the
day's rows, which can differ by week. The workout response applies the day's groups after the
workout's overrides (`applyDayGroups`): a member is the planned entry of its lift and occurrence, so
a member swapped for another lift or removed isn't grouped; a lift in a row group stays there; a
group with fewer than two members is dropped. No label is stored: each group applied takes the
first letter no row group of the workout uses, and `WorkoutLiftResponse.dayGroupId` names it. A
workout opts out of one with an `ungroup` lift override whose `lift` is the group's id, which
`applyLiftOverrides` ignores; deleting the override groups the workout again. Program-day groups
are setup, so Clear data keeps them, while an `ungroup` override is cleared with the workout's other
overrides. `logbook.json` carries them, and Download My Data writes each program's to a
`day-groups.csv` beside its `program-spec.csv` (#1845): one row per group, its `Day Offset` and
up to ten `Lift N` / `Occurrence N` pairs, the occurrence from 1. `/import` reads that file back as
the `day-groups` kind into the program the import is made in, skipping, with the reason, a row the
create route would refuse (no such day, the wrong number of members, a lift twice, a lift the
account lacks, a member another group of the day has) and silently one the program already has.
Undo deletes the groups an import created. Deleting a custom lift or a custom program
leaves them. A deleted custom lift's member keeps the id it was stored by as its key, so it still
matches a planned entry that names that id, as a day that still plans the lift does, and not one
that names the lift by its old name. Deleting a group leaves any `ungroup` override naming it,
which then names nothing. The non-cycle program has no
program day, so it is refused.

### The logger logs a group on one card

The logger shows each of the day's supersets and circuits as one card, one stop of its lift
navigation ([#1744](https://github.com/merickvaughn/lifting-logbook/issues/1744)): each member's
own controls and warm-ups, then the rounds, round *k* being each member's set *k* in the day's
order, each logged with its own weight and reps and with the group's letter as its `setGroup`.
view-models' `dayGroups` decides the groups, a lift in one at most: the groups the workout response
plans (a row's or a program-day group, by `group`) come first, then the pairings made on the
device, then the lifts whose logged sets carry one letter. **+ Group** lists the lifter's saved
complexes, which add a `complex:<id>` slot as + Complex did, and saved supersets and circuits,
which open **New group** with their lifts chosen. **New group** asks for the lifts and **One bar,
one weight for every lift?** Yes saves a complex in Settings → Complexes & Groups and adds it for the day. No
groups the lifts for this workout only, or for every Day *N* as a program-day group. *N* is the
day as the program editor numbers it, the place of the workout's `offset` among the program's
offsets (`programDayNumber`), so Leangains' offsets 0, 2 and 4 are Days 1, 2 and 3. A lift the day doesn't have is added for the day with an `add` override, as
+ Lift adds one. A pairing for this workout only is kept on the device with the day's other edits
(`WorkoutDayEdits.pairings`) and takes the first letter no group, logged set or pairing of the day
uses (`nextGroupLabel`); once its sets are logged their `setGroup` groups them again on any
device. **Ungroup** takes a pairing apart at once; for a program-day group it asks whether for
this workout (the `ungroup` override) or every Day *N* (deleting the group). Either way the
group's logged sets lose their `setGroup`, so a reload doesn't group them again. A row's group is
ungrouped for this workout only, by an `ungroup` override whose `lift` is `row-group:` and the
group's letter (`rowGroupOptOut`), since changing it for every week is editing the program; a
program-day group may then take its letter
([#1846](https://github.com/merickvaughn/lifting-logbook/issues/1846)). The card says
what the kind does to training maxes: a complex's doesn't change them, a superset's or circuit's
lifts move theirs as usual. The rest timer runs the day's groups round by round: a member's set
leads straight into the next member's, with no rest between, and one rest follows each round, the
longest work rest among its members, from the lifter's timer settings (`buildTimerQueue`); it resumes inside a round by the set's place
(`TimerPhaseKey.lead` and `round`). It groups the lifts as the card does: the timer and the
detail page's dock read the device's pairings after mount and give each lift the letter
`dayGroupLetters` (the same `dayGroups`) finds, so a pairing made for this workout only is timed
round by round as soon as it is made.

### A row can plan its last set

A program row's optional **`lastSet`** plans its last working set as a drop or rest-pause set
([#1740](https://github.com/merickvaughn/lifting-logbook/issues/1740)): `{ style, stages, reps,
dropPct?, restSeconds?, rule }`. `stages` is how many stages follow the set's first (1 to 10) and
`reps` what each aims for, null for as many as possible. A drop plan has a `dropPct` from 1 to 90
and no rest; a rest-pause plan has a `restSeconds` and no `dropPct`. One check, core's
`checkLastSetPlan`, holds the spec import, the custom-program API and the program editor to that.
The column is `custom_program_spec."lastSet"` (JSONB); built-in programs plan none.
`resolveDayPrescriptions` gives each planned lift its row's plan, so a swapped-in lift keeps its
slot's and an added lift has none, and the workout response carries it as
`WorkoutLiftResponse.lastSet`. The stage weights aren't stored: core's `plannedStages` prices them
from the last set's planned weight, each drop stage its `dropPct` lighter than the one before and
rounded to the row's increment (never at or above it), each rest-pause stage at the set's weight,
and the web plan (`computePlannedSets`) puts them on that set.

`rule` says what the plan asks of the lift's max. Under `first` the record's own weight and reps
decide, as for any set. Under `all`, in a training week, a linear, double or AMRAP-gated lift's
session reaches its target only when its last working set (set number `sets`, whatever its weight)
was also logged in the plan's style with at least the plan's stages, each of the first `stages`
reaching the plan's reps; a last set logged with no stages, or not logged, doesn't. `updateMaxes`
and Finish workout's `proposeMaxReset` both read it through one core check,
`sessionMeetsLastSetPlan`. Only the day's own row plans it: a lift added on a day that doesn't plan
it has no plan, even though its progression falls back to the lift's first row. A complex row
can't have a plan (`lastSetRowProblem`), since a complex round has no stages. For a bodyweight lift,
a drop stage cuts the added load and keeps the body weight. Until a client can log stages (#1741),
the program editor offers only `first` on a new plan.

### Focus blocks sit beside the ladder, not on it

A **focus block** ([#1053](https://github.com/merickvaughn/lifting-logbook/issues/1053)) is
accessory work for one muscle area or strength quality over a calendar month or quarter. It is not a level of the
ladder: it runs on dates, not on `macrocycleNum`/`workoutNum`, so it carries on unchanged
when the program switches or a new macrocycle starts. The one tie to a macrocycle is a block that
lasts one ([#2672](https://github.com/merickvaughn/lifting-logbook/issues/2672)): period
`macrocycle`, naming the macrocycle by its start date (`macrocycleStart`). Its end is the day of
that macrocycle's last workout, as moved and less skips, looked up on every read, so it follows a
macrocycle that is ended early or lengthened. Nothing is queued after it until it has ended ([ADR-039](adr/ADR-039-focus-block-persistence.md) Amendment 20). It is always "focus block" in docs and
code; the bare word "block" is a mesocycle.

| Concept | Represented as | Stored? |
|---|---|---|
| **Focus block** | `FocusBlock` (`packages/types/src/focus.ts`): area, period, alignment, start date, lift pool, timer | One `focus_block` row. Pool and timer are JSON columns |
| **Focus block status** | `queued` \| `active` \| `ended`, from `blockStatus(block, today)` | **Derived** from the dates on every read, never stored ([ADR-039](adr/ADR-039-focus-block-persistence.md)) |
| **Focus block series** | `series` shared by a block and the auto-roll successors it creates | A column. A successor is a row created on read, idempotent on `(userId, series, start)` |
| **A workout's focus work** | `planFocusDay` over the active blocks and the workout's planned lifts | **Derived** per request; the user's per-workout choices are one `focus_day_state` row, keyed like the override side-tables |
| **Daily focus guide** | `FocusBudget {sets, minutes}` | Two nullable `user_settings` columns |

A focus block's `area` is a `FocusTarget`: one of the `FOCUS_AREAS` or one of the
`STRENGTH_QUALITIES` ([#2477](https://github.com/merickvaughn/lifting-logbook/issues/2477)). An area maps onto `MUSCLE_GROUPS` through
`FOCUS_AREA_MUSCLES`, and a planned lift overlaps it by training one of those muscles. A quality has
no muscles of its own, so its block is judged lift by lift: a planned lift overlaps the block's lifts
that share a primary muscle with it, and Reduce, Skip or Swap changes only those. Both go through the
muscle resolver (§2), so a user's muscle overrides apply. A quality also brings its own default
lifts, selection and progression ([ADR-039](adr/ADR-039-focus-block-persistence.md), Amendment 12).

A focus block's `progression` is one of `double`, `manual`, `percent_wave` and `rpe`, from the
same `PROGRESSION_TYPES` vocabulary as a lift ([#1213](https://github.com/merickvaughn/lifting-logbook/issues/1213)).
A `double` entry's next weight is **derived** in `prescribe` from the `lastReps` it carries, and a
`percent_wave` entry's max moves into the block's auto-roll successor when that row is created
([ADR-039](adr/ADR-039-focus-block-persistence.md), Amendment 2). Those `lastReps` are **stored**:
a workout's focus plan read writes each `double` entry's last session before that day into the
pool, as `lastReps`, `weight` and `lastDate` (ADR-039, Amendment 3), so that read is not
side-effect free. The workout's own sets are left out, so a back-dated workout keeps its plan while
it is logged (Amendment 9). While the successor is queued, an edit to the block's selection, overlap,
deload choice, progression or timer follows into it unless the successor's own value was already
changed (Amendment 4).

A pool entry can also **store** a `style`, a catalog program's progression style it runs instead
of its block's progression: a reverse pyramid (RPT, Leangains) or 10x10 (German Volume Training)
([#2540](https://github.com/merickvaughn/lifting-logbook/issues/2540), ADR-039 Amendment 15). Its
sets' weights are **derived** in `prescribe` from its `trainingMax` and `lastReps`, and the plan
read records its last session, in a block of any progression, with `trainingMax` set to the max that
session was done at. A deload week's sets never count. The third style, the 5/3/1 wave
([#2570](https://github.com/merickvaughn/lifting-logbook/issues/2570), Amendment 16), also
**stores** a `waveStart`, from which `prescribe` **derives** the week of the wave for the plan's
day; its `trainingMax` rises once per wave whose 5/3/1 week was logged, rather than from the
session's weights, by the `waveRaise` the entry **stores**, or with none by a default **derived**
from the lift (5 upper-body, 10 lower-body; [#2595](https://github.com/merickvaughn/lifting-logbook/issues/2595), Amendment 19), and the raise is **derived** away again for the rest of that wave, so
it applies from the next one.

**A deload week and focus work** ([#2234](https://github.com/merickvaughn/lifting-logbook/issues/2234),
ADR-039 Amendment 8). Each focus block **stores** a `deload` choice, `none`, `reduce` or `skip`
(`FocusDeload`, default `none`). A workout is in a deload week when one of its program rows has
`weekType: 'deload'` (only Boring But Big's week 4 among the built-in programs); that is **derived**
per request in `loadFocusWorkoutContext`, and the deload week of a program never changes a max
(below). In such a workout `planFocusDay` applies the choice after the overlap response and before
the day's trims: `none` plans as any other week; `reduce` plans half of each focus lift's sets,
rounded up and never below 1 (`deloadSets`: 5 → 3, as Wendler's 5×10 → 3×10), with reps and weight
unchanged and the count before in `deloadFrom`; `skip` plans no focus work, offers no lifts to
pick, and lists each lift it would have planned as skipped for `deload`. A `double` lift's session
that `reduce` cut doesn't count as its last session, so the week after a deload plans from the last
full session (ADR-039 Amendment 10). A deload-week session still counts under `none`, and for a lift
planned for one set, which `reduce` doesn't cut. The setup card suggests a choice from the block's last
recorded sessions (`suggestDeload` in `packages/view-models`): Skip when a lift's last session had a
set below the bottom of its rep range, otherwise Reduce. It never suggests No change. An auto-roll
successor copies the choice with the block's other settings.

### Weigh-ins belong to the lifter, keyed by date

A **weigh-in** is the lifter's body weight on one date. Like a focus block it sits beside the
ladder, on dates rather than on a program, macrocycle or workout: a lifter has one body weight
whatever program they are running, so a weigh-in recorded during one program is seen after a
switch ([#1627](https://github.com/merickvaughn/lifting-logbook/issues/1627), proposal
[body-weight history](proposals/2026-12-03-body-weight-history.md)).

| Concept | Represented as | Stored? |
|---|---|---|
| **Weigh-in** | `BodyWeightEntry` (`packages/types/src/domain.ts`): date, weight, unit | One `body_measurement` row of kind `weight`, side `none` (see below). Recording a date again replaces its row (`PUT /body-weight/:date`) |
| **Latest weigh-in** | The weigh-in with the latest **date** (`GET /body-weight/latest`) | **Derived** per request; the order rows were entered in doesn't matter |
| **Weigh-in found in a note** | `BodyWeightNoteCandidate` (`packages/types/src/api.ts`): a weight the note on a bodyweight lift's set starts with ([#1630](https://github.com/merickvaughn/lifting-logbook/issues/1630), `GET /body-weight/note-candidates`) | **Derived** per request from lift-record notes; nothing is stored until the lifter saves it, through `POST /body-weight/batch`. The notes stay as they are |

The unit is stored per row, as entered, so a lifter who changes their preferred unit keeps their
past weigh-ins as they typed them; readers convert.

### Body measurements belong to the lifter, keyed by date

A **body measurement** is one value the lifter measured on one date: weight, a height or span, a
circumference, a clothing length, or body fat. Weight is one kind among them, so a weigh-in is a
measurement ([#1864](https://github.com/merickvaughn/lifting-logbook/issues/1864), proposal
[body measurement tracking](proposals/2026-12-08-body-measurement-tracking.md)).

| Concept | Represented as | Stored? |
|---|---|---|
| **Measurement kind** | `MeasurementKindDef` in the catalog (`packages/core/src/measurements/catalog.ts`): id, label, group, value type (weight, length or percent), whether it is a limb, whether it is taken as a flat span, a hint and plausible bounds | **Code**, not rows. The `kind` column holds the id; adding a kind needs no migration |
| **Measurement** | date, kind, side, value, unit | One `body_measurement` row, unique on `(userId, date, kind, side)`. `side` is `left` or `right` for a limb and `none` otherwise, never null, so one date and kind can't hold two unsided rows |

The unit is stored per row, as entered, as for weigh-ins. The lifter's `lengthUnit` setting (`in` or
`cm`; unset, it follows the weight unit) only chooses how lengths are shown.

The routes are `GET /measurements`, `PUT /measurements/:date` and `DELETE
/measurements/:date/:kind?side=` ([#1865](https://github.com/merickvaughn/lifting-logbook/issues/1865)).
A `PUT` records only the values it sends; the date's other values stay. A limb holds one form per
date, either one `none` value or a `left` and a `right`, so recording one form removes the other.
`findMeasurementProblem` in `packages/core/src/measurements/validate.ts` checks each value's kind,
side, unit and bounds before anything is stored. `/body-weight` reads and writes the same rows, kind
`weight`. The data export lists weight under `bodyWeights` and every other kind under
`bodyMeasurements`.

**Physique checks are computed, not stored.** `analyzePhysique` in
`packages/core/src/measurements/physique.ts` reads the measurements and runs four checks (left
versus right, size against frame, ratios between areas, change over time), each returning its
comparisons, its findings and the measurements it is missing, and maps each measured area to its
focus areas ([#2274](https://github.com/merickvaughn/lifting-logbook/issues/2274), proposal
[physique explorer](proposals/2026-12-13-physique-explorer.md)). `GET /physique?today=` runs them
on every read ([#2275](https://github.com/merickvaughn/lifting-logbook/issues/2275)) and returns each
check's findings, with the focus areas each offers and any active or queued focus block on them,
what each check is missing, and the all-areas table (`physiqueAreaTable`). The lifter's age (whole
years, with the day it was entered, not a birth date) and the Physique settings are three nullable
`user_settings` columns, read and written through `/users/me/settings/physique`, apart from the
settings most pages read; a null `physiqueSettings` means every default. The Jackson-Pollock
seven-site method (`jackson_pollock_7`) is the third calculated body-fat method, served by `GET
/measurements/body-fat` once the formula and the age are set.

Weigh-ins were in a `body_weight` table until `body_measurement` took them over;
[#1867](https://github.com/merickvaughn/lifting-logbook/issues/1867) dropped it.

### Diet and training phases sit beside the ladder

A **diet phase** (cut, bulk, recomp, maintenance) and a **training phase** (hypertrophy,
strength, power, peaking, maintenance) are the lifter's, over stretches of dates
([#1560](https://github.com/merickvaughn/lifting-logbook/issues/1560), proposal
[diet and training phases](proposals/2026-12-03-diet-and-training-phases.md)). Like focus blocks
and weigh-ins they sit beside the ladder: keyed by date, not by program, macrocycle or workout, so
a stretch carries on unchanged across a program switch, and a workout is never written with a
phase.

| Concept | Represented as | Stored? |
|---|---|---|
| **Phase stretch** | `PhaseStretch` (`packages/types/src/phases.ts`): setting, phase, start date, optional end date | One `phase_stretch` row, keyed by user, with no program column. Both dates are `DATE` columns |
| **No overlap within a setting** | `planStretch` (`packages/core/src/services/phaseStretches.ts`) | **Checked** by the API on every write; a new stretch after an open one's start ends it the day before |
| **A date's phases** | The stretch of each setting that holds the date (`GET /phases/on/:date`) | **Derived** per request |
| **The focus block a training phase suggests** | `phaseFocusBlock` and `phaseFocusSuggestions` (`packages/view-models/src/phaseFocus.ts`), from the phase, the lifter's focus blocks and their calendar day ([ADR-039](adr/ADR-039-focus-block-persistence.md) Amendment 13) | **Derived** in the browser. Only a dismissal is stored, as the stretch's `focusSuggestionDismissed`, and the look-ahead, as `user_settings.phaseSuggestionDays` (null reads as 14) |

The two settings are read apart: a date has at most one diet phase and one training phase, and
may have neither. These are not a program's spans: the program-structure names `ProgramPhase`,
`PhaseType` and `deriveProgramPhases` (above) are never shown as "phase".

### Non-cycle workouts sit outside every program

A **non-cycle workout** ([#1184](https://github.com/merickvaughn/lifting-logbook/issues/1184)) is
training done outside any program, such as a session on vacation, with lifts picked as it goes.
It has no plan, so nothing is prescribed and no max pass reads it: its sets count toward personal
records in History, and change a training max only when the lifter says yes at **Finish workout**
([#1719](https://github.com/merickvaughn/lifting-logbook/issues/1719)). Decision 23 of the
[import macrocycle assignment proposal](proposals/2026-11-06-import-macrocycle-assignment.md) sets
how it is stored.

Its page has the logger's groups and staged sets without a plan
([#1745](https://github.com/merickvaughn/lifting-logbook/issues/1745)). **+ Group** adds a saved or
new complex, superset or circuit. A superset or circuit is logged on the group card, with a round
for each set number its lifts have and **Add a round** for more; each set carries the group's letter
as `setGroup`, the set form's sets of those lifts included. The page groups them by the pairing kept
on the device, else by the letter the sets carry (`nonCycleDay`,
`apps/web/app/(authed)/non-cycle/nonCycleGroups.ts`), so without the pairing the lifts go in the
sets' order, and a group with sets of only one lift isn't shown as one. **Add a drop** and **Add a
rest-pause** on the set form, and on a set's edit, log its stages.

| Concept | Represented as | Stored? |
|---|---|---|
| **Non-cycle set** | `LiftRecord` with `program: 'non-cycle'` (`NON_CYCLE_PROGRAM`), `macrocycleNum: 1` | An ordinary `lift_record` row. History lists them whichever program is active (`GET /non-cycle-workouts`), with no TM or % of TM |
| **Non-cycle workout** | The sets sharing one `workoutNum`, on one date | **No row of its own.** Starting one (`POST /non-cycle-workouts`) takes the next number under the macrocycle lock held exclusively, so two on one date stay apart. `workoutNum` isn't capped at 1000 here, as it is in a program |
| **Non-cycle macrocycle** | One `macrocycle` row: number 1, origin `non-cycle`, status `unknown` | Created on first use. Its id is what later sets, edits and the delete send, as on any page |
| **Reference line** | `nonCycleReference` (`packages/core/src/services/maxes/nonCycleReference.ts`): the active program's training max for the lift, and the reps last done at the previous max | **Derived** per request (`GET /programs/:program/non-cycle-reference`) |
| **Finish workout reset** | `nonCycleMaxResets` (`packages/view-models/src/nonCycleMaxReset.ts`): `proposeMaxReset` per lift, read against the active program's first training-week row that moves the lift's max and its training max, as a lift the day added at its whole max. Only sets that move a max (`movesLiftMax`: no complex sets or later occurrences), aren't held, and were done on or after the day before the max was last set count (that day is UTC, a set's day the lifter's own), and only a raise is offered. A set finds its lift by another spelling when only one of the program's lifts has it. A custom lift's set, stored under its id or its name, finds the program's row for that custom lift under either (#1750), and never a catalog lift. Bodyweight lifts are left out | **Derived** in the browser, from the program and maxes read when Finish is pressed (`readNonCycleMaxReset`). **Yes** writes the active program's max (`PATCH /programs/:program/training-maxes`); either answer sets `holdsMax` on the sets read, so they aren't asked about again |

A logged workout can join the program's current macrocycle
([#2790](https://github.com/merickvaughn/lifting-logbook/issues/2790)): a lifter who starts a
macrocycle on a past date, having trained in the meantime, moves each of those workouts into one of
its workouts with nothing logged. The workout is a non-cycle workout (**Add to your macrocycle** on
its page) or a workout of another macrocycle that isn't imported (**Use a workout you already
logged** on the empty workout's page, which lists them from
`GET /programs/:program/macrocycles/:macrocycleNum/attachable-workouts`); both write through
`POST /programs/:program/macrocycles/:macrocycleNum/workouts/:workoutNum/attach`, naming the source
by its macrocycle's id and workout number. Each place says which macrocycle the workout belongs to
now, or that it belongs to none. The sets are moved, not copied: each keeps its date and every
other field, and only its program, macrocycle and workout number change, so History and PRs count
it once. The macrocycle it leaves loses it from its history and keeps its dates, status and the
training maxes its end set. The app then opens the workout's logger (`?moved=1`), which asks Finish
workout's training-max reset question for the moved sets (`maxResetRows`, `MaxResetDialog`) and
stays on the workout after; an answer holds the lift's sets, and Not now leaves them unheld. From
then on the end-of-macrocycle pass reads the sets as it reads any set of that workout, a held set
staying held, and a lift the day doesn't plan shows as a lift logged outside the plan. A workout
dated before the macrocycle's start can't join it, and a skipped target loses its skip
([rule-319](spec/rules.md#rule-319), [rule-317](spec/rules.md#rule-317),
[rule-318](spec/rules.md#rule-318)).

`non-cycle` is a reserved program id, so no catalog slug may take it
(`apps/api/src/programs/reserved-program.registry.spec.ts`), and `ReservedProgramGuard` refuses it
with a 400 on every `:program` route except the two lift-record writes. An import keeps a row whose
`Program` column says `non-cycle` as a non-cycle set: `segmentLiftHistory` leaves it out of the
program's sessions, and the 1RM split never sends it to training maxes.

---

## 4. Prescribed vs. logged

The seam between plan and actual is crossed by **four set-shaped types**, and the
layering is deliberate — the dependency arrow points inward, so the web and timer
layers map into their own shapes rather than `packages/core` reaching outward:

| Type | Where | Role |
|---|---|---|
| `LiftingProgramSpec` | `packages/core/src/models` | The prescription row (sets, reps, percentages) |
| `PlannedSet` | `packages/view-models/src/workoutPlan.ts` | Concrete weights, via `computePlannedSets(spec, trainingMax)`. Carries `type: 'warmup' \| 'work'` |
| `TimerSetPlan` | `packages/core/src/timer` | What the countdown needs. `type: 'warmup' \| 'work' \| 'activation'` |
| `SetResponse` / `LiftRecord` | API / DB | The logged set |

**A spec row's `amrap` flag marks the lift's top set** ([#1086](https://github.com/merickvaughn/lifting-logbook/issues/1086)):
its heaviest working set, and the last of them when the weights are equal. With
`wtDecrementPct` > 0 the work percentages fall from `1` (`PROG_SPEC_WORK_PCTS`), so that is
set 1, the set `amrap_gated` progression reads (see [Progression](#progression)). With
`wtDecrementPct` 0 every set has one weight, so it is the last set. A row with `ascending`
([#1819](https://github.com/merickvaughn/lifting-logbook/issues/1819)) does the same weights
lightest first (`rowWorkPcts`), so its top set is its last, and progression reads that set
(`topSetNum`). The built-in 5/3/1 and Boring But Big climb this way, as Wendler's sets do. A row's
`setReps` gives each working set its own rep target (5/3/1's 5, 3 and 1+), which the plan, the
logger and progression read in place of `reps` (`setRepsTarget`). The logging page marks the top
set.

On the read side, `WorkoutLiftResponse.planned: boolean` is **the only discriminator**:
`true` means projected from the spec with nothing logged yet, `false` means backed by
real records.

**Set kind does not survive the write.** `lift_record` has no set-kind column, and
warm-up rows in the logger are display-only. Once logged, a warm-up set and a work set
are indistinguishable. Related: for a *logged* set, `amrap` is recovered by
string-matching the notes field (divergence D1).

### Progression

`updateMaxes` ([`core/src/services/maxes/updateMaxes.ts`](../packages/core/src/services/maxes/updateMaxes.ts))
branches on `WeekType`:

| `weekType` | Behavior |
|---|---|
| `training` | By the lift's resolved progression type (below) |
| `test` | Uses the final set; new TM = that weight, no increment. The same for every type |
| `deload` | No set moves a max, for every type. Focus work follows each focus block's deload choice (§3) |

In a training week the type comes from `resolveProgression`
([#1211](https://github.com/merickvaughn/lifting-logbook/issues/1211)):

| Type | New TM |
|---|---|
| `amrap_gated` | If set 1 met the target, `weight + increment`. Every built-in row's type |
| `linear` | If every set of the session met the target (at least the row's `sets` of them), set 1's `weight + increment` |
| `double` | As `linear`, with the target the top of the range. For these three types, on a row with a load percentage, `weight + increment` is the weight the new max *plans*: the max itself is the smallest multiple of the increment whose share rounds to it (`progressedMax`) |
| `percent_wave` | No set moves it. Once per wave, `TM + increment`: in the last spec week that plans the lift, once per pass through the spec's weeks, when the max is older than that week's first set. A test week ending the wave sets the max by its attempt instead. Off-program, once when `startNewMacrocycle` runs |
| `manual` | Never |
| `density` | A capped group's member, when its row names no type ([#2065](https://github.com/merickvaughn/lifting-logbook/issues/2065)); it outranks the lift's own type and the lifter's default. Once per zone (the lift's sets in one workout): if its reps, leaving out sets logged after the cap ran out, beat the last zone's on the same program day (in-week offset) under the same cap by 20% or more, `TM + min(5% of TM, 5 lb)`, the raise floored to the increment and at least one increment (`densityRaisedMax`). A first zone moves nothing, and a zone older than the max moves nothing, so a recalculation raises it once. An added lift has no zone of its own. Finish workout's reset doesn't ask about it |

The target is the row's `reps` inside a program and the resolved `repsHigh` off it; the increment
is the row's inside a program and the lift's own, then the default's, off it. A lift with no spec
row whose type needs a target and has none is skipped as `no-target-reps`. Without the lifter's
settings (a caller that passes none) only a row's own `progression` counts, and a lift with no
row is skipped as `no-program-spec`, as before #1211.

A computed *reduction* is never auto-applied — it is returned as a `MaxReductionFlag`
for explicit review.

A set done in a complex (`complex` set) moves no max, under any modification, and isn't part of
the session a `linear` or `double` lift is judged on
([#1494](https://github.com/merickvaughn/lifting-logbook/issues/1494)).

A **held set** (`lift_record.holdsMax`, [#1578](https://github.com/merickvaughn/lifting-logbook/issues/1578))
moves no max either, the lift's or a modification's own. It isn't a deciding set, part of the
session a `linear` or `double` lift is judged on, a test week's attempt, or a wave's set. Three kinds
of set are held:

- an extra set past the plan;
- a set of a lift added for the day;
- a lift's sets once the lifter has answered for its max at Finish workout.

Unlike a complex set, a held set still counts toward `missingTrainingMaxes`' estimate, since it's
weight the lifter moved. That's why `updateMaxes` drops it, not `movesLiftMax`. The lift-record
export writes it as a `Holds Max?` column (`TRUE` or blank), and import reads that column from any
file, which its Map columns step recognizes as it does `Complex` and `Round` (#1591). A cell other
than `TRUE`, `FALSE` or blank is a row error. The rule and the alternatives rejected are in
[ADR-043](adr/ADR-043-lift-progression-resolution-and-storage.md)'s #1578 amendment.

A **grouped set** (`lift_record.setGroup`, [#1738](https://github.com/merickvaughn/lifting-logbook/issues/1738))
was done in a superset or circuit, named by its label in the workout (`A`, `B`, ...). Each member
keeps its own lift, set numbers and max rules, so a grouped set moves a max as it would alone. A
**staged set** is a drop or rest-pause set: `setStyle` is `drop` or `rest_pause`, and `stages` (a
JSON column) lists the stages after the first, each `{ weight, reps, restSeconds? }`. The record's
own weight and reps are the first stage, so `updateMaxes` and `missingTrainingMaxes` read only that
stage, unless the row's last-set plan has a stage rule of `all` (#1740, [above](#a-row-can-plan-its-last-set)),
and the focus block summary's volume adds the later ones (`setVolume`). A drop stage is
lighter than the one before it, a rest-pause stage is at the set's weight, and a complex set has
neither a group nor stages (`setStructureProblem`, which the API and the lift-record import both
apply). The lift-record export writes `Group`, `Set Style` and `Stages` (`185x6; 135x8`, a rest as
`185x3@15s`), and import reads them from any file. The design is
[`docs/proposals/2026-12-06-grouped-and-staged-sets.md`](proposals/2026-12-06-grouped-and-staged-sets.md).

Finish workout asks about each lift whose working sets changed that day: a planned set logged at
another weight, an extra set, or a lift added for the day
([#1580](https://github.com/merickvaughn/lifting-logbook/issues/1580)). `proposeMaxReset` reads
the heaviest weight logged as a max, as `updateMaxes` reads a set, and adds the increment if every
set at that weight reached the target. Only sets that would move the lift's own max count
(`movesLiftMax`). Yes writes that max and No keeps the old one. Either answer holds the sets, so the
end-of-macrocycle pass doesn't read them again; if a hold or the max write fails, the holds already
made are undone, unless reading the max back shows the write landed. A proposal equal to the current
max isn't offered, since Yes and No would be the same. Only lifts with a max and a rep target are
asked about (`linear`, `double`, `amrap_gated`; not `density`, which a zone moves), and not these, whose max the day's sets don't speak
for the way a training week's do:

- the second time a lift is planned in a day, which moves no max;
- a row that holds the max, and every lift in a test or deload week;
- a lift already answered for: its planned sets are held, or this device saved every set the reset
  reads as answered.

A planned set stores the weight the plan offered it at when it was logged
(`lift_record.plannedWeight`, in logged terms: the added load for a bodyweight lift), and the reset
compares the set with that, not with today's plan, which is rebuilt from today's max and body weight
([#1609](https://github.com/merickvaughn/lifting-logbook/issues/1609)). So a max moved mid-workout,
or a body weight entered differently on a later visit, doesn't make planned sets read as changed. A
set past the plan, or one held when logged, stores none. A set logged before the column existed has
none either: on a visit that opened with sets still to log, it is compared with today's plan; on a
visit to a fully logged workout, one the plan has a slot for is read as planned, and only sets
added on that visit, or past the plan, are asked about. The lift-record export and import don't
carry `plannedWeight`, so an imported set has none.

A bodyweight lift is read in total load, like its max and plan: the day's body weight plus the added
load each set logs. A planned set counts as changed when its added load isn't the plan's total less
the body weight, as the logger offers it (`offeredAddedLoad`). The logger asks for the body weight
whenever the workout has a bodyweight lift and none was entered, including one a swap or + Lift
brings in, so it never logs a total load as the added load. A lift swapped in for the day is read
against its own max, on the slot's row, and only its own sets count: a set logged under the slot's
earlier lift before the swap moves that lift's max, so the workout marks it
(`SetResponse.storedLift`), the logger keeps the mark when the set is edited, and the reset leaves
it alone ([#1608](https://github.com/merickvaughn/lifting-logbook/issues/1608)).

A bodyweight lift's sets are stored in one of two ways, and `lift_record.loggedBodyWeight` says which
([#1613](https://github.com/merickvaughn/lifting-logbook/issues/1613)). The logger stores the added
load alone and sends the body weight it subtracted as `loggedBodyWeight`, in lbs, whenever it logs a
bodyweight lift's program set with a body weight in hand. Complexes, non-cycle workouts and focus
sets leave the column null, since the logger logs them whole. The lift-record export
(`lift-records.csv`, from Download My Data, the filtered sets download and a backup) writes the
column as `Logged Body Weight`: the number for an added-load set, an empty cell for a whole-load one
([#1643](https://github.com/merickvaughn/lifting-logbook/issues/1643)). Import reads that column
from any file, which its Map columns step recognizes as it does `Holds Max?`: a number stores the
row's `Weight` as the added load with that body weight, and a blank cell, or a file without the
column, stores `Weight` as the total load, as the sheets this app grew out of recorded it, and
leaves the column null. A cell that isn't a number from 0 is a row error. So an export and
re-import reads each set at the load it was logged at, and a file exported before the column
existed imports as it always did. The end-of-macrocycle pass (`updateMaxes`, run
by `startNewMacrocycle` and `recalculateMaxes`) and import's continue offer (`computeContinueMaxes`)
read each set in total load: `weight + loggedBodyWeight` when the column is set, `weight` when it is
null. Since the body weight travels with the set, moving a workout's date or recording a later
weigh-in doesn't change how its sets read, and marking or unmarking a custom lift as bodyweight
doesn't either.

An answer that holds no set, as for a lift added for the day, whose sets are held as logged, leaves
nothing on the server to say it was given. The logger saves those sets in its day edits on that
device instead, each with the weight and reps it was read at, so finishing the same workout again
doesn't ask about the same sets, and a set corrected afterwards is asked about again. On another
device it can be asked again; either answer still holds its sets.

The same dialog asks about a complex with a max of its own whose rounds that day were at a weight
its plan doesn't have, or that the day added
([#1594](https://github.com/merickvaughn/lifting-logbook/issues/1594)). `proposeComplexMaxReset`
reads the heaviest round as a max the way the complex is planned: through its row's load share,
floored to the row's increment, or as the max itself for a complex added for the day, which has no
row. Reps don't count, since a complex has no rep target, and lighter rounds before the heaviest,
such as a build-up, don't make a round at a planned weight a change. Yes writes the complex's own
max and No keeps it; neither touches a lift's max. Either answer holds one set of the heaviest
round, since complex sets move no max anyway: that held set marks the complex already answered for,
in any of its slots that day. A complex planned twice in a day is asked about once, from the first
slot whose rounds propose a max. A proposal equal to its max isn't offered, so an added complex
logged at its max isn't asked about. Left out: a complex that plans from its lifts' maxes (Yes would
replace them as what it plans from), a row that holds the max, a test or deload week, and a workout
that opened with every set logged.

Modifications decide which max a set moves, through the same gates:

1. Any `none` modification on: no max moves, and the set isn't a test week's attempt. A
   modification id `updateMaxes` has no mode for reads as `none`.
2. Otherwise, an `own` modification on: that modification's max moves
   ([#1153](https://github.com/merickvaughn/lifting-logbook/issues/1153)). With no max yet, the set
   starts one at its weight plus the increment, or at the attempt in a test week. It needs no lift
   max. `updateMaxes` returns these as `modificationMaxes`, and a reduction is flagged with the
   `modificationId`. An own max follows its lift's resolved progression type.
3. Otherwise, with no modifications or only `lift` ones: the lift's max moves as above. Note that no shipped preset ever sets `weekType`, so in practice
only the `training` branch runs (divergence D5).

---

## 5. Class diagram

Stereotypes carry the load here — they distinguish what is stored from what is
reassembled per request.

| Stereotype | Meaning |
|---|---|
| `«persisted»` | A real Prisma row |
| `«registry»` | A compile-time constant in `packages/core` |
| `«derived»` | Assembled per request; no storage |
| `«view»` | Exists only in the browser |
| `«absent»` | A training concept with no representation |

```mermaid
classDiagram
    direction LR

    class ProgramLengthMeta {
        <<registry>>
        +int lengthWeeks
        +int mesocycleWeeks
        +ProgramPhaseStyle phaseStyle
    }
    class CustomProgram {
        <<persisted>>
        +uuid id
        +string name
        +string baseTemplate
    }
    class CustomProgramSpec {
        <<persisted>>
        +int week
        +int offset
        +string lift
        +int order
        +int sets
        +int reps
        +bool amrap
        +string warmUpPct
        +float wtDecrementPct
        +string activation
        +string weekType
    }

    class Macrocycle {
        <<derived>>
        +int macrocycleNum
        +date macrocycleStartDate
        +WeekType currentWeekType
    }
    class Week {
        <<derived>>
        +int week
        +bool completed
    }
    class Mesocycle {
        <<absent>>
        +int mesocycleWeeks
    }
    class Workout {
        <<derived>>
        +int workoutNum
        +int week
        +date date
        +bool skipped
        +bool planned
    }
    class PlannedSet {
        <<view>>
        +string type
        +float weight
        +int reps
    }

    class LiftRecord {
        <<persisted>>
        +string program
        +int macrocycleNum
        +int workoutNum
        +date date
        +string lift
        +int occurrence
        +int setNum
        +float weight
        +int reps
        +string notes
        +string[] modifications
        +string? complex
        +int? complexRound
        +bool holdsMax
        +float? loggedBodyWeight
        +datetime? createdAt
    }
    class LiftModification {
        <<persisted>>
        +uuid id
        +string lift
        +string name
        +string description
        +string maxMode
        +datetime archivedAt
    }
    class LiftModificationMax {
        <<persisted>>
        +string program
        +float weight
        +date dateUpdated
    }
    class TrainingMax {
        <<persisted>>
        +string lift
        +float weight
    }
    class MissingMaxDismissal {
        <<persisted>>
        +string program
        +string liftId
    }
    class TrainingMaxHistory {
        <<persisted>>
        +float weight
        +date date
        +bool isPR
        +string source
        +string modificationId
    }

    class WorkoutDateOverride {
        <<persisted>>
        +date newDate
    }
    class WorkoutSkipOverride {
        <<persisted>>
        +string reason
    }
    class WorkoutLiftOverride {
        <<persisted>>
        +string action
        +string replacedBy
    }

    class Lift {
        <<registry>>
        +string id
        +string name
        +LiftClassification classification
        +MovementProfile movementProfile
    }
    class MovementProfile {
        +MovementTag[] patterns
        +JointAction[] jointActions
        +MovementComplexity complexity
    }
    class CustomLift {
        <<persisted>>
        +uuid id
        +string name
        +datetime archivedAt
    }
    class CatalogLift {
        <<registry>>
        +MuscleTargets muscles
        +string[] aliases
        +CatalogProgression progression
        +StrengthQuality[] qualities
    }
    class MuscleTargets {
        +MuscleGroup[] primary
        +MuscleGroup[] secondary
    }
    class LiftMetadata {
        <<persisted>>
        +string lift
        +string[] muscleGroups
        +string[] secondaryMuscleGroups
        +bool foundational
    }

    CustomProgram "1" *-- "1..*" CustomProgramSpec : the ONLY relation in the schema
    ProgramLengthMeta ..> Week : expandSpecToLength tiles the block
    Macrocycle *-- Week
    Week *-- Workout
    Mesocycle ..> Week : no entity
    Workout *-- PlannedSet
    CustomProgramSpec ..> PlannedSet : computePlannedSets(spec, TM)
    TrainingMax ..> PlannedSet : supplies the load
    PlannedSet ..> LiftRecord : set kind DISCARDED on write
    LiftRecord ..> Workout : no FK - string coordinate
    Workout <.. WorkoutDateOverride : reschedule
    Workout <.. WorkoutSkipOverride : skip
    Workout <.. WorkoutLiftOverride : add/remove/replace/combine/keep
    Lift *-- MovementProfile
    CustomLift --|> Lift
    CatalogLift --|> Lift
    CatalogLift *-- MuscleTargets : default muscles
    LiftMetadata ..> Lift : overrides muscles by exact NAME - no FK
    LiftModification ..> Lift : by lift id - no FK
    MissingMaxDismissal ..> Lift : by lift id - no FK
    LiftRecord ..> LiftModification : ids on each set - no FK
    LiftModification *-- LiftModificationMax : own max per program - FK cascade
    TrainingMax ..> TrainingMaxHistory : appended on change
```

The four edges worth reading twice:

1. `LiftRecord ..> Workout` — **no foreign key.** The link is a string coordinate.
2. `CustomProgramSpec × TrainingMax ..> PlannedSet` — the prescription becomes concrete weights only at read time.
3. `PlannedSet ..> LiftRecord` — **set kind is discarded on write.**
4. `LiftMetadata ..> Lift` — still no foreign key. A per-user row keyed by exact lift **name**
   overrides a catalog lift's default muscles. It is also the *only* source of muscles for a
   custom lift, which is why renaming a custom lift orphans it (D3).

### What the database looks like

**22 models, 2 relations, 0 enums.** The relations are
`CustomProgram → CustomProgramSpec` and `LiftModification → LiftModificationMax`, both
`onDelete: Cascade`. Every other model is a flat
table scoped by a bare `userId String`; there is no `User` model (Clerk owns identity)
and therefore almost nothing cascades.

Eleven exhaustive TypeScript unions — `WeekType`, `LiftClassification`, `MovementTag`,
`JointAction`, `MovementComplexity`, `WeightUnit`, `LiftOverrideAction`,
`TrainingMaxHistorySource`, `ImportKind`, `goalType`, `LiftModificationMaxMode` — are stored as
bare `String`. CHECK constraints exist on `training_max_history.source`, `strength_goal.unit`,
`body_weight.unit`, `body_measurement.side` and `.unit`, `lift_modification.maxMode`, and every enum column of `focus_block` (area, next area, period, alignment,
selection, overlap, progression, end behavior). `focus_block.pool`, `focus_block.timer` and
`focus_day_state.state` are JSON, validated by DTOs on write and re-parsed on read
([ADR-039](adr/ADR-039-focus-block-persistence.md)).

Row-level security is the real isolation boundary, and the invariant is that **every table in the
schema has it enabled and `FORCE`d, fail-closed** — `custom_program_spec`, which has no `userId`
column, is isolated by an `EXISTS` join to its parent instead. Policies are added by the migration
that creates each table, so they arrive across several migrations rather than one
(`20260611000000_enable_rls` established the pattern; `import_batch` and `body_weight` carry their
own). State it as the invariant rather than a tally: a count here drifts every time a table is
added, and a stale one implies some table is unprotected. Per
[#644](https://github.com/merickvaughn/lifting-logbook/issues/644) — where RLS was inert in
production for three weeks because every test ran as superuser — verify isolation-sensitive changes
under the restricted role, not the admin one.

---

## 6. Known divergences

Recorded, not fixed. Each item names its location so it can be triaged independently.
~~**[#987](https://github.com/merickvaughn/lifting-logbook/issues/987) already owns the
DTO/domain drift cluster** — the dropped `weekType` on `LiftingProgramSpecResponse`,
`CustomProgramSpecRow.weekType` widened to `string`, and the duplicate `ColumnMapping`
— and is not restated here.~~ Resolved in [PR #1678](https://github.com/merickvaughn/lifting-logbook/pull/1678):
the response types for `LiftRecord`, `TrainingMax`, `StrengthGoalEntry`,
`TrainingMaxHistoryEntry` and `MaxReductionFlag` are derived from the domain types with
`Serialized<T>`, `ColumnMapping` has one definition, and #1580 had already restored `weekType` on
the spec response. `CustomProgramSpecRow.weekType` stays `string` because rows stored before #1187
read back with any value; [#1685](https://github.com/merickvaughn/lifting-logbook/issues/1685)
splits the request and response rows so the request side can narrow.

**How this section is organised, and how to extend it.** *Defects* are wrong behaviour;
*Built but unreachable* is correct behaviour with no caller; *Contract and vocabulary
drift* is a representation mismatch with no user-visible defect. Where an item could sit
in two groups, it is filed under the one that determines who should pick it up.

**D-numbers are append-only.** They are the stable handle an issue or a PR cites, so a new
finding takes the next free number regardless of group, and a resolved one is struck
through with its closing PR rather than deleted or renumbered.

### Defects

| # | Finding | Location |
|---|---|---|
| **D1** | **Logged `amrap` is recovered by string-sniffing free text**: `amrap: r.notes.toUpperCase().includes('AMRAP')`. Any note mentioning "amrap" flips the flag. `amrap` is a real column on `custom_program_spec` but has none for a logged set. | `apps/api/src/programs/mappers.ts:346` |
| **D2** | ~~**`deleteCurrentMacrocycle` does not delete the workout overrides.** Its docstring opens "the current macrocycle … and every row scoped to it", then enumerates five kinds; the `repos` parameter's `Pick<>` type structurally excludes the rest. `workout_date_override`, `workout_skip_override` and `workout_lift_override` are all `(program, macrocycleNum, workoutNum)`-scoped and survive, so after delete-then-initialize the old macrocycle 1's reschedules, skips and lift overrides resurface on the new macrocycle 1. No FK cascade covers it.~~ Resolved in [PR #1088](https://github.com/merickvaughn/lifting-logbook/pull/1088) ([#1084](https://github.com/merickvaughn/lifting-logbook/issues/1084)): the delete now also removes the three override tables and `focus_day_state` (keyed the same way), for every macrocycle number, since re-initializing always starts again at macrocycle 1. (`strength_goal`, `body_weight`, focus blocks and the focus budget still survive, which is arguably correct — they outlive a macrocycle. `import_batch` survives with a `preImage` referencing deleted rows.) | ~~`apps/api/src/programs/macrocycle-generation.service.ts:288`~~ |
| **D3** | **Renaming a custom lift silently orphans its history.** `custom_lift.id` is the REST key, and `domain.ts` claims id is independent of name "so a lift can be renamed without breaking references" — but every training table keys lifts by name string, and `update()` writes only the `custom_lift` row. There is no `updateMany` in any repository. A rename leaves `lift_record`, `training_max`, `strength_goal`, `lift_metadata`, `workout_lift_override` and `custom_program_spec` pointing at the old name. | `apps/api/src/adapters/prisma/custom-lift.repository.ts:59` |
| **D4** | **A `LiftRecord`'s public id is unstable.** The cuid PK is never exposed; `LiftRecordResponse.id` is the synthetic composite `program-macrocycleNum-workoutNum-YYYYMMDD-lift-setNum` (`setNum~occurrence` past a lift's first occurrence, #1027), parsed back to the compound unique index on `PATCH`. Editing a record's date therefore changes its id. The `LiftRecord` domain type (`packages/types/src/domain.ts`, re-exported by `packages/core`) declares no `id` field at all. | `packages/core/src/utils/import/liftRecordNaturalKey.ts:108` |
| **D5** | **`WeekType` drives progression, and only one shipped preset sets it.** Boring But Big tags week 4 of its block `deload` (#1825); every other built-in program leaves `weekType` `undefined` → `'training'`, and none sets `test`. The `test` branch is **not dead code**: a custom program can set `weekType`, and the create DTO accepts it as an unconstrained `@IsString()` — so an arbitrary string reaches a field the domain types as a three-value union. `apps/web/lib/programPlan.ts` never emits its own `deload`/`test` phase types: a deload week sits inside its mesocycle's phase. `docs/PRD.md` lists automatic deloads as a v1.0 **non-goal**; the user guide and the in-app glossary say only Boring But Big schedules one. | `packages/core/src/presets/index.ts`, `create-custom-program.dto.ts` (`weekType`) |
| **D6** | ~~**`body_weight` is program-scoped with no uniqueness.** A weigh-in is a per-user fact, but scoping it by `program` makes it invisible after a program switch; duplicate same-day rows are legal; and the port exposes only `recordBodyWeight` + `getLatestBodyWeight`, so the accumulated series is write-only.~~ Resolved by [#1627](https://github.com/merickvaughn/lifting-logbook/issues/1627): `program` is dropped, rows are unique on `(userId, date)`, and the port lists and deletes weigh-ins (§3, *Weigh-ins belong to the lifter*). | ~~`apps/api/prisma/schema.prisma`, `IBodyWeightRepository`~~ |

### Built but unreachable

| # | Finding | Location |
|---|---|---|
| **D7** | **The Macrocycle Planning Agent (ADR-016's "Cycle Planning Agent") has no UI.** ADR-016 is Accepted and the server side is complete — `IMacrocyclePlanningAgent`, two LLM adapters, six agent tools (`TOOL_DEFS` in `agent-tools.ts`), `POST /macrocycle-plan`, `MacrocyclePlanResponse`. `rg -l 'macrocycle-plan\|MacrocyclePlan' apps/web packages/api-client` returns **nothing**. `ProgramPhilosophy` is the same but thinner: a port, an adapter, three factory wirings, and no HTTP route at all. | `apps/api/src/programs/macrocycle-plan.controller.ts`, [ADR-016](adr/ADR-016-cycle-planning-agent.md) |
| **D8** | **`MovementProfile` is populated and unread.** The catalog carries patterns, joint actions and complexity; no *production* `apps/web` code reads them. All seven `apps/web` occurrences are non-production: six empty-array fixtures in two import test files, present to satisfy the type, plus one in the Playwright e2e mock (`e2e/mock-api.mjs`) that passes the field through rather than fixing it empty. `LiftEditor.tsx` edits only the thinner `LiftMetadata`. | `packages/core/src/catalog/lifts.ts` |
| **D9** | ~~**Macrocycle is modeled as a sequence and exposed as a singleton.**~~ Partly resolved by [#1197](https://github.com/merickvaughn/lifting-logbook/issues/1197) ([ADR-042](adr/ADR-042-macrocycle-table-and-numbering.md)): every macrocycle, past and current, has a `macrocycle` row, `GET /programs/:program/macrocycles` lists them, and History shows them on a Macrocycles tab. What remains: `[macrocycleNum]` appears in every macrocycle-scoped authed URL (10 of the 22 authed routes), but the dashboard `notFound()`s unless it equals the current macrocycle, and `plan`/`program` redirect to current. There is no `/macrocycles/:macrocycleNum` resource. `createMacrocycle` is re-exported in `apps/web/lib/api.ts:84` and **never called** — finishing macrocycle 1 leaves no way to start macrocycle 2. `POST /training-maxes/recalculate` is likewise uncalled; its only mention in the web app is copy in `MaxHistory.tsx:82` describing a recalculation the user cannot trigger. | `apps/web/app/(authed)/macrocycle/[macrocycleNum]/page.tsx` |
| **D10** | **`WorkoutResponse.bodyWeightEntry` is declared and never populated** — one source reference repo-wide, the declaration itself. | `packages/types/src/api.ts:126` |
| **D11** | **Two unrelated strength-goal models.** `domain.ts`'s `StrengthGoal` (`StrengthTier`, `multiplierOverride`, `targetDate`, `observedDate`) and `StrengthStandard` have **no persistence and no API surface**; the persisted `StrengthGoalResponse` (`goalType: absolute \| relative`) has no tier concept. So "reach advanced by March" is unexpressible, even though the tier ladder and `evaluateStrengthTier` exist. | `packages/types/src/domain.ts:121-139` |
| **D12** | **The timer and the logger never meet.** Per [ADR-035](adr/ADR-035-client-side-rest-timer-state.md) the timer keeps all state in one `localStorage` key and **writes nothing** — no `createLiftRecord` under any timer directory — and links only back to `/detail`. A workout therefore has no duration, no RPE and no finished-at; the session's timing data is discarded. Since [#2652](https://github.com/merickvaughn/lifting-logbook/issues/2652) each set records when it was first saved (`lift_record.createdAt`, null for sets saved before), for the PRD's completion rate; the span from a workout's first save to its last only approximates its length, and the PRD's time-to-log metric is not measured. Timer settings also sit outside `UserSettings`, so they cannot sync across devices. | `apps/web/lib/useWorkoutTimer.ts`, `packages/core/src/timer` |

### Contract and vocabulary drift

| # | Finding | Location |
|---|---|---|
| **D13** | **A documented, deliberate contract narrowing, not a bug — but still an asymmetry.** `UpdateTrainingMaxesRequest.unit` is `'lbs' \| 'kg'` while the DTO pins `@IsIn(['lbs'])`, because `training_max` has no `unit` column and the author judged rejecting a value the server cannot honor safer than silently mislabeling 140 kg as 140 lbs. The reasoning is written out in full at the validator. Real per-entry unit storage is tracked separately. | `apps/api/src/programs/update-training-maxes.dto.ts:63-86` |
| **D14** | **`training_max_history` has no `macrocycleNum`**, so a TM change cannot be attributed to a macrocycle directly. Since [#1197](https://github.com/merickvaughn/lifting-logbook/issues/1197), `macrocycle` rows keep each macrocycle's start and end dates, so it can be reconstructed by date. `reps` is persisted on the row and omitted from the response. | `apps/api/prisma/schema.prisma` |
| **D15** | **`WeekType` and `PhaseType` are identical unions declared independently**, in `packages/types/src/domain.ts` and `apps/web/lib/programPlan.ts`. | both files |
| **D16** | **`amrap` is `string \| boolean` in `packages/core`** but `boolean` at the API and in the DB, bridged by `normalizeAmrap()` — legacy CSV provenance leaking into the domain model. | `packages/core/src/models/LiftingProgramSpec.ts` |
| **D17** | ~~**Two ports-and-adapters escapes, one resolved in [PR #1030](https://github.com/merickvaughn/lifting-logbook/pull/1030)** ([ADR-002](adr/ADR-002-ports-and-adapters.md)). `CustomProgramsRepository` — the richest aggregate in the schema — is a plain class in its feature folder, absent from `RepositoryBundle` and `tokens.ts`, with no in-memory twin; `SwitchProgramController`'s custom-program ownership check depends on this still being true (a UUID program id can only be a custom program, so with no database it treats "not found" and "not owned" the same way).~~ Resolved in [#1667](https://github.com/merickvaughn/lifting-logbook/issues/1667): `ICustomProgramRepository` is `RepositoryBundle.customProgram`, with `PrismaCustomProgramRepository` and `InMemoryCustomProgramRepository` adapters, and the custom-programs, import and switch-program controllers read it through the repository factory. In memory, the bundle's spec repository serves a custom program's rows from the same store, as the Prisma adapters share the `CustomProgramSpec` table. Under `SystemDbRepositoryFactory`, custom programs now come from the user's own data source (`USER_DATA_DATABASE_URL`, or in memory) rather than always from `DATABASE_URL`. ~~`UserSettingsRepository` also sits outside `adapters/prisma/` and exposes `upsertSettings()`, which its port does not declare.~~ Resolved in #1030: moved to `PrismaUserSettingsRepository` under `adapters/prisma/`, `upsertSettings()` added to the port and the in-memory adapter, and both `UserSettingsController` and `SwitchProgramController` now resolve it through `RepositoryBundle` instead of injecting `PrismaService` directly. | `apps/api/src/custom-programs/`, `apps/api/src/programs/switch-program.controller.ts`, ~~`apps/api/src/user-settings/`~~ |
| **D18** | ~~**"Lift" vs "Exercise" for one concept**, in adjacent screens. "Lift" dominates by roughly an order of magnitude on any counting method, but both are live: `<h3>Exercises</h3>` on the program page, `aria-label="Exercise navigation"` in the logger, and `ExerciseInstance` as the editor's own model type. The time-structure half of this gap is closed: the user guide, [glossary.md](glossary.md) and the in-app `/glossary` now define macrocycle, mesocycle (block), week and workout/session ([ADR-038](adr/ADR-038-training-time-vocabulary.md)). **Lift** still has no glossary entry.~~ Resolved in [#1045](https://github.com/merickvaughn/lifting-logbook/issues/1045) ([ADR-038 amendment](adr/ADR-038-training-time-vocabulary.md#amendment-lift-not-exercise-1045)). **Lift** is the one user-facing term, defined identically in all three glossaries, with "exercise" listed as a synonym. Every user-visible "exercise" now says "lift": UI copy, aria-labels, the import wizard, the logger, the program editor, the core import-validation messages and the API's reserved-name 409. `ExerciseInstance` is now `LiftInstance`. Kept on purpose: program catalog copy in `apps/web/lib/programs.ts`, which keeps each author's words (as ADR-038 does for "cycle"); a CSV's "Exercise" column header, which is input data mapped onto Lift; and code comments, CSS class names and internal identifiers no user sees. | ~~`apps/web`, `docs/user-guide.md`~~ |
| **D19** | **The program editor is the only nested model, and it is browser-only.** `WorkoutDayModel → LiftInstance → WeekParams` exists in React state and flattens to `CustomProgramSpecRow[]` on save (day index → `offset`, position → `order`). It also hard-codes `WEEKS = [1,2,3]`, matching the API DTO's `@IsIn([1,2,3])`, while the catalog advertises programs from 8 to 24 weeks. A program's block can't be longer than 3 weeks, but since [#1552](https://github.com/merickvaughn/lifting-logbook/issues/1552) the editor's macrocycle length tiles it up to 52 weeks. "Day" is user-visible only here. | `packages/view-models/src/programEditor.ts` |

---

## References

- [ADR-002 — Ports and adapters](adr/ADR-002-ports-and-adapters.md)
- [ADR-016 — Cycle planning agent](adr/ADR-016-cycle-planning-agent.md)
- [ADR-038 — Training-time vocabulary](adr/ADR-038-training-time-vocabulary.md)
- [ADR-017 — Training max history table](adr/ADR-017-training-max-history-table.md) — the one domain-model ADR, and fully surfaced
- [ADR-035 — Client-side rest timer state](adr/ADR-035-client-side-rest-timer-state.md)
- [ADR-037 — A schedule dates the program's workouts; it never numbers them](adr/ADR-037-schedule-dates-program-days.md)
- [`docs/README.md`](README.md) — architecture narrative and full ADR index
- [`docs/user-guide.md`](user-guide.md) — end-user vocabulary
- [`docs/standards/training-max-precision.md`](standards/training-max-precision.md) — rounding rules referenced by `computePlannedSets`
- Martin Fowler, [*Anemic Domain Model*](https://martinfowler.com/bliki/AnemicDomainModel.html) — the pattern §3 describes
- Eric Evans, *Domain-Driven Design* (Addison-Wesley, 2003), ch. 5–6 — entity vs. value object, and the aggregate boundary the override tables work around
