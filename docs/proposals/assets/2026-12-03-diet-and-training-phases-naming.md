# Naming the Diet and training-emphasis settings: a working taxonomy

**Status:** decided 2026-12-03: arrangement 1, Paired phases, adopted by the
[Diet and Training Phases proposal](../2026-12-03-diet-and-training-phases.md)
**Date:** 2026-12-03

The owner found "Phase" too vague and asked for more name ideas, including ones that rename
existing terms, with the choice of which words may be overloaded left until the taxonomy is
complete. This page lays out every term the new settings could collide with, what coaching
sources call the same things, and four coherent ways to arrange them.

---

## 1. Terms the app already uses

Where each term appears on screen, in code, and what it would collide with.

| # | Term | What it means here | On screen | In code | Collision risk for the new settings |
|---|---|---|---|---|---|
| 1 | Program | A program id and its spec (`5-3-1`, `leangains`, a custom program) | Programs page, settings | `program` | Low |
| 2 | Macrocycle | One full run through a program | "Macrocycle N" | `macrocycleNum`, `/macrocycle/<n>` | "macro" reads as macronutrients next to Diet |
| 3 | Mesocycle | The repeating unit of weeks in a spec | **"Block N · Weeks 1–3"** on the dashboard; "Mesocycle N" on the plan page | `mesocycleWeeks`, `phaseStyle: 'mesocycle'` | Owns the word "block" on screen |
| 4 | Week (microcycle) | One training week, typed training / test / deload | "Week N" | `week`, `WeekType` | Low |
| 5 | Workout | One training day | "Workout N" | `workoutNum` | Low |
| 6 | Program phase (unnamed concept) | A span of a program's weeks on the plan page and calendar: a mesocycle, or one "Training" span for a repeating program | **"Phases"** heading on the plan page for repeating programs; **"Selected program phase"** on the calendar | `ProgramPhase`, `PhaseType`, `deriveProgramPhases`, `datedProgramPhases`, `phaseStyle` | Owns the word "phase" on screen and in code |
| 7 | Focus block | Accessory work for one muscle **area** over a month or quarter | "Focus", "focus block", calendar Focus row | `FocusBlock`, `area`, `period`, `priority`, `/focus/blocks` | Owns "focus", "area", "period" and "priority" |
| 8 | Strength goal | A per-lift strength target | "Strength goals" in Settings | `StrengthGoal`, `/settings/strength-goals` | Owns "goal" |
| 9 | Non-cycle workout | A workout outside any program | "Non-cycle workout" | `NON_CYCLE_PROGRAM` | Low, but the new settings must cover it |
| 10 | Phase (glossary only) | "A goal-defined stretch (hypertrophy, strength, peaking)" | `/glossary` | none | The glossary's sense is the new setting; the UI's use (row 6) is not |

## 2. Concepts that need a name

| # | Concept | Values | Notes |
|---|---|---|---|
| 1 | The eating setting | Cut, Bulk, Recomp, Maintenance | "Diet" is already clear to the owner. "Maintain" became "Maintenance" later on 2026-12-03 |
| 2 | The training-emphasis setting | Hypertrophy, Strength, Power (plyometric), Peaking, Maintenance | "Phase" alone was too vague. Maintenance was added later on 2026-12-03 |
| 3 | One dated record of either setting | "Cut from 1/5 to 3/30" | The owner's word is "stretch"; "period" is taken by focus blocks, "span" is used informally for row 6 above |
| 4 | Row 6 above, if "phase" moves to the new setting | — | Needs a plain replacement on the plan page and calendar |

## 3. What coaching sources and other apps call these

