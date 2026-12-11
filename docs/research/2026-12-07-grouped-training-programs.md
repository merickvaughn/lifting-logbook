# Research: credited programs that group lifts and stage sets

**Date:** 2026-12-07
**Issue:** [#1817](https://github.com/merickvaughn/lifting-logbook/issues/1817), part of
[#1816](https://github.com/merickvaughn/lifting-logbook/issues/1816)

The owner asked for built-in programs that use supersets, circuits, complexes and other ways of
grouping lifts, each tested from its first workout to its last. This report does three things:

1. It lists what a program can plan in the app today, and which built-in programs use each part.
2. It gives real, credited programs that use those structures, with their sources.
3. It names what those programs need that the app can't do yet, each linked to an issue.

**What the evidence labels mean.** A *primary* source is the program author's own book, site or
article under their byline. A claim marked *secondary* comes from someone else's page, and *snippet
only* means it was seen only in a search result summary. web.archive.org couldn't be reached while
this was written, so programs whose only copy is archived were not read.

## 1. What a program can plan today

The ladder and its rows are described in [domain-model.md](../domain-model.md). A built-in program
is a list of rows in code, `PRESET_BASE_SPECS` in
[`packages/core/src/presets/index.ts`](../../packages/core/src/presets/index.ts). Its rows are
served unchanged by the in-memory spec adapter, so, reading the code, they can carry any field a
custom program's row can, with one exception (row 1). No test proves this yet;
[#1825](https://github.com/merickvaughn/lifting-logbook/issues/1825)'s completion tests will.

| # | Model | How a row plans it | Defined in | Can a built-in program carry it? | Built-in programs using it |
|---|---|---|---|---|---|
| 1 | Complex | `lift` is `complex:<id>`, a row of the lifter's `barbell_complex` table | `COMPLEX_LIFT_PREFIX`, `packages/core/src/services/maxes/complexMax.ts` | **No.** The id belongs to one lifter, and built-in rows are shared ([#1818](https://github.com/merickvaughn/lifting-logbook/issues/1818)) | none |
| 2 | Superset (group of 2) | `group: 'A'` on two rows of one day | `LiftingProgramSpec.group`, #1739 | Yes | none |
| 3 | Circuit (group of 3 or more) | the same letter on three or more rows of one day | as row 2 | Yes | none |
| 4 | Drop last set | `lastSet: { style: 'drop', stages, reps, dropPct, rule }` | `LiftingProgramSpec.lastSet`, #1740 | Yes | none |
| 5 | Rest-pause last set (myo-reps, clusters) | `lastSet: { style: 'rest_pause', stages, reps, restSeconds, rule }` | as row 4 | Yes | none |
| 6 | A lift twice in one day (occurrences) | two rows of one day with the same `lift`; only the first moves the max | `plannedLiftRows`, #1027 | Yes | none |
| 7 | A row that holds the max | `holdsMax: true` | #1527 | Yes | none |
| 8 | A row that plans from a share of the max | `loadPct: 0.5` | #1526 | Yes | none |
| 9 | Percent wave | `progression: 'percent_wave'`: the max rises by the increment once per pass through the block | `updateMaxes`, #1211 | Yes | none (all three are `amrap_gated`) |
| 10 | Test week | `weekType: 'test'`: the last set's weight becomes the max | `updateMaxes` | Yes | none |
| 11 | Deload week | `weekType: 'deload'`: no set moves a max | `updateMaxes` | Yes | none |
| 12 | Reverse pyramid (descending sets) | `wtDecrementPct` above 0 | `PROG_SPEC_WORK_PCTS` | Yes | Leangains, RPT, 5/3/1 |
| 13 | Linear and double progression | `progression: 'linear'` or `'double'` with `repsLow` | `updateMaxes`, #1211 | Yes | none |

The three built-in programs, Leangains, RPT and 5/3/1, use only row 12 and AMRAP-gated
progression. Every other model is reachable only through a custom program.

What a logged set records is in [§4 of the domain model](../domain-model.md#progression): a
grouped set carries `setGroup`, a staged set carries `setStyle` and `stages`, and a complex set
moves no max.

## 2. Programs researched

### 2.1 Supersets: 10×10 (German Volume Training), Experience Life version

- **Author:** Nicole Radziszewski, after Charles Poliquin's German Volume Training. First published
  2012-10-18, updated 2020-09-11.
- **Source:** [Experience Life, "10 Sets, 10 Reps"](https://experiencelife.lifetime.life/article/10-sets-10-reps/)
  (primary for this version, read in full). It credits Poliquin and says it departs from his
  antagonist pairs on the lower days.
- **Poliquin's own version:** his 2006 Ironman column under his byline
  ([link](https://www.ironmanmagazine.com/german-volume-training/)) gives only a five-day rotation
  repeated six times, with no sets, loads or pairs. His full article wasn't readable, so his
  version isn't represented. The common summary (10×10 at about 60% of a one-rep max, tempo 4020,
  add 4 to 5% when all sets are done) is snippet only.

| # | Day | Lifts in order | Sets × reps | Format |
|---|---|---|---|---|
| 1 | Monday (lower) | Back squat; alternating dumbbell lunge | 10 × 6 each | Straight sets |
| 2 | Tuesday (upper) | Incline dumbbell press; bent-over dumbbell row | 10 × 10 each | Superset |
| 3 | Thursday (lower) | Front squat; Romanian deadlift | 10 × 6 each | Straight sets |
| 4 | Saturday (upper) | Close-grip supinated lat pulldown; dumbbell bench press | 10 × 10 each | Superset |

Rest is 90 seconds. Upper-body lifts use a 20-rep max and lower-body lifts a 12-rep max. When every
set and rep is done in strict form, add 5 lb. It runs 6 weeks, 4 days a week.

| # | Model needed | Supported? |
|---|---|---|
| 1 | Superset | Yes (row `group`) |
| 2 | Linear progression, +5 lb when all sets hit | Yes (`linear`) |
| 3 | Load from a rep max, not a percentage | Yes: the training max is the working weight |
| 4 | 90 s rest, 4 s lowering | No: [#1822](https://github.com/merickvaughn/lifting-logbook/issues/1822) |
| 5 | Lifts | Back Squat, Incline Dumbbell Press, Front Squat and Romanian Deadlift are in the catalog. The bent-over dumbbell row maps to Dumbbell Row, and the close-grip supinated lat pulldown to Lat Pulldown, which doesn't record the grip. **Dumbbell Bench Press** and **Dumbbell Lunge** are not in the catalog, and need entries first ([#1824](https://github.com/merickvaughn/lifting-logbook/issues/1824)) |

### 2.2 Percent waves, a second slot, load share, held max, deloads: 5/3/1 Boring But Big

- **Author:** Jim Wendler. *5/3/1*, 2nd edition (2011); *Beyond 5/3/1* (2012); *5/3/1 Forever* (2017).
- **Sources (primary, read):**
  - [Boring But Big](https://www.jimwendler.com/blogs/jimwendler-com/101077382-boring-but-big):
    structure, the 5×10, assistance and the deload week.
  - [5/3/1 for Hardgainers](https://www.jimwendler.com/blogs/jimwendler-com/5-3-1-for-hardgainers):
    65/75/85% with a 5+ top set, and +5 or +10 lb per cycle.
  - [The Training Max](https://www.jimwendler.com/blogs/jimwendler-com/101082310-the-training-max-what-you-need-to-know):
    a training max of 90% of the one-rep max.
  - [5/3/1 Beach Body Challenge](https://www.jimwendler.com/blogs/jimwendler-com/5-3-1-beach-body-performance-based-challenge):
    +10 lb lower body and +5 lb press.
- **From the book only:** the 3s week (70/80/90% × 3, 3, 3+), the 5/3/1 week (75/85/95% × 5, 3, 1+)
  and the deload (40/50/60% × 5) are the 5/3/1 book's table. The web pages read here confirm the
  first week only. The others were seen on secondary pages and in snippets. The built-in 5/3/1
  follows the rep scheme but not the percentages: every week plans 100%, 90% and 80% of its max
  ([#1827](https://github.com/merickvaughn/lifting-logbook/issues/1827)).

The program, per the Boring But Big page:

1. Four days a week, each with one main lift on the 5/3/1 wave, then 5×10, then assistance.
2. The 5×10 is either the same lift or its pair (press with bench, squat with deadlift). The page
   offers both. It is about 50 to 60% of the training max, one weight for every set. Beginners
   start lower and work up over three cycles.
3. Assistance is a pull or lat movement (curls or shrugs allowed), at the lifter's choice of load.
4. In the deload week, do the 5×10 or cut it to 3×10, by feel.
5. The training max rises after each cycle: 5 lb for bench and press, 10 lb for squat and
   deadlift.

| # | Model needed | Supported? |
|---|---|---|
| 1 | Percent wave, +5/+10 lb per cycle | Yes (`percent_wave`) |
| 2 | Week-by-week percentages | Yes: each week's rows set `loadPct` and `wtDecrementPct` |
| 3 | The 5×10 as the same lift's second slot | Yes (occurrences) |
| 4 | The 5×10 at 50% of the max, moving no max | Yes (`loadPct`, `holdsMax`) |
| 5 | Deload week | Yes (`weekType: 'deload'`) |
| 6 | The + set is the last, heaviest set | **No**: sets can only descend from set 1, so the + set is set 1 ([#1819](https://github.com/merickvaughn/lifting-logbook/issues/1819)). The built-in 5/3/1 has the same limit (#1086) |
| 7 | Joker sets, First Set Last | Joker sets: [#1792](https://github.com/merickvaughn/lifting-logbook/issues/1792) ([comment](https://github.com/merickvaughn/lifting-logbook/issues/1792#issuecomment-7500849080)). First Set Last is a second slot with a `loadPct`, already supported |
| 8 | 7th Week Protocol (a training-max test week, *5/3/1 Forever*) | `weekType: 'test'` exists, but the protocol was found only on secondary pages ([#1823](https://github.com/merickvaughn/lifting-logbook/issues/1823)) |
| 9 | Lifts | Squat, Bench Press, Deadlift, Overhead Press, Lat Pulldown and Dumbbell Row are in the catalog |

### 2.3 Circuits and giant sets

- **Jim Stoppani, Giant Program** (primary,
  [jimstoppani.com](https://www.jimstoppani.com/training/jim-stoppanis-giant-program)): six days a
  week, a three-day split run twice. Each muscle group is trained with one four-lift giant set, no
  rest between lifts and 2 to 3 minutes between giant sets. Reps fall by position each week, from
  12-15/15-20/21-25/26-30 in week 1 to 3-5/6-8/9-11/12-15 in week 4. The page doesn't say how many
  giant sets to do (2 to 3 is snippet only), and it needs about ten lifts the catalog lacks
  (incline dumbbell fly, standing pulldown, hack squat, dumbbell shoulder press, bent-over lateral
  raise, alternating dumbbell curl, kickback and others).
- **Charles Poliquin, German Body Comp** (primary,
  [Ironman, 2009](https://www.ironmanmagazine.com/german-body-comp-program/)): pairs and tri-sets
  with 45 seconds between members and 3 minutes after the group. Most of its lifts (snatch pull,
  clean deadlift, Russian step-up, lumberjack, thick-bar variants) aren't in the catalog.

Neither can be represented faithfully today, so no circuit program is added
([#1823](https://github.com/merickvaughn/lifting-logbook/issues/1823)). The app can plan a circuit
on a custom program, and #1816's completion tests cover one.

### 2.4 Barbell complexes: Javorek

- **Author:** Istvan Javorek. **Source:** [istvanjavorek.com](https://istvanjavorek.com/page2.html)
  (primary, read).
- **Barbell Complex 1:** upright row, high-pull snatch, behind-the-head squat push press,
  behind-the-head good morning, bent-over row, 6 reps each. **Complex 2:** the same five, 3 reps
  each.
- Rest between rounds is 10 to 20 seconds, up to 60. Load comes from the hardest lift in the complex,
  with the weight rising across sets and the heaviest last. Beginners do one round, building to 2
  to 4.
- Dan John's "Bear" complex was found only on secondary pages, which credit it to CrossFit.

| # | Model needed | Supported? |
|---|---|---|
| 1 | Complex | On a custom program, yes. In a built-in program, no ([#1818](https://github.com/merickvaughn/lifting-logbook/issues/1818)) |
| 2 | Weight rising across rounds | No ([#1819](https://github.com/merickvaughn/lifting-logbook/issues/1819)) |
| 3 | Lifts | Upright Row, Push Press, Good Morning and Barbell Row are in the catalog. High-pull snatch is not, and the behind-the-head variants are a stretch |

### 2.5 Drop sets, rest-pause sets, myo-reps and clusters

| # | Program | Source | What it plans | Represented? |
|---|---|---|---|---|
| 1 | John Meadows, "Chest Obliteration" | [T-Nation archive, his byline](https://archive.t-nation.com/training/chest-obliteration-mountain-dog-style/) (primary, read) | A drop set on the 4th and last set of an exercise, with a "significant" cut, no percentage | No: no drop size. His ~20% per drop is snippet only ([#1823](https://github.com/merickvaughn/lifting-logbook/issues/1823)) |
| 2 | Børge Fagerli, myo-reps | [his site](https://www.borgefagerli.com/blog/muscle-growth-plateau-troubleshooting-guide) (primary, no numbers) | One myo-rep set per exercise, short rests between mini-sets | No: the numbers (activation set, 3 to 5 mini-sets of 3 to 5 reps, 3 to 5 breaths) are secondary ([#1823](https://github.com/merickvaughn/lifting-logbook/issues/1823)) |
| 3 | Dante Trudel, DC Training rest-pause | none found | Rest-pause on most lifts | No primary source |
| 4 | Jamie Bain, "Cluster Training" | [elitefts, his byline](https://elitefts.com/blogs/training/cluster-training) (primary, read) | 5(1) clusters at about 90%, 10-15 s between singles; Thibaudeau's extended fives | A rest-pause plan covers one set; clusters on every set don't fit ([#1821](https://github.com/merickvaughn/lifting-logbook/issues/1821)) |

A last-set plan's fixed stage count matches myo-reps' "up to five mini-sets" if the lifter logs
fewer when reps drop; under stage rule `first`, a short set still counts.

### 2.5a Second search for primary sources (#1823, 2026-12-10)

[#1823](https://github.com/merickvaughn/lifting-logbook/issues/1823) asked for each of the four
uncovered models to be checked once more against its author's own words before a built-in program
is written. Searching again found no readable primary source with the numbers a faithful program
needs, so no program is added. Each model stays on the coverage test's "not yet covered" list
(`packages/core/tests/core/presets/builtInProgramModels.test.ts`).

| # | Model | Best source found | What it gives | Why no program |
|---|---|---|---|---|
| 1 | Circuit (giant set) | Stoppani's Giant Program (§2.3, his own site) | lifts and rep ranges by week | still no giant-set count, and about ten lifts the catalog lacks |
| 2 | Drop set | "Mountain Dog PPL" with John Meadows, [Muscle & Strength](https://www.muscleandstrength.com/workouts/mountain-dog-ppl-workout) (published with him, read as a snippet) | a double drop on the last set of decline dumbbell press, then partials and a 10 s hold | no drop size; an older Meadows program says "drop a plate", and the 25-30% figures are third-party summaries |
| 3 | Rest-pause (myo-reps) | Fagerli quoted by [StrengthLog](https://www.strengthlog.com/myo-reps/) and [Coach](https://www.coachweb.com/fitness/workouts/myo-reps) | an activation set of 8-15 or 12-20 reps, mini-sets of 3-5 reps, 3-5 breaths | all secondary, and the sources disagree on the activation set; his own site has no numbers (§2.5) |
| 4 | Test week | Wendler's 7th Week Protocol, from *5/3/1 Forever* | a training-max test after an anchor; [Lift Vault](https://liftvault.com/resources/7th-week-protocol/) says it isn't official | not on jimwendler.com; secondary pages and forum threads give different percentages, so the book is the only faithful source and it isn't readable here |

What would unblock each one: a giant-set count from Stoppani plus the missing catalog lifts (added
by PR first, as #1501 did); a drop size in Meadows' own text; Fagerli's own numbers; and the 7th
Week pages of *5/3/1 Forever*. The app already plans all four on custom programs, and the
completion tests in `apps/api` cover them there.

### 2.6 Other groupings

| # | Grouping | Source | Supported? |
|---|---|---|---|
| 1 | Escalating Density Training (Charles Staley): two paired lifts for as many sets as fit in a timed zone | Secondary only ([Experience Life](https://experiencelife.lifetime.life/article/density-intensity/)) | No ([#1820](https://github.com/merickvaughn/lifting-logbook/issues/1820)) |
| 2 | EMOM, and Dan John's double-kettlebell complex aimed at 30 rounds in 5 minutes | [danjohn.net](https://danjohn.net/2017/02/changing-lives-with-one-piece-of-equipment/) (snippet only) | No ([#1820](https://github.com/merickvaughn/lifting-logbook/issues/1820)) |
| 3 | Ascending and up-and-down pyramids, including Wendler's Boring But Big variants | [Boring But Big](https://www.jimwendler.com/blogs/jimwendler-com/101077382-boring-but-big) (primary) | No ([#1819](https://github.com/merickvaughn/lifting-logbook/issues/1819)) |
| 4 | Antagonist pairs | The 10×10 program above | Yes, as a superset |

## 3. What #1816 adds

| # | Program | Models it puts in the built-in catalog |
|---|---|---|
| 1 | 10×10 (Experience Life version) | Superset, linear progression |
| 2 | 5/3/1 Boring But Big | Percent wave, a lift twice in a day, `loadPct`, `holdsMax`, deload week |

Circuits, drop sets, rest-pause sets, test weeks and complexes stay out of the built-in catalog
until a faithful program exists ([#1823](https://github.com/merickvaughn/lifting-logbook/issues/1823))
or the app can carry them ([#1818](https://github.com/merickvaughn/lifting-logbook/issues/1818)).
#1816's completion tests cover every model anyway, using custom programs where no built-in program
uses it.

## 4. Gaps

| # | Gap | Needed by | Issue |
|---|---|---|---|
| 1 | A built-in program can't plan a complex | Javorek's complexes | [#1818](https://github.com/merickvaughn/lifting-logbook/issues/1818) |
| 2 | Working sets can't ascend | 5/3/1 and Boring But Big, Javorek, pyramids | [#1819](https://github.com/merickvaughn/lifting-logbook/issues/1819) |
| 3 | No timed groups (density zones, EMOM) | Escalating Density Training, Dan John | [#1820](https://github.com/merickvaughn/lifting-logbook/issues/1820) |
| 4 | Staged sets only on a row's last set | Cluster programs | [#1821](https://github.com/merickvaughn/lifting-logbook/issues/1821) |
| 5 | No rest or tempo on a program row | 10×10, German Body Comp, Giant Program | [#1822](https://github.com/merickvaughn/lifting-logbook/issues/1822) |
| 6 | Rest between a group's members | 10×10, German Body Comp | [#1744 comment](https://github.com/merickvaughn/lifting-logbook/issues/1744#issuecomment-7500846098) |
| 7 | Joker sets | 5/3/1 Boring But Big | [#1792 comment](https://github.com/merickvaughn/lifting-logbook/issues/1792#issuecomment-7500849080) |
| 8 | No faithful catalog program yet for circuits, drop sets, rest-pause sets or test weeks | the owner's request | [#1823](https://github.com/merickvaughn/lifting-logbook/issues/1823) |
| 9 | No logger group card, so no Playwright test of a grouped workout | #1816 | [#1744 comment](https://github.com/merickvaughn/lifting-logbook/issues/1744#issuecomment-7500846098) |
| 10 | The built-in 5/3/1 plans 100/90/80% of its max every week, not Wendler's percentages | the built-in 5/3/1 | [#1827](https://github.com/merickvaughn/lifting-logbook/issues/1827) |

## References

- Radziszewski, N. "10 Sets, 10 Reps." *Experience Life*, 2012, updated 2020.
  https://experiencelife.lifetime.life/article/10-sets-10-reps/
- Poliquin, C. "German Volume Training." *Ironman*, 2006.
  https://www.ironmanmagazine.com/german-volume-training/
- Poliquin, C. "German Body Comp Program." *Ironman*, 2009.
  https://www.ironmanmagazine.com/german-body-comp-program/
- Wendler, J. *5/3/1: The Simplest and Most Effective Training System for Raw Strength*, 2nd ed., 2011.
- Wendler, J. "Boring But Big." https://www.jimwendler.com/blogs/jimwendler-com/101077382-boring-but-big
- Wendler, J. "5/3/1 for Hardgainers." https://www.jimwendler.com/blogs/jimwendler-com/5-3-1-for-hardgainers
- Wendler, J. "The Training Max: What You Need to Know."
  https://www.jimwendler.com/blogs/jimwendler-com/101082310-the-training-max-what-you-need-to-know
- Stoppani, J. "Jim Stoppani's Giant Program." https://www.jimstoppani.com/training/jim-stoppanis-giant-program
- Javorek, I. "Complexes." https://istvanjavorek.com/page2.html
- Meadows, J. "Chest Obliteration, Mountain Dog Style." *T-Nation*.
  https://archive.t-nation.com/training/chest-obliteration-mountain-dog-style/
- Fagerli, B. "Muscle Growth Plateau Troubleshooting Guide."
  https://www.borgefagerli.com/blog/muscle-growth-plateau-troubleshooting-guide
- Bain, J. "Cluster Training." *elitefts*, 2012. https://elitefts.com/blogs/training/cluster-training
- Meadows, J. "Mountain Dog PPL: Push, Pull, Legs Workout Routine w/ John Meadows." *Muscle & Strength*.
  https://www.muscleandstrength.com/workouts/mountain-dog-ppl-workout
- Wendler, J. *5/3/1 Forever*, 2017 (the 7th Week Protocol; not read).

### Research log

Searches covered the author sites above, T-Nation (most article URLs served a forum index instead
of the article), Ironman, Experience Life, elitefts, Lift Vault, StrengthLog and The Fitness Wiki.
Secondary pages used only to find or cross-check primary sources: Lift Vault (Joker sets, First Set
Last, 7th Week Protocol), The Art of Manliness and StrengthLog (myo-reps), Legion and Liftosaur (DC
Training), Muscle & Strength and Well+Good (the Bear complex). Pages that couldn't be read:
web.archive.org (unreachable), charlespoliquin.com (timed out), borgefagerli.com's myo-reps pages
(404), danjohn.net's complex PDF (connection refused).

Second search, 2026-12-10 (#1823). These were web searches, and each result was read as a snippet, not a loaded page:
- "Jim Wendler 7th week protocol training max test deload jimwendler.com" and "\"7th week protocol\" Wendler article site:jimwendler.com". No jimwendler.com page came back. The results were Lift Vault, Boostcamp, elitefts and a Tiger Droppings thread.
- "Borge Fagerli myo-reps activation set 3-5 breaths borgefagerli.com" and "Borge Fagerli myo-reps article t-nation activation set mini-sets author". No page by Fagerli himself came back. The results were StrengthLog, Coach, Fitness Volt, Barbell Medicine and The Art of Manliness.
- "John Meadows drop set \"drop the weight\" percent mountain dog program". This found the Muscle & Strength PPL published with him, elitefts posts, and a scanned older program ("drop a plate").
