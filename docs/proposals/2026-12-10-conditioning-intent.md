# Proposal: Conditioning Intent

**Status:** `draft`
**Date:** 2026-12-10
**Issue:** [#2083](https://github.com/merickvaughn/lifting-logbook/issues/2083)

---

## Problem

The app treats every logged set as strength work. A set is a weight and a rep count
(`lift_record.weight`, `lift_record.reps`), it can move or estimate a training max, and it counts
toward the weekly sets per muscle group. Conditioning work breaks all three. Ten rounds of 15
seconds of battle ropes have no meaningful weight or rep count. Three rounds of 15 light barbell
thrusters at the end of a workout aren't meant to raise the thruster's training max, and a
rep-max estimate from them isn't the lifter's strength. Neither is the kind of set the
weekly-sets-per-muscle count was built to measure.

Nothing in the app says that a piece of work is conditioning. The checks for this proposal found
no such idea anywhere:

| # | Where | What it holds | Conditioning? |
|---|---|---|---|
| 1 | Training phase (`TrainingPhase`, `packages/types/src/phases.ts`, [#1560](https://github.com/merickvaughn/lifting-logbook/issues/1560)) | Hypertrophy, Strength, Power, Peaking, Maintenance | No |
| 2 | Strength goal (`StrengthGoal`, `apps/api/prisma/schema.prisma`) | A per-lift target weight | No: weight only |
| 3 | Lift classification (`packages/core/src/catalog/lifts.ts`) | `compound` or `accessory` | No |
| 4 | Progression types ([#1206](https://github.com/merickvaughn/lifting-logbook/issues/1206)) | linear, double, amrap_gated, percent_wave, manual (rpe reserved) | No; Farmer's Carry uses `manual` because it "is measured in distance or time rather than reps" |
| 5 | Program catalog (`packages/view-models/src/programs.ts`) | A `Purpose` tag per program (Strength, Hypertrophy, Bodybuilding, Powerlifting, Sports, Beginner, Intermediate) and a `Goal` filter (strength, muscle-gain, body-composition, fat-loss) | No. No catalog program is a conditioning program, so this proposal adds neither a purpose nor a goal |
| 6 | Glossary (`docs/glossary.md`, `packages/view-models/src/glossary.ts`) and `docs/domain-model.md` | Training vocabulary | No entry |
| 7 | Proposals, `ROADMAP.md`, issues (`gh issue list --search "conditioning" --state all`) | — | None. The nearest is timed groups ([#1820](https://github.com/merickvaughn/lifting-logbook/issues/1820), proposal in PR [#2063](https://github.com/merickvaughn/lifting-logbook/pull/2063)), which plans clock-based work but measures it in reps and moves maxes |

The lifter can log conditioning only by pretending it is a strength set: a rope interval as "0 lb ×
1", a row as reps of something. That corrupts maxes, PRs and the weekly set counts, and History
can't show how long or how far the work was. This serves J1 (log the workout as it was done) and
J3 (track progress: see whether conditioning is improving, and see it beside the strength work).

## What "conditioning" means here

In coaching writing, **conditioning** is training aimed at work capacity: how much work the lifter
can do, and recover from, over time. It covers aerobic work (steady rowing, cycling, running),
intervals, and mixed **metabolic conditioning** ("metcon") circuits and finishers, such as battle
ropes, burpees, kettlebell swings or light thrusters done for time or rounds. Its aim differs from
the app's existing training phases:

| # | Aim | What improves | How it is measured |
|---|---|---|---|
| 1 | Strength | The most force or load for few reps | Load against a training max |
| 2 | Hypertrophy | Muscle size | Hard sets per muscle per week |
| 3 | Power | Force produced quickly | Load and speed |
| 4 | **Conditioning** | Work capacity, aerobic and anaerobic fitness | Time, distance, rounds, reps in a time, calories on a machine |

"Strength and conditioning" as a profession name uses the word for all physical preparation. In
this app it means only row 4.

The training science that bears on the design:

- **Conditioning is prescribed by time and work, not by a max.** Interval prescriptions are built
  from work duration and intensity, rest duration, number of repetitions and series, and the mode
  of exercise, among up to nine variables
  ([Buchheit & Laursen 2013](https://doi.org/10.1007/s40279-013-0029-x)). Cardiorespiratory
  guidance is stated as frequency, intensity, minutes per session and type
  ([Garber et al. 2011, ACSM position stand](https://doi.org/10.1249/MSS.0b013e318213fefb)).
  None of these is a percentage of a one-rep max.
- **Battle ropes are conditioning.** A protocol of 15 s of double-arm waves and 45 s rest, ten
  times, kept heart rate around 163 b/min and met the thresholds for improving cardiorespiratory
  fitness ([Fountaine & Schmidt 2015](https://pubmed.ncbi.nlm.nih.gov/23897017/), abstract only).
- **Conditioning sits beside strength work, rarely instead of it.** A 2012 meta-analysis found that
  endurance training's interference with strength, power and hypertrophy depends on its mode,
  frequency and duration ([Wilson et al. 2012](https://pubmed.ncbi.nlm.nih.gov/22002517/)). An
  updated 2022 meta-analysis of 43 studies found no interference with maximal strength or
  hypertrophy, but a small loss of explosive strength, larger when both were done in the same
  session ([Schumann et al. 2022](https://doi.org/10.1007/s40279-021-01587-7)). Either way, a
  lifter usually trains both on the same dates, often in the same workout, so the app has to let
  conditioning coexist with a strength phase.
- **Weekly sets per muscle measure resistance-training volume.** The dose-response evidence behind
  counting sets per muscle comes from resistance-training sets
  ([Schoenfeld, Ogborn & Krieger 2017](https://doi.org/10.1080/02640414.2016.1210197)). A rope
  interval or a rowing piece is not such a set.
- **A whole session's effort can be scored without heart-rate data.** Session RPE (a 0–10 rating
  of the whole workout, times its minutes) is a validated load measure across steady, interval and
  team training ([Foster et al. 2001](https://pubmed.ncbi.nlm.nih.gov/11708692/)). It is noted
  here because the PRD keeps heart rate out of scope; this proposal doesn't add it.

## Where conditioning belongs

The idea could live at four levels. Each was weighed:

| # | Level | Fits | Doesn't fit | Recommendation |
|---|---|---|---|---|
| 1 | **Training phase** (a dated stretch, the lifter's) | A block whose main aim is conditioning: an off-season general-preparation block, a fight or sport camp | A date has one training phase. Most conditioning runs beside a strength or hypertrophy phase, so a phase alone can't mark a Tuesday finisher | **Yes**, as a sixth value, for the dedicated blocks only |
| 2 | **Goal** (like `StrengthGoal`) | "Row 2,000 m under 7:30" | Needs time and distance on a set first. A strength goal is a weight | **Later**, once sets carry measures |
| 3 | **Per lift** (a default on the lift) | Battle Ropes is always conditioning | Thrusters are strength work in a 5×3 and conditioning as a finisher. A lift-only flag can't tell them apart | **Yes**, as the default |
| 4 | **Per slot and per set** (a program row, a logged set) | The thruster finisher; a rope interval planned on Day 2 | Needs a field on the program row and the set | **Yes**, overriding the lift's default |

**Recommendation: levels 1, 3 and 4 together, with 2 deferred.** The intent that the app acts on is
the set's. A set is conditioning when its program row says so, or, with no row value, when its
lift's default says so; the lifter can switch it in the logger. The training phase is context, as
it is today, and changes no math.

Rejected:

- **A sixth `classification` value** (`compound | accessory | conditioning`). Classification is the
  lift's role in strength work and already drives the catalog's default progression, the timer's
  accessory rest and the focus-block pool. Adding conditioning there makes it per lift only, which
  fails the thruster.
- **Phase only.** Cheapest, but it marks whole dates, so the finisher problem stays and every set in
  a Conditioning stretch, the strength work included, would read as conditioning.
- **The existing `Holds Max?` row column** ([#1578](https://github.com/merickvaughn/lifting-logbook/issues/1578))
  in place of an intent. It already keeps a set from moving a max, and a conditioning row implies
  it. But a held set still counts toward PRs, weekly sets per muscle and rep-max estimates, and it
  says nothing about measuring time or distance.
- **A conditioning progression type** in place of an intent. A progression type answers "how does
  the max move". Conditioning's answer is "it doesn't", which `manual` already says, but `manual`
  doesn't stop the set counting toward muscles, PRs and rep-max estimates.

## Proposed Solution

### 1. A Conditioning training phase

`TrainingPhase` gains `conditioning`, labelled **Conditioning**, for a stretch whose main aim is
work capacity. It behaves like the other five: a dated stretch, shown as a tag and a calendar band,
changing no math. No catalog program defaults to it. The glossary's Training phase entry and
ADR-038 record the new value.

### 2. Measures on a set

A lift gets a **measure**: what the logger asks for and History shows.

| # | Measure | Logged | Example |
|---|---|---|---|
| 1 | `reps` (default, today's behaviour) | weight × reps | Thruster 95 × 15 |
| 2 | `time` | seconds, optional weight | Battle Ropes 0:15; a custom Plank 1:00 |
| 3 | `distance` | metres or yards, optional time and weight | Farmer's Carry 40 m at 70 lb; a custom Row 2,000 m in 7:42 |
| 4 | `calories` | calories, optional time | a custom Air Bike 20 cal |

`lift_record` gains nullable `durationSeconds`, `distanceMeters` and `calories` columns. Distance is
stored in metres and shown in the lifter's unit. `weight` and `reps` keep their meaning, and a
time or distance set stores `reps = 1`, so every existing reader keeps working. The measure is set
in the catalog for built-ins (Battle Ropes `time`; Farmer's Carry `distance`), on a custom lift,
and per lifter in `lift_metadata`. The data export and the lift-record CSV import gain the three
columns.

### 3. Conditioning intent on a lift, a program row and a set

- **Lift default.** A catalog entry may set `intent: 'conditioning'` (Battle Ropes). Every other
  lift defaults to strength. A lifter can change it per lift in Manage Lifts (`lift_metadata`).
- **Program row.** A spec row gains an optional **Intent** (CSV column `Intent`, `strength` or
  `conditioning`), so Day 2's thrusters can be a finisher. A blank row inherits the lift's default.
  A conditioning row implies `Holds Max?`.
- **What a row plans.** A row's `Sets` stays the set count, and `Reps` stays the target for a `reps`
  lift. A row of a `time`, `distance` or `calories` lift plans its target in a new optional
  **Target** column: seconds (`15s`, `1m30s`), a distance (`2000m`, `40yd`) or calories (`20cal`).
  So Battle Ropes is planned as Sets 10, Target `15s`, with its rest from the timer's rest setting for the lift (a per-lift override
  of 45 s here). A
  conditioning set's weight never comes from a max: the logger prefills it from the last time and
  the lifter types it. A row's `weightPct` is ignored for a conditioning row.
- **Logged set.** `lift_record` gains `intent` (nullable; null means strength), written from the
  row or the lift when the set is logged, and switchable on the set in the logger.

### 4. What a conditioning set does and doesn't do

| # | Area | Strength set (today) | Conditioning set |
|---|---|---|---|
| 1 | Training max | Moves it by the lift's progression type, estimates it | **Never** moves or estimates it, like a complex set |
| 2 | Weekly sets per muscle (`packages/core/src/services/volume/`) | Counts (primary 1, secondary ½) | **Not counted.** The week shows a separate conditioning total: sets, minutes and distance |
| 3 | PRs | Heaviest weight, best estimated 1RM | **Per measure:** longest time, longest distance, fastest time over a repeated distance, most reps in a set time. Weight PRs ignore it |
| 4 | History | weight × reps | The measure: "10 × 0:15", "2,000 m · 7:42", "3 × 15 @ 95 lb · conditioning" |
| 5 | Timer | Preset set and rest times | A `time` row's Target is the set phase; rest from the timer's settings as today |
| 6 | Planning | Weight from the max | Weight prefilled from the last time and typed by the lifter; never from the max |

### 5. How conditioning progresses

A training max doesn't apply. The logger shows **last time** for the same lift and measure on the
same program day ("Last time: 10 × 0:15, 2,000 m in 7:42"), so the lifter can beat it, and PRs mark
improvements. No rule changes the plan on its own in this proposal. Timed groups (#1820) already
give clock-based group work a progression, `density`, which reads reps in a time cap. A conditioning
circuit planned as a timed group gets that timing, but its sets still hold their maxes and stay out
of the muscle counts. Automatic progression of time, distance or rounds (add a round, add 10 m)
waits until there is logged data to calibrate it against.

## Acceptance Criteria

- [ ] `TrainingPhase` includes `conditioning`, labelled Conditioning: the web label test covers it,
  and an API e2e test creates and reads back a Conditioning stretch.
- [ ] `docs/glossary.md` and `packages/view-models/src/glossary.ts` have a **Conditioning** entry
  that separates it from "strength and conditioning", and `docs/adr/ADR-038-training-time-vocabulary.md`
  has a dated amendment naming the new phase value.
- [ ] A Prisma migration adds nullable `durationSeconds`, `distanceMeters`, `calories` and `intent`
  to `lift_record`, and `measure` and `intent` to `lift_metadata`; an API DB e2e test logs a `time`
  set and a `distance` set and reads them back.
- [ ] Catalog defaults: a core test checks Battle Ropes is `time` and conditioning, Farmer's Carry
  is `distance` and strength, and every other catalog lift is `reps` and strength.
- [ ] A program row's `Intent` column round-trips through the program CSV and is refused for a value
  other than `strength`, `conditioning` or blank: core parser and import-validator tests.
- [ ] A program row's `Target` column reads `15s`, `1m30s`, `2000m`, `40yd` and `20cal`, round-trips
  through the program CSV, and is refused on a `reps` lift's row or in a unit that doesn't match the
  lift's measure: core parser and import-validator tests.
- [ ] A conditioning set's weight never comes from a max: a workout-plan test gives a conditioning
  thruster row with a `weightPct` no planned weight, and a logger test prefills the last time's
  weight.
- [ ] A conditioning set never moves or estimates a training max: an `updateMaxes` test where a
  conditioning thruster set of 15 reps would have qualified under the lift's progression leaves the
  max unchanged, and Finish workout's reset ignores it.
- [ ] Conditioning sets are left out of weekly sets per muscle: a `weeklySetCounts` test counts a
  strength thruster set and not a conditioning one, and reports the conditioning total.
- [ ] PRs by measure: a core test finds the longest time and longest distance PRs, and a weight PR
  query ignores conditioning sets.
- [ ] The logger asks for the lift's measure and shows last time: web component tests for a `time`
  lift (seconds input, "Last time" line) and for switching a set to conditioning.
- [ ] History shows the measure: a History test renders "10 × 0:15" for a rope interval and marks a
  conditioning thruster set.
- [ ] The export and lift-record import carry the new columns: the export test's bundle and CSV
  include them, and an import test restores a `distance` set.

## Sequence

One PR per step, each under its own sub-issue:

1. **Vocabulary.** The Conditioning training phase value, the glossary entry, the ADR-038 amendment.
2. **Set measures.** The `measure` on lifts, the three columns on `lift_record`, the catalog
   defaults, export and import.
3. **Conditioning intent.** The `intent` on lift, row and set, the row's `Target` column, and the
   max, planned-weight, muscle-count and PR rules.
4. **Logger, timer and History.** Measure inputs, the last-time line, the intent switch, the timer's
   set duration, History's display and the weekly conditioning total.

## Out of Scope

- **Heart rate, wearables and calories burned from a device.** The PRD keeps wearable and sensor
  data out of v1.0; this proposal adds none. A machine's displayed calories are typed in.
- **Conditioning goals** (a target time or distance), until steps 2 and 3 ship.
- **Automatic progression of time, distance or rounds.**
- **Session RPE.** Useful for load monitoring, but it needs a per-workout rating the app doesn't
  have; a separate proposal.
- **New catalog lifts** (rowing machine, air bike, sled push, burpee). Each is a catalog PR under the
  repo's catalog rule. Barbell Thruster and Battle Ropes are being added separately.
- **Any interference warning** or change to training maxes for conditioning volume. The evidence is
  mixed (Wilson 2012 against Schumann 2022), and the app changes no math from phases today.
- **Load amounts on lift modifications** (a weighted vest on thrusters), a separate proposal.

## Open Questions

- Should a `time` or `distance` lift that isn't conditioning (Plank, Farmer's Carry) also stay out
  of weekly sets per muscle? This proposal keeps today's counting for them and changes only
  conditioning sets.
- Yards or metres as the stored unit: metres are proposed, shown in the lifter's unit setting.
- The 2022 meta-analysis found a larger explosive-strength loss when conditioning and strength share
  a session. Is a same-workout note on the Power phase worth a later proposal?

## What couldn't be verified

- Every study above was checked from its PubMed record or publisher abstract only; no full text was
  read, so specific figures beyond the abstracts aren't quoted.
- The definition of conditioning as work capacity, and of "metcon", is common coaching usage. The
  NSCA's *Essentials of Strength Training and Conditioning* (Haff & Triplett, 4th ed., 2016) covers
  energy systems and conditioning, but its text wasn't read for this proposal.
- That a 15-rep light finisher misstates a rep-max estimate is reasoning from what Brzycki's
  formula is for (low-rep sets), not a cited result.

## References

- Buchheit, M., & Laursen, P. B. (2013). High-intensity interval training, solutions to the
  programming puzzle. Part I. *Sports Medicine*, 43(5), 313–338.
  [doi:10.1007/s40279-013-0029-x](https://doi.org/10.1007/s40279-013-0029-x)
- Foster, C., et al. (2001). A new approach to monitoring exercise training. *Journal of Strength
  and Conditioning Research*, 15(1), 109–115. [PubMed 11708692](https://pubmed.ncbi.nlm.nih.gov/11708692/)
- Fountaine, C. J., & Schmidt, B. J. (2015). Metabolic cost of rope training. *Journal of Strength
  and Conditioning Research*, 29(4), 889–893. [PubMed 23897017](https://pubmed.ncbi.nlm.nih.gov/23897017/)
- Garber, C. E., et al. (2011). Quantity and quality of exercise for developing and maintaining
  cardiorespiratory, musculoskeletal, and neuromotor fitness in apparently healthy adults.
  *Medicine & Science in Sports & Exercise*, 43(7), 1334–1359.
  [doi:10.1249/MSS.0b013e318213fefb](https://doi.org/10.1249/MSS.0b013e318213fefb)
- Schoenfeld, B. J., Ogborn, D., & Krieger, J. W. (2017). Dose-response relationship between weekly
  resistance training volume and increases in muscle mass. *Journal of Sports Sciences*, 35(11),
  1073–1082. [doi:10.1080/02640414.2016.1210197](https://doi.org/10.1080/02640414.2016.1210197)
- Schumann, M., et al. (2022). Compatibility of concurrent aerobic and strength training for skeletal
  muscle size and function: an updated systematic review and meta-analysis. *Sports Medicine*,
  52(3), 601–612. [doi:10.1007/s40279-021-01587-7](https://doi.org/10.1007/s40279-021-01587-7)
- Wilson, J. M., et al. (2012). Concurrent training: a meta-analysis examining interference of
  aerobic and resistance exercises. *Journal of Strength and Conditioning Research*, 26(8),
  2293–2307. [PubMed 22002517](https://pubmed.ncbi.nlm.nih.gov/22002517/)
- [Diet and Training Phases](2026-12-03-diet-and-training-phases.md): the training phase this adds
  a value to.
- [Progression Type per Lift](2026-11-10-lift-progression-types.md) and
  [Weekly Sets per Muscle Group](2026-09-25-weekly-sets-per-muscle-group.md): the rules a
  conditioning set is exempt from.
- [Barbell Complexes](2026-11-27-barbell-complexes.md): the existing "never moves a max" precedent.
- [Timed groups, #1820](https://github.com/merickvaughn/lifting-logbook/issues/1820): the clock-based
  group timing this reuses for circuits.
- [ADR-038](../adr/ADR-038-training-time-vocabulary.md): the training vocabulary.
