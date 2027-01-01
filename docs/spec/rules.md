# Rules

The business rules and invariants of Lifting Logbook: exactly how a value is worked out, and what
must always hold. The scheme (IDs, fields, statuses, how to change an entry) is in
[README.md](README.md); the decision behind it is
[ADR-060](../adr/ADR-060-specification-catalogue.md).

A rule is precise enough for one test to confirm it: it names its inputs and the expected result,
with the numbers. What the app does with the result is in [requirements.md](requirements.md),
which links here where a rule decides the detail. Measurable targets for speed, availability and
the like belong in [`quality.md`](quality.md).

Each entry ends with a `Code:` line naming the file and symbol that implement it, so the rule can
be checked against the code. The line is a pointer, not the authority: if the two disagree, the
entry says what must hold, and the code has a bug or the entry needs a new owner decision.

A rule whose only source is the code is `proposed`, with the authority `none written; found in
code`, until the owner confirms it. Weights are in pounds unless an entry says otherwise.

## Contents

| # | Area |
|---|---|
| 1 | [Rounding and precision](#rounding-and-precision) |
| 2 | [Estimating a max](#estimating-a-max) |
| 3 | [Progression](#progression) |
| 4 | [Complexes, stages and timed groups](#complexes-stages-and-timed-groups) |
| 5 | [Program length and rows](#program-length-and-rows) |
| 6 | [Training max history](#training-max-history) |
| 7 | [Lift names and catalog](#lift-names-and-catalog) |
| 8 | [Lift modifications](#lift-modifications) |
| 9 | [Equipment and swaps](#equipment-and-swaps) |
| 10 | [Weekly sets per muscle group](#weekly-sets-per-muscle-group) |
| 11 | [Focus work](#focus-work) |
| 12 | [Strength goals](#strength-goals) |
| 13 | [Diet and training phases](#diet-and-training-phases) |
| 14 | [Schedule and macrocycles](#schedule-and-macrocycles) |
| 15 | [Workout timer](#workout-timer) |
| 16 | [Import](#import) |
| 17 | [Export, backups and clearing data](#export-backups-and-clearing-data) |
| 18 | [Sync and idempotency](#sync-and-idempotency) |
| 19 | [Body weight and measurements](#body-weight-and-measurements) |
| 20 | [Physique and projection](#physique-and-projection) |
| 21 | [Supplements](#supplements) |
| 22 | [Program compliance](#program-compliance) |

---

## Rounding and precision

### rule-1

**Status:** accepted · **Authority:** [Training max precision standard][s-precision]

A training max the lifter typed, imported from a file, or already stored is saved and shown at full
precision: 316.25 stays 316.25, and 316.875 shown in its own unit stays 316.875. How two maxes are
compared is [rule-2](#rule-2).

Code: `packages/core/src/utils/weightUnit.ts` (`formatWeight`, `displayWeight`); `packages/view-models/src/trainingMaxCommit.ts` (`buildTrainingMaxesCsv`)

### rule-2

**Status:** accepted · **Authority:** [Training max precision standard][s-precision]

Where two training maxes are compared for a change, they are compared rounded to 2 decimal places,
never coarser. 200.004 and 200 are the same max; 200.25 and 200 are different maxes.

Code: `apps/api/src/programs/macrocycle-generation.service.ts` (`round2dp`, `buildHistoryEntries`, `withChosenMaxes`); `packages/core/src/services/maxes/nonCycleReference.ts` (`round2dp`)

### rule-3

**Status:** accepted · **Authority:** [Training max precision standard][s-precision]

A max worked out by formula from a set (a one-rep max estimate, or a training max taken as a share
of one) is floored to the increment, never rounded to nearest. The increment is 2.5 lb unless the
caller names another.

Code: `packages/core/src/constants/config.ts` (`floorToIncrement`, `ESTIMATE_FLOOR_INCREMENT`)

### rule-4

**Status:** accepted · **Authority:** [Training max precision standard][s-precision]; [Domain model: progression][dm-progression]

On a row that plans a share of the max (its load percentage), a set that reached its target raises
the max to the smallest multiple of the increment whose share, rounded to the increment, is exactly
one increment above the weight lifted. This rounds up, not down. Max 70 lb, share 2/3, increment 5:
the row plans 45; a 45 lb set that reached its target makes the max 75, which plans 50. A logged
44.09 lb (20 kg for a planned 45) gives the same 75.

Code: `packages/core/src/services/maxes/updateMaxes.ts` (`progressedMax`)

### rule-5

**Status:** accepted · **Authority:** [Training max precision standard][s-precision]

A weight planned from a training max (a working set, a warm-up set, a drop stage, a focus
percentage) is rounded to the nearest multiple of the row's increment, a value exactly halfway
rounding up. 70% of a 175 lb max at increment 2.5 plans 122.5. The stored training max is never
changed by this rounding.

Code: `packages/core/src/constants/config.ts` (`MROUND`); `packages/view-models/src/workoutPlan.ts` (`rowWeight`)

### rule-6

**Status:** accepted · **Authority:** [Training max precision standard][s-precision]; [#2094][i-2094] (design record)

A warm-up or working set planned from a program row whose lift is a barbell lift (a catalog lift
marked barbell, or a complex) is never below the empty bar in the lifter's unit: 45 lb, or exactly
20 kg converted to lb (about 44.09 lb), unrounded. A set planned with no program row is not raised
to it.

Code: `packages/core/src/catalog/emptyBar.ts` (`EMPTY_BAR`, `atLeastEmptyBar`, `isBarbellLift`); `packages/view-models/src/workoutPlan.ts` (`rowWeight`, `planDouble`)

### rule-7

**Status:** accepted · **Authority:** [#2094][i-2094] (design record)

A planned weight of 0 for a barbell lift stays 0, meaning nothing is planned; the empty bar does not
raise it.

Code: `packages/core/src/catalog/emptyBar.ts` (`atLeastEmptyBar`)

### rule-8

**Status:** accepted · **Authority:** [#2094][i-2094] (design record)

A custom lift is never a barbell lift, so the empty bar never raises its planned weight.

Code: `packages/core/src/catalog/emptyBar.ts` (`isBarbellLift`)

### rule-9

**Status:** proposed · **Authority:** none written; found in code

Weights are stored in pounds and converted at exactly 1 lb = 0.45359237 kg. A converted weight is
shown rounded to 2 decimal places; a weight shown in its own unit is not rounded.

Code: `packages/core/src/utils/weightUnit.ts` (`convertWeight`, `roundToDisplay`, `displayWeight`)

### rule-10

**Status:** proposed · **Authority:** none written; found in code

The lifter's default weight increment is one of 0.625, 1.25, 2.5 or 5, and is 1.25 when never set.

Code: `packages/types/src/api.ts` (`WEIGHT_INCREMENT_OPTIONS`, `DEFAULT_WEIGHT_INCREMENT`)

### rule-11

**Status:** proposed · **Authority:** none written; found in code

A custom program row's increment must be greater than 0; a request with 0 or less is refused with a
400.

Code: `apps/api/src/custom-programs/create-custom-program.dto.ts` (`CustomProgramSpecRowDto.increment`, `@IsPositive`)

### rule-12

**Status:** proposed · **Authority:** none written; found in code

An increment of 0 leaves a weight unrounded, both where it is floored to the increment and where it
is rounded to the nearest multiple, rather than making it not-a-number.

Code: `packages/core/src/constants/config.ts` (`floorToIncrement`, `MROUND`)

## Estimating a max

### rule-13

**Status:** accepted · **Authority:** [Initial training max discovery][p-discovery]; [Training max precision standard][s-precision]

The estimated one-rep max of a set of `weight` × `reps` is `weight × 36 ÷ (37 − reps)` (Brzycki),
floored to the increment as any max worked out by formula is ([rule-3](#rule-3)). 200 × 5
gives 225. Reps from 1 to 36 are valid; a weight or reps of 0 or less, or 37 reps or more, gives 0.

Code: `packages/core/src/services/maxes/estimateOneRepMax.ts` (`estimateOneRepMax`, `MAX_ESTIMATE_REPS`)

### rule-14

**Status:** accepted · **Authority:** [PR #1185][pr-1185] (decision 1); [Training max precision standard][s-precision]

The estimated weight for `n` reps (1 to 36) from a set of `weight` × `reps` is `weight × (37 − n) ÷
(37 − reps)`, floored to the increment, worked from the set itself and not from a floored one-rep
max. 210 × 3 gives 210 for 3 reps (not 207.5) and a one-rep max of 220.

Code: `packages/core/src/services/maxes/estimateOneRepMax.ts` (`estimateRepMax`)

### rule-15

**Status:** accepted · **Authority:** [PR #1185][pr-1185]

The rep max calculator estimates a weight for each rep count from 1 to 10.

Code: `apps/web/components/RepMaxCalculator.tsx` (`REP_COUNTS`)

### rule-16

**Status:** accepted · **Authority:** owner decision, [#1183][i-1183] (2026-11-07)

The rep max calculator's rounding is one of 1.25, 2.5, 5 or 10, and its estimates floor to the one
chosen.

Code: `apps/web/components/RepMaxCalculator.tsx` (`ROUNDING_OPTIONS`)

### rule-17

**Status:** accepted · **Authority:** [PR #1185][pr-1185] (decision 2)

The rep max calculator's rounding starts at 2.5, and the lifter's choice is never saved.

Code: `apps/web/components/RepMaxCalculator.tsx` (`ROUNDING_OPTIONS`)

### rule-18

**Status:** accepted · **Authority:** [Onboarding any-lift max estimation][p-any-lift]

Estimating a max from a set advises keeping the set under 10 reps for accuracy.

Code: `apps/web/app/(authed)/onboarding/steps/StepLifts.tsx` (inline in `StepLifts`)

### rule-19

**Status:** accepted · **Authority:** [Missing training max setup][p-missing-tm]; [Domain model: programs are one mesocycle, tiled][dm-tiled]

A training max derived from a one-rep max is 90% of it, floored to 2.5. Onboarding's estimate from a
set and the missing-max estimate both use it: 100 × 5 gives a one-rep max of 112.5 and a training
max of 100.

Code: `packages/core/src/services/maxes/missingTrainingMaxes.ts` (`trainingMaxFromOneRepMax`); `packages/view-models/src/onboarding.ts` (`computeMaxes`)

### rule-20

**Status:** accepted · **Authority:** [Training max precision standard][s-precision]

In onboarding, a weight entered as a training max (typed, or imported from a training-maxes file) is
the training max as entered, with no 90% taken and no rounding.

Code: `packages/view-models/src/onboarding.ts` (`valuesAreTrainingMax`, `computeMaxes`)

### rule-21

**Status:** accepted · **Authority:** [Missing training max setup][p-missing-tm]

A missing-max estimate reads the lift's sets dated within 8 weeks (56 days) of its latest usable
set, takes the set with the highest estimated one-rep max, and gives the training max derived from
that one-rep max ([rule-19](#rule-19)). A set with no weight, no reps or more than 36 reps is left
out. On a tie the later set wins. With no usable set there is no estimate.

Code: `packages/core/src/services/maxes/missingTrainingMaxes.ts` (`estimateTrainingMax`, `MISSING_MAX_ESTIMATE_WEEKS`)

### rule-22

**Status:** accepted · **Authority:** [Barbell complexes][p-complexes]; [Lift modifications][p-modifications]; [Domain model: progression][dm-progression]

A missing-max estimate counts only sets that would move the lift's own max: not a set under a `none`
or `own` modification, not a set from a later occurrence of the lift in its workout, and not a set
done in a complex. A held set still counts.

Code: `packages/core/src/services/maxes/missingTrainingMaxes.ts` (`missingTrainingMaxes`); `packages/core/src/services/maxes/updateMaxes.ts` (`movesLiftMax`)

## Progression

### rule-23

**Status:** accepted · **Authority:** [ADR-043][adr-043]; [Lift progression types][p-progression]

A lift's progression type and rep range come together from the first of these that names a type: the
program's spec row; `density`, when the row is in a capped group; the lift's own setting; the
lifter's default; the catalog lift's default; then `amrap_gated` with no range.

Code: `packages/core/src/services/maxes/resolveProgression.ts` (`resolveProgression`)

### rule-24

**Status:** accepted · **Authority:** [ADR-043][adr-043]; [Lift progression types][p-progression]

Inside a program, the increment is always the spec row's. Off-program it is the lift's own
increment, then the lifter's default progression's, then the lifter's default weight increment. The
catalog supplies no increment.

Code: `packages/core/src/services/maxes/resolveProgression.ts` (`resolveProgression`)

### rule-25

**Status:** proposed · **Authority:** none written; found in code

Off-program, when the lift, the lifter's default progression and the lifter's default weight
increment all leave the increment unset, it is the default weight increment's value when never set
([rule-10](#rule-10)).

Code: `packages/core/src/services/maxes/resolveProgression.ts` (`resolveProgression`); `packages/types/src/api.ts` (`DEFAULT_WEIGHT_INCREMENT`)

### rule-26

**Status:** accepted · **Authority:** [ADR-043][adr-043]

A stored rep range whose bottom is above its top reads as unset, both ends.

Code: `packages/core/src/services/maxes/resolveProgression.ts` (`storedLiftProgression`)

### rule-27

**Status:** accepted · **Authority:** [ADR-043][adr-043]; [Lift progression types][p-progression]

A lift's own progression, the lifter's default and a spec row may each be `linear`, `double`,
`amrap_gated`, `percent_wave` or `manual`; `rpe` is refused.

Code: `packages/types/src/progression.ts` (`LIFT_PROGRESSION_TYPES`)

### rule-28

**Status:** accepted · **Authority:** [ADR-043][adr-043]; [Lift progression types][p-progression]

Every row of a built-in program is `amrap_gated` unless the program names another type for it.

Code: `packages/core/src/presets/index.ts` (`PRESET_BASE_SPECS`)

### rule-29

**Status:** accepted · **Authority:** [Lift progression types][p-progression]; [Domain model: default progression per built-in lift][dm-default-progression]

Every catalog lift's default progression is one of three: `linear` aiming at 5 reps, `double` over 8
to 12 reps, or `manual`. No catalog default is `rpe`.

Code: `packages/core/src/catalog/lifts.ts` (`LINEAR_5`, `DOUBLE_8_12`, `MANUAL`, `CatalogProgression`)

### rule-30

**Status:** accepted · **Authority:** [Lift progression types][p-progression] (the gating condition); [Domain model: prescribed vs. logged][dm-prescribed] (the deciding set)

`amrap_gated`, training week: the max moves only when the deciding set (the planned top set,
[rule-46](#rule-46), or a heavier set logged instead, [rule-47](#rule-47)) reaches its target reps.
The other sets' reps don't matter, except under a last-set plan with stage rule `all`
([rule-74](#rule-74)). Max 200, increment 5, a 6-rep row with no load percentage: a deciding set of
200 × 6 makes it 205; 200 × 5 leaves 200. Note: the proposal says set 1 decides; the deciding set
replaced set 1, and [#2749][i-2749] tracks updating the older documents.

Code: `packages/core/src/services/maxes/updateMaxes.ts` (`proposedMax`, `decidingSetNum`)

### rule-31

**Status:** proposed · **Authority:** none written; found in code

In a training week, when a `linear`, `double` or `amrap_gated` session reaches its target, the new
max is the deciding set's weight plus the increment. On a row with a load percentage it is instead
the raised max of the rule for rows that plan a share of the max ([rule-4](#rule-4)). Note:
the proposal, ADR-043's amendment of 2026-11-12 (point 4) and the domain model's progression table
say set 1's weight; [#2749][i-2749] tracks updating them to the deciding set.

Code: `packages/core/src/services/maxes/updateMaxes.ts` (`proposedMax`, `progressedMax`)

### rule-32

**Status:** accepted · **Authority:** [Lift progression types][p-progression]; [ADR-043][adr-043] (amendment of 2026-11-12, point 4)

`linear`, training week: the max moves only when every set of the lift in that workout reached its
target and, inside a program, at least the row's number of sets was logged. Squat at 100, increment
2.5, 3 × 5: sessions of 5,5,5, then 5,5,3, then 5,4,3 end at 102.5; only the first counts.

Code: `packages/core/src/services/maxes/updateMaxes.ts` (`proposedMax`)

### rule-33

**Status:** accepted · **Authority:** [Lift progression types][p-progression]; [ADR-043][adr-043] (amendment of 2026-11-12, point 4)

`double`, training week: the max moves under the same condition as `linear` ([rule-32](#rule-32)),
with the target the top of the rep range. Cable Curl at 30, range 8 to 12, increment 2.5: 12,11,10
holds 30; 12,12,12 makes it 32.5.

Code: `packages/core/src/services/maxes/updateMaxes.ts` (`proposedMax`)

### rule-34

**Status:** accepted · **Authority:** [ADR-043][adr-043] (amendment of 2026-11-12, point 6)

A `double` lift plans every working set at one weight: its max times the row's load share (the whole
max with no load percentage or no row), rounded to the increment.

Code: `packages/view-models/src/workoutPlan.ts` (`planDouble`)

### rule-35

**Status:** accepted · **Authority:** [ADR-043][adr-043] (amendment of 2026-11-12, point 6)

Right after a raise (the max dated on or after the lift's last session, or no last session), each
set of a `double` lift plans the bottom of the range; otherwise each set plans the reps that set did
last session.

Code: `packages/view-models/src/workoutPlan.ts` (`planDouble`)

### rule-36

**Status:** accepted · **Authority:** [ADR-043][adr-043] (amendment of 2026-11-12, point 6)

Off-program, a `double` lift plans as many working sets as its last session had, or, with no last
session, as many as a lift with no spec row plans ([rule-37](#rule-37)).

Code: `packages/view-models/src/workoutPlan.ts` (`planDouble`, `OFF_PROGRAM_SETS`)

### rule-37

**Status:** accepted · **Authority:** [ADR-043][adr-043] (amendment of 2026-11-12, point 6)

A lift with no spec row on `linear` or `amrap_gated` plans 3 sets of its rep range top at its max,
rounded to the increment.

Code: `packages/view-models/src/workoutPlan.ts` (`planLift`, `OFF_PROGRAM_SETS`)

### rule-38

**Status:** accepted · **Authority:** [Lift progression types][p-progression]; [ADR-043][adr-043] (amendment of 2026-11-12, point 3)

`percent_wave`: no set moves the max. Once per pass through the spec's weeks, in the last spec week
that plans the lift, the max rises by the increment, if it is older than that week's first set; the
new max is dated at the week's last set. A 3-week spec tiled over 12 weeks is four passes: a max of
200 at increment 5 can rise to 220. Recalculating twice in the same week raises it once.

Code: `packages/core/src/services/maxes/updateMaxes.ts` (`waveOf`, `noteWave`, `applyWaves`)

### rule-39

**Status:** accepted · **Authority:** [Lift progression types][p-progression] (decision 10)

An off-program `percent_wave` lift's max rises by the increment once, when its macrocycle ends, if
the max is older than its last set.

Code: `packages/core/src/services/maxes/updateMaxes.ts` (`noteWave`, `applyWaves`, `endOfMacrocycle`)

### rule-40

**Status:** accepted · **Authority:** [Lift progression types][p-progression]; [ADR-043][adr-043]

`manual` and `rpe` lifts never change their max from logged sets in a training week.

Code: `packages/core/src/services/maxes/updateMaxes.ts` (`NEEDS_TARGET`, `proposedMax`)

### rule-41

**Status:** accepted · **Authority:** [Initial training max discovery][p-discovery]; [ADR-043][adr-043] (amendment of 2026-11-12, point 2)

Test week, every type: the new max is the weight of the row's final set (set number = the row's
sets) read as a max ([rule-53](#rule-53)), with no increment added, if it has at least one rep
and its notes flag nothing abnormal; otherwise the next lower-numbered set that qualifies. A test
week ending a `percent_wave` wave adds no increment.

Code: `packages/core/src/services/maxes/updateMaxes.ts` (`proposedMax`, `isAbnormal`)

### rule-42

**Status:** proposed · **Authority:** none written; found in code

A set's notes flag it abnormal for a test week when they contain, in any case, "injury", "unusual
stimulus" or "skip". Note: the initial training max discovery proposal names only the first two.

Code: `packages/core/src/services/maxes/updateMaxes.ts` (`ABNORMAL_KEYWORDS`)

### rule-43

**Status:** accepted · **Authority:** [ADR-043][adr-043] (amendment of 2026-11-12, point 2); [Domain model: progression][dm-progression]

In a deload week no set moves any max, for every type.

Code: `packages/core/src/services/maxes/updateMaxes.ts` (`proposedMax`)

### rule-44

**Status:** accepted · **Authority:** [Lift modifications][p-modifications]; [Domain model: progression][dm-progression]

A new max lower than the current one is never applied: the max stays and the lift is flagged with
the current and proposed weights for the lifter to review. This holds in training and test weeks,
and for an own max.

Code: `packages/core/src/services/maxes/updateMaxes.ts` (`updateMaxes`, `MaxReductionFlag`)

### rule-45

**Status:** accepted · **Authority:** [Lift modifications][p-modifications]

A set moves a max only if it is dated after the max was last updated.

Code: `packages/core/src/services/maxes/updateMaxes.ts` (`proposedMax`, `newer`)

### rule-46

**Status:** accepted · **Authority:** [Domain model: prescribed vs. logged][dm-prescribed]

The set that decides a training week is the row's top set: set 1, or the last set on an ascending
row. Its target is that set's own rep target when the row gives one per set.

Code: `packages/core/src/constants/config.ts` (`topSetNum`, `setRepsTarget`); `packages/core/src/services/maxes/updateMaxes.ts` (`resolveRule`)

### rule-47

**Status:** proposed · **Authority:** none written; found in code

When a set heavier than the planned top set was logged in the same workout, the heaviest set decides
instead (the lowest-numbered of equal heaviest sets), and it is held to the planned top set's
target. Note: added in [#1819][i-1819].

Code: `packages/core/src/services/maxes/updateMaxes.ts` (`decidingSetNum`, `proposedMax`)

### rule-48

**Status:** accepted · **Authority:** [Domain model: progression][dm-progression]

Only a lift's first occurrence in a workout can move its max; a set of a later occurrence moves no
max in any week.

Code: `packages/core/src/services/maxes/updateMaxes.ts` (`canMoveAMax`, `movesLiftMax`)

### rule-49

**Status:** accepted · **Authority:** [Domain model: progression][dm-progression]; [ADR-043][adr-043] (amendment of 2026-12-03)

A held set, a set done in a complex, and a set on a row marked to hold the max move no max in any
week: they are never the deciding set, part of the session judged, a test attempt or a wave's set.

Code: `packages/core/src/services/maxes/updateMaxes.ts` (`canMoveAMax`, `movesLiftMax`, `proposedMax`)

### rule-50

**Status:** accepted · **Authority:** [Lift modifications][p-modifications]; [ADR-041][adr-041] (amendment of 2026-11-12); [Domain model: progression][dm-progression]

A set with any `none` modification moves no max. Otherwise a set with an `own` modification moves
that modification's max, by its lift's progression type; otherwise it moves the lift's max. An
unknown modification reads as `none`.

Code: `packages/core/src/services/maxes/updateMaxes.ts` (`targetOf`)

### rule-51

**Status:** accepted · **Authority:** [Lift modifications][p-modifications]; [Domain model: progression][dm-progression]

With no own max yet, a slot under an `own` modification plans from the lift's max, and its first
qualifying set creates the own max at that set's weight plus the increment (in a test week, at the
attempt's weight).

Code: `packages/view-models/src/workoutPlan.ts` (`planLift`); `packages/core/src/services/maxes/updateMaxes.ts` (inline in `updateMaxes`)

### rule-52

**Status:** accepted · **Authority:** [ADR-043][adr-043] (amendment of 2026-12-05)

A bodyweight lift's max is total load. A set logged as added load counts as its weight plus the body
weight logged with it; a set with no logged body weight counts as its weight.

Code: `packages/core/src/services/maxes/updateMaxes.ts` (`totalLoadOf`)

### rule-53

**Status:** accepted · **Authority:** [Training max precision standard][s-precision]; [Domain model: progression][dm-progression]

A set's weight read as a max on a row with a load percentage is the weight divided by that share,
rounded to 6 decimal places, then floored to the increment: 21 at 0.7, increment 2.5, reads as 30.
Without a load percentage it is the weight itself.

Code: `packages/core/src/services/maxes/updateMaxes.ts` (`setWeightAsMax`)

### rule-316

**Status:** accepted · **Authority:** [#1855][i-1855] (design record)

When the end-of-macrocycle recalculation reads a set as a max ([rule-53](#rule-53)) or raises the
max from it ([rule-4](#rule-4)), it uses the share of the max the set was planned at, which can
differ from its row's load percentage now. A set whose planned weight is within half an increment
of the max the recalculation started from, or of the max it has reached, and not of the row's share
of that max, was planned at the whole max, so it is read with no load percentage. Any other set, a
set with no planned weight, and a bodyweight set use the row's load percentage. Max 100, share
0.7, increment 5: a set planned and lifted at 100 makes the max 105, not 150, as does a second
session planned at 100, so a later session planned at 70 flags no reduction.

Code: `packages/core/src/services/maxes/updateMaxes.ts` (`shareSetWasPlannedAt`)

### rule-54

**Status:** accepted · **Authority:** [ADR-043][adr-043] (amendment of 2026-12-03); [Domain model: progression][dm-progression]

When the lifter finishes a workout, for a `linear`, `double` or `amrap_gated` lift whose working
sets changed that day, the heaviest weight logged decides: if every set at it reached its target,
the offered max is the new max a training week would set from that weight ([rule-31](#rule-31));
otherwise it is that weight read as a max, by the rule for reading a set's weight as a max
([rule-53](#rule-53)). Nothing is offered when the offer equals the current max or the lift has
no max.

Code: `packages/core/src/services/maxes/finishMaxReset.ts` (`proposeMaxReset`)

### rule-55

**Status:** accepted · **Authority:** [Lift progression types][p-progression]; [Focus work blocks][p-focus]

A focus lift on `double` plans its entry's weight, plus the increment once every rep of its last
session reached the top of the range, from the bottom of the range. On `manual` it plans the entry's
weight, unrounded.

Code: `packages/core/src/focus/prescribe.ts` (`prescribe`)

### rule-56

**Status:** accepted · **Authority:** [Lift progression types][p-progression]

A focus lift on `percent_wave` plans its training max times its percentage, rounded to the
increment, and its max rises by the increment when the block auto-rolls into a successor. Cable Curl
at 60, 80%, increment 2.5: every session plans 47.5; the successor's max is 62.5 and plans 50.

Code: `packages/core/src/focus/prescribe.ts` (`prescribe`); `packages/core/src/focus/rollovers.ts` (`carriedPool`)

### rule-57

**Status:** accepted · **Authority:** [Focus work blocks][p-focus]

A focus lift on `rpe` plans its rep range top at the target RPE, with reps in reserve of 10 minus
the RPE.

Code: `packages/core/src/focus/prescribe.ts` (`prescribe`)

### rule-58

**Status:** accepted · **Authority:** [ADR-039][adr-039] (Amendment 15)

A focus lift on the reverse pyramid style plans 3 × 6: the top set at its max rounded to the
increment, then each set 10% of the top weight lighter than the one before (100%, 90% and 80% of the
top weight), each rounded to the increment.

Code: `packages/core/src/focus/styles.ts` (`FOCUS_STYLE_SPECS`, `styleSets`)

### rule-59

**Status:** accepted · **Authority:** [ADR-039][adr-039] (Amendment 15)

A focus lift on the reverse pyramid style plans its top weight one increment heavier when the last
session's top set reached 6 reps.

Code: `packages/core/src/focus/styles.ts` (`styleProgressed`, `styleSets`)

### rule-60

**Status:** accepted · **Authority:** [ADR-039][adr-039] (Amendment 15)

A focus lift on the 10 × 10 style plans 10 sets of 10 at 2/3 of its max, rounded to the increment.

Code: `packages/core/src/focus/styles.ts` (`FOCUS_STYLE_SPECS`, `styleSets`)

### rule-61

**Status:** accepted · **Authority:** [ADR-039][adr-039] (Amendment 15)

A focus lift on the 10 × 10 style plans its weight one increment heavier when the last session
logged all 10 sets and every one reached 10 reps.

Code: `packages/core/src/focus/styles.ts` (`styleProgressed`, `styleSets`)

### rule-62

**Status:** accepted · **Authority:** [ADR-039][adr-039] (Amendment 16)

A focus lift on the 5/3/1 wave plans three rising sets a week: week 1 as 5s up to 85% of its max,
week 2 as 3s up to 90%, week 3 as 5, 3 and 1 up to 95%, each set 10 points of the max under the
next, and week 4 as 5s at 40, 50 and 60%. Each set is its share of the max, rounded to the
increment.

Code: `packages/core/src/focus/styles.ts` (`WAVE_531_WEEKS`, `styleSets`)

### rule-63

**Status:** accepted · **Authority:** [ADR-039][adr-039] (Amendment 16)

A wave lift's week of the wave is the whole weeks since its wave start, modulo 4, plus 1.

Code: `packages/core/src/focus/styles.ts` (`waveWeek`)

### rule-64

**Status:** accepted · **Authority:** [ADR-039][adr-039] (Amendments 16 and 19)

A wave lift's max rises by its raise once per wave whose week 3 was logged.

Code: `packages/core/src/focus/styles.ts` (`waveMax`, `waveRaiseOf`, `WAVE_RAISE_WEEK`)

### rule-65

**Status:** accepted · **Authority:** [ADR-039][adr-039] (Amendment 19)

A wave lift's raise is the lifter's own for that lift, or, unset, 10 for a catalog lift with a
primary muscle among Quads, Hamstrings, Glutes, Adductors and Calves, and 5 for any other lift.

Code: `packages/core/src/focus/styles.ts` (`defaultWaveRaise`, `waveRaiseOf`)

## Complexes, stages and timed groups

### rule-66

**Status:** accepted · **Authority:** [Barbell complexes][p-complexes]

A complex with no max of its own plans from its lowest component max, times the row's percentage,
rounded to the row's increment. A component with no max leaves the complex unplanned. On a tie, the
first component in order is named as limiting.

Code: `packages/core/src/services/maxes/complexMax.ts` (`complexMax`); `packages/view-models/src/workoutPlan.ts` (`planComplex`)

### rule-67

**Status:** accepted · **Authority:** [Barbell complexes][p-complexes] (addendum [#1571][i-1571])

A complex's own training max, when set, replaces the weakest-link max: the row's percentages apply
to it. No logged set ever moves it; only the lifter changes it.

Code: `packages/view-models/src/workoutPlan.ts` (`planComplex`); `packages/core/src/services/maxes/updateMaxes.ts` (`canMoveAMax`)

### rule-68

**Status:** accepted · **Authority:** [Barbell complexes][p-complexes] (addendum [#1594][i-1594])

When the lifter finishes a workout, a complex with its own max whose heaviest round was at a weight
the plan doesn't have (or which the day added) is offered that weight read as a max, by the rule for
reading a set's weight as a max ([rule-53](#rule-53)) with the row's load share and increment,
or the weight itself with no row. Reps don't count. Nothing is offered when the offer is 0 or
equals the current max.

Code: `packages/core/src/services/maxes/finishMaxReset.ts` (`proposeComplexMaxReset`)

### rule-69

**Status:** accepted · **Authority:** [Grouped and staged sets][p-grouped]; [Domain model: progression][dm-progression]

A staged set's own weight and reps are its first stage, and only the first stage counts toward a max
or an estimate, unless the row's last-set plan has the stage rule `all` ([rule-74](#rule-74)).

Code: `packages/core/src/services/maxes/updateMaxes.ts` (`proposedMax`)

### rule-70

**Status:** accepted · **Authority:** [Grouped and staged sets][p-grouped]

A set whose drop stage is not lighter than the stage before it, or has a rest, is refused.

Code: `packages/core/src/services/sets/setStages.ts` (`setStructureProblem`)

### rule-71

**Status:** accepted · **Authority:** [Grouped and staged sets][p-grouped]

A set whose rest-pause stage is at a weight other than the set's own is refused.

Code: `packages/core/src/services/sets/setStages.ts` (`setStructureProblem`)

### rule-72

**Status:** accepted · **Authority:** [Grouped and staged sets][p-grouped]

A complex set with stages is refused.

Code: `packages/core/src/services/sets/setStages.ts` (`setStructureProblem`)

### rule-73

**Status:** accepted · **Authority:** [Grouped and staged sets][p-grouped]

A complex set in a superset or circuit group is refused.

Code: `packages/core/src/services/sets/setStages.ts` (`setStructureProblem`)

### rule-74

**Status:** accepted · **Authority:** [Grouped and staged sets][p-grouped]; [Domain model: a row can plan its last set][dm-last-set]

Under a last-set plan with stage rule `all`, a `linear`, `double` or `amrap_gated` session reaches
its target only if the row's last working set was logged in the plan's style with at least the
planned stages, each reaching the plan's reps. Under `first`, or with no plan, only the sets' own
reps count.

Code: `packages/core/src/services/sets/lastSetPlan.ts` (`sessionMeetsLastSetPlan`, `stagesMeetPlan`)

### rule-75

**Status:** accepted · **Authority:** [Domain model: a row can plan its last set][dm-last-set]; [Grouped and staged sets][p-grouped]

A planned drop stage is the stage before it cut by the plan's drop percentage (1 to 90), rounded to
the row's increment, and one increment lighter if rounding would keep it at or above that stage; it
never goes below 0, and the plan stops at the first drop that can't be lighter.

Code: `packages/core/src/services/sets/lastSetPlan.ts` (`plannedStages`, `checkLastSetPlan`)

### rule-76

**Status:** accepted · **Authority:** [Domain model: a row can plan its last set][dm-last-set]; [Grouped and staged sets][p-grouped]

A planned rest-pause stage keeps the set's weight.

Code: `packages/core/src/services/sets/lastSetPlan.ts` (`plannedStages`)

### rule-77

**Status:** accepted · **Authority:** [Domain model: a row can plan its last set][dm-last-set]; [Grouped and staged sets][p-grouped]

A last-set plan has 1 to 10 stages.

Code: `packages/core/src/services/sets/lastSetPlan.ts` (`checkLastSetPlan`)

### rule-78

**Status:** accepted · **Authority:** [Timed groups][p-timed-groups] (owner decisions 2026-12-10 and 2026-12-11)

A capped group's member with no type on its row progresses by `density`: when its reps in a workout,
leaving out sets logged after the cap, are at least 1.2 times its reps in the last earlier workout
on the same program day under the same cap, its max rises by the lesser of 5% of the max and 5 lb,
floored to the increment and at least one increment. 200 at increment 5 becomes 205; 70 at 2.5
becomes 72.5; 60 at 5 becomes 65; 202.5 at 5 becomes 207.5.

Code: `packages/core/src/services/maxes/updateMaxes.ts` (`densityMax`, `densityRaisedMax`, `DENSITY_GAIN`)

### rule-79

**Status:** accepted · **Authority:** [Timed groups][p-timed-groups]; [Domain model: progression][dm-progression]

A first zone, a zone whose previous zone has no counted reps, a zone under a different cap, and a
zone older than the max move nothing.

Code: `packages/core/src/services/maxes/updateMaxes.ts` (`densityMax`, `previousZone`)

### rule-80

**Status:** accepted · **Authority:** [Tabata work-rest timing][p-tabata]

A row timed as work/rest rounds progresses by its type with every round held to the top set's reps:
`linear` (or `double`) raises the max only when every planned round was logged and reached them.

Code: `packages/core/src/services/maxes/updateMaxes.ts` (`resolveRule`)

### rule-81

**Status:** accepted · **Authority:** [Timed groups][p-timed-groups]

An interval group's member progresses by its own type, each round's set read as one of its sets.

Code: `packages/core/src/services/maxes/updateMaxes.ts` (`resolveRule`)

### rule-82

**Status:** proposed · **Authority:** none written; found in code

In a workout that split a timed group, its rows progress as untimed rows: a work/rest row by its own
sets, and a capped row with no zone. Note: added in [#1846][i-1846].

Code: `packages/core/src/services/maxes/updateMaxes.ts` (`specFor`)

## Program length and rows

### rule-83

**Status:** accepted · **Authority:** [Domain model: prescribed vs. logged][dm-prescribed]

A row's working set `i` (from 1) plans `1 − (i − 1) × wtDecrementPct` of the row's load, in that
order, or reversed on an ascending row. A decrement that would make the last set negative (more than
`1 ÷ (sets − 1)`) is refused.

Code: `packages/core/src/constants/config.ts` (`PROG_SPEC_WORK_PCTS`, `rowWorkPcts`); `apps/api/src/custom-programs/create-custom-program.dto.ts` (`WtDecrementWithinSetBound`); `apps/web/app/(authed)/programs/ProgramEditor.tsx` (`backOffProblem`)

### rule-84

**Status:** accepted · **Authority:** [Domain model: programs are one mesocycle, tiled][dm-tiled]

A row's load percentage is from 0.01 to 1, and a row with one plans from that share of the max.

Code: `packages/types/src/api.ts` (`LOAD_PCT_MIN`, `LOAD_PCT_MAX`); `packages/view-models/src/workoutPlan.ts` (`computePlannedSets`)

### rule-85

**Status:** accepted · **Authority:** [Domain model: programs are one mesocycle, tiled][dm-tiled]

A built-in row of 8 or more reps with no load percentage of its own gets one: 0.85 at 8 or 9 reps,
0.75 at 10 or 11, 0.7 at 12 or more.

Code: `packages/core/src/presets/index.ts` (`highRepLoadPct`)

### rule-86

**Status:** accepted · **Authority:** [Domain model: known divergences, D19][dm-divergences]

A custom program row's week is 1, 2 or 3; its sets and reps are each 1 to 20.

Code: `apps/api/src/custom-programs/create-custom-program.dto.ts` (`CustomProgramSpecRowDto`)

### rule-87

**Status:** accepted · **Authority:** [Domain model: programs are one mesocycle, tiled][dm-tiled]

Built-in macrocycle lengths, with their block lengths: leangains 12 weeks (1), rpt 8 (1), 5-3-1 12
(3), gvt-10x10 6 (1), 531-bbb 12 (4), javorek-complexes 4 (4).

Code: `packages/core/src/presets/programLengths.ts` (`PROGRAM_LENGTHS`)

### rule-88

**Status:** accepted · **Authority:** [ADR-048][adr-048]; [Domain model: known divergences, D19][dm-divergences]

A custom program's macrocycle length is 1 to 52 weeks, or unset. Unset runs one block. A length
shorter than the block is refused with a 400, and the length used is never less than the block.

Code: `packages/core/src/presets/programLengths.ts` (`programLengthWeeks`); `apps/api/src/custom-programs/custom-program-rows.ts` (`assertLengthCoversBlock`); `packages/types/src/api.ts` (`CUSTOM_PROGRAM_LENGTH_MIN`, `CUSTOM_PROGRAM_LENGTH_MAX`)

### rule-89

**Status:** accepted · **Authority:** [ADR-048][adr-048]

Changing a custom program's length or rows is refused (400) when the current macrocycle would then
end before a workout already logged or skipped in it: the new workout count must be at least the
highest such workout's number.

Code: `apps/api/src/adapters/prisma/custom-program.repository.ts` (`assertKeepsCurrentWorkouts`)

### rule-90

**Status:** accepted · **Authority:** [Domain model: programs are one mesocycle, tiled][dm-tiled]; [ADR-048][adr-048]

A program's block is tiled to its length: program week `w` runs block week `((w − 1) mod blockWeeks)
+ 1`, and a partial last block is cut short (a 3-week block over 8 weeks runs block weeks 1, 2 in
weeks 7, 8).

Code: `packages/core/src/presets/programLengths.ts` (`expandSpecToLength`, `mesocycleWeekForProgramWeek`)

## Training max history

### rule-91

**Status:** accepted · **Authority:** [ADR-017][adr-017]

When a macrocycle closes or its maxes are recalculated, each lift whose max changed (compared to 2
decimal places) gets one history entry with its new weight at full precision, 1 rep, not a PR and
goal not met. Its source is `test` when the closing macrocycle's current week is a test week,
otherwise `program`; a recalculation is always `program`.

Code: `apps/api/src/programs/macrocycle-generation.service.ts` (`buildHistoryEntries`, `closeMacrocycle`, `recalculateMaxes`)

### rule-92

**Status:** accepted · **Authority:** [ADR-017][adr-017]

A history entry is never changed except its PR and goal-met flags, which the lifter can set. A
direct edit of a training max writes no history entry.

Code: `apps/api/src/programs/training-max-history.controller.ts` (`updateEntry`); `apps/api/src/programs/training-maxes.controller.ts` (`updateTrainingMaxes`)

### rule-93

**Status:** accepted · **Authority:** [ADR-017][adr-017] (Amendment 1)

History reads newest date first, and on the same date the entry recorded last first.

Code: `apps/api/src/adapters/prisma/training-max-history.repository.ts` (`getHistory`)

### rule-94

**Status:** accepted · **Authority:** [Lift modifications][p-modifications]

An own max that changed gets a history entry carrying its modification; a lift's history reads leave
those entries out.

Code: `apps/api/src/lifts/lift-modification.util.ts` (`saveOwnMaxes`); `apps/api/src/adapters/prisma/training-max-history.repository.ts` (`getHistory`)

### rule-95

**Status:** proposed · **Authority:** none written; found in code

A direct edit of training maxes re-dates only a max whose weight changed (to today); an unchanged
max keeps its date. Note: added in [#1118][i-1118].

Code: `apps/api/src/programs/training-maxes.controller.ts` (`updateTrainingMaxes`)

### rule-96

**Status:** proposed · **Authority:** none written; found in code

A max the lifter chooses when a macrocycle ends replaces the recalculated one only when they differ
to 2 decimal places, and is dated the new macrocycle's start; a lift with no max gets the chosen
one. Two choices for one lift: the last wins. Note: added in [#2316][i-2316].

Code: `apps/api/src/programs/macrocycle-generation.service.ts` (`withChosenMaxes`)

### rule-97

**Status:** accepted · **Authority:** [Import macrocycle assignment][p-macro-import] (decision 23)

A non-cycle workout's reference for a lift is its active-program training max and the newest history
entry whose weight differs from it at 2 decimal places, with the reps of the latest set at exactly
that weight (under any program or spelling). Ties go to the later date, then higher workout number,
then lower occurrence, then lower set number.

Code: `packages/core/src/services/maxes/nonCycleReference.ts` (`nonCycleReference`)

## Lift names and catalog

### rule-98

**Status:** accepted · **Authority:** [ADR-036][adr-036] (decision 5)

A built-in lift is found by any of four strings: its catalog display name, its catalog id, one of
its per-entry aliases, or a slot-map name. The match is exact: `squat` and ` Squat ` match no
built-in, while `Squat`, `Back Squat` and `back-squat` all match the catalog's back squat. Any other
string is not a built-in.

Code: `packages/core/src/catalog/builtInLift.ts` (`builtInLiftFor`, `BUILT_IN_LIFTS`)

### rule-99

**Status:** accepted · **Authority:** [Stable lift ids migration][p-stable-ids]

Two lift strings name the same lift when they resolve to the same catalog id: `Bench Press` and
`bench-press` are one lift. A string that names no built-in is its own identity, so it matches only
itself.

Code: `packages/core/src/catalog/liftIdentity.ts` (`liftIdFor`, `isSameLift`)

### rule-100

**Status:** accepted · **Authority:** [ADR-036][adr-036] (decision 6; Amendments 3 and 5)

When a lift name is resolved against the lifter's custom lifts, a slot-map name (or the catalog id
one maps to) always means the built-in. Any other name means the custom lift whose name or id
matches it exactly, if there is one, and otherwise the built-in. So a custom lift named `Face Pull`
outranks the catalog's Face Pull, but a custom lift named `Squat` never outranks the back squat.

Code: `packages/core/src/catalog/builtInLift.ts` (`lookupLift`)

### rule-101

**Status:** proposed · **Authority:** none written; found in code

A deleted (archived) custom lift still resolves by its id, and by its own name when no built-in has
that name. A name it shares with a catalog lift resolves to the catalog lift once it is deleted.

Code: `packages/core/src/catalog/builtInLift.ts` (`lookupLift`)

### rule-102

**Status:** accepted · **Authority:** [ADR-049][adr-049] (decision 3)

An imported lift name resolves in this order: a slot-map name first, then the lifter's custom lifts,
then the lifter's saved aliases, then the catalog's names, ids and aliases.

Code: `packages/core/src/catalog/slotMaps.ts` (`buildImportSlotMap`)

### rule-103

**Status:** accepted · **Authority:** [ADR-036][adr-036] (Amendment 5)

A new custom lift, or a rename to a new name, is refused with a 409 when its trimmed name equals,
ignoring case, a slot-map name, any catalog lift's display name, id or alias, or a `complex:` row
name. The 409 names the built-in lift to use instead. A rename that keeps the lift's current name is
not checked, so a custom lift named before this rule stays editable.

Code: `apps/api/src/lifts/custom-lift-name.ts` (`isReservedLiftName`, `builtInNameFor`); `apps/api/src/lifts/custom-lift.controller.ts` (`create`, `update`)

### rule-104

**Status:** proposed · **Authority:** none written; found in code

A custom lift's name is trimmed and must be 1 to 100 characters long.

Code: `apps/api/src/lifts/create-custom-lift.dto.ts` (`CUSTOM_LIFT_MAX_NAME_LENGTH`, `@MinLength(1)`)

### rule-105

**Status:** proposed · **Authority:** none written; found in code

A custom lift name equal, ignoring case, to one of the lifter's complexes or a built-in complex is
refused with a 400.

Code: `apps/api/src/lifts/custom-lift.controller.ts` (`assertNotComplexName`); `apps/api/src/lifts/custom-lift-name.ts` (`isComplexName`)

### rule-106

**Status:** accepted · **Authority:** [ADR-049][adr-049] (decision 4)

An import commit saves each remembered spelling as an alias unless the spelling, once trimmed, is
empty, is longer than 100 characters, or already resolves exactly to a lift (a slot-map name, a
catalog name, id or alias, a custom lift, or a `complex:` row), or its target is no longer a lift. A
skipped spelling never fails the import.

Code: `apps/api/src/lifts/lift-alias.util.ts` (`liftAliasesToSave`)

### rule-107

**Status:** accepted · **Authority:** [ADR-049][adr-049] (decision 4)

An import commit with more than 500 remembered spellings is refused.

Code: `apps/api/src/lifts/lift-alias.util.ts` (`MAX_REMEMBERED_LIFTS`, `parseRememberLifts`)

### rule-108

**Status:** accepted · **Authority:** [ADR-049][adr-049] (decision 4)

An import commit whose remembered spellings are malformed JSON is refused.

Code: `apps/api/src/lifts/lift-alias.util.ts` (`parseRememberLifts`)

### rule-109

**Status:** accepted · **Authority:** [ADR-049][adr-049] (decisions 3 and 5)

Creating a custom lift, or renaming one, under an alias's name deletes that alias. Deleting a custom
lift deletes every alias that means it.

Code: `apps/api/src/lifts/custom-lift.controller.ts` (`create`, `update`, `remove`: `liftAlias.deleteFor`)

### rule-110

**Status:** accepted · **Authority:** [Stable lift ids migration][p-stable-ids]; [Available equipment][p-equipment]

Every catalog lift has a non-empty id, and no two catalog lifts share an id. Every catalog lift has
at least one equipment setup, and every item in a setup is on the equipment checklist.

Code: `packages/core/src/catalog/lifts.ts` (`LIFT_CATALOG`); `packages/types/src/equipment.ts` (`EQUIPMENT_ITEMS`)

### rule-111

**Status:** accepted · **Authority:** [Lift how-to video links][p-video-links] (decisions 5 and 6)

A catalog lift's curated video has an `https` address on `youtube.com`, `www.youtube.com` or
`youtu.be`, a length that is a whole number of seconds from 1 to 120, and a non-empty source.

Code: `packages/core/src/catalog/lifts.ts` (`LIFT_DEMO_HOSTS`, `LIFT_DEMO_MAX_SECONDS`, `liftDemoProblems`)

### rule-112

**Status:** accepted · **Authority:** [Lift how-to video links][p-video-links] (decision 1)

A lift with no link of the lifter's own and no curated video links to
`https://www.youtube.com/results?search_query=` followed by the URI-encoded lift name and `+form`.

Code: `packages/view-models/src/liftDemo.ts` (`liftDemoLink`)

### rule-113

**Status:** accepted · **Authority:** [Lift how-to video links][p-video-links] (decision 8)

A lifter's own how-to link, once trimmed, is saved only when it is an `https` address with a host
that core's link parser reads. Every other scheme, `http:`, `javascript:` and `data:` among them, is
refused with a 400, and `null` clears the link.

Code: `apps/api/src/lifts/patch-lift-metadata.dto.ts` (`isLifterDemoUrl`); `packages/core/src/utils/httpUrl.ts` (`parseHttpUrl`)

### rule-114

**Status:** proposed · **Authority:** none written; found in code

A lifter's own how-to link is at most 500 characters. A link holding whitespace, a control
character, a backslash or any of ``" < > ^ ` { | }``, a `%` or brackets in its host, or a port above
65535 is refused with a 400.

Code: `apps/api/src/lifts/patch-lift-metadata.dto.ts` (`MAX_DEMO_URL_LENGTH`, `UNUSABLE_CHARACTER`); `packages/core/src/utils/httpUrl.ts` (`REFUSED`, `HOST_PORT`, `parseHttpUrl`)

## Lift modifications

### rule-115

**Status:** accepted · **Authority:** [ADR-041][adr-041] (decision 1)

A new modification is stored against the id of the lift its name resolves to under the custom-lift
precedence rule ([rule-100](#rule-100)): the custom lift's id when the name means a custom
lift, otherwise the catalog id. A lift name that resolves to no lift is refused with a 400.

Code: `apps/api/src/lifts/lift-modification.util.ts` (`modificationLiftId`); `apps/api/src/lifts/lift-modification.controller.ts` (`create`)

### rule-116

**Status:** accepted · **Authority:** [ADR-041][adr-041] (decision 4 and Consequences)

A modification's name is unique per lifter and lift, compared exactly, so `Wide grip` and `wide
grip` can both exist. Creating a name held by an archived modification of that lift restores the
archived row; renaming onto an archived name is refused with a 409.

Code: `apps/api/src/adapters/prisma/lift-modification.repository.ts` (`create`)

### rule-117

**Status:** accepted · **Authority:** [ADR-041][adr-041] (decision 4)

Deleting a modification that no logged set names removes it. Deleting one that a set names archives
it: it leaves the list and takes no edits, and sets still name it.

Code: `apps/api/src/adapters/prisma/lift-modification.repository.ts` (`delete`)

### rule-118

**Status:** accepted · **Authority:** [ADR-041][adr-041] (decision 3)

Each modification on a logged set must be the lifter's and be a modification of the set's lift,
under any spelling of that lift, including a custom lift that shares its catalog name; and at most
one may have its own training max. Otherwise the write is refused with a 400. On an edit, ids the
set already holds skip the lift check.

Code: `apps/api/src/lifts/lift-modification.util.ts` (`assertSetModifications`, `modificationLiftIds`)

### rule-119

**Status:** proposed · **Authority:** none written; found in code

A logged set or a program row holds at most 20 modifications.

Code: `packages/types/src/domain.ts` (`MAX_SET_MODIFICATIONS`); `apps/api/src/programs/create-lift-record.dto.ts` (`LiftRecordSetDto`); `apps/api/src/custom-programs/create-custom-program.dto.ts` (`CustomProgramSpecRowDto`)

### rule-120

**Status:** accepted · **Authority:** [ADR-041][adr-041] (Amendment 1)

An amount on a logged set is refused with a 400 when its modification is not on the set, does not
take an amount, or the amount is not a finite number of 0 or more.

Code: `apps/api/src/lifts/lift-modification.util.ts` (`assertSetModifications`, `assertAmountsOnSet`)

### rule-121

**Status:** accepted · **Authority:** [ADR-041][adr-041] (Amendment 1); [Modification load amounts][p-load-amounts]

A modification's amount is never added into the set's weight.

Code: `packages/types/src/domain.ts` (`LiftRecord.modificationAmounts`)

### rule-122

**Status:** proposed · **Authority:** none written; found in code

Only a modification that takes an amount may have a default amount; a default on one that doesn't is
refused with a 400.

Code: `apps/api/src/lifts/lift-modification.controller.ts` (`create`, `update`)

### rule-123

**Status:** proposed · **Authority:** none written; found in code

A modification's default amount is from 0 to 10000.

Code: `apps/api/src/lifts/create-lift-modification.dto.ts` (`MAX_MODIFICATION_AMOUNT`)

### rule-124

**Status:** proposed · **Authority:** none written; found in code

A modification's name is at most 100 characters.

Code: `apps/api/src/lifts/create-lift-modification.dto.ts` (`MAX_MODIFICATION_NAME_LENGTH`)

### rule-125

**Status:** proposed · **Authority:** none written; found in code

A modification's description is at most 500 characters.

Code: `apps/api/src/lifts/create-lift-modification.dto.ts` (`MAX_MODIFICATION_DESCRIPTION_LENGTH`)

### rule-126

**Status:** accepted · **Authority:** [Modification load amounts][p-load-amounts] (decision 3)

An amount field starts at the amount on the latest logged set of that lift occurrence that had the
modification on with an amount, else the modification's default amount, else blank.

Code: `packages/view-models/src/workoutLogger/modifications.ts` (`startingAmount`)

### rule-127

**Status:** accepted · **Authority:** [Lift modifications][p-modifications]; [Modification load amounts][p-load-amounts] (decision 3)

A lift occurrence's modification toggles start from the toggles saved on this device, else the
modifications of its latest logged set, else the program row's start-on list.

Code: `packages/view-models/src/workoutLogger/modifications.ts` (`startingModifications`)

## Equipment and swaps

### rule-128

**Status:** accepted · **Authority:** [Available equipment][p-equipment]

A lifter can do a catalog lift when they own every item in at least one of its setups; an empty
setup needs nothing. A lifter with no saved list can do every lift. A name that isn't a catalog lift
(a custom lift or a complex) is always doable.

Code: `packages/core/src/catalog/equipment.ts` (`isLiftDoable`, `canDo`)

### rule-129

**Status:** accepted · **Authority:** [Available equipment][p-equipment]

Owning an adjustable bench counts as owning a flat bench, and owning a dual cable counts as owning a
single cable stack.

Code: `packages/types/src/equipment.ts` (`EQUIPMENT_IMPLIES`); `packages/core/src/catalog/equipment.ts` (`withImplied`)

### rule-130

**Status:** proposed · **Authority:** none written; found in code

A saved equipment list is read in checklist order, without items no longer on the checklist. A
stored value that isn't a list means no saved list; an empty list means owning nothing.

Code: `packages/types/src/equipment.ts` (`readStoredEquipment`)

### rule-131

**Status:** proposed · **Authority:** none written; found in code

What a lift needs is, for each of its setups that is fewest items short, the items missing from it;
it is empty when the lifter can do the lift or the lift isn't a catalog lift.

Code: `packages/core/src/catalog/equipment.ts` (`missingEquipment`)

### rule-132

**Status:** accepted · **Authority:** [Available equipment][p-equipment]

The suggested swaps for a catalog lift are the other catalog lifts that the lifter can do and that
share at least one primary muscle with it, ordered by how many movement-pattern tags they share with
it, most first. A name that isn't a catalog lift gets no suggestions.

Code: `packages/core/src/catalog/equipment.ts` (`suggestSwaps`)

### rule-133

**Status:** proposed · **Authority:** none written; found in code

Suggested swaps that share as many pattern tags are ordered by primary-muscle overlap (shared
primaries over the union of both lists), highest first, then lifts of the same role (compound or
accessory) first, then catalog order.

Code: `packages/core/src/catalog/equipment.ts` (`suggestSwaps`)

### rule-134

**Status:** accepted · **Authority:** [ADR-059][adr-059] (decision 2)

A lift's standing swap is the first lift in its `substitutions` list that the lifter can do, and it
applies only while the lifter has a saved list and can't do the lift. A substitution counts only if
it is a custom lift or a catalog lift the lifter can do, and is not the lift itself under another
spelling. A custom lift, even one named like a catalog lift, is never swapped.

Code: `packages/core/src/services/workout/standingSwaps.ts` (`undoableLiftLookup`, `standingSwapResolver`)

### rule-135

**Status:** accepted · **Authority:** [ADR-059][adr-059] (decisions 1 and 3)

Standing swaps are worked out on each read of a workout with nothing logged, and come after the
workout's stored lift changes. The workout's first logged set, or a change to its lifts, stores them
as ordinary swaps, and from then on the workout keeps them whatever the equipment says.

Code: `packages/core/src/services/workout/standingSwaps.ts` (`standingSwapOverrides`); `apps/api/src/programs/standing-swaps.util.ts` (`loadStandingSwaps`, `plannedOverrides`)

### rule-136

**Status:** accepted · **Authority:** [ADR-059][adr-059] (decision 4)

A lift the lifter added to a workout, or a slot they swapped in that workout (even back to its own
lift), gets no standing swap.

Code: `packages/core/src/services/workout/standingSwaps.ts` (`takesStandingSwap`)

### rule-137

**Status:** accepted · **Authority:** [ADR-059][adr-059] (Consequences)

A save of a lift's `substitutions` that names the list it replaces is refused when the stored list
differs from that list. Naming the replaced list without sending `substitutions` is a 400.

Code: `apps/api/src/lifts/lift-metadata.controller.ts` (`expectedSubstitutions`, `assertSubstitutionsUnchanged`)

## Weekly sets per muscle group

### rule-138

**Status:** accepted · **Authority:** [ADR-036][adr-036] (decision 3); [Weekly sets per muscle group][p-weekly-sets]

A working set counts 1 toward each of its lift's primary muscles and 0.5 toward each secondary
muscle. A muscle listed as both counts as primary only, so 3 sets of a lift with primary Chest and
secondary Chest and Triceps count 3 for Chest and 1.5 for Triceps.

Code: `packages/core/src/services/volume/weeklySetCounts.ts` (`SECONDARY_SET_CREDIT`, `muscleCredits`); `packages/core/src/catalog/muscles.ts` (`buildMuscleTargetResolver`)

### rule-139

**Status:** accepted · **Authority:** [ADR-036][adr-036] (decision 1)

Muscles come from a fixed vocabulary of 17 groups: Chest, Front Delts, Side Delts, Rear Delts,
Triceps, Biceps, Forearms, Lats, Upper Back, Traps, Lower Back, Core, Quads, Hamstrings, Glutes,
Adductors, Calves. Every catalog lift has at least one primary muscle, uses only vocabulary groups,
and lists no group as both primary and secondary.

Code: `packages/types/src/domain.ts` (`MUSCLE_GROUPS`); `packages/core/src/catalog/lifts.ts` (`LIFT_CATALOG`)

### rule-140

**Status:** accepted · **Authority:** [ADR-036][adr-036] (decision 2; Amendment 2)

A lift's muscles are the lifter's override on that exact name when either override list is
non-empty, which replaces both lists; else the built-in defaults for that name; else none, and the
lift is listed as not counted. An override on one name doesn't apply to another name of the lift
(`Squat` leaves `Back Squat` on its defaults), except that a catalog id and its display name share
overrides (`bench-press` and `Bench Press`), with an exact-name override winning.

Code: `packages/core/src/catalog/muscles.ts` (`buildMuscleTargetResolver`); `packages/core/src/catalog/liftIdentity.ts` (`lookupByStoredId`)

### rule-141

**Status:** accepted · **Authority:** [ADR-036][adr-036] (its Verification section)

A muscle label that matches a vocabulary group ignoring case and surrounding spaces counts as that
group (`' upper back '` counts as Upper Back). Other text counts under its own trimmed label, and
blank labels and repeats, ignoring case, are dropped.

Code: `packages/core/src/catalog/muscles.ts` (`canonicalMuscleGroup`, `canonicalList`); `packages/core/src/services/volume/weeklySetCounts.ts` (`weeklySetCounts`)

### rule-142

**Status:** accepted · **Authority:** [ADR-036][adr-036] (Consequences: legacy encoded rows)

An override row whose name contains `%` and no whitespace, and decodes as percent-encoding to a
different name, also applies to the decoded name, but only when no row is stored under that name.
`Bench%20Press` applies to `Bench Press`; `Squat %40 RPE` is never re-keyed.

Code: `packages/core/src/catalog/muscles.ts` (`legacyEncodedLiftName`, `buildMuscleTargetResolver`)

### rule-143

**Status:** accepted · **Authority:** [ADR-036][adr-036] (decision 4; Amendment 1); [Weekly sets per muscle group][p-weekly-sets]

The pattern rows are, in order: Horizontal Push, Vertical Push, Horizontal Pull, Vertical Pull,
Squat, Hinge, Carry, Isolation / other. A lift earns a direction row only when it has exactly one of
push and pull and exactly one of vertical and horizontal; squat, hinge and carry tags each add their
row; a lift with no row counts as Isolation / other. Each set counts once toward every row its lift
earns, and a lift with no known tags is not counted.

Code: `packages/core/src/catalog/patterns.ts` (`MOVEMENT_PATTERN_ROWS`, `movementPatternRowsFor`, `movementPatternsFor`); `packages/core/src/services/volume/weeklySetCounts.ts` (`weeklySetsByPattern`)

### rule-144

**Status:** accepted · **Authority:** [ADR-036][adr-036] (decision 4; Amendment 1)

Movement direction is measured relative to the torso: Dip is a vertical push, Upright Row a vertical
pull, and incline pressing a horizontal push. Raises and flies (Lateral Raise, Calf Raise, Cable
Fly) carry no pattern tag; curls keep a lone pull and triceps extensions a lone push.

Code: `packages/core/src/catalog/lifts.ts` (`LIFT_CATALOG`)

### rule-145

**Status:** accepted · **Authority:** [Barbell complexes][p-complexes]

A planned complex counts as its set count for each lift in it, since a round is one set of every
lift in it. A complex whose lifts aren't known is listed as not counted.

Code: `packages/core/src/services/volume/weeklySetCounts.ts` (`expandComplexSlots`)

### rule-146

**Status:** accepted · **Authority:** [Weekly sets per muscle group][p-weekly-sets]

Planned sets are the week's program rows' working sets, leaving out skipped workouts, after the
workout's lift changes: a removed lift is neither planned nor done (except sets logged in a
complex), a replacement is planned with its slot's sets and its sets logged under the slot's earlier
name count as done for it, and an added lift plans no sets but counts once logged. Warm-ups never
count.

Code: `packages/core/src/services/volume/workoutVolume.ts` (`workoutVolumeSlots`); `apps/web/app/(authed)/macrocycle/[macrocycleNum]/page.tsx` (inline in `MacrocycleDashboardPage`)

### rule-147

**Status:** accepted · **Authority:** [ADR-036][adr-036] (Consequences); [Weekly sets per muscle group][p-weekly-sets]

Done sets count every logged set row, because a set's kind (warm-up or working) is not stored.

Code: `packages/core/src/services/volume/workoutVolume.ts` (`workoutVolumeSlots`, `done`)

### rule-148

**Status:** accepted · **Authority:** [ADR-036][adr-036] (its Verification section)

A slot whose set count is not a positive finite number adds nothing, but its week still appears.
Weeks with identical counts share one column, whether or not they are consecutive, and a week that
counts nothing stays its own column.

Code: `packages/core/src/services/volume/weeklySetCounts.ts` (`weeklySetCounts`, `collapseIdenticalWeeks`)

### rule-149

**Status:** proposed · **Authority:** none written; found in code

Muscle rows are ordered by total sets, most first, then vocabulary order, then code-unit order of
the label (never locale order). Not-counted lifts are ordered by total sets, most first, then
code-unit order.

Code: `packages/core/src/services/volume/weeklySetCounts.ts` (`compareMuscleRows`, `toVolumeTable`)

## Focus work

### rule-150

**Status:** accepted · **Authority:** [Focus work accessory blocks][p-focus]; [Physique explorer][p-physique]

The focus areas and their muscle groups are: Shoulders (Front, Side and Rear Delts) and Back (Lats,
Upper Back, Traps, Lower Back), and Biceps, Triceps, Chest, Calves, Glutes, Core, Quads, Hamstrings
and Forearms, each of which is the one group of the same name.

Code: `packages/types/src/focus.ts` (`FOCUS_AREAS`, `FOCUS_AREA_MUSCLES`)

### rule-151

**Status:** accepted · **Authority:** [Focus work accessory blocks][p-focus]

A lift trains a focus area when one of its primary muscles, after the lifter's overrides, is in the
area's groups. Secondary muscles don't count.

Code: `packages/core/src/focus/select.ts` (`trainsArea`)

### rule-152

**Status:** accepted · **Authority:** [Focus work accessory blocks][p-focus]

A calendar-aligned focus block runs from the first to the last day of the month, or the calendar
quarter, that contains its start date. A block started 2026-11-14 runs 2026-11-01 to 2026-11-30
monthly, or 2026-10-01 to 2026-12-31 quarterly.

Code: `packages/core/src/focus/dates.ts` (`blockRange`)

### rule-153

**Status:** proposed · **Authority:** none written; found in code

A custom-aligned block runs from its start to the day before the same date one month (or three
months) later, or to the last day of that later month when it is shorter: a monthly block from
2026-01-31 ends 2026-02-28. A macrocycle block runs from its start to its end date.

Code: `packages/core/src/focus/dates.ts` (`blockRange`)

### rule-154

**Status:** accepted · **Authority:** [Focus work accessory blocks][p-focus]; [ADR-039][adr-039] (decision 2)

A focus block is queued before its first day, active from its first through its last day, and ended
after its last day. Status is worked out from the dates on each read and never stored.

Code: `packages/core/src/focus/dates.ts` (`blockStatus`)

### rule-155

**Status:** accepted · **Authority:** [Focus work accessory blocks][p-focus]

A pool lift whose `include` is `off` or `swap` is never chosen or suggested by the block's selection
mode; the lifter can still pick one by hand under selection `pick`.

Code: `packages/core/src/focus/select.ts` (`selectForDay`)

### rule-156

**Status:** accepted · **Authority:** [Focus work accessory blocks][p-focus]

A pool lift whose `include` is `rule` sits the day out when its rule lift is planned that day,
unless its stand-in names a usable pool lift, which is done in its place.

Code: `packages/core/src/focus/select.ts` (`selectForDay`, `ruleExcludes`)

### rule-157

**Status:** accepted · **Authority:** [Focus work accessory blocks][p-focus]

Selection `rules` takes every eligible pool lift.

Code: `packages/core/src/focus/select.ts` (`selectForDay`)

### rule-158

**Status:** accepted · **Authority:** [Focus work accessory blocks][p-focus]

Selection `fixed` takes the first eligible pool lift.

Code: `packages/core/src/focus/select.ts` (`selectForDay`)

### rule-159

**Status:** accepted · **Authority:** [Focus work accessory blocks][p-focus]

Selections `fixed`, `rotate` and `pick` take every eligible pool lift whose `include` is `always`,
on top of their own choice.

Code: `packages/core/src/focus/select.ts` (`selectForDay`)

### rule-160

**Status:** accepted · **Authority:** [ADR-039][adr-039] (decision 5; Amendment 12)

Selection `rotate` takes one lift per workout, stepping through the pool's lifts whose `include` is
`auto` or `rule` by the workout's number minus 1, and taking the next lift whose turn it is that
isn't sitting the day out. When the pool has a rule lift, the order moves on by one each time the
week's workouts and the pool line up, so a lift's turn doesn't keep falling on a day that plans it.

Code: `packages/core/src/focus/select.ts` (`rotationStart`, `selectForDay`); `apps/api/src/focus/focus.controller.ts` (`FocusWorkoutController.plan`)

### rule-161

**Status:** accepted · **Authority:** [Focus work accessory blocks][p-focus]

When a planned lift trains an area block's area, the block's overlap choice applies: `skip` drops
the block's focus lifts for the day; `reduce` takes one set off each focus lift with more than 1
set; `swap` replaces each focus lift with its swap target; `anyway` changes nothing.

Code: `packages/core/src/focus/select.ts` (inline in `selectForDay`)

### rule-162

**Status:** proposed · **Authority:** none written; found in code

An overlap `swap` keeps the original lift when its swap target's `include` is `off` or the target
sits the day out by its own rule ([rule-156](#rule-156)), and keeps only the first of two lifts
swapped to the same target.

Code: `packages/core/src/focus/select.ts` (inline in `selectForDay`)

### rule-163

**Status:** accepted · **Authority:** [ADR-039][adr-039] (Amendment 12)

In a strength-quality block, overlap is judged lift by lift: a focus lift overlaps the planned lifts
that share a primary muscle with it, and the block's overlap choice changes only those lifts.

Code: `packages/core/src/focus/select.ts` (`sharingMuscles`, `selectForDay`)

### rule-164

**Status:** accepted · **Authority:** [ADR-039][adr-039] (Amendment 8)

For focus work, a workout is in a deload week when one of its program rows is a deload week.

Code: `apps/api/src/focus/focus.util.ts` (`deloadWeekLookup`)

### rule-165

**Status:** accepted · **Authority:** [ADR-039][adr-039] (Amendment 8)

In a deload week, a block whose deload choice is `reduce` plans each lift at half its sets rounded
up, never below 1 (5 → 3, 4 → 2, 3 → 2, 2 → 1, 1 → 1), after any overlap `reduce`.

Code: `packages/core/src/focus/deload.ts` (`deloadSets`, `applyDeload`)

### rule-166

**Status:** accepted · **Authority:** [ADR-039][adr-039] (Amendment 8)

In a deload week, a block whose deload choice is `skip` plans no lifts and offers none to pick.

Code: `packages/core/src/focus/deload.ts` (`applyDeload`)

### rule-167

**Status:** accepted · **Authority:** [Focus work accessory blocks][p-focus]

A focus lift's time is sets × (prep + set) + (sets − 1) × rest seconds on its block's timer, plus
one rest to move to the next lift. 3 sets on a 10/45/60 timer take 3 × 55 + 2 × 60 + 60 = 345
seconds.

Code: `packages/core/src/focus/plan.ts` (`focusDurationSec`, `focusLiftCostSec`)

### rule-168

**Status:** accepted · **Authority:** [Focus work accessory blocks][p-focus]

A day's focus work is over the guide when its total sets exceed the guide's sets or its total
minutes exceed the guide's minutes. The trim suggested is the last lift of the lowest-priority
active block that still has a lift, with the totals that would remain.

Code: `packages/core/src/focus/plan.ts` (`planFocusDay`)

### rule-169

**Status:** accepted · **Authority:** [ADR-039][adr-039] (decision 1); [Focus work prototype][m-focus]

The daily focus guide is 9 sets and 20 minutes until the lifter sets one.

Code: `packages/types/src/focus.ts` (`DEFAULT_FOCUS_BUDGET`)

### rule-170

**Status:** accepted · **Authority:** [ADR-039][adr-039] (decision 1); [Focus work prototype][m-focus]

A new block's timer is 10 seconds prep, 45 seconds per set and 60 seconds rest.

Code: `packages/types/src/focus.ts` (`DEFAULT_FOCUS_TIMER`)

### rule-171

**Status:** accepted · **Authority:** [ADR-039][adr-039] (Amendment 11); owner decision, [#2336][i-2336] (2026-12-15)

A new area block's pool is up to 3 catalog accessory lifts that the lifter can do, don't progress by
hand, and have a primary muscle in the area. They are ordered by fewest primary muscles outside the
area, then those listing an area muscle first, then catalog order. Hamstrings starts with Leg Curl,
Good Morning and Single-Leg Romanian Deadlift.

Code: `packages/core/src/focus/pool.ts` (`areaPool`, `DEFAULT_FOCUS_POOL_SIZE`)

### rule-172

**Status:** accepted · **Authority:** [ADR-039][adr-039] (Amendment 12)

A new strength-quality block's pool is up to 3 catalog lifts tagged with the quality that the lifter
can do: those whose main quality it is first, then catalog order, taking one lift per movement
pattern while there are enough. Each starts with a rule to sit out a workout that plans it.

Code: `packages/core/src/focus/pool.ts` (`qualityPool`)

### rule-173

**Status:** accepted · **Authority:** [Focus work prototype][m-focus]; [ADR-039][adr-039] (Amendment 12)

A new pool lift starts at 3 sets of 10–12 reps, weight 25, training max 40, 65 percent and RPE 8.

Code: `packages/core/src/focus/pool.ts` (`defaultPoolEntry`)

### rule-174

**Status:** accepted · **Authority:** [ADR-039][adr-039] (Amendment 12)

A new pool lift in a quality block starts at 3–5 reps for Maximal strength and Power, 5–8 for
Eccentric strength, 15–20 for Strength endurance, and 1 rep for a hand-progressed lift in an
Isometric strength or Grip block.

Code: `packages/core/src/focus/pool.ts` (`focusPoolEntryFor`, `QUALITY_REPS`, `HELD_QUALITIES`)

### rule-175

**Status:** accepted · **Authority:** [ADR-039][adr-039] (Amendment 12)

A new pool lift that is a hand-progressed catalog lift, Push-up or Inverted Row starts at weight 0.

Code: `packages/core/src/focus/pool.ts` (`focusPoolEntryFor`, `UNLOADED_LIFTS`)

### rule-176

**Status:** accepted · **Authority:** [ADR-039][adr-039] (Amendment 12)

An area block chooses its lifts by selection `rules` and progresses by double progression. A quality
block rotates and progresses by hand when any of its pool lifts is a hand-progressed catalog lift,
else by double progression. Moving a block between two areas keeps its choices; moving to or from a
quality takes the new target's.

Code: `packages/core/src/focus/pool.ts` (`focusModeFor`, `keepsFocusMode`)

### rule-177

**Status:** accepted · **Authority:** [Focus work accessory blocks][p-focus]; [ADR-039][adr-039] (Amendment 20)

A block set to prompt asks what comes next when it is active, has 10 days or fewer left, hasn't been
let end, and nothing is queued in its series. A macrocycle block never asks.

Code: `packages/view-models/src/focusSetup.ts` (`RENEW_WINDOW_DAYS`, `renewalPrompts`)

### rule-178

**Status:** accepted · **Authority:** [Focus work accessory blocks][p-focus]; [ADR-039][adr-039] (decision 4)

A block set to roll over gets one successor once it has started, provided nothing in its series runs
on or after the day after its last day.

Code: `packages/core/src/focus/rollovers.ts` (`expandRollovers`)

### rule-179

**Status:** accepted · **Authority:** [Focus work accessory blocks][p-focus]; [ADR-039][adr-039] (decision 4)

A rollover successor starts the day after its block's last day and targets the chosen next area.

Code: `packages/core/src/focus/rollovers.ts` (`expandRollovers`); `packages/core/src/focus/dates.ts` (`nextStart`)

### rule-180

**Status:** accepted · **Authority:** [Focus work accessory blocks][p-focus]; [ADR-039][adr-039] (decision 4)

A rollover successor keeps its block's settings and prompts when it ends.

Code: `packages/core/src/focus/rollovers.ts` (`expandRollovers`)

### rule-181

**Status:** accepted · **Authority:** [ADR-039][adr-039] (Amendment 18)

A rollover successor on its block's own target copies the block's pool; one on a new target takes
the new target's default pool.

Code: `packages/core/src/focus/rollovers.ts` (`expandRollovers`)

### rule-182

**Status:** accepted · **Authority:** [ADR-039][adr-039] (Amendment 20)

A macrocycle block set to roll over gets its successor only once it has ended.

Code: `packages/core/src/focus/rollovers.ts` (`expandRollovers`)

### rule-183

**Status:** accepted · **Authority:** [ADR-039][adr-039] (Amendment 20)

A macrocycle block's rollover successor runs one custom-aligned month.

Code: `packages/core/src/focus/rollovers.ts` (`expandRollovers`)

### rule-184

**Status:** accepted · **Authority:** [Focus work accessory blocks][p-focus]; [ADR-039][adr-039] (decision 4)

Rollover successors are stored at most once per series and start date.

Code: `packages/core/src/focus/rollovers.ts` (`expandRollovers`)

## Strength goals

### rule-185

**Status:** accepted · **Authority:** [Strength goal tracking][p-goals]

A body-weight goal's progress is the training max, converted to the body weight's unit, over body
weight times the goal's ratio: a 200 lb max at 100 lb body weight and a 1.6 ratio is 1.25. With a
ratio or body weight of 0 or less, no progress is shown.

Code: `packages/core/src/services/strengthGoals.ts` (`evaluateStrengthTier`); `apps/web/app/(authed)/settings/strength-goals/StrengthGoalsForm.tsx` (`computeProgress`)

### rule-186

**Status:** accepted · **Authority:** [Strength goal tracking][p-goals]

A weight goal's progress is the training max, converted to the goal's unit, over the goal weight.
With a goal weight of 0 or less, no progress is shown. Note: this is the goal model as shipped, as
[requirement-80][req-80] records.

Code: `apps/web/app/(authed)/settings/strength-goals/StrengthGoalsForm.tsx` (`computeProgress`)

### rule-187

**Status:** proposed · **Authority:** none written; found in code

A goal is of type `absolute` or `relative`, in `lbs` or `kg`; any other type or unit is refused with
a 400. A lift has at most one goal per program, and saving one replaces it.

Code: `apps/api/src/programs/upsert-strength-goal.dto.ts` (`UpsertStrengthGoalDto`); `apps/api/src/programs/strength-goals.controller.ts` (`upsertGoal`)

## Diet and training phases

### rule-188

**Status:** accepted · **Authority:** owner decision, [PR #1909][pr-1909] (2026-12-09); [Diet and training phases][p-phases]

A diet phase is one of cut, bulk, recomp and maintenance; a training phase is one of hypertrophy,
strength, power, peaking and maintenance. A phase that isn't one of its setting's is refused with a
400.

Code: `packages/types/src/phases.ts` (`DIET_PHASES`, `TRAINING_PHASES`); `packages/core/src/services/phaseStretches.ts` (`settingPhase`); `apps/api/src/phases/phase-stretch.controller.ts` (`checkedPhase`)

### rule-189

**Status:** accepted · **Authority:** owner decision, [PR #1909][pr-1909] (2026-12-09)

A stretch holds every date from its start to its end, both included; an open stretch holds every
date from its start on. An end before the start is refused with a 400.

Code: `packages/core/src/services/phaseStretches.ts` (`stretchHolds`, `planStretch`)

### rule-190

**Status:** accepted · **Authority:** owner decision, [PR #1909][pr-1909] (2026-12-09)

Two stretches of one setting never share a date; a write that would is refused with a 409 naming the
stretch it overlaps. Stretches of different settings may overlap, and gaps are allowed.

Code: `packages/core/src/services/phaseStretches.ts` (`planStretch`, `overlaps`); `apps/api/src/phases/phase-stretch.controller.ts` (`planned`)

### rule-191

**Status:** accepted · **Authority:** owner decision, [PR #1909][pr-1909] (2026-12-09)

A new stretch that starts after an open stretch's start ends the open stretch on the day before the
new one starts: an open cut from 2026-01-05 and a new bulk from 2026-04-01 leave the cut ending
2026-03-31. A change to an existing stretch ends nothing; it is refused if it would overlap.

Code: `packages/core/src/services/phaseStretches.ts` (`planStretch`, `dayBefore`)

### rule-192

**Status:** accepted · **Authority:** [ADR-039][adr-039] (Amendment 13); [Strength quality focus][p-qualities]

A strength or peaking phase suggests a Maximal strength focus block, and a power phase a Power
block. Hypertrophy, maintenance and every diet phase suggest none.

Code: `packages/view-models/src/phaseFocus.ts` (`QUALITY_OF_PHASE`, `phaseQuality`)

### rule-193

**Status:** accepted · **Authority:** [ADR-039][adr-039] (Amendment 13); [Strength quality focus][p-qualities]

A phase's suggested block is custom-aligned and starts on the phase's start date. It runs a quarter
when the phase has no end date or has at least 70 days from the block's start to its end, both
included, and a month otherwise. When such a block would already have ended by today, it starts
today, sized by the days left.

Code: `packages/view-models/src/phaseFocus.ts` (`QUARTER_FROM_DAYS`, `blockFrom`, `phaseFocusBlock`)

### rule-194

**Status:** accepted · **Authority:** [ADR-039][adr-039] (Amendment 13)

A phase offers no block once it has ended, once its suggestion was dismissed, or while a focus block
for its quality runs on any day of the phase or on any day the offered block would run.

Code: `packages/view-models/src/phaseFocus.ts` (`phaseFocusBlock`, `fitsPhase`)

### rule-195

**Status:** accepted · **Authority:** [ADR-039][adr-039] (Amendment 13); [Strength quality focus][p-qualities]

A phase's block is suggested when the phase covers today or starts within the lifter's look-ahead:
14 days unless they set another whole number from 0 to 60. Suggestions are listed soonest phase
first.

Code: `packages/types/src/api.ts` (`DEFAULT_PHASE_SUGGESTION_DAYS`, `PHASE_SUGGESTION_DAYS_LIMITS`); `packages/view-models/src/phaseFocus.ts` (`phaseFocusSuggestions`); `apps/api/src/user-settings/update-settings.dto.ts` (`UpdateSettingsDto.phaseSuggestionDays`)

### rule-196

**Status:** accepted · **Authority:** [ADR-039][adr-039] (Amendment 13)

Changing a stretch to another phase clears its dismissed suggestion unless the same request sets it.
A change that names the phase it expects (`ifPhase`) is refused with a 409 when the stretch holds
another phase by then.

Code: `apps/api/src/phases/phase-stretch.controller.ts` (`update`)

## Schedule and macrocycles

### rule-197

**Status:** accepted · **Authority:** [ADR-037][adr-037]

Workout N of a macrocycle is the program's N-th `(week, offset)` day: the spec tiled to the
program's length, its distinct `(week, offset)` keys sorted by week, then offset. A workout number
past the last key is not a workout of the program. A schedule never changes this numbering.

Code: `packages/core/src/presets/programLengths.ts` (`programWorkoutKeys`)

### rule-198

**Status:** accepted · **Authority:** [ADR-037][adr-037]

Without a schedule, a workout in program week W at in-week offset O is dated `macrocycle start + (W
− 1) × 7 + O` days, in UTC calendar days. A scheduled program day with no scheduled row falls back
to this date.

Code: `packages/core/src/presets/programLengths.ts` (`noScheduleWorkoutDateUTC`)

### rule-199

**Status:** accepted · **Authority:** [ADR-037][adr-037] (decisions 1 and 3); [Scheduling design][d-scheduling]

Starting a macrocycle with a schedule dates its N program days through calendar weeks, Monday to
Sunday (UTC), from the start date's week. Which of that first week's schedule days before the start
date count is set by [rule-200](#rule-200). Each week contributes its schedule days in weekday
order (Monday = 0 to Sunday = 6), whatever order they were saved in; a rotating schedule uses
pattern `weekIndex mod patternCount`. Workout N takes the N-th date.

Code: `packages/core/src/services/workout/distributeWorkouts.ts` (`distributeWorkouts`); `apps/api/src/programs/macrocycle-generation.service.ts` (`datesForProgramDays`)

### rule-200

**Status:** proposed · **Authority:** none written; found in code

When a macrocycle with a schedule is started, schedule days of the first calendar week that fall
before the start date are still used as program days. Note: whether they should be is an owner
question, [#2748][i-2748].

Code: `packages/core/src/services/workout/distributeWorkouts.ts` (`distributeWorkouts`); `apps/api/src/programs/macrocycle-generation.service.ts` (`datesForProgramDays`)

### rule-201

**Status:** accepted · **Authority:** [ADR-037][adr-037] (decision 1)

Generating a macrocycle with a schedule writes exactly one scheduled row per program day, whose week
is that day's program week. If the schedule yields a different number of dates than program days,
the macrocycle is written with no scheduled rows and an error is logged. Generating always replaces
the macrocycle number's existing rows; with no schedule it leaves none.

Code: `apps/api/src/programs/macrocycle-generation.service.ts` (`saveScheduledDates`, `datesForProgramDays`)

### rule-202

**Status:** accepted · **Authority:** [ADR-037][adr-037] (amendment of 2026-11-15)

Re-dating the current macrocycle keeps the rows of logged and skipped workouts, and the override of
each rescheduled workout. Every other program day is dated anew: the lowest-numbered one takes the
schedule's first day on or after the later of the lifter's local date and the macrocycle start, and
the rest follow in workout order. A rotating schedule's weeks count from the macrocycle's start
week.

Code: `apps/api/src/programs/macrocycle-generation.service.ts` (`redatedScheduledWorkouts`)

### rule-203

**Status:** accepted · **Authority:** [ADR-037][adr-037] (amendment of 2026-11-15)

Re-dating with no schedule deletes the scheduled rows of every workout that is neither logged nor
skipped, rescheduled ones included. A scheduled row past the program's last day is removed unless
its workout is logged or skipped.

Code: `apps/api/src/programs/macrocycle-generation.service.ts` (`redatedScheduledWorkouts`)

### rule-204

**Status:** accepted · **Authority:** [ADR-037][adr-037] (decision 5; amendment of 2026-12-15)

A workout's date is, in order: the day its sets were first logged, else its date override, else its
scheduled date, else its spec-relative date.

Code: `packages/view-models/src/workoutPlan.ts` (`workoutDateResolver`)

### rule-205

**Status:** accepted · **Authority:** [ADR-037][adr-037] (decision 5)

A macrocycle's estimated completion date is the latest date, by the workout-date rule
([rule-204](#rule-204)), among its program days, or its start date when it has none.

Code: `apps/web/lib/programPlan.ts` (`estimateCompletionDate`)

### rule-206

**Status:** accepted · **Authority:** [ADR-037][adr-037] (the [#1028][i-1028] note); [Initial training max discovery][p-discovery]

The current week type is the type of the block week that the program week of the latest workout
dated on or before today maps to. Here a workout is dated by override, else scheduled date, else
spec-relative date; logged dates don't count. Before the first workout it is the first workout's
week. A week with no type, or a program with no days, is `training`.

Code: `packages/core/src/presets/programLengths.ts` (`weekTypeForDate`)

### rule-207

**Status:** accepted · **Authority:** [Cycle dashboard screen][p-dashboard]; [#269][i-269] (Phase 4.5)

A workout's status is `completed` when it has a logged set, else `skipped` when it is marked
skipped, else `missed` when its date (by the workout-date rule, [rule-204](#rule-204)) is before
today, else `upcoming`.

Code: `apps/web/app/(authed)/macrocycle/[macrocycleNum]/page.tsx` (inline in `MacrocycleDashboardPage`)

### rule-208

**Status:** proposed · **Authority:** none written; found in code

A fixed schedule has 1 to 7 distinct day indices from 0 to 6. A rotating schedule has 1 to 8 weekly
patterns, each with 1 to 7 distinct day indices from 0 to 6. Any other schedule is refused.

Code: `packages/types/src/api.ts` (`isValidSchedule`, `SCHEDULE_LIMITS`)

### rule-209

**Status:** accepted · **Authority:** [ADR-042][adr-042] (decision 2)

A new macrocycle first takes number `max(highest stored number for the program, the current
dashboard's number) + 1`, on every path that creates one. Two writers racing for one number: the
second gets 409 `macrocycle-number-taken` and writes nothing.

Code: `apps/api/src/programs/macrocycle-history.util.ts` (`nextMacrocycleNumber`)

### rule-210

**Status:** accepted · **Authority:** [ADR-042][adr-042] (#1199 amendment, decision 1; #1200 amendment, decision 4)

After any change that adds or removes a macrocycle, a program's macrocycles are numbered 1 to N in
start-date order; macrocycles with the same start date keep the order of their previous numbers. The
new numbers replace the old in every table that holds one.

Code: `apps/api/src/programs/macrocycle-renumbering.ts` (`renumberingChanges`, `renumberProgram`)

### rule-211

**Status:** accepted · **Authority:** [ADR-042][adr-042] (decision 3)

When the next macrocycle starts, the previous one closes: its end date is its last set's date, or
its start date with no sets. Its status is `completed` when every workout from 1 to the program's
workout count has a logged set (higher workout numbers don't count), else `abandoned`; with a
program of unknown length, `unknown`. A status the lifter chose is kept.

Code: `apps/api/src/programs/macrocycle-history.util.ts` (`closingStatus`, `closingEnd`)

### rule-212

**Status:** accepted · **Authority:** [ADR-042][adr-042] (decision 3)

On read, a stored `in-progress` macrocycle that isn't current and whose status the lifter didn't
choose reads as `abandoned` when its last session (its start date if none) is more than 14 days
before today. Exactly 14 days still reads `in-progress`.

Code: `apps/api/src/programs/macrocycle-history.util.ts` (`statusAsRead`, `STALE_AFTER_DAYS`)

### rule-213

**Status:** accepted · **Authority:** [ADR-042][adr-042] (decision 3)

On read, a macrocycle's start date moves earlier to its first set and its end date (when it has one)
later to its last set; stored dates are not changed.

Code: `apps/api/src/programs/macrocycle-history.util.ts` (`datesAsRead`)

### rule-214

**Status:** accepted · **Authority:** [ADR-042][adr-042] (decision 4)

A write to a macrocycle whose origin is `imported` gets 409 `macrocycle-read-only` and writes
nothing. `live` and `legacy` macrocycles are writable.

Code: `apps/api/src/programs/macrocycle-history.util.ts` (`assertMacrocycleWritable`)

### rule-215

**Status:** accepted · **Authority:** [ADR-042][adr-042] (#1198 amendment, decision 3; #1200 amendment, decision 3)

A page write's `X-Macrocycle-Id` must name the macrocycle the request's number names. A different
number gets 409 `macrocycle-moved` with the current number; an id the program doesn't have gets 404
`macrocycle-not-found`; no id gets 400 `macrocycle-id-required`. In each case nothing is written.

Code: `apps/api/src/programs/macrocycle-history.util.ts` (`checkMacrocycleId`)

### rule-216

**Status:** accepted · **Authority:** [Import macrocycle assignment][p-macro-import] (decision 23)

Non-cycle sets belong to the reserved program `non-cycle`, in one macrocycle numbered 1 that is
never renumbered.

Code: `apps/api/src/programs/non-cycle.util.ts` (`NON_CYCLE_MACROCYCLE_NUM`)

### rule-217

**Status:** proposed · **Authority:** none written; found in code

A non-cycle set's date may be at most one day after the server's UTC date; a later date gets 400.
Note: decision 23 of [Import macrocycle assignment][p-macro-import] says only "not in the future".

Code: `apps/api/src/programs/non-cycle.util.ts` (`latestNonCycleDay`, `nonCycleDate`)

### rule-321

**Status:** accepted · **Authority:** owner decision, [#2885][i-2885] (2026-12-23)

A working set waits while any working set of the same lift in the workout with a lower set number
is neither logged nor skipped for the day; the row names the lowest such set. On a superset or
circuit card each lift counts only its own sets. Warm-ups don't count, and the API accepts sets in
any order.

Code: `apps/web/app/(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/setOrder.ts` (`firstOpenSetBefore`)

### rule-319

**Status:** accepted · **Authority:** owner request, [#2790][i-2790] (2026-12-22)

A logged workout can be moved whole into a workout of the program's current macrocycle that has no
sets logged. The workout is a non-cycle workout or a workout of another of the user's macrocycles,
in any program. Its sets keep every field but their program, macrocycle and workout number, and
the workout is gone from where it was; that macrocycle keeps its dates, status and the training
maxes its end set. The move gets 409 `workout-has-sets` when the target has sets, 400 when the
target isn't one of the macrocycle's workouts or the workout is already in this macrocycle, 400
`workout-before-macrocycle` when the workout is dated before the macrocycle's start, 409
`macrocycle-not-current` when the macrocycle isn't the current one, 409 `macrocycle-read-only` when
the workout's macrocycle is imported, and 404 when the workout or its macrocycle isn't the user's.
In each refused case nothing is written. Every place the app offers or confirms a move names the
macrocycle the workout belongs to now, or says it belongs to none.

Code: `apps/api/src/programs/attach-workout.controller.ts` (`AttachWorkoutController`),
`apps/web/app/(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/detail/loggedWorkouts.ts`
(`belongsTo`)

### rule-317

**Status:** accepted · **Authority:** owner request, [#2790][i-2790] (2026-12-22)

Moving a logged workout into a skipped workout clears that workout's skip.

Code: `apps/api/src/programs/attach-workout.controller.ts` (`AttachWorkoutController`)

### rule-318

**Status:** accepted · **Authority:** owner decision 2 on [#2790][i-2790] (2026-12-22)

After a logged workout moves into a workout of the current macrocycle, the app opens that workout
and asks, per lift, Finish workout's training-max reset question for the moved sets, with the same
rows and answers: either answer holds the lift's sets, and Not now leaves them for the
end-of-macrocycle pass. A lift whose planned sets are already held is not asked about. A moved set
that stores the weight it was offered at is read against that weight; one that stores none is read
against this workout's plan. Unlike Finish workout, answering leaves the lifter on the workout and
asks nothing else. The question comes once per move: coming back to the workout doesn't ask it
again, and finishing the workout later doesn't ask again about a lift already answered.

Code: `apps/web/app/(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/WorkoutLogger.tsx`
(`askMaxesOnOpen`), `apps/web/app/(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/useFinishWorkout.ts`
(`askResets`), `apps/web/lib/movedWorkoutFlag.ts`

### rule-323

**Status:** accepted · **Authority:** owner decision 3 on [#2790][i-2790] (2026-12-22), [#2807][i-2807]

A next macrocycle may start on a past date that is on or before days the ending macrocycle's
workouts were logged on. Starting is allowed, with a warning: while the chosen start date is on or
before the day any of those workouts was logged, the next-macrocycle form says how many are on or
after that date, that they stay in the ending macrocycle unless moved, and that opening a workout
with nothing logged and choosing “Use a workout you already logged” moves them. The count follows
the date as it changes, is part of the start date field's description and is shown on Review, and
it never stops the start. A form with no macrocycle ending says nothing.

Code: `apps/web/app/(authed)/macrocycle/NextMacrocycleForm.tsx` (`overlapText`),
`apps/web/app/(authed)/macrocycle/[macrocycleNum]/page.tsx` (`loggedDates`)

## Workout timer

### rule-218

**Status:** accepted · **Authority:** [Workout rest timer][p-rest-timer]; [ADR-035][adr-035] (Amendment 1)

Each timer duration of a lift is resolved field by field, first match wins: the lift's override; the
deload context when deload is on; the accessory context when it is on and the lift is classified
accessory; the active preset; the Standard preset when the active preset no longer exists. A lift's
own planned durations, where it has them, come before all of these.

Code: `packages/core/src/timer/settings.ts` (`resolveDurationEntry`); `packages/core/src/timer/queue.ts` (`buildTimerQueue`, `resolveFor`)

### rule-219

**Status:** accepted · **Authority:** [ADR-035][adr-035] (Amendment 1)

New timer settings have the accessory context on and the deload context off.

Code: `packages/core/src/timer/settings.ts` (`defaultTimerSettings`)

### rule-220

**Status:** proposed · **Authority:** none written; found in code

The shipped timer presets' durations, in seconds (warm-up set, work set, warm-up rest, work rest,
prep, activation, lift change): Standard 30, 60, 90, 240, 10, 60, 60; Heavy day 30, 60, 90, 300, 15,
60, 60; Light day 30, 45, 60, 150, 10, 45, 60.

Code: `packages/core/src/timer/settings.ts` (`SHIPPED_PRESETS`)

### rule-221

**Status:** proposed · **Authority:** none written; found in code

The deload timer context sets work set 60 seconds and work rest 150 seconds.

Code: `packages/core/src/timer/settings.ts` (`defaultTimerSettings`)

### rule-222

**Status:** proposed · **Authority:** none written; found in code

The accessory timer context sets work set 45 seconds and work rest 90 seconds.

Code: `packages/core/src/timer/settings.ts` (`DEFAULT_ACCESSORY_DURATIONS`)

### rule-223

**Status:** proposed · **Authority:** none written; found in code

A stored timer duration is a finite number of seconds of at least 0, rounded to a whole second and
capped at 3600; any other value falls back to the default.

Code: `packages/core/src/timer/settings.ts` (`toDuration`, `MAX_TIMER_DURATION_SECONDS`)

### rule-224

**Status:** proposed · **Authority:** none written; found in code

The timer queue gives each set a prep phase, the set phase and a rest phase. A prep, activation or
lift-change setup of 0 seconds is left out, and rest phases at the end of the queue are dropped, so a run ends on a set.

Code: `packages/core/src/timer/queue.ts` (`buildTimerQueue`)

### rule-225

**Status:** accepted · **Authority:** [Grouped and staged sets][p-grouped]

In a group's round the members' sets run back to back, separated only by the between-lifts gap when
it is above 0, and the round rests once after its last member, for the longest work rest among the
round's members.

Code: `packages/core/src/timer/queue.ts` (`buildTimerQueue`, `roundRests`)

### rule-226

**Status:** accepted · **Authority:** [Timed groups][p-timed-groups]

An interval group's rest between rounds is `max(0, interval − total duration of the round's
phases)`, activation and lift-change setup phases excluded, and the next round starts by itself
when it runs out.

Code: `packages/core/src/timer/queue.ts` (`buildTimerQueue`)

### rule-227

**Status:** accepted · **Authority:** [Timed groups][p-timed-groups]

A group's time cap is a whole number of seconds from 60 to 3600.

Code: `packages/core/src/services/sets/groupTiming.ts` (`groupTimingProblem`); `packages/types/src/domain.ts` (`GROUP_TIMING_LIMITS`)

### rule-228

**Status:** proposed · **Authority:** [Timed groups][p-timed-groups]; [Tabata work-rest timing][p-tabata]

A group's interval, and a work/rest timing's work and rest, are whole numbers of seconds from 1 to
600. Its rounds are a whole number from 1 to 25. Note: both proposals reuse the complex limits; the
numbers themselves are found in code.

Code: `packages/core/src/services/sets/groupTiming.ts` (`groupTimingProblem`); `packages/types/src/domain.ts` (`COMPLEX_LIMITS`)

### rule-229

**Status:** accepted · **Authority:** [ADR-035][adr-035]

A run's elapsed time is `((pausedAt or now) − startedAt − pausedMs) / 1000` seconds, never below 0.

Code: `packages/core/src/timer/clock.ts` (`elapsedSeconds`)

### rule-230

**Status:** accepted · **Authority:** [ADR-035][adr-035]

The ±30 second nudge changes rest phases only, whose length becomes `max(0, duration + nudge)`.

Code: `packages/core/src/timer/clock.ts` (`phaseDuration`)

### rule-231

**Status:** accepted · **Authority:** [ADR-035][adr-035]; [ADR-042][adr-042] (#1198 amendment)

A saved timer run is restored only for its own workout: the program and workout number must match,
and the macrocycle id when both keys have one, otherwise the macrocycle number.

Code: `packages/core/src/timer/storage.ts` (`sameWorkout`)

## Import

### rule-232

**Status:** accepted · **Authority:** [Smart file import][p-smart-import] (decisions 1 and 3)

A file's classifier score is bucketed by its kind's own cutoffs: `high` at or above the high cutoff,
`medium` at or above the medium cutoff, else `low`. An import takes the file as that kind without
asking the lifter only when the score is at or above the kind's auto-accept cutoff.

Code: `packages/core/src/utils/import/importThresholds.ts` (`bucketConfidence`, `clearsAutoAccept`)

### rule-233

**Status:** proposed · **Authority:** none written; found in code

Cutoffs (auto-accept, high, medium): lift records 0.8, 0.9, 0.7; training maxes 0.75, 0.88, 0.65;
program spec 0.78, 0.9, 0.7; strength goals 0.65, 0.82, 0.55; complexes, custom lifts, groups, day
groups and equipment 0.75, 0.88, 0.65. Note: the smart file import proposal names high 0.9 and
medium 0.7 only.

Code: `packages/core/src/utils/import/importThresholds.ts` (`IMPORT_THRESHOLDS`)

### rule-234

**Status:** accepted · **Authority:** [Smart file import][p-smart-import]

An import file is at most 5 MB (5 × 1024 × 1024 bytes); a larger one is refused.

Code: `apps/api/src/programs/import-file.util.ts` (`MAX_IMPORT_FILE_BYTES`)

### rule-235

**Status:** accepted · **Authority:** [Smart file import][p-smart-import]

An import file has at most 5,000 rows; a longer one is refused.

Code: `apps/api/src/programs/import-file.util.ts` (`MAX_IMPORT_ROWS`)

### rule-236

**Status:** accepted · **Authority:** [Smart file import][p-smart-import]; [ADR-042][adr-042] (decision 4)

A lift-record file's `Macrocycle #` must be a whole number from 0 to 1000.

Code: `packages/core/src/utils/import/validateLiftImport.ts` (`MAX_FILE_MACROCYCLE_NUM`)

### rule-237

**Status:** accepted · **Authority:** [Smart file import][p-smart-import]

A lift record's natural key, unique within a user and program, is macrocycle number, workout number,
date, lift, occurrence and set number, written `<macrocycle>:<workout>:<YYYYMMDD>:<lift>:<set>` with
`~<occurrence>` after the set number only when the occurrence is above 0.

Code: `packages/core/src/utils/import/liftRecordNaturalKey.ts` (`liftRecordNaturalKey`, `liftRecordSetSegment`)

### rule-238

**Status:** accepted · **Authority:** [Import macrocycle assignment][p-macro-import] (decision 13); [ADR-042][adr-042] (#1199 amendment, decision 5)

An imported lift-record row is a duplicate when it repeats an earlier row of the file exactly, or
pairs with a stored set in the same slot (date, lift under any spelling, set number, and complex),
in any program. Rows pair closest match first: same workout number with the same weight and reps,
then the same weight and reps, then the same workout number, then any. Only unpaired rows are
written; a paired row is skipped even if its weight or reps differ.

Code: `packages/core/src/utils/import/liftRecordNaturalKey.ts` (`classifyLiftRecordRows`, `PAIRING_PASSES`)

### rule-239

**Status:** accepted · **Authority:** [Smart file import][p-smart-import]; [Import macrocycle assignment][p-macro-import] (decision 22)

A lift-record row whose notes contain `1rm`, `1 rm` or `one rep max` (any case) becomes a training
max for that lift, at the row's weight and date, instead of a set.

Code: `packages/core/src/utils/import/splitLiftRecords.ts` (`splitLiftRecordsByDestination`)

### rule-240

**Status:** accepted · **Authority:** [Import macrocycle assignment][p-macro-import] (decision 23)

An imported `non-cycle` lift-record row always stays a set, whatever its notes say.

Code: `packages/core/src/utils/import/splitLiftRecords.ts` (`splitLiftRecordsByDestination`)

### rule-241

**Status:** accepted · **Authority:** [Import macrocycle assignment][p-macro-import] (decision 22)

With the `IMPORT_ASSIGN_ENABLED` setting on, a file that is this app's own lift-record export splits
no rows into training maxes.

Code: `apps/api/src/programs/import-use-cases/preview-import.ts` (`isLiftRecordExport`)

### rule-242

**Status:** accepted · **Authority:** [Import macrocycle assignment][p-macro-import] (decision 4)

When imported history is grouped into suggested macrocycles, a gap of more than 14 days between
sessions starts a new one. A gap of exactly 14 days doesn't.

Code: `packages/core/src/utils/import/segmentLiftHistory.ts` (`BREAK_DAYS`)

### rule-243

**Status:** accepted · **Authority:** [Import macrocycle assignment][p-macro-import] (decisions 6 and 7)

A suggested macrocycle's status is `completed` when its completed workouts reach the program's
workout count; else `abandoned` when another stretch follows it, or its last session is more than 14
days before the import date; else, for an open-ended program, `in-progress`; else `overran` when the
import date is at least the program's length in weeks × 7 days after its first session, and
otherwise `in-progress`.

Code: `packages/core/src/utils/import/segmentLiftHistory.ts` (`suggestStretchStatus`)

### rule-324

**Status:** accepted · **Authority:** [Import macrocycle assignment][p-macro-import] (decision 6)

In a stretch of imported history, a session with `Workout #` values is workout number its lowest
value. A session with none is the lowest number above the session before it (0 for the stretch's
first session) that no `Workout #` in the stretch uses and no earlier blank session took: sessions
A (blank), #5, C (blank), #6 are workouts 1, 5, 7 and 6. A stretch with no `Workout #` is numbered
1, 2, 3 by session. Assign shows these numbers, counts the stretch's completed workouts as its
distinct numbers, and the commit stores each session's rows under its number.

Code: `packages/core/src/utils/import/stretchSessionWorkoutNums.ts` (`stretchSessionWorkoutNums`),
called by `segmentLiftHistory.ts` and `apps/api/src/programs/import-breakdown.ts`

### rule-244

**Status:** accepted · **Authority:** [Import macrocycle assignment][p-macro-import] (decision 19)

Overwrite removes by scope: `all` removes every row of every table that holds a macrocycle number,
in every program; `imported` removes `imported` macrocycles with their rows, and the non-cycle sets
an import created; a date range removes every set dated in it. A macrocycle left with no sets goes;
one that keeps sets moves a start or end that lies in the range to its first or last remaining set.

Code: `apps/api/src/programs/import-overwrite.ts` (`planOverwrite`)

### rule-245

**Status:** accepted · **Authority:** [Import macrocycle assignment][p-macro-import] (decisions 19 and 21)

An overwrite whose counts no longer match the ones the lifter confirmed gets 409 and changes
nothing. Otherwise a snapshot of what it removes is saved before anything is removed.

Code: `apps/api/src/programs/import-overwrite.ts` (`parseOverwrite`, `replaceStoredHistory`)

### rule-246

**Status:** accepted · **Authority:** [ADR-042][adr-042] (#1254 amendment, decision 4)

Only one import commit per user runs at a time: a second one started while the first holds the lock
gets 409 `import-in-progress` and writes nothing.

Code: `apps/api/src/programs/macrocycle-history.util.ts` (`lockForAssignedImport`)

### rule-336

**Status:** accepted · **Authority:** defect fix, [#3303][i-3303]

An imported training max naming a catalog lift replaces the max the program already stores for that
lift, under its stored spelling, rather than adding a second max: `Back Squat` replaces a stored
`Squat`, `Bench Press` a stored `bench-press`. A stored exact spelling wins; where two spellings of
the lift are stored, a name wins over the bare id. A custom lift or an unknown name matches only
its exact spelling. For a training-max file, the Preview step lists each max the import writes and
the stored weight it replaces, then each stored max the file repeats unchanged, as skipped, on the web and in
the app; a lift-history file's 1RM rows show only their counts there.

Code: `packages/core/src/utils/import/storedTrainingMaxLifts.ts` (`onStoredTrainingMaxLifts`),
`packages/view-models/src/trainingMaxCommit.ts` (`trainingMaxPreviewLines`)

## Export, backups and clearing data

### rule-247

**Status:** accepted · **Authority:** [Import macrocycle assignment][p-macro-import] (decision 22)

In exported `Program`, `Lift` and `Notes` cells, text that starts with any number of apostrophes and
then `=`, `+`, `-`, `@`, a tab, a carriage return or a line feed gets one leading apostrophe. Import
removes one leading apostrophe only from text of that shape, so export then import returns the text
unchanged (`=x` → `'=x` → `=x`; `''=x` → `'''=x` → `''=x`; `'tis` stays `'tis`).

Code: `packages/core/src/utils/export/serializeExportCsv.ts` (`escapeCsvFormula`, `unescapeCsvFormula`)

### rule-248

**Status:** accepted · **Authority:** [Import macrocycle assignment][p-macro-import] (decision 22)

An exported set's `Status` cell holds its macrocycle's status only when the lifter chose that
status; otherwise, and for non-cycle sets, it is empty.

Code: `apps/api/src/data-export/lift-record-export.ts` (`withStatuses`)

### rule-249

**Status:** accepted · **Authority:** [Import macrocycle assignment][p-macro-import] (decision 22)

A sets download is split into parts of at most as many rows as an import file may have
([rule-235](#rule-235)). Groups (one per macrocycle, and one per non-cycle workout) go in order of
their earliest set date, then program, macrocycle number and workout number. A part is closed before
a group that would take it past that limit.

Code: `apps/api/src/data-export/lift-record-export.ts` (`planParts`, `exportParts`)

### rule-250

**Status:** proposed · **Authority:** none written; found in code

A single group of more rows than a part holds ([rule-249](#rule-249)) is cut into consecutive
slices of a full part each, every slice in a part of its own, and its remainder starts the next
part. Note: added in [#1341][i-1341]; decision 22 of [Import macrocycle assignment][p-macro-import]
says parts are cut between macrocycles.

Code: `apps/api/src/data-export/lift-record-export.ts` (`planParts`)

### rule-251

**Status:** accepted · **Authority:** [Download my data export][p-export]

`logbook.json` holds a `schemaVersion`, an `exportedAt` timestamp and every user-scoped table except
import batches.

Code: `apps/api/src/data-export/build-data-export.ts` (`planExportFiles`, `LOGBOOK_SCHEMA_VERSION`); `apps/api/src/ports/IUserDataExportRepository.ts` (`UserDataRows`)

### rule-252

**Status:** proposed · **Authority:** none written; found in code

The account download includes `equipment.csv` only when the lifter has saved an equipment list, an
empty list included. Note: [#2287][i-2287]'s design record states it.

Code: `apps/api/src/data-export/build-data-export.ts` (`planExportFiles`)

### rule-253

**Status:** proposed · **Authority:** none written; found in code

An other-program folder name keeps only letters, digits and `_` (each other run becomes `-`, trimmed
of leading and trailing `-`, at most 80 characters, `program` when empty).

Code: `apps/api/src/data-export/build-data-export.ts` (`uniqueFolder`)

### rule-254

**Status:** proposed · **Authority:** none written; found in code

An other-program folder name Windows reserves (`con`, `prn`, `aux`, `nul`, `com<n>`, `lpt<n>`, any
case) is prefixed `program-`.

Code: `apps/api/src/data-export/build-data-export.ts` (`uniqueFolder`, `RESERVED_FOLDER_NAME`)

### rule-255

**Status:** proposed · **Authority:** none written; found in code

An other-program folder name already taken, ignoring case, gets `-2`, `-3` and so on.

Code: `apps/api/src/data-export/build-data-export.ts` (`uniqueFolder`)

### rule-256

**Status:** accepted · **Authority:** [ADR-044][adr-044] (decision 2); [Import macrocycle assignment][p-macro-import] (decision 20)

Clearing training data removes exactly these tables' rows: macrocycles, lift records, macrocycle
dashboards, scheduled workouts, training maxes, training-max history, lift modification maxes, date,
skip and lift overrides, focus day states and import batches. Everything else (settings, custom
programs and lifts, modifications, body weight, goals, focus blocks, missing-max answers) is kept.

Code: `apps/api/src/ports/ITrainingDataRepository.ts` (`TRAINING_TABLES`)

### rule-257

**Status:** accepted · **Authority:** [ADR-044][adr-044] (decision 2)

A clear whose row counts differ from the ones the lifter confirmed gets 409 and clears nothing. A
clear that can't save its snapshot clears nothing.

Code: `apps/api/src/snapshots/training-data.service.ts` (`clearTrainingData`)

### rule-258

**Status:** accepted · **Authority:** [ADR-044][adr-044] (decision 4); [Import macrocycle assignment][p-macro-import] (decision 21)

A snapshot expires 30 days after it is taken. From then on, listing, restoring and downloading treat
it as gone, whether or not it has been deleted yet.

Code: `apps/api/src/snapshots/training-data.service.ts` (`SNAPSHOT_RETENTION_DAYS`)

### rule-259

**Status:** accepted · **Authority:** [ADR-044][adr-044] (decision 3)

Restoring a snapshot leaves out every set whose date, lift and set number a stored set in any
program already holds, and any row whose key a stored row holds.

Code: `apps/api/src/snapshots/training-data.service.ts` (`skipStoredSets`, `restoreSnapshot`)

### rule-260

**Status:** accepted · **Authority:** [ADR-044][adr-044] (decision 3)

Restoring moves each program's snapshot macrocycle numbers past every number stored now, renumbers
the program by start date, and deletes the snapshot, so a restore can't run twice.

Code: `apps/api/src/snapshots/training-data.service.ts` (`restoreSnapshot`, `placeAfterStored`)

## Sync and idempotency

### rule-261

**Status:** accepted · **Authority:** [ADR-051][adr-051] (decision 3)

An `Idempotency-Key` header must be one value of 1 to 255 visible ASCII characters (0x21 to 0x7E);
anything else gets 400. Keys are scoped to the user.

Code: `apps/api/src/common/idempotency.interceptor.ts` (`MAX_IDEMPOTENCY_KEY_LENGTH`, `KEY_PATTERN`)

### rule-262

**Status:** accepted · **Authority:** [ADR-051][adr-051] (decision 3; Amendment 1)

A request whose key is already stored with the same fingerprint gets the stored response, marked
`Idempotent-Replayed: true`, and the handler doesn't run. The same key with a different fingerprint
gets 422 `idempotency-key-reused`. The fingerprint is the method, route, path parameters, body and
`X-Macrocycle-Id`; with that id sent, the macrocycle number is left out.

Code: `apps/api/src/common/idempotency.interceptor.ts` (`IdempotencyInterceptor.intercept`, `requestTarget`)

### rule-263

**Status:** accepted · **Authority:** [ADR-051][adr-051] (Amendment 1)

Only a successful response is stored under its key. A request that fails stores no key, so its retry
runs again.

Code: `apps/api/src/common/idempotency.interceptor.ts` (`IdempotencyInterceptor.intercept`)

### rule-264

**Status:** accepted · **Authority:** [ADR-051][adr-051] (Amendment 1)

A request whose key another request still holds waits for it, up to a third of the route's
transaction timeout (5 seconds of the default 15), then replays or runs; past the wait it gets 409
`idempotency-key-in-use`.

Code: `apps/api/src/common/idempotency.interceptor.ts` (`idempotencyKeyWaitMs`); `apps/api/src/adapters/prisma/idempotency-key.repository.ts` (`claim`)

### rule-265

**Status:** accepted · **Authority:** [ADR-051][adr-051] (Amendment 2)

A key is kept 7 days. After that it is never replayed, and the same key runs as new. Keys older than
7 days are deleted on the user's next keyed write.

Code: `apps/api/src/ports/IIdempotencyKeyRepository.ts` (`IDEMPOTENCY_KEY_TTL_MS`)

### rule-266

**Status:** accepted · **Authority:** [ADR-051][adr-051] (Amendment 2)

A set posted without a key onto a natural key that already holds a set returns that stored set when
weight, reps, notes, modifications, complex, complex round, held-max flag, over-time flag, planned
weight, logged body weight and set structure all match; otherwise it gets 409.

Code: `apps/api/src/programs/lift-records.controller.ts` (`createLiftRecord`)

### rule-267

**Status:** proposed · **Authority:** [ADR-051][adr-051] (decision 1)

A client may create a set with its own `recordId`, a lower-case UUID. A repeat of that id with the
same fields returns the stored set with 200; with different fields, 409.

Code: not built yet

### rule-268

**Status:** proposed · **Authority:** [ADR-051][adr-051] (decisions 2 and 4)

Deleted sets leave tombstones kept 90 days; a change cursor older than that gets 410.

Code: not built yet

### rule-269

**Status:** proposed · **Authority:** [ADR-051][adr-051] (decision 4)

A change page holds 500 items by default and at most 1000.

Code: not built yet

### rule-270

**Status:** proposed · **Authority:** [ADR-051][adr-051] (decision 4)

The last change page's cursor is set to the server's time minus 2 minutes.

Code: not built yet

### rule-271

**Status:** proposed · **Authority:** [ADR-051][adr-051] (decision 6)

A queued edit of a set that has been deleted gets 410 and is dropped. Two edits of one set apply
field by field in the order they arrive.

Code: not built yet

## Body weight and measurements

### rule-272

**Status:** accepted · **Authority:** [Body weight history][p-body-weight]

A lifter has at most one weigh-in per date. Recording a weigh-in for a date that has one replaces
it. The latest weigh-in is the one with the latest date, not the last recorded.

Code: `apps/api/src/body-weight/body-weight.controller.ts` (`recordBodyWeight`, `getLatestBodyWeight`); `apps/api/src/adapters/prisma/body-weight.repository.ts` (`getLatestBodyWeight`)

### rule-273

**Status:** proposed · **Authority:** none written; found in code

A weigh-in or measurement date may be at most one day after the server's date; a later date gets
400.

Code: `apps/api/src/iso-date-param.ts` (`parseWriteDate`)

### rule-274

**Status:** accepted · **Authority:** [Body weight history][p-body-weight]

A weigh-in read from a note, or entered at the start of a workout, must be from 50 to 500 lb; in kg,
from 23 to 227 (each bound converted as weights are converted between units, [rule-9](#rule-9), and
rounded to a whole kg).

Code: `packages/core/src/services/weighInNotes.ts` (`weighInBounds`)

### rule-320

**Status:** accepted · **Authority:** [Body weight history][p-body-weight]

A weigh-in typed by the lifter is taken at any precision and saved as entered: History's form, the
workout's start prompt and the workout's Body weight row all accept a weight such as `177.6` or
`177.65`, and none rounds it to a step.

Code: `apps/web/app/(authed)/history/BodyWeightTab.tsx`,
`apps/web/app/(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/BodyWeightGate.tsx`,
`apps/web/app/(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/BodyWeightRow.tsx`

### rule-275

**Status:** accepted · **Authority:** [Body weight history][p-body-weight]

A set note records a weigh-in when, after trimming, it starts with a number with at most one decimal
place followed by the end of the note, a comma or a space, and that number is within the weigh-in
bounds ([rule-274](#rule-274)). `150.5` and `152.0, before breakfast` record one; `a grinder`,
`1500` and `30` don't.

Code: `packages/core/src/services/weighInNotes.ts` (`weightFromNote`)

### rule-276

**Status:** accepted · **Authority:** [Body weight history][p-body-weight]

Only notes on sets of lifts marked bodyweight are scanned. Each date and weight is one candidate,
whichever lifts it came from; a date with two different weights marks each as a conflict, and a date
that already has a weigh-in carries it as recorded.

Code: `packages/core/src/services/weighInNotes.ts` (`findWeighInsInNotes`)

### rule-277

**Status:** accepted · **Authority:** [Workout logging screen][p-logging]

A bodyweight lift's added load is `max(0, total load − body weight)`, rounded to 0.01.

Code: `packages/core/src/services/bodyWeight.ts` (`offeredAddedLoad`)

### rule-278

**Status:** accepted · **Authority:** [Workout logging screen][p-logging]

A bodyweight lift's warm-up with a known body weight is shown as body weight alone, with no added
load, when its total load is at or below the body weight, and otherwise as the added load: the total
minus the body weight.

Code: `packages/view-models/src/workoutLogger/sets.ts` (`formatWarmUpWeight`)

### rule-325

**Status:** accepted · **Authority:** [Workout logging screen][p-logging]
([#2935](https://github.com/merickvaughn/lifting-logbook/issues/2935))

A bodyweight lift's planned working set with no added load reads "Body weight", not a weight of 0:
on the macrocycle page's Day cards, the workout details page and the logger, and so does such a
set once logged. A set has no added load
when its planned total is 0 (no training max), or when the total less the day's body weight is 0. A
set with added load still shows it: as "+X lbs" where the day's body weight is known, and on a Day
card, which has no weigh-in, as its total followed by "total". The logger's weight box on a bodyweight lift is labelled "lbs
added", since it takes the load added to the body weight.

Code: `packages/view-models/src/workoutPlan.ts` (`formatPlannedWeight`, `BODY_WEIGHT_ONLY`); `packages/view-models/src/workoutLogger/sets.ts` (`formatWorkingWeight`); `apps/web/app/(authed)/macrocycle/[macrocycleNum]/MacrocycleDashboardGrid.tsx`; `apps/web/app/(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/WorkingSetRow.tsx`

### rule-326

**Status:** accepted · **Authority:** owner decisions on [#3064][i-3064] (2026-12-25)

A timed workout gives each lift a lift change phase, time to load the bar, before its first timed
set, after the lift's activation phase when it has one and before that set's prep: 60 seconds in
every shipped preset, set per preset and per lift like the other durations, and left out at 0. A
lift whose first set falls mid-round in a superset or circuit gets none. At 0:00 it moves on by
itself, unless the lifter turns on "Wait for me after the lift change", when it counts up until they
go on. Turning that off while it counts up moves on at once, to a full prep. ±30s lengthens or
shortens it, as it does a rest. A set's ▶ starts at the set's prep, not at the lift change.

Code: `packages/core/src/timer/queue.ts` (`buildTimerQueue`); `packages/core/src/timer/machine.ts`
(`reduceTimerRun`); `packages/core/src/timer/settings.ts` (`SHIPPED_PRESETS`, `DEFAULT_BEHAVIOR`);
`apps/web/lib/useWorkoutTimer.ts` (the wait turned off)

### rule-328

**Status:** accepted · **Authority:** owner request on [#3066][i-3066] (2026-12-25)

An activation movement that names a catalog lift, by its name, id, alias or slot name, shows as the
catalog lift's name on the timer and the workout details page: `S. Pulldown` shows as
"Straight-Arm Pulldown". The match is exact, as the catalog lookup is; any other name shows as
written. The stored column is not changed.

Code: `packages/core/src/timer/activation.ts` (`activationExercise`); `packages/core/src/catalog/lifts.ts`
(`straight-arm-pulldown`'s alias)

### rule-329

**Status:** accepted · **Authority:** owner decisions on [#3065][i-3065] (2026-12-25)

A Restart button, in the timer sheet, restarts the set the timer is on from
its first timed phase (its prep, or the set): the set the progress line names, which on a rest is
the set the rest just followed. It names that set by its label ("Restart Set 1", "Restart Warm-up
2"), since during a rest the logger marks the next set as the timer's. It acts at once, with no
confirmation, and keeps a pause. On an activation or a lift change no set has begun, so the button
reads "Restart this set" and is disabled. A set's ▶ restarts from a chosen set. Either way only
the timer moves: every logged set stays logged, and the sets the timer ticked before the restart
point stay ticked.

Code: `packages/core/src/timer/machine.ts` (`restartSet`, `startAtSet`, `restartableSetIndex`),
`labels.ts` (`restartSetLabel`); `apps/web/components/timer/WorkoutTimerSheet.tsx`

### rule-330

**Status:** superseded by [rule-334](#rule-334) · **Authority:** owner decisions on [#3081][i-3081] (2026-12-26)

On the web, while a timer run is active, a notification names the phase and the time it ends
("Rest · ends 14:32"), or the time left while paused, and the lift with the line the timer shows
under its dial (the set and its weight, or on a rest the set up next), with two buttons: Pause or
Resume, and Skip.
It is replaced at each change. It sounds only when a phase begins while the page is hidden, and is
removed when the run ends or the setting is turned off. A button acts as of the moment it was
tapped. The Notification setting is on by default; the browser's permission is asked at most once
from the first tap that starts a run, never when a page loads, and again when the lifter turns the
setting on. Where the site's notifications are blocked, the switch reads Blocked and the setting says
how to allow them. The service worker that shows it caches nothing.

Code: `packages/view-models/src/timerNotification.ts`, `apps/web/lib/useTimerNotification.ts`,
`apps/web/public/sw.js`; `packages/core/src/timer/settings.ts` (`notify`)

### rule-334

**Status:** accepted · **Authority:** owner decisions on [#3081][i-3081] (2026-12-26); owner request,
[#3386][i-3386] (2026-12-30)

On the web, while a timer run is active, a notification names the phase and the time it ends
("Rest · ends 14:32"), or the time left while paused, and the lift with the line the timer shows
under its dial (the set and its weight, or on a rest the set up next), with two buttons: Pause or
Resume, and Skip.
It is replaced at each change. It sounds and pops up only when a phase begins while the page is
hidden or its window is not focused, and is removed when the run ends or the setting is turned off.
A button acts as of the moment it was tapped. The Notification setting is on by default; the
browser's permission is asked at most once from the first tap that starts a run, never when a page
loads, and again when the lifter turns the setting on. Where the site's notifications are blocked,
the switch reads Blocked and the setting says how to allow them. The service worker that shows it
caches nothing.

Code: `packages/view-models/src/timerNotification.ts`, `apps/web/lib/useTimerNotification.ts`,
`apps/web/public/sw.js`; `packages/core/src/timer/settings.ts` (`notify`)

### rule-279

**Status:** accepted · **Authority:** [Body measurement tracking][p-measurements]

A measurement's unit must fit its kind: lb or kg for weight, in or cm for lengths, % for body fat,
mm for skinfolds. Anything else gets 400 and nothing is stored.

Code: `packages/core/src/measurements/validate.ts` (`findMeasurementProblem`); `packages/core/src/measurements/catalog.ts` (`UNITS_BY_VALUE_TYPE`)

### rule-280

**Status:** accepted · **Authority:** [Body measurement tracking][p-measurements]

A measurement value is checked against its kind's inclusive bounds in the base unit: kg converted to
lb as weights are converted between units ([rule-9](#rule-9)), cm to in at 2.54 cm per in. A value
outside them gets 400 and nothing is stored.

Code: `packages/core/src/measurements/validate.ts` (`inBaseUnit`, `problemWith`)

### rule-281

**Status:** proposed · **Authority:** none written; found in code

Kind bounds: weight 20 to 1000 lb; body fat 2 to 70 %; each skinfold 1 to 80 mm; lengths in inches,
for example height and arm span 20 to 100, chest and hips 20 to 90, natural and pant waist 15 to 90,
upper arm 5 to 30, wrist 4 to 12. The full list is the catalog. Note: the body measurement tracking
proposal requires bounds without giving them.

Code: `packages/core/src/measurements/catalog.ts` (`MEASUREMENT_KINDS`)

### rule-282

**Status:** accepted · **Authority:** [Body measurement tracking][p-measurements]

Exactly chest, natural waist, pant waist and hips have a flat span. A flat entry is stored as twice
its value, rounded to 0.1, and bounds are checked on that circumference; a stored value is shown
flat as half of it, rounded to 0.1.

Code: `packages/view-models/src/measurements.ts` (`flatToAround`, `aroundToFlat`); `packages/core/src/measurements/catalog.ts` (`flatSpan`)

### rule-283

**Status:** accepted · **Authority:** [Body measurement tracking][p-measurements]; [Physique explorer][p-physique] (new limb kinds)

Exactly upper arm, flexed upper arm, forearm, thigh, mid-thigh and calf are limbs. On one date a
limb holds either one no-side value or left and right values: a request with both forms gets 400,
and recording one form replaces the other.

Code: `packages/core/src/measurements/validate.ts` (`findMeasurementProblem`, `replacedSides`); `packages/core/src/measurements/catalog.ts` (`MEASUREMENT_KINDS`)

### rule-284

**Status:** accepted · **Authority:** [Body measurement tracking][p-measurements]

The length unit is the one the lifter chose, else cm when the weight unit is kg, else in.

Code: `packages/types/src/api.ts` (`resolveLengthUnit`)

### rule-285

**Status:** proposed · **Authority:** [Body-fat projection by method][p-body-fat-methods]

Only body fat carries a method. A body-fat value recorded with a calculated method (`us_navy`,
`relative_fat_mass`, `jackson_pollock_7`) gets 400; one sent with no method is stored as
`not_recorded`. Note: the proposal is a draft.

Code: `packages/core/src/measurements/validate.ts` (`problemWith`, `bodyFatMethodOf`)

## Physique and projection

### rule-286

**Status:** accepted · **Authority:** [Physique explorer][p-physique] (section 2)

Jackson-Pollock seven-site body fat is calculated for a date only when all seven skinfolds (chest,
midaxillary, triceps, subscapular, abdomen, suprailiac, thigh) are recorded on it in mm with no
side, each above 0, and the body-fat formula and age are set.

Code: `packages/core/src/measurements/bodyFat.ts` (`JACKSON_POLLOCK_7_SITES`, `jacksonPollock7BodyFatPercent`, `bodyFatReadings`)

### rule-287

**Status:** accepted · **Authority:** [Physique explorer][p-physique] (section 2)

With S the sum of the seven skinfolds in mm: body density is `1.112 − 0.00043499·S + 0.00000055·S² −
0.00028826·age` for the male formula and `1.097 − 0.00046971·S + 0.00000056·S² − 0.00012828·age` for
the female formula. Body fat % is `495 / density − 450`. There is no result when S is at or past
`sum coefficient / (2 × squared coefficient)` (about 395.4 mm male, 419.4 mm female) or the density
is above 1.1.

Code: `packages/core/src/measurements/bodyFat.ts` (`jacksonPollock7BodyDensity`, `siriBodyFatPercent`)

### rule-288

**Status:** proposed · **Authority:** [Body-fat projection by method][p-body-fat-methods]

US Navy body fat, with lengths in inches: male `86.010·log10(waist − neck) − 70.041·log10(height) +
36.76`; female `163.205·log10(waist + hips − neck) − 97.684·log10(height) − 78.387`. It is
calculated on a date with natural waist and neck (and hips, female) recorded, using the newest
height on or before that date, else the earliest height. No result when the logarithm's argument is
not positive. Note: the proposal is a draft.

Code: `packages/core/src/measurements/bodyFat.ts` (`usNavyBodyFatPercent`, `bodyFatReadings`)

### rule-289

**Status:** proposed · **Authority:** [Body-fat projection by method][p-body-fat-methods]

Relative Fat Mass is `64 − 20 × height / waist`, plus 12 with the female formula, on a date with a
natural waist recorded and a height chosen as for US Navy ([rule-288](#rule-288)). Note: the
proposal is a draft.

Code: `packages/core/src/measurements/bodyFat.ts` (`relativeFatMassPercent`, `bodyFatReadings`)

### rule-290

**Status:** proposed · **Authority:** none written; found in code

A calculated body-fat reading below 2 % or above 70 % is left out as a mismeasurement.

Code: `packages/core/src/measurements/bodyFat.ts` (`bodyFatReadings`, `BODY_FAT_BOUNDS`)

### rule-291

**Status:** accepted · **Authority:** [Physique explorer][p-physique] (section 2)

A fat-corrected limb size is `circumference (cm) − π × skinfold (mm) / 10`: the upper arm with the
triceps skinfold, and, labelled an extension, the mid-thigh with the thigh skinfold. No result when
it isn't positive.

Code: `packages/core/src/measurements/physique.ts` (`correctedArmMuscleCircumferenceCm`, `correctedMidThighMuscleCircumferenceCm`)

### rule-292

**Status:** accepted · **Authority:** [Physique explorer][p-physique] (section 3, check 1)

For each limb, the left/right check reads the newest date with both sides recorded. The difference
is `|left − right| / larger side × 100`, and it is a finding when above the threshold, 3 % by
default.

Code: `packages/core/src/measurements/physique.ts` (`leftRightOf`, `DEFAULT_PHYSIQUE_SETTINGS`)

### rule-293

**Status:** accepted · **Authority:** [Physique explorer][p-physique] (section 6)

The page adds the check-with-a-professional note when any limb's left and right on one date
differ by more than 10 % of the larger side, whatever the lifter's left/right threshold
([rule-292](#rule-292)) and whether that check is on.

Code: `packages/view-models/src/physique.ts` (`hasLargeSideGap`, `PROFESSIONAL_NOTE_GAP_PERCENT`)

### rule-294

**Status:** accepted · **Authority:** [Physique explorer][p-physique] (section 3, check 2); source check, [#2350][i-2350] (2026-12-15)

An area's frame reference, in inches, is the sum of each frame size it reads (wrist, ankle, height,
newest of each, in inches) times its coefficient: for example chest `1.6817·wrist + 1.3759·ankle +
0.3314·height`. The area is a finding when its newest size is below the share setting, 90 % by
default, of that reference.

Code: `packages/core/src/measurements/physique.ts` (`FRAME_FORMULAS`, `frameReferenceCm`, `frameOf`)

### rule-295

**Status:** accepted · **Authority:** owner decision, [#2274][i-2274] (2026-12-13, decisions 1 and 3); owner decision, [#2350][i-2350] (2026-12-15)

The frame check starts with every area off, and is unavailable with the female body-fat formula.

Code: `packages/core/src/measurements/physique.ts` (`DEFAULT_PHYSIQUE_SETTINGS`, `frameOf`)

### rule-296

**Status:** accepted · **Authority:** [Physique explorer][p-physique] (section 3, check 3); owner decision, [#2274][i-2274] (2026-12-13, decision 2)

Each ratio (shoulders to natural waist, chest to natural waist, upper arm to calf, mid-thigh to
calf) is read on the newest date with both sizes. It is a finding only when it is outside a band the
lifter set; no band is set by default, and an inverted band counts as unset.

Code: `packages/core/src/measurements/physique.ts` (`PHYSIQUE_RATIOS`, `ratioOf`, `usableBand`)

### rule-297

**Status:** accepted · **Authority:** [Physique explorer][p-physique] (section 3, check 4)

The change check compares an area's newest reading with its newest reading on or before the same day
`window` months earlier (3 by default; a day past the month's end becomes its last day).

Code: `packages/core/src/measurements/physique.ts` (`changeOf`, `monthsBefore`)

### rule-298

**Status:** accepted · **Authority:** [Physique explorer][p-physique] (section 3, check 4)

The change check needs a weigh-in at most 14 days before each of the two readings it compares.

Code: `packages/core/src/measurements/physique.ts` (`changeOf`, `MAX_WEIGH_IN_AGE_DAYS`)

### rule-299

**Status:** accepted · **Authority:** [Physique explorer][p-physique] (section 3, check 4)

The change check finds an area when body weight held or rose between its two readings and the size
grew by less than the threshold, 1 % by default.

Code: `packages/core/src/measurements/physique.ts` (`changeOf`, `DEFAULT_PHYSIQUE_SETTINGS`)

### rule-300

**Status:** accepted · **Authority:** [Physique explorer][p-physique] (section 3, check 4)

The change check uses fat-corrected sizes ([rule-291](#rule-291)) only when the skinfold was taken
on both dates.

Code: `packages/core/src/measurements/physique.ts` (`changeOf`)

### rule-301

**Status:** accepted · **Authority:** [Physique explorer][p-physique] (section 4)

Findings map to focus areas: shoulders → Shoulders; back width → Back; chest → Chest; upper arm and
flexed upper arm → Biceps and Triceps; forearm → Forearms; thigh and mid-thigh → Quads and
Hamstrings; calf → Calves; hips → Glutes; natural waist → none.

Code: `packages/core/src/measurements/physique.ts` (`PHYSIQUE_FOCUS_AREAS`)

### rule-302

**Status:** proposed · **Authority:** [Weight projection][p-projection]

A projection needs weigh-ins on at least 14 days within the 28 days ending on the as-of date;
tracker energy and a calorie target apply only with tracker data on at least 14 of those days.

Code: `packages/core/src/projection/constants.ts` (`PROJECTION_WINDOW_DAYS`, `MIN_WEIGH_IN_DAYS`, `MIN_TRACKER_DAYS`)

### rule-303

**Status:** proposed · **Authority:** [Weight projection][p-projection]

A horizon is a count of weeks (7 days), months (30), quarters (91) or years (365), and may be at
most 3 × 365 = 1095 days.

Code: `packages/core/src/projection/constants.ts` (`MAX_HORIZON_DAYS`, `HORIZON_UNIT_DAYS`); `packages/core/src/projection/weightProjection.ts` (`projectionHorizonDays`)

### rule-304

**Status:** proposed · **Authority:** [Weight projection][p-projection]

Weigh-ins on one day are averaged. The trend weight moves from its previous value toward each day's
weigh-in by `1 − 0.9^n` of the difference, where n is the days since the previous weigh-in.

Code: `packages/core/src/projection/weightProjection.ts` (`dailyMeans`, `smoothedTrend`); `packages/core/src/projection/constants.ts` (`TREND_SMOOTHING_FACTOR`)

### rule-305

**Status:** proposed · **Authority:** [Weight projection][p-projection]

Each kg of change stores or releases `leanShare × 7600/4.184 + (1 − leanShare) × 39500/4.184` kcal
(1,816 and 9,440 kcal/kg). The lean share is `10.4 / (10.4 + fat kg)`, multiplied in a deficit by `1
− 0.935 × min(lifting days a week, 3) / 3`. Note: the proposal gives the energy figures; Forbes's
10.4 and the lifting reduction are found in code.

Code: `packages/core/src/projection/weightProjection.ts` (`leanShare`, `energyDensity`); `packages/core/src/projection/constants.ts` (`LEAN_KCAL_PER_KG`, `FAT_KCAL_PER_KG`, `FORBES_C_KG`, `LIFTING_LEAN_LOSS_REDUCTION`, `LIFTING_FULL_EFFECT_DAYS_PER_WEEK`)

## Supplements

### rule-306

**Status:** accepted · **Authority:** [Supplements module][p-supplements]

A dose counts toward totals and advisories only when its item is active and not unverified; pending
and unverified items are shown but never counted.

Code: `packages/core/src/supplements/placements.ts` (`placements`)

### rule-307

**Status:** proposed · **Authority:** none written; found in code

A dose applies on the day types it lists. A dose that lists none applies on every day type, unless
its slot is a workout slot (pre-, intra- or post-workout), when it applies on none.

Code: `packages/core/src/supplements/placements.ts` (`doseAppliesOn`)

### rule-308

**Status:** accepted · **Authority:** [Supplements module][p-supplements]

A day's total of an ingredient is the sum of amount × servings over its counted doses that apply
that day; a dose with a blank amount adds 0. Amounts are summed exactly, as whole nanograms (1 mcg =
1,000 ng), so 1.2 g plus 2.2 g of potassium is exactly 3,400 mg.

Code: `packages/core/src/supplements/totals.ts` (`ingredientTotals`, `toNanograms`)

### rule-309

**Status:** accepted · **Authority:** [Supplements module][p-supplements]

Supplemental protein counts only the `protein` ingredient; free amino acids such as citrulline,
taurine and glycine don't count.

Code: `packages/core/src/supplements/totals.ts` (`supplementalProtein`)

### rule-310

**Status:** accepted · **Authority:** [Supplements module][p-supplements]

A late-stimulant advisory flags each counted workout-slot dose containing caffeine on a day type
whose session time is strictly after the caffeine cutoff ([rule-311](#rule-311)).

Code: `packages/core/src/supplements/advisories.ts` (`lateStimulant`)

### rule-311

**Status:** proposed · **Authority:** none written; found in code

The caffeine cutoff is 14:00 unless the lifter sets another 24-hour `HH:MM` time. Note: the
supplements proposal names the lifter's cutoff setting, not its default.

Code: `packages/core/src/supplements/advisories.ts` (`DEFAULT_CAFFEINE_CUTOFF`)

### rule-312

**Status:** accepted · **Authority:** [Supplements module][p-supplements]

A caffeine advisory fires when a day's caffeine from counted doses is 350 mg or more.

Code: `packages/core/src/supplements/advisories.ts` (`highCaffeine`, `CAFFEINE_ADVISORY_MG`)

### rule-313

**Status:** accepted · **Authority:** [Supplements module][p-supplements]

A potassium advisory fires when a day's supplemental potassium from counted doses is more than 3,400
mg; exactly 3,400 mg doesn't fire.

Code: `packages/core/src/supplements/advisories.ts` (`highPotassium`, `POTASSIUM_ADVISORY_MG`)

### rule-314

**Status:** accepted · **Authority:** [Supplements module][p-supplements]

An adaptogen advisory flags each counted dose containing ashwagandha or maca in the Night (`pm`)
slot.

Code: `packages/core/src/supplements/advisories.ts` (`adaptogenAtNight`)

### rule-315

**Status:** accepted · **Authority:** [Supplements module][p-supplements]

A missing-amount advisory flags each counted dose whose amount is blank.

Code: `packages/core/src/supplements/advisories.ts` (`missingAmount`)

### rule-322

**Status:** accepted · **Authority:** [#2797][i-2797] (the owner's decision, design record)

A workout is ended once the lifter finishes or ends it, or an import stores its first sets. A
workout that already had sets when an import adds more keeps whatever mark it had, so a partly
logged one stays partly logged. The mark stays with the workout when its macrocycle is renumbered
or its length change moves it, and goes when its last logged set is deleted, an import's undo or
an overwrite empties it, or a length change clears its day. Every workout logged before the mark
existed was marked ended when it was added, and every workout logged before the web app wrote it
was marked when that web app deployed ([#2851][i-2851]). Non-cycle workouts are never marked. The
workout read returns it as `ended`; the details page reads it ([rule-327](#rule-327)), and the
dashboard comes with [#2852][i-2852].

Code: `apps/api/src/programs/workout-skip.controller.ts` (`endWorkout`, `clearEnd`),
`apps/api/src/programs/import-handlers.ts` (`workoutsImportStarts`, `clearEmptiedWorkoutsEnd`),
`apps/api/src/programs/import-overwrite.ts` (`planOverwrite`, `applyOverwrite`),
`apps/api/prisma/migrations/20261223130000_add_workout_end_mark/migration.sql`,
`apps/api/prisma/migrations/20261226120000_backfill_workout_end_mark_again/migration.sql`,
`apps/web/app/(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/useFinishWorkout.ts`

### rule-327

**Status:** accepted · **Authority:** [#2797][i-2797] (the owner's decision, design record)

A workout with logged sets reads "✓ Done" on its details page once it is ended
([rule-322](#rule-322)), even with sets left unlogged, and "Partly logged" until then. A partly
logged workout's page still offers Start timed workout, the way into the logger (named Continue
Logging rather than Start Logging) and each set's ▶, and shows
its logged sets as "Sets Logged". A workout read from an API that sends no `ended` reads Done.

Code: `packages/view-models/src/workoutStatus.ts` (`workoutStatus`),
`apps/web/app/(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/detail/page.tsx`

## Program compliance

### rule-331

**Status:** proposed · **Authority:** [Program compliance tracking][p-compliance]; owner decision, [#3339][i-3339] (2026-12-29)

Compliance covers a rolling quarter: the 91 days ending on the lifter's today, across macrocycle
and program boundaries. A workout is due when its day (its reschedule override, else its scheduled
date, as the dashboard dates it) falls in the window before today, or is today and it has sets
logged; an upcoming workout never counts. A due workout is done when it has sets logged, completed
or partly; every other due workout is missed, skipped or not. Compliance is done ÷ due, rounded to
a whole percent. With nothing due there is no figure.

A macrocycle that has ended has no workouts due after its end: its end date, or, for one with no
end date, its last session (its start with none). Only the active program's current macrocycle,
while in progress, has no end, so a long break there still counts as missed, and a macrocycle the
lifter moved on from, or gave a final status, stops counting from that day. A workout with sets is
done whenever it falls.

Code: `packages/core/src/compliance/index.ts` (`computeCompliance`),
`apps/api/src/programs/compliance.controller.ts` (`ComplianceController`)

### rule-332

**Status:** proposed · **Authority:** [Program compliance tracking][p-compliance]; owner decision, [#3339][i-3339] (2026-12-29)

A skip is legitimate when its reason is Injury, Excessive fatigue or Illness. A skip for Travel,
Schedule conflict or Other, a skip with no reason, and a workout missed without a skip are not. A
legitimate skip still counts as missed in compliance ([rule-331](#rule-331)); it is only counted
apart.

Code: `packages/core/src/compliance/index.ts` (`isLegitimateSkipReason`)

### rule-333

**Status:** proposed · **Authority:** [Program compliance tracking][p-compliance]; owner decision, [#3339][i-3339] (2026-12-29)

A legitimate skip reason ([rule-332](#rule-332)) recurs when skips with that reason fall in two or
more different macrocycles, of any program, over all the lifter's history. The rolling quarter
doesn't limit it.

Code: `packages/core/src/compliance/index.ts` (`skipReasonCounts`),
`apps/api/src/programs/compliance.controller.ts` (`ComplianceController`)

### rule-335

**Status:** accepted · **Authority:** owner decision, [#3127][i-3127] (2026-12-27: full mobile parity); [#3366][i-3366]

Physique shows a length in the lifter's unit to one decimal, or to two when it was recorded to two
in that unit, so it reads as History does. An area's newest size that is the mean of its left and
right sizes on one date says "(average of left and right)", and one that is a single side, the only
side recorded on its date, says "(left only)" or "(right only)". A body-map region's sizes name their
side. A check that is on but missing an input reads "On, no findings so far", without claiming it
compared anything, and a missing item names the checks it is "Needed for". On the web and in the
app.

Code: `packages/view-models/src/physique.ts` (`formatLength`, `physiqueTableRows`, `regionSizes`,
`missingText`)

[adr-017]: ../adr/ADR-017-training-max-history-table.md
[adr-035]: ../adr/ADR-035-client-side-rest-timer-state.md
[adr-036]: ../adr/ADR-036-muscle-group-defaults-and-fractional-set-counts.md
[adr-037]: ../adr/ADR-037-schedule-dates-program-days.md
[adr-039]: ../adr/ADR-039-focus-block-persistence.md
[adr-041]: ../adr/ADR-041-lift-modification-storage.md
[adr-042]: ../adr/ADR-042-macrocycle-table-and-numbering.md
[adr-043]: ../adr/ADR-043-lift-progression-resolution-and-storage.md
[adr-044]: ../adr/ADR-044-data-snapshots-and-expiry-job.md
[adr-048]: ../adr/ADR-048-custom-program-length-on-spec-rows.md
[adr-049]: ../adr/ADR-049-per-lifter-lift-aliases.md
[adr-051]: ../adr/ADR-051-offline-logging-and-sync.md
[adr-059]: ../adr/ADR-059-standing-equipment-swaps.md
[d-scheduling]: ../design/workout-scheduling-integration.md
[dm-default-progression]: ../domain-model.md#a-default-progression-per-built-in-lift
[dm-divergences]: ../domain-model.md#6-known-divergences
[dm-last-set]: ../domain-model.md#a-row-can-plan-its-last-set
[dm-prescribed]: ../domain-model.md#4-prescribed-vs-logged
[dm-progression]: ../domain-model.md#progression
[dm-tiled]: ../domain-model.md#programs-are-one-mesocycle-tiled
[i-1028]: https://github.com/merickvaughn/lifting-logbook/issues/1028
[i-1118]: https://github.com/merickvaughn/lifting-logbook/issues/1118
[i-1183]: https://github.com/merickvaughn/lifting-logbook/issues/1183
[i-1341]: https://github.com/merickvaughn/lifting-logbook/issues/1341
[i-1571]: https://github.com/merickvaughn/lifting-logbook/issues/1571
[i-1594]: https://github.com/merickvaughn/lifting-logbook/issues/1594
[i-1819]: https://github.com/merickvaughn/lifting-logbook/issues/1819
[i-1846]: https://github.com/merickvaughn/lifting-logbook/issues/1846
[i-1855]: https://github.com/merickvaughn/lifting-logbook/issues/1855
[i-2094]: https://github.com/merickvaughn/lifting-logbook/issues/2094
[i-2274]: https://github.com/merickvaughn/lifting-logbook/issues/2274
[i-2287]: https://github.com/merickvaughn/lifting-logbook/issues/2287
[i-2316]: https://github.com/merickvaughn/lifting-logbook/issues/2316
[i-2336]: https://github.com/merickvaughn/lifting-logbook/issues/2336
[i-2350]: https://github.com/merickvaughn/lifting-logbook/issues/2350
[i-269]: https://github.com/merickvaughn/lifting-logbook/issues/269
[i-2748]: https://github.com/merickvaughn/lifting-logbook/issues/2748
[i-2749]: https://github.com/merickvaughn/lifting-logbook/issues/2749
[i-2885]: https://github.com/merickvaughn/lifting-logbook/issues/2885
[i-2790]: https://github.com/merickvaughn/lifting-logbook/issues/2790
[i-2797]: https://github.com/merickvaughn/lifting-logbook/issues/2797
[i-2807]: https://github.com/merickvaughn/lifting-logbook/issues/2807
[i-2851]: https://github.com/merickvaughn/lifting-logbook/issues/2851
[i-2852]: https://github.com/merickvaughn/lifting-logbook/issues/2852
[i-3064]: https://github.com/merickvaughn/lifting-logbook/issues/3064
[i-3066]: https://github.com/merickvaughn/lifting-logbook/issues/3066
[i-3065]: https://github.com/merickvaughn/lifting-logbook/issues/3065
[i-3081]: https://github.com/merickvaughn/lifting-logbook/issues/3081
[i-3386]: https://github.com/merickvaughn/lifting-logbook/issues/3386
[i-3339]: https://github.com/merickvaughn/lifting-logbook/issues/3339
[i-3303]: https://github.com/merickvaughn/lifting-logbook/issues/3303
[m-focus]: ../mockups/focus-work.html
[p-any-lift]: ../proposals/2026-06-03-onboarding-any-lift-max-estimation.md
[p-body-fat-methods]: ../proposals/2026-12-10-body-fat-projection-by-method.md
[p-body-weight]: ../proposals/2026-12-03-body-weight-history.md
[p-complexes]: ../proposals/2026-11-27-barbell-complexes.md
[p-compliance]: ../proposals/2026-12-30-program-compliance-tracking.md
[p-dashboard]: ../proposals/2026-04-29-cycle-dashboard-screen.md
[p-discovery]: ../proposals/2026-04-30-initial-training-max-discovery.md
[p-equipment]: ../proposals/2026-12-13-available-equipment.md
[p-export]: ../proposals/2026-08-26-download-my-data-export.md
[p-focus]: ../proposals/2026-10-24-focus-work-accessory-blocks.md
[p-goals]: ../proposals/2026-04-29-strength-goal-tracking.md
[p-grouped]: ../proposals/2026-12-06-grouped-and-staged-sets.md
[p-load-amounts]: ../proposals/2026-12-10-modification-load-amounts.md
[p-logging]: ../proposals/2026-04-29-workout-logging-screen.md
[p-macro-import]: ../proposals/2026-11-06-import-macrocycle-assignment.md
[p-measurements]: ../proposals/2026-12-08-body-measurement-tracking.md
[p-missing-tm]: ../proposals/2026-11-12-missing-training-max-setup.md
[p-modifications]: ../proposals/2026-11-05-lift-modifications.md
[p-phases]: ../proposals/2026-12-03-diet-and-training-phases.md
[p-physique]: ../proposals/2026-12-13-physique-explorer.md
[p-progression]: ../proposals/2026-11-10-lift-progression-types.md
[p-projection]: ../proposals/2026-12-10-weight-projection.md
[p-qualities]: ../proposals/2026-12-13-strength-quality-focus.md
[p-rest-timer]: ../proposals/2026-08-28-workout-rest-timer.md
[p-smart-import]: ../proposals/2026-06-09-smart-file-import.md
[p-stable-ids]: ../proposals/2026-11-05-stable-lift-ids-migration.md
[p-supplements]: ../proposals/2026-11-18-supplements-module.md
[p-tabata]: ../proposals/2026-12-11-tabata-work-rest-timing.md
[p-timed-groups]: ../proposals/2026-12-10-timed-groups.md
[p-video-links]: ../proposals/2026-12-13-lift-how-to-video-links.md
[p-weekly-sets]: ../proposals/2026-09-25-weekly-sets-per-muscle-group.md
[pr-1185]: https://github.com/merickvaughn/lifting-logbook/pull/1185
[pr-1909]: https://github.com/merickvaughn/lifting-logbook/pull/1909
[req-80]: requirements.md#requirement-80
[s-precision]: ../standards/training-max-precision.md
[i-3366]: https://github.com/merickvaughn/lifting-logbook/issues/3366
[i-3127]: https://github.com/merickvaughn/lifting-logbook/issues/3127