| # | Source | Training-emphasis slot | Diet slot | Evidence |
|---|---|---|---|---|
| 1 | JuggernautAI (Juggernaut Training Systems) | **Phases**: "the right mix of Hypertrophy, Strength and Peaking phases" | — | [jtsstrength.com/juggernautai](https://www.jtsstrength.com/juggernautai), [help article](https://help.jtsstrength.com/en/articles/3-how-juggernautai-is-individualized-to-you) |
| 2 | Stronger by Science (Senn, yearly plan) | **Block type**: Volume/Accumulation, Intensity/Intensification, Peaking/Taper, Transition. Uses "phase" for preparatory vs competitive | — | [strongerbyscience.com](https://www.strongerbyscience.com/how-to-create-a-yearly-training-plan/) |
| 3 | EliteFTS (Strength 101, part III) | **Block** ("the GPP block could focus on hypertrophy"); section headed "Beware: Nomenclature Lies Ahead" | — | [elitefts.com](https://elitefts.com/blogs/training/strength-101-part-iii-organizing-training) |
| 4 | Cleveland Clinic | **Focus area**: strength, power, endurance, hypertrophy, held by "mesocycles, or phases" | — | [health.clevelandclinic.org](https://health.clevelandclinic.org/periodization-training) |
| 5 | FitnessVolt periodization planner | **Training block** | **Phase** / "Current phase": Fat Loss, Maintenance, Lean Bulk, Diet Break, Reverse Diet, Recomp | [fitnessvolt.com](https://fitnessvolt.com/tdee-calculator/periodization/) |
| 6 | Jefit plan listings | — | Tags: Bulking, Cutting, Maintaining | [jefit.com](https://www.jefit.com/my-jefit/workouts/find?page=670) |
| 7 | MyFitCoach | — | **Nutrition goal**: Muscle Gain, Lose Fat, Maintain Weight | [intercom.help/myfitcoach](https://intercom.help/myfitcoach/en/articles/8001782-choosing-the-right-nutrition-goal) |
| 8 | Bompa & Haff / Issurin (via Human Kinetics, Sports Medicine) | Block or phase types: accumulation, transmutation, realization; Western writing names them by **quality** (strength, hypertrophy, power) | — | [Human Kinetics excerpt](https://us.humankinetics.com/blogs/excerpt/methods-of-program-variation), [Sports Medicine review](https://link.springer.com/content/pdf/10.1007%2Fs40279-015-0355-2.pdf) |

Two patterns stand out. Sources split between **block** and **phase** for the training slot, and
the one app that names the diet slot calls it a **phase**. No source uses "emphasis" as a label,
though this repo's glossary already says a mesocycle has "one training emphasis".

## 4. Candidate names

| # | Candidate | For | For it | Against it |
|---|---|---|---|---|
| 1 | Diet | eating | Clear; the owner's word | — |
| 2 | Diet phase | eating | Matches FitnessVolt and common speech ("I'm in a cut phase"); pairs with Training phase | Longer |
| 3 | Nutrition goal | eating | MyFitCoach's label | "goal" is taken; "nutrition" leans toward tracking, a PRD non-goal |
| 4 | Training phase | training | JuggernautAI uses "phases" for exactly these values; glossary sense already | On screen, "phase" already names program spans (section 1, row 6) |
| 5 | Training emphasis | training | Says what it records; already in the glossary's wording; no collision | Not a label any source uses |
| 6 | Block type | training | Stronger by Science's term; familiar | "Block" is the UI's mesocycle label and part of "focus block"; these stretches aren't tied to a block |
| 7 | Training focus | training | Cleveland Clinic's "focus area" | Collides with focus blocks unless they are renamed |
| 8 | Training quality | training | Precise periodization term | Reads as "how good" to most people |
| 9 | Adaptation | training | Physiologically exact (morphological vs neural) | Jargon |
| 10 | Training for | training | Plainest: "Training for: Strength" | Awkward as a noun in code and docs |

## 5. Four arrangements

Each is internally consistent. They differ in which existing words move and which stay overloaded.

| # | Arrangement | Eating | Training | Renames needed | Overloads left |
|---|---|---|---|---|---|
| 1 | **Paired phases** | Diet phase | Training phase | Plan page "Phases" heading for repeating programs and the calendar's "Selected program phase" get plain replacements; code names (`ProgramPhase`, `phaseStyle`) stay | "Phase" in code means program span; on screen only the two settings |
| 2 | **Emphasis, no renames** | Diet | Training emphasis | None | "Phase" keeps its current on-screen meaning (program spans) |
| 3 | **Block type** | Diet | Block type | The dashboard's "Block N" becomes "Mesocycle N", matching the plan page, so "block" on its own means the emphasis stretch | "Block" in "focus block" still differs |
| 4 | **Focus for training** | Diet | Training focus | Focus blocks become "accessory blocks" (their proposal file is already named `focus-work-accessory-blocks`): UI, routes `/focus/blocks`, table `focus_block`, ADR-039 | Largest change by far; touches shipped routes and a table |

**Chosen: arrangement 1, Paired phases.** The plan page's replacement heading is "Weeks" and the
calendar's is "Selected program span". The reasoning: The two labels are parallel, each is qualified
so neither reads as "anything", both match what lifters see elsewhere (JuggernautAI's training
phases, FitnessVolt's diet phases), and the glossary's existing Phase definition becomes the
setting rather than a word with no stored value. The cost is two on-screen strings. Arrangement 2
is the close second if no existing UI text should change.

## Sources

Queries run (web search, 2026-12-03): periodization block naming (hypertrophy / strength /
peaking, "training emphasis" / "training focus"); JuggernautAI block and phase types; app labels
for cut / bulk / maintain; Issurin block periodization names; powerlifting block terminology.

Pages read in full (through a fetch agent): the EliteFTS, Stronger by Science, Cleveland Clinic
and FitnessVolt pages in section 3. The JuggernautAI, Jefit, MyFitCoach, Human Kinetics and
Sports Medicine rows rest on search-result snippets only.
