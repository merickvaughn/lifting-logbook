# Glossary — training vocabulary

Lifting vocabulary is overloaded: "cycle" alone names three different spans of time depending
on who is writing, and "lift" and "exercise" name the same thing. This page fixes the terms the
code, the API and the UI use, and maps each one to the other meanings a contributor or lifter will
meet in program write-ups and coaching literature. The decision behind the names is
[ADR-038](adr/ADR-038-training-time-vocabulary.md).

- **End users** see the same content in the app at `/glossary` (`packages/view-models/src/glossary.ts`). Headings
  across the app link into it through `GlossaryLink`. Keep the two in step.
- **End-user terms** that are not about time structure (1RM, training max, AMRAP, PR, the Brzycki
  formula) are also defined in the [user guide](user-guide.md#glossary).
- **How each level is stored** (rows vs. derived per request) is in
  [domain-model.md §3](domain-model.md#3-the-training-structure-taxonomy).

---

## The hierarchy, largest to smallest

```
Program → Macrocycle → Mesocycle → Week (microcycle) → Workout → Lift slot → Set
```

| Term | In this repo | Conventional meaning | Typical length | Other / slang meanings |
|---|---|---|---|---|
| **Program** | A program id (`5-3-1`, `leangains`, a custom program) and its spec | The training plan as written | — | — |
| **Macrocycle** | One full run through a program. `macrocycleNum`, `macrocycle_dashboard`, routes `/macrocycle/<n>` (web) and `/programs/:program/macrocycles/...` (API). Training maxes are recalculated when the next macrocycle starts (`startNewMacrocycle` → `updateMaxes`), a path the web app cannot reach yet ([domain-model D9](domain-model.md)). | The longest planning unit in periodization: a season or year, often built toward a competition [1] | Months to a year | "Cycle" in Juggernaut ("one full cycle = 16 weeks") and Smolov ("13-week squat cycle"). Informally "a program run" or "a run" [*] |
| **Mesocycle** | The repeating unit of weeks a stored spec holds, tiled to the macrocycle's length. `mesocycleWeeks` (`ProgramLengthMeta`), `mesocycleWeekForProgramWeek`, `phaseStyle: 'mesocycle'`. "Mesocycle N" in UI labels: the dashboard's headings ("Mesocycle 1 · Weeks 1–3") and the plan page. | A block of several microcycles with one training emphasis (accumulation, intensification, realization) [1][2] | About 3–6 weeks | Wendler's 5/3/1 **"cycle"**: three work weeks plus a deload, 4 weeks [3]. Juggernaut's **"wave"**. "Block" in block periodization [2] |
| **Microcycle** | A training week: `week`, `WeekType` (`training` \| `test` \| `deload`). UI says "Week N". A `deload` week also applies each focus block's deload choice to its focus work (see **Focus block** below). | The shortest repeating training pattern, usually a week [1] | ~1 week | Some coaches build non-7-day microcycles (e.g. a 9-day rotation) |
| **Workout** | One training day. Keyed `(program, macrocycleNum, workoutNum)`. `workoutNum` is a global ordinal over the macrocycle; a schedule only dates it ([ADR-037](adr/ADR-037-schedule-dates-program-days.md)). | A training session | One day | "Session". The timer's "session queue" |
| **Lift slot** | A spec row keyed `(week, offset, lift, order)` | — | — | — |
| **Set** | `PlannedSet` (prescribed) / `LiftRecord` (logged) | — | — | — |

### Worked mappings

| Program | As its author describes it | As this app models it |
|---|---|---|
| **5/3/1** (Wendler) | 4-week "cycles": a 5s week, a 3s week, a 5/3/1 week and a deload. Training max +5 lb upper / +10 lb lower after each cycle [3] | One **12-week macrocycle** of four **3-week mesocycles** (`PROGRAM_LENGTHS['5-3-1']`). No deload week is scheduled (a v1.0 non-goal, see [PRD.md](PRD.md)). Training maxes update when the next macrocycle starts (not yet reachable from the web app, D9). |
| **Leangains** | Open-ended reverse-pyramid training | One **12-week macrocycle** of **1-week mesocycles** (`phaseStyle: 'repeating'`). The plan shows one "Training" span, and the dashboard shows no mesocycle headings. |
| **RPT** | Open-ended reverse-pyramid training | One **8-week macrocycle** of 1-week mesocycles, as Leangains. |
| **Juggernaut** (catalog copy only) | Four 4-week "waves" (10s, 8s, 5s, 3s); "one full cycle = 16 weeks" | Would be one 16-week macrocycle of four 4-week mesocycles. |

---

## Non-cycle workout

**Non-cycle workout** — a workout done outside any program, such as a session on vacation. You pick
the lifts as you go. Its sets stay in your history whichever program you switch to and count toward
personal records. They change your program's training max for a lift only if you say yes when you
finish the workout.

This definition is worded identically in the in-app glossary. In code it is a set of ordinary
`lift_record` rows under the reserved program id `non-cycle` (`NON_CYCLE_PROGRAM`,
`packages/types/src/domain.ts`), all in that program's one macrocycle row (number 1, origin
`non-cycle`). Each workout takes the next `workoutNum`, with no cap of 1000. The reserved id is
refused on every `:program` route except the lift-record writes (`ReservedProgramGuard`), so
**Finish workout** writes a max to the active program, never to `non-cycle` (#1719). Decision
23 of the [import macrocycle assignment proposal](proposals/2026-11-06-import-macrocycle-assignment.md)
and [domain-model §3](domain-model.md#non-cycle-workouts-sit-outside-every-program) have the rest.

---

## Lift

**Lift** — a named movement you train and log, such as Back Squat, Bench Press or Face Pull, either
built in or one you create. Every movement is a lift here, accessories included.

- Other apps and most training writing call it an exercise; the two words mean the same thing.
- In powerlifting, "the lifts" means only the squat, bench press and deadlift.

This definition is worded identically in the in-app glossary and the user guide. A lift placed on a
workout day, in a set order, is a **lift slot** (a developer term; the UI does not show it). In code a lift is the `Lift` type (`packages/types/src/domain.ts`), with the built-ins in
`LIFT_CATALOG` and the user's own in `custom_lift`. A lift slot is a spec row, as in the table
above. How lifts are classified is in [domain-model.md §2](domain-model.md#2-the-lift-taxonomy).

---

## Equipment

**Equipment** — what a lifter has to train with, such as a rack, a cable or dumbbells, ticked from a
fixed checklist in Settings → Equipment or in onboarding. With no saved list the lifter has
everything; a saved empty list means they have none of it. Some items cover others: an adjustable
bench is also a flat bench, and a dual cable is also a single stack.

In code it is `EquipmentItem` (`packages/types/src/equipment.ts`), stored in
`user_settings.equipment`. A lift is **doable** when the lifter has everything for at least one of its
**setups** (developer terms; see
[domain-model.md](domain-model.md#equipment-the-setups-a-built-in-lift-can-be-done-with)).

---

## Complex

**Complex** — a run of lifts done back to back with one bar and one weight, such as a Bear. Its
weight comes from the lowest training max among its lifts.

- Some coaches also call a single lift done for several rep schemes in a row a complex; here it
  always means several lifts with one bar.

In code a complex is a `barbell_complex` row, and a lift slot plans one by naming it
`complex:<id>`. The weakest-link rule and what deleting one does are in
[domain-model.md](domain-model.md#complexes-are-sets-of-their-component-lifts). The in-app glossary
has the same entry.

---

## Superset and circuit

**Superset** — two lifts done in turn, a set of one then a set of the other, round by round.
**Circuit** — the same with three or more lifts. Unlike a complex, each lift keeps its own weight.

In code both are a group: a program row's `group` letter, a logged set's `setGroup`, or a
`saved_group` row saved by name in Settings → Complexes & Groups. The kind isn't stored; it is the number of
lifts (`groupKindOf`). See [domain-model.md](domain-model.md#a-day-can-group-its-lifts). The in-app
glossary has the same entry.

---

## Proposed addition

**Proposed addition** — a lift the lifter might add to a program later, kept in one list of their
own apart from any program's plan. An entry can name a custom program and a day in it, and a note.
Workouts, the planner, weekly set counts and suggestions never read the list.

**Promote** an entry to add its lift to a program day as an ordinary row in every week; **move to
proposed additions** takes a planned row out of every week and keeps it as an entry. Both apply
when the program is saved.

In code an entry is a `proposed_addition` row (`ProposedAdditionResponse`). Its `day` is the day's
offset in the week plus one, as the editor numbers a program whose days have no gaps. See
[the proposal](proposals/2026-12-23-proposed-additions.md). The in-app glossary has the same entry.

---

## Diet phase and training phase

**Training phase** — what the lifter's training is aimed at over a stretch of dates: Hypertrophy,
Strength, Power (plyometric), Peaking or Maintenance. **Diet phase** — what their diet is for over
a stretch of dates: Cut, Bulk, Recomp or Maintenance. Both are the lifter's, not a program's, and
each is kept apart: a date has at most one of each, and may have neither. Maintenance is a value of
both; where a label doesn't name the setting it is written "Diet maintenance" or "Training
maintenance".

In code a stretch is a `phase_stretch` row: a setting (`diet` or `training`), a phase
(`DietPhase` or `TrainingPhase` in `packages/types/src/phases.ts`), a start date and an optional
end date, both dates inside the stretch. Stretches of one setting never overlap; the API refuses
one that would (409 `phase-stretch-overlap`), and a new stretch starting after an open one's start
ends the open one the day before. A diet phase is not nutrition tracking: it holds one word and the
app computes nothing from it. The program-structure code names `phaseStyle`, `ProgramPhase`,
`PhaseType` and `deriveProgramPhases` are a program's spans, never shown as "phase". See
[domain-model.md](domain-model.md#diet-and-training-phases-sit-beside-the-ladder) and the
[proposal](proposals/2026-12-03-diet-and-training-phases.md). The in-app glossary has both entries.

---

## Strength quality

**Strength quality** — one kind of strength a lift can train. A lift can train several, or none in
particular. There are eight:

| # | Quality | Meaning | Source |
|---|---|---|---|
| 1 | Maximal strength | The most force you can produce, shown as a 1–5 rep max | [Suchomel, Nimphius & Stone 2016](https://doi.org/10.1007/s40279-016-0486-0) |
| 2 | Power | Force × speed: heavy loads moved fast, or light loads and bodyweight moved very fast | [Cormie, McGuigan & Newton 2011](https://doi.org/10.2165/11537690-000000000-00000) |
| 3 | Isometric strength | Force against a load that doesn't move | [Oranchuk et al. 2019](https://doi.org/10.1111/sms.13375) |
| 4 | Eccentric strength | Force while the muscle lengthens under load (the lowering) | [Douglas et al. 2017](https://doi.org/10.1007/s40279-016-0628-4) |
| 5 | Strength endurance | Repeating submaximal efforts: high reps or long sets | [Campos et al. 2002](https://doi.org/10.1007/s00421-002-0681-6) |
| 6 | Grip | Hand and forearm strength in holding and hanging | [Leong et al. 2015](https://doi.org/10.1016/S0140-6736(14)62000-6) (grip as a health marker, not a training study) |
| 7 | Unilateral and stability | Single-limb strength, and resisting unwanted movement | [Speirs et al. 2016](https://doi.org/10.1519/JSC.0000000000001096) (single-leg training only) |
| 8 | Rotational | Producing rotation fast, and resisting it | [Szymanski et al. 2007](https://doi.org/10.1519/R-18415.1) (medicine-ball training) |

A quality is not a muscle group, and not a training phase: a phase says what a stretch of dates is
for, a quality says what a lift trains. Some phases suggest a focus block for a quality: Strength and
Peaking suggest Maximal strength, and Power suggests Power. In code it is `StrengthQuality`
(`packages/types/src/strength-qualities.ts`), carried by every built-in lift
([domain-model.md](domain-model.md#strength-qualities-what-kind-of-strength-a-built-in-lift-trains)).
The in-app glossary has the same entry.

---

## Rep max

**Rep max (RM)** — the heaviest weight you can manage for a given number of reps of a lift, so a
5-rep max (5RM) is the most you can lift for 5. A one-rep max (1RM) is the case with one rep.

The rep max calculator (`apps/web/components/RepMaxCalculator.tsx`) estimates these from one set
using the Brzycki formula, through `estimateOneRepMax` and `estimateRepMax` in `packages/core`. The
results are formula-derived, so they floor to a plate increment
([training-max-precision.md](standards/training-max-precision.md)): 2.5 unless the lifter picks
1.25, 5 or 10 in the calculator. It saves nothing and changes no training max. The in-app glossary
has the same entry.

---

## Overloaded terms

| Word | Meanings you will meet | What this repo says instead |
|---|---|---|
| **Cycle** | (1) One block of a program, e.g. 5/3/1's 4 weeks [3]. (2) A whole program run, e.g. a Juggernaut or Smolov cycle. (3) The verb: cycle through exercises. | **Mesocycle** for (1), **macrocycle** for (2). The bare word is avoided in identifiers and labels. Program catalog copy quotes it in its author's sense. |
| **Wave** | (1) A block repeated across weeks (Juggernaut's 10s/8s/5s/3s waves; the 5/3/1 three-week wave). (2) "Wave loading": sets climb, drop back and climb again within one session. | **Mesocycle** for (1). (2) is not modeled. |
| **Block** | A mesocycle. "Block periodization" sequences short blocks that each train one quality [2]. | The UI says **mesocycle**. A **focus block** is a different thing (below), and is never shortened to "block". |
| **Focus block** | Extra accessory work for one muscle area (Shoulders, Biceps, Triceps, Back, Chest, Calves, Glutes, Core, Quads, Hamstrings, Forearms) or one [strength quality](#strength-quality) over a month, a quarter or a macrocycle, layered onto every workout on a timeline separate from the program ([#1053](https://github.com/merickvaughn/lifting-logbook/issues/1053), [#2672](https://github.com/merickvaughn/lifting-logbook/issues/2672)). In a program's deload week, each focus block does what its deload choice says: **No change**, **Reduce** (half the sets per lift, rounded up) or **Skip** (no focus work that day) ([#2234](https://github.com/merickvaughn/lifting-logbook/issues/2234)). | Always the full term, in UI copy, docs, identifiers (`FocusBlock`, `focus_block`) and API routes (`/focus/blocks`). How it is stored: [domain-model §3](domain-model.md#focus-blocks-sit-beside-the-ladder-not-on-it), [ADR-039](adr/ADR-039-focus-block-persistence.md). |
| **Phase** | A goal-defined stretch (hypertrophy, strength, peaking): one mesocycle or several. Bompa also uses phase for the preparatory/competitive/transition parts of a macrocycle [1]. A diet's cut, bulk or recomp is also called a phase. | Always qualified on screen: **training phase** for the first meaning and **diet phase** for the diet's ([above](#diet-phase-and-training-phase)). A program's own spans are not called phases on screen: the plan page heads a repeating program's list "Weeks", and the calendar's card is "Selected program span". |
| **Session** | A workout. | **Workout**, except the timer's "session queue". |
| **Program run** | One time through a program. | **Macrocycle** (shown as an alias in the in-app glossary). |
| **Exercise** | A movement you train: the same thing as a lift. | **Lift**. UI labels, aria-labels and error messages say "lift". Program catalog copy keeps its author's words, and a CSV's "Exercise" column maps onto Lift on import. |

---

## References

1. Bompa, T. O., & Buzzichelli, C. (2018). *Periodization: Theory and Methodology of Training*
   (6th ed.). Human Kinetics. ISBN 978-1-4925-4480-7. The macrocycle / mesocycle / microcycle
   hierarchy and the phases of the annual plan.
2. Issurin, V. B. (2010). New horizons for the methodology and physiology of training
   periodization. *Sports Medicine*, 40(3), 189–206.
   [doi:10.2165/11319770-000000000-00000](https://doi.org/10.2165/11319770-000000000-00000).
   Block periodization and the accumulation / transmutation / realization mesocycle types.
3. Wendler, J. (2011). *5/3/1: The Simplest and Most Effective Training System for Raw Strength*
   (2nd ed.). Jim Wendler LLC. The 4-week cycle, its deload week, and the training-max increments.

[*] "Program run" is observed community usage, not a term with an authoritative source.
