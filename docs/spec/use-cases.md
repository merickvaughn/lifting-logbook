# Use cases

What the lifter does, step by step, for each critical flow. The scheme (IDs, fields, statuses, how
to change an entry) is in [README.md](README.md); the decision behind it is
[ADR-060](../adr/ADR-060-specification-catalogue.md).

A use case strings [requirements](requirements.md) and [rules](rules.md) into the steps of one job
from the [PRD](../PRD.md). Each entry names the job it serves, its actor, what must hold before it
starts, its main steps, its alternate and failure paths (numbered after the step they branch from,
so `3a` branches from step 3), and the requirement and rule entries it exercises. Steps say what the
lifter does and what the app answers, not what a control is labelled; values are in the rules the
entry links.

Every actor is the Consistent Intermediate Lifter: the PRD's other persona, the Technical Evaluator,
reads the repository and doesn't use the app. A use case whose flow isn't fully shipped is
`proposed`.

The critical flows in [`docs/testing/e2e-coverage.md`](../testing/e2e-coverage.md) each name the use
case they test.

## Contents

| # | Area |
|---|---|
| 1 | [Workout logging](#workout-logging) |
| 2 | [Planning the next session](#planning-the-next-session) |
| 3 | [Training maxes](#training-maxes) |
| 4 | [Macrocycles](#macrocycles) |
| 5 | [Tracking progress](#tracking-progress) |
| 6 | [Import](#import) |
| 7 | [Body weight and measurements](#body-weight-and-measurements) |
| 8 | [History](#history) |
| 9 | [Settings](#settings) |
| 10 | [Missing training maxes](#missing-training-maxes) |
| 11 | [Programs](#programs) |
| 12 | [Mobile and sync](#mobile-and-sync) |

---

## Workout logging

### use-case-1

**Status:** accepted · **Authority:** [J1][jobs]; [Workout logging screen][p-logging]; [Missing training max setup][p-missing-tm]

**Job:** J1 · **Actor:** the Consistent Intermediate Lifter

**Goal:** Log a workout.

**Preconditions:** The lifter is signed in and has a current macrocycle with a workout that isn't
completed or skipped.

**Main steps:**

1. The lifter selects the workout on the dashboard, opens its detail page and starts logging it.
2. For a lift with a body-weight component, the app may first ask for body weight
   ([use-case-14](#use-case-14)).
3. The app shows one lift at a time, with a marker per lift and an overview of the whole workout.
   Warm-up sets are shown for reference. Working sets are prefilled with the planned weight and
   reps, worked out from the lifter's training maxes; for a body-weight lift the app shows the
   added weight to load.
4. The lifter logs each working set's weight and reps, with an optional note. The app saves each
   set as it is logged, and the dashboard then shows the workout as completed.
5. The lifter reopens a logged set to correct it, or deletes it.
6. Once every set is logged, the lifter finishes the workout.
7. In a training week, for each lift that progresses from a rep target and whose working sets
   changed that day, the app offers the training max its heaviest logged weight points to. The
   lifter accepts or declines each offer, or leaves the rest for the end of the macrocycle. Either
   answer holds those sets, so they don't move the max again later. In the same way, a complex with
   a max of its own, on a row that doesn't hold the max, is offered the max its heaviest round
   points to.
8. If the workout logged a lift that plans from a training max and has none, the app offers to set
   one up (see [use-case-17](#use-case-17)).
9. The app returns to the dashboard and says which workout was finished. Opened again, the workout
   is read-only.

**Alternate and failure paths:**

- 1a. The workout's date has passed with nothing logged: the dashboard shows it as missed, and the
  lifter can still open and log it. A missed workout changes no training max.
- 1b. The lifter trains on another day than the planned one: they change the date the workout is
  logged on, and every view then shows the logged date.
- 3a. The lifter wants a different lift today: they add, replace or remove lifts for this workout
  (see [use-case-2](#use-case-2)).
- 4a. The weight or reps typed aren't valid: the app says which field is wrong, moves to it and
  saves nothing.
- 4b. The API refuses the set or can't be reached: the app keeps what the lifter typed and says
  the set wasn't logged, so they can log it again.
- 4c. The macrocycle was renumbered since the page loaded: the app reloads the workout at its new
  number, keeping what was typed, and writes nothing to the old one.
- 4d. A retry sends a set that was already saved, with the same values: the app returns the stored
  set and creates no second one. The same set with different values is refused as a conflict.
- 6a. The lifter stops before every set is logged: they end the workout early after confirming,
  and the unlogged sets stay unlogged.
- 7a. Nothing is offered for a lift in a test or deload week, on a row that holds the max, for a
  lift's second appearance in the workout, for a lift whose progression reads no rep target, for a
  focus lift, for a body-weight lift with no known body weight, for a lift with no training max, or
  when the offer equals its current max. The same week and row limits apply to a complex.
- 7b. Saving an answer fails: the app undoes that answer's holds and says so, so the sets still
  count at the end of the macrocycle.
- 8a. The lookup of missing training maxes fails or is slow: the lifter leaves the workout anyway.

**Exercises:** [requirement-25](requirements.md#requirement-25),
[requirement-27](requirements.md#requirement-27), [requirement-32](requirements.md#requirement-32),
[requirement-33](requirements.md#requirement-33), [requirement-34](requirements.md#requirement-34),
[requirement-35](requirements.md#requirement-35), [requirement-36](requirements.md#requirement-36),
[requirement-37](requirements.md#requirement-37), [requirement-38](requirements.md#requirement-38),
[requirement-39](requirements.md#requirement-39), [requirement-40](requirements.md#requirement-40),
[requirement-68](requirements.md#requirement-68),
[requirement-195](requirements.md#requirement-195),
[requirement-200](requirements.md#requirement-200), [rule-5](rules.md#rule-5),
[rule-6](rules.md#rule-6), [rule-49](rules.md#rule-49), [rule-54](rules.md#rule-54),
[rule-68](rules.md#rule-68), [rule-204](rules.md#rule-204), [rule-207](rules.md#rule-207),
[rule-215](rules.md#rule-215), [rule-266](rules.md#rule-266), [rule-272](rules.md#rule-272),
[rule-274](rules.md#rule-274), [rule-277](rules.md#rule-277), [rule-278](rules.md#rule-278)
<!-- cite rule-31 once accepted (#2764); cite requirement-71 once accepted (#2773) -->

### use-case-2

**Status:** accepted · **Authority:** [J1][jobs]; owner decision, [PR #186][pr-186] (2026-05-06); [Weekly sets per muscle group][p-weekly-sets]

**Job:** J1 · **Actor:** the Consistent Intermediate Lifter

**Goal:** Add, replace or remove the lifts of one workout.

**Preconditions:** The lifter is signed in and has a current macrocycle with a workout they want to
change for that day only.

**Main steps:**

1. From the workout's detail page, the lifter opens the list of the workout's lifts.
2. The lifter chooses to add a lift and searches the catalogue by any spelling of its name. Lifts
   they can do with their equipment come first, and the others say what they need.
3. The lifter picks a lift, and the app adds it to this workout.
4. The workout's detail page and logger show the added lift, and the dashboard's weekly sets per
   muscle group count its sets once they are logged. The program itself is unchanged.

**Alternate and failure paths:**

- 1a. The lifter wants to change a lift everywhere rather than in this workout: they open the
  lift's settings from the list and change its muscles, which the editor shows with where they
  come from and a reset.
- 2a. The lifter replaces a lift instead: they pick its replacement, and the app puts it in the
  replaced lift's place with its planned sets.
- 2b. The lifter removes a lift instead: the app takes it out of this workout. To bring it back,
  the lifter adds it again.
- 2c. The lift being replaced or removed is no longer listed (another tab changed the workout) and
  has no logged sets: the app refuses the change and stores nothing.
- 2d. The removed lift was a replacement for an added lift: the remove supersedes the add.
- 3a. The added lift is one the program already plans that day: the workout lists it twice, and
  the app asks whether to combine the two into one or leave them.
- 3b. Saving the change fails: the app names the lift it couldn't change and the lifter can try
  again. A renumbered macrocycle reloads at its new number instead.

**Exercises:** [requirement-14](requirements.md#requirement-14),
[requirement-27](requirements.md#requirement-27), [requirement-41](requirements.md#requirement-41),
[requirement-84](requirements.md#requirement-84), [requirement-89](requirements.md#requirement-89),
[requirement-104](requirements.md#requirement-104),
[requirement-114](requirements.md#requirement-114), [rule-98](rules.md#rule-98),
[rule-146](rules.md#rule-146), [rule-215](rules.md#rule-215)

### use-case-3

**Status:** accepted · **Authority:** [J1][jobs]; owner decision, [PR #185][pr-185] (2026-05-06); owner decision, [PR #277][pr-277] (2026-05-17); [Workout scheduling override][p-schedule]

**Job:** J1 · **Actor:** the Consistent Intermediate Lifter

**Goal:** Move a workout to another day, or skip it.

**Preconditions:** The lifter is signed in and has a current macrocycle with a workout they can't
do on its planned date.

**Main steps:**

1. The lifter selects the workout on the dashboard and opens its detail page.
2. The lifter chooses to reschedule it and picks a new date.
3. The app saves the new date. The dashboard, the macrocycle plan and the detail page show it, and
   the detail page marks the workout as rescheduled.
4. When the lifter later logs the workout, every view shows the date it was logged on.

**Alternate and failure paths:**

- 2a. The lifter won't do the workout at all: they skip it, with a reason if they like. The
  dashboard shows it as skipped, the detail page shows the reason, and the week's planned sets
  leave it out. The lifter can undo the skip.
- 2b. The date isn't written as a date: the API checks the date's format, refuses it and saves
  nothing.
- 3a. The macrocycle was renumbered since the page loaded: the app reloads at the new number and
  nothing is written to the old one.
- 3b. Saving fails: the app says so and the lifter can try again.
- 3c. The lifter later saves a new schedule: the rescheduled workout keeps its date while the
  other unlogged workouts are dated anew.

**Exercises:** [requirement-29](requirements.md#requirement-29),
[requirement-30](requirements.md#requirement-30), [requirement-31](requirements.md#requirement-31),
[requirement-32](requirements.md#requirement-32),
[requirement-114](requirements.md#requirement-114), [rule-146](rules.md#rule-146),
[rule-202](rules.md#rule-202), [rule-204](rules.md#rule-204), [rule-207](rules.md#rule-207),
[rule-215](rules.md#rule-215) <!-- impossible dates are accepted: #2769 -->

## Planning the next session

### use-case-4

**Status:** accepted · **Authority:** [J2][jobs]; [Cycle dashboard screen][p-dashboard]; [Training max precision standard][s-precision]

**Job:** J2 · **Actor:** the Consistent Intermediate Lifter

**Goal:** See what to lift, and at what weight, next session.

**Preconditions:** The lifter is signed in and has a current macrocycle and training maxes for its
lifts.

**Main steps:**

1. The lifter opens the dashboard. The current week is open, and each workout shows its date and
   its planned sets, with weights worked out from the lifter's training maxes.
2. The lifter opens the next workout's detail page. The app lists its planned lifts, each with its
   warm-up and working sets at weights the lifter can load.
3. For a lift with a body-weight component, the app shows the added weight to load, worked out from
   the weigh-in on the workout's own date.
4. The lifter opens a lift from the workout to see its current training max, its training max
   history and the sets logged for it before.

**Alternate and failure paths:**

- 1a. The workout has a lift with no training max: it shows no planned weight, and the lifter can
  set a training max up (see [use-case-17](#use-case-17)).
- 2a. The workout plans a complex and one of its lifts has no training max: the complex shows
  unplanned, with an offer to set the missing training max.
- 2b. A lift needs equipment the lifter doesn't have: the app marks what it needs and offers lifts
  they can do as swaps.
- 3a. No weigh-in is recorded for the workout's date: the app says body weight is not logged.
- 4a. The lifter wants a weight for another number of reps: they open the rep max calculator,
  which estimates it from one set and saves nothing.

**Exercises:** [requirement-24](requirements.md#requirement-24),
[requirement-26](requirements.md#requirement-26), [requirement-27](requirements.md#requirement-27),
[requirement-29](requirements.md#requirement-29), [requirement-35](requirements.md#requirement-35),
[requirement-36](requirements.md#requirement-36), [requirement-64](requirements.md#requirement-64),
[requirement-103](requirements.md#requirement-103),
[requirement-107](requirements.md#requirement-107),
[requirement-195](requirements.md#requirement-195),
[requirement-219](requirements.md#requirement-219), [rule-5](rules.md#rule-5),
[rule-6](rules.md#rule-6), [rule-15](rules.md#rule-15), [rule-16](rules.md#rule-16),
[rule-17](rules.md#rule-17), [rule-66](rules.md#rule-66), [rule-277](rules.md#rule-277),
[rule-278](rules.md#rule-278)

## Training maxes

### use-case-5

**Status:** accepted · **Authority:** [J2][jobs]; [Training max management][p-tm]; [Training max precision standard][s-precision]

**Job:** J2 · **Actor:** the Consistent Intermediate Lifter

**Goal:** Edit training maxes directly.

**Preconditions:** The lifter is signed in and has training maxes for their program.

**Main steps:**

1. The lifter opens the training maxes page.
2. The app shows each lift's training max with its unit and the date it was last updated, and also
   converted when it is stored in a unit other than the lifter's preferred one.
3. The lifter edits one or more training maxes in place.
4. The lifter saves, and the app saves every edit at once, at full precision, in each max's stored
   unit. The edit writes no history entry.
5. The next workouts plan from the new training maxes.

**Alternate and failure paths:**

- 3a. A lift has no training max: the lifter gives it one here (see [use-case-17](#use-case-17)).
- 3b. The lifter isn't sure of a max: they open the rep max calculator, which estimates from one
  set and saves nothing.
- 4a. An edited training max isn't a positive number: the app refuses it and saves nothing.
- 4b. Saving fails: the app says so, and the stored maxes are unchanged.

**Exercises:** [requirement-26](requirements.md#requirement-26),
[requirement-60](requirements.md#requirement-60), [requirement-61](requirements.md#requirement-61),
[requirement-62](requirements.md#requirement-62), [requirement-64](requirements.md#requirement-64),
[rule-1](rules.md#rule-1), [rule-15](rules.md#rule-15), [rule-92](rules.md#rule-92)

### use-case-6

**Status:** accepted · **Authority:** [J2][jobs]; [PRD success metric: training max updated correctly][metrics]; [Lift progression types][p-progression]; [ADR-017][adr-017]

**Job:** J2 · **Actor:** the Consistent Intermediate Lifter

**Goal:** Recalculate training maxes from logged sets.

**Preconditions:** The lifter is signed in and has a current macrocycle with logged sets. No web
screen offers this on its own. When the lifter starts the next macrocycle
([use-case-9](#use-case-9)), the web app recalculates as the end of the macrocycle instead, which
can move a lift the program doesn't plan differently.

**Main steps:**

1. With no web screen to do it, the lifter asks the API directly to recalculate the program's
   training maxes.
2. The app reads the current macrocycle's logged sets and moves each lift's training max by the
   lift's progression and the type of week, counting only sets logged after the max was last
   updated.
3. The app saves the new training maxes and adds a training max history entry for each lift whose
   max changed.
4. The API answers with the training maxes, the lifts whose max would have gone down, and the lifts
   it skipped.

**Alternate and failure paths:**

- 1a. The lifter asks again with no new sets: no max moves a second time.
- 1b. The program doesn't exist: the API refuses the request.
- 2a. A new max would be lower than the current one: the max stays, and the lift is flagged with
  its current and proposed weights for the lifter to review.
- 2b. The week is a deload week: no max moves. In a test week a max is set from the lifter's
  attempt instead.
- 2c. A lift has logged sets but no training max: the app skips it and lists it (see
  [use-case-17](#use-case-17)).
- 2d. A set was held when the lifter answered a training max offer on finishing the workout
  ([use-case-1](#use-case-1) step 7), done in a complex, or done under a modification that moves
  no max: it moves no max.

**Exercises:** [requirement-17](requirements.md#requirement-17),
[requirement-18](requirements.md#requirement-18), [requirement-65](requirements.md#requirement-65),
[rule-2](rules.md#rule-2), [rule-23](rules.md#rule-23), [rule-30](rules.md#rule-30),
[rule-32](rules.md#rule-32), [rule-33](rules.md#rule-33), [rule-38](rules.md#rule-38),
[rule-40](rules.md#rule-40), [rule-41](rules.md#rule-41), [rule-43](rules.md#rule-43),
[rule-44](rules.md#rule-44), [rule-45](rules.md#rule-45), [rule-46](rules.md#rule-46),
[rule-48](rules.md#rule-48), [rule-49](rules.md#rule-49), [rule-50](rules.md#rule-50),
[rule-52](rules.md#rule-52), [rule-53](rules.md#rule-53), [rule-91](rules.md#rule-91)
<!-- cite rule-31 and rule-47 once accepted (#2764) -->

### use-case-7

**Status:** accepted · **Authority:** [J3][jobs]; [ADR-017][adr-017]; [Training max management][p-tm]

**Job:** J3 · **Actor:** the Consistent Intermediate Lifter

**Goal:** Review training max history and mark a PR.

**Preconditions:** The lifter is signed in, and at least one macrocycle has closed or the training
maxes have been recalculated.

**Main steps:**

1. The lifter opens the training maxes page.
2. The app shows the training max history, newest first: each change with its lift, weight and
   date, and whether it came from a test week.
3. The lifter narrows the list to one lift, or to entries marked as a PR, from a test week, or
   with the goal met.
4. The lifter marks an entry as a PR, or as meeting a goal. The app saves only that flag; the
   entry's weight and date never change.
5. The lifter removes a flag they set by mistake.

**Alternate and failure paths:**

- 2a. There is no history yet: the app says entries are recorded when a macrocycle starts or the
  maxes are recalculated.
- 3a. No entry matches the filters: the app says so.
- 4a. Saving the flag fails: the app names the entry it couldn't change, and the flag stays as it
  was.
- 4b. The entry doesn't exist (another device removed it): the app refuses the change.

**Exercises:** [requirement-365](requirements.md#requirement-365), [rule-91](rules.md#rule-91),
[rule-92](rules.md#rule-92), [rule-93](rules.md#rule-93)

## Macrocycles

### use-case-8

**Status:** accepted · **Authority:** [J2][jobs]; [Onboarding program-first lift seeding][p-seeding]; [Onboarding any-lift max estimation][p-any-lift]; [Initial training max discovery][p-discovery]

**Job:** J2 · **Actor:** the Consistent Intermediate Lifter

**Goal:** Set up the first macrocycle.

**Preconditions:** The lifter is signed in and has no current macrocycle and no training maxes.

**Main steps:**

1. The lifter opens the macrocycle page, and the app sends them to onboarding.
2. The lifter chooses how to enter maxes: estimate from a recent set, test a max, type a one-rep
   max, type training maxes, or import a file.
3. The lifter ticks the equipment they own, when the app asks.
4. The lifter chooses a program from the catalogue.
5. The lifts step starts with the program's lifts. The lifter enters a weight for each, and reps
   for a method that uses a set, and can add any catalogue or custom lift or remove a row. When
   estimating from a set, the app explains the formula and advises keeping the reps low.
6. The app shows the training max it worked out for each lift.
7. The lifter confirms. The app saves the training maxes for the chosen program, starts the first
   macrocycle and opens its dashboard.

**Alternate and failure paths:**

- 1a. The lifter already has a current macrocycle: the app opens its dashboard instead.
- 1b. The lifter has training maxes but no current macrocycle: the app offers to start the next
  macrocycle (see [use-case-9](#use-case-9)).
- 3a. The lifter skips the equipment step, or saving it fails: they can try again or skip it and
  set equipment later.
- 5a. The lifter imports a file: its rows replace the program's seeded lifts.
- 5b. The lifter goes back and chooses another program: the lifts they entered are kept.
- 5c. A row has no weight, or no reps for a method that uses a set: the lifter can't continue
  until it is fixed.
- 7a. Starting the macrocycle fails: the app says so, and the lifter can confirm again.
- 7b. Saving the training maxes fails after the macrocycle starts: the lifter still reaches the
  dashboard and can set the maxes on the training maxes page (see [use-case-5](#use-case-5)).

**Exercises:** [requirement-19](requirements.md#requirement-19),
[requirement-23](requirements.md#requirement-23), [requirement-72](requirements.md#requirement-72),
[requirement-73](requirements.md#requirement-73), [requirement-74](requirements.md#requirement-74),
[requirement-75](requirements.md#requirement-75), [requirement-76](requirements.md#requirement-76),
[requirement-77](requirements.md#requirement-77),
[requirement-102](requirements.md#requirement-102), [rule-3](rules.md#rule-3),
[rule-13](rules.md#rule-13), [rule-18](rules.md#rule-18), [rule-19](rules.md#rule-19),
[rule-20](rules.md#rule-20)

### use-case-9

**Status:** accepted · **Authority:** [J2][jobs]; owner decision, [#1550][i-1550] (2026-12-01); owner decision, [PR #2334][pr-2334] (2026-12-14); [ADR-042][adr-042]

**Job:** J2 · **Actor:** the Consistent Intermediate Lifter

**Goal:** Start the next macrocycle.

**Preconditions:** The lifter is signed in and has a current macrocycle, finished or not.

**Main steps:**

1. On the dashboard, the lifter chooses to go on to the next macrocycle.
2. The app shows a review of what the next macrocycle starts with: its program, the training max
   for each lift and where it comes from, the start date and schedule, the training phase, the
   focus blocks and the strength goals.
3. The lifter changes any part they want, and comes back to the review.
4. The app says the start ends the current macrocycle, how many of its workouts were logged, and
   that the training maxes will be recalculated from its sets. The lifter starts.
5. The app closes the current macrocycle, recalculates the training maxes from its sets as the end
   of the macrocycle (much as in [use-case-6](#use-case-6)), and starts the next macrocycle with
   the next number, its workouts dated from the start date by the schedule.
6. The app shows the training maxes before and after, in place of the old macrocycle's grid, and
   links to the new macrocycle.

**Alternate and failure paths:**

- 1a. The lifter has no current macrocycle but has training maxes: the macrocycle page offers the
  same review. With no training maxes, the lifter is sent to onboarding
  (see [use-case-8](#use-case-8)).
- 2a. The review can't load the training maxes: the app says so and the lifter can try again.
- 3a. The lifter chooses another program: starting then asks for confirmation that it switches
  their active program.
- 3b. A typed training max isn't a positive number: the lifter can't start until it is fixed.
- 4a. Another tab or device already moved on: the app writes nothing. On the dashboard it says so;
  from the macrocycle page it opens the macrocycle that is now current.
- 4b. Starting fails: the app says so, and the lifter can start again.
- 5a. A recalculated max would go down: it stays as it is.

**Exercises:** [requirement-15](requirements.md#requirement-15),
[requirement-19](requirements.md#requirement-19), [requirement-20](requirements.md#requirement-20),
[requirement-23](requirements.md#requirement-23), [requirement-28](requirements.md#requirement-28),
[requirement-29](requirements.md#requirement-29), [requirement-61](requirements.md#requirement-61),
[requirement-65](requirements.md#requirement-65), [rule-44](rules.md#rule-44),
[rule-91](rules.md#rule-91), [rule-198](rules.md#rule-198), [rule-199](rules.md#rule-199),
[rule-201](rules.md#rule-201), [rule-209](rules.md#rule-209), [rule-210](rules.md#rule-210),
[rule-211](rules.md#rule-211) <!-- cite rule-96 once accepted (#2764) -->

## Tracking progress

### use-case-10

**Status:** accepted · **Authority:** [J3][jobs]; [Cycle dashboard screen][p-dashboard]; [Weekly sets per muscle group][p-weekly-sets]

**Job:** J3 · **Actor:** the Consistent Intermediate Lifter

**Goal:** Check progress through the macrocycle.

**Preconditions:** The lifter is signed in and has a current macrocycle with some workouts logged.

**Main steps:**

1. The lifter opens the macrocycle page, which opens the active macrocycle's dashboard.
2. The app shows how many of the macrocycle's workouts are completed out of its total, and every
   week with its workouts, grouped under mesocycle headings when the program has more than one.
3. Each workout shows whether it is completed, upcoming, missed or skipped.
4. The open week shows the planned and done sets per muscle group, which the lifter can switch to
   movement patterns.
5. The lifter opens a lift from a workout to see its training max history and every set logged
   for it, and checks training max history and strength goals for longer trends (see
   [use-case-7](#use-case-7) and [use-case-11](#use-case-11)).

**Alternate and failure paths:**

- 1a. The lifter asks for a macrocycle number other than the current one: the app shows a
  not-found page.
- 1b. There is no current macrocycle: the app sends the lifter to onboarding or offers the next
  macrocycle (see [use-case-9](#use-case-9)).
- 2a. The lifter opens a week other than the current one, or closes the current one: the app shows
  that week's workouts, or hides the current week's.
- 3a. A workout's date passed with nothing logged: it shows as missed and can still be logged.
- 4a. A lift has no muscles: the table lists it as not counted.

**Exercises:** [requirement-22](requirements.md#requirement-22),
[requirement-23](requirements.md#requirement-23), [requirement-24](requirements.md#requirement-24),
[requirement-25](requirements.md#requirement-25),
[requirement-113](requirements.md#requirement-113),
[requirement-114](requirements.md#requirement-114),
[requirement-115](requirements.md#requirement-115),
[requirement-116](requirements.md#requirement-116),
[requirement-219](requirements.md#requirement-219),
[requirement-220](requirements.md#requirement-220), [rule-138](rules.md#rule-138),
[rule-143](rules.md#rule-143), [rule-146](rules.md#rule-146), [rule-147](rules.md#rule-147),
[rule-207](rules.md#rule-207)

### use-case-11

**Status:** accepted · **Authority:** [J3][jobs]; [Strength goal tracking][p-goals]

**Job:** J3 · **Actor:** the Consistent Intermediate Lifter

**Goal:** Set and track strength goals.

**Preconditions:** The lifter is signed in and has training maxes for their program.

**Main steps:**

1. The lifter opens the strength goals page. The app shows a card per lift with its training max.
2. The lifter sets a goal for a lift: an absolute weight, or a multiple of body weight.
3. For a body-weight goal, the app uses the lifter's latest weigh-in. The lifter can record a
   weigh-in for today on the same page.
4. The app saves the goal and shows progress as the training max as a percentage of the goal.
5. The lifter later changes the goal or removes it.

**Alternate and failure paths:**

- 1a. The lifter sets goals while reviewing the next macrocycle (see [use-case-9](#use-case-9)): the
  progress is worked out from the maxes the macrocycle will start from.
- 1b. A goal belongs to a lift with no card: the app lists it apart, and the lifter can remove it.
- 2a. The target weight or multiple isn't a positive number: the app says so and saves nothing.
- 3a. No weigh-in is recorded: no goal shows progress, whether it is a weight or a multiple of body
  weight.
- 3b. The weigh-in typed isn't a positive number: the app refuses it.
- 4a. Saving or removing the goal fails: the app says so on that lift's card, and the stored goal is
  unchanged.

**Exercises:** [requirement-78](requirements.md#requirement-78),
[requirement-79](requirements.md#requirement-79), [requirement-80](requirements.md#requirement-80),
[requirement-145](requirements.md#requirement-145), [rule-185](rules.md#rule-185),
[rule-186](rules.md#rule-186), [rule-272](rules.md#rule-272)
<!-- absolute goals should show progress: #2771 -->

## Import

### use-case-12

**Status:** accepted · **Authority:** [J1][jobs]; [Smart file import][p-smart-import]; [Import macrocycle assignment][p-macro-import]

**Job:** J1 · **Actor:** the Consistent Intermediate Lifter

**Goal:** Import lift records from a CSV file.

**Preconditions:** The lifter is signed in and has a CSV file of lift records, for example from a
spreadsheet they kept before using the app.

**Main steps:**

1. The lifter opens the import page, chooses which program the import goes into, and chooses the
   file.
2. The app reads the file and says what it decided the file holds, how sure it is, why, and what
   else it could be.
3. The lifter accepts the app's reading of the file's columns, or maps a column to the field they
   mean.
4. The app lists the lift names in the file; the lifter leaves rows out, or points a name at the
   lift they mean.
5. For each spelling the lifter pointed at a lift, they choose whether the app remembers it for
   later imports; remembering is the default.
6. The app groups the sets into suggested macrocycles, each with a status, and the lifter accepts or
   changes the grouping, sending any sets that belong to no program to workouts outside any program.
7. The app shows a preview of what saving would add, change and skip, with before and after values
   for changes; a row the app already holds, or that repeats an earlier row, shows as skipped.
8. The lifter saves the import.
9. The app writes the sets and reports the result, listing the lifts it wrote sets for that still
   have no training max.
10. The lifter sets up those maxes, or leaves them for later ([use-case-17](#use-case-17)).

**Alternate and failure paths:**

- 1a. The lifter imports from a Google Sheets link instead of a file and chooses which tabs to
  bring in.
- 1b. The file is over the size or row limit: the app refuses it and says so; nothing is saved.
- 2a. The app isn't sure what the file holds: the lifter picks the destination or skips the file;
  the app never routes it alone.
- 2b. The file holds training maxes, strength goals, a program, complexes, custom lifts, groups,
  day groups or equipment instead: the import continues for that kind of data.
- 6a. The lifter asks a language model for grouping suggestions: the app sends each set's date,
  lift, set number, weight and reps; the import's date and whether the file is the app's own
  export; the programs it knows, with their lengths and workout counts; and its own suggested
  grouping with what it flagged there (lone sessions, unnumbered ones, conflicts). The lifter's own
  lift and program names are replaced by placeholders, and each set's notes are sent only if the
  lifter opts in. Only a file too large to send whole has some sessions cut to their top set per
  lift. The lifter can ignore what comes back.
- 6b. The file is still too large after that cut: the app sends nothing and says so.
- 6c. The last suggested macrocycle is still running: the lifter continues it as the current
  macrocycle.
- 7a. A row's notes mark it as a one-rep max: the preview shows it as a training max for that lift,
  not a set, unless it is a set outside any program.
- 7b. The lifter runs the import as a dry run: the app reports what saving would do and saves
  nothing.
- 7c. The lifter chooses to replace existing data (all of it, only imported data, or a date range):
  the app shows counts of what would be removed and saves a backup before removing it. If the counts
  have changed since the lifter confirmed them, or the backup fails, nothing is removed.
- 8a. Another import is already being saved, or macrocycles are being renumbered: the app refuses
  the save with a conflict error and writes nothing.
- 8b. The lifter imports the same file again: nothing is duplicated, even where the file spells a
  lift several ways.
- 9a. The lifter later undoes the import from History or the training maxes page: the app removes
  what it added and restores what it changed. A training max, strength goal, complex, custom lift
  or group edited since the import is left as it is; the sets the import wrote are removed even if
  edited since. The app says how many rows it removed and how many it restored.
- 9b. The lifter undoes an import from the import wizard after it was undone elsewhere: the app
  says there was nothing left to undo, not that the undo failed, and no longer offers Undo for it.

**Exercises:** [requirement-69](requirements.md#requirement-69),
[requirement-170](requirements.md#requirement-170),
[requirement-171](requirements.md#requirement-171),
[requirement-172](requirements.md#requirement-172),
[requirement-173](requirements.md#requirement-173),
[requirement-174](requirements.md#requirement-174),
[requirement-176](requirements.md#requirement-176),
[requirement-177](requirements.md#requirement-177),
[requirement-178](requirements.md#requirement-178),
[requirement-180](requirements.md#requirement-180),
[requirement-181](requirements.md#requirement-181),
[requirement-182](requirements.md#requirement-182),
[requirement-183](requirements.md#requirement-183),
[requirement-185](requirements.md#requirement-185),
[requirement-191](requirements.md#requirement-191),
[requirement-232](requirements.md#requirement-232), [rule-232](rules.md#rule-232),
[rule-234](rules.md#rule-234), [rule-235](rules.md#rule-235), [rule-236](rules.md#rule-236),
[rule-237](rules.md#rule-237), [rule-238](rules.md#rule-238), [rule-239](rules.md#rule-239),
[rule-240](rules.md#rule-240), [rule-242](rules.md#rule-242), [rule-243](rules.md#rule-243),
[rule-244](rules.md#rule-244), [rule-245](rules.md#rule-245), [rule-246](rules.md#rule-246)
<!-- requirement-175 and requirement-184: see #2772 --> <!-- requirement-179: see #2770 -->

## Body weight and measurements

### use-case-13

**Status:** accepted · **Authority:** [J4][jobs]; [Body weight history][p-body-weight]; [Body measurement tracking][p-measurements]

**Job:** J4 · **Actor:** the Consistent Intermediate Lifter

**Goal:** Log body weight.

**Preconditions:** The lifter is signed in.

**Main steps:**

1. The lifter opens History and goes to their measurements ([use-case-15](#use-case-15) step 6).
2. The app shows a chart of their body weight and a list of weigh-ins, newest first, in the lifter's
   unit.
3. The lifter records a weigh-in for a date.
4. The app saves it as that date's only weigh-in, replacing any weigh-in already on that date, and
   shows it in the chart and the list.
5. The lifter edits or deletes a weigh-in in the list, and the app updates the chart and list.
6. Every other place that reads body weight (a strength goal, [use-case-11](#use-case-11); a
   bodyweight lift in a workout, [use-case-14](#use-case-14); the calendar) uses the weigh-in for
   the date it needs, or the latest by date.

**Alternate and failure paths:**

- 3a. The lifter records the weigh-in on the strength goals page instead, for today
  ([use-case-11](#use-case-11) step 3).
- 3b. The lifter records the weigh-in at the start of a workout with a bodyweight lift
  ([use-case-14](#use-case-14)).
- 3c. An API client records body weight as a measurement: it is the same weigh-in the list shows.
  The measurements form in the app leaves weight out.
- 3d. The API refuses the weight or the date: the app shows the API's reason and keeps what the
  lifter typed.
- 3e. The lifter has the app find weigh-ins written in set notes, and saves the ones they tick
  ([requirement-147](requirements.md#requirement-147)).
- 6a. A weigh-in is recorded with an earlier date than the newest one: the latest weigh-in is still
  the newest by date, not the last recorded.

**Exercises:** [requirement-34](requirements.md#requirement-34),
[requirement-79](requirements.md#requirement-79),
[requirement-145](requirements.md#requirement-145),
[requirement-146](requirements.md#requirement-146),
[requirement-147](requirements.md#requirement-147),
[requirement-154](requirements.md#requirement-154), [rule-272](rules.md#rule-272),
[rule-274](rules.md#rule-274), [rule-275](rules.md#rule-275), [rule-276](rules.md#rule-276)

### use-case-14

**Status:** accepted · **Authority:** [J4][jobs]; [Workout logging screen][p-logging]; [Body weight history][p-body-weight]; [ADR-043][adr-043]

**Job:** J4 · **Actor:** the Consistent Intermediate Lifter

**Goal:** Log a lift with a body-weight component.

**Preconditions:** The lifter is signed in and has a workout due that includes a lift with a
body-weight component, such as weighted chin-ups or dips, which has a training max.

**Main steps:**

1. The lifter opens the workout.
2. The workout's date has no weigh-in, so the app asks for the lifter's body weight before showing
   the lifts.
3. The lifter enters their body weight, and the app saves it as that date's weigh-in.
4. For the bodyweight lift, the app shows the added weight to load, worked out from the planned
   total load and the body weight ([rule-277](rules.md#rule-277), [rule-278](rules.md#rule-278)).
5. The lifter logs each set as the added weight they lifted, with its reps, as in any workout
   ([use-case-1](#use-case-1)); the app stores the body weight with each set.
6. When the macrocycle ends, the app progresses the lift's training max on total load: each set's
   added weight plus the body weight logged with it.

**Alternate and failure paths:**

- 2a. The workout's date already has a weigh-in: the app uses it and doesn't ask.
- 2b. The workout is already logged, so it opens read-only: the app doesn't ask, and where that date
  has no weigh-in it says body weight is not logged.
- 3a. The weight is outside the bounds a rule sets, or not a number: the app refuses it and asks
  again.
- 3b. Saving the weigh-in fails: the app keeps the lifter on the body-weight step with an error, and
  they try again.
- 3c. The lifter typed the wrong body weight: they correct it in the workout, which replaces that
  date's weigh-in and changes the added weights shown.
- 6a. A later weigh-in on another date doesn't change the total load of sets already logged.

**Exercises:** [requirement-34](requirements.md#requirement-34),
[requirement-35](requirements.md#requirement-35),
[requirement-37](requirements.md#requirement-37),
[requirement-39](requirements.md#requirement-39), [requirement-65](requirements.md#requirement-65),
[requirement-145](requirements.md#requirement-145), [rule-52](rules.md#rule-52),
[rule-272](rules.md#rule-272), [rule-274](rules.md#rule-274), [rule-277](rules.md#rule-277),
[rule-278](rules.md#rule-278)

## History

### use-case-15

**Status:** accepted · **Authority:** [J3][jobs]; [ADR-017][adr-017]; [Import macrocycle assignment][p-macro-import]

**Job:** J3 · **Actor:** the Consistent Intermediate Lifter

**Goal:** Review logged sets and training max history together.

**Preconditions:** The lifter is signed in and has logged or imported sets.

**Main steps:**

1. The lifter opens History.
2. The app shows the active program's logged sets, newest first, together with sets from workouts
   outside any program; each set shows the training max it was lifted against and its share of it,
   and the lifter's best set for each lift is marked.
3. The lifter searches the sets or filters them to one lift.
4. The lifter switches to the timeline, and the app shows each lift's training max changes, newest
   first.
5. The lifter switches to macrocycles, and the app lists the program's macrocycles with the imports
   that can be undone.
6. The lifter switches to measurements, and the app shows their weigh-ins and other measurements
   ([use-case-13](#use-case-13)).

**Alternate and failure paths:**

- 1a. The lifter has more than one program: they choose which program's history to show.
- 1b. The lifter has no program: History shows only their workouts outside any program.
- 2a. Part of the history can't be read: the app shows what it could read and says the rest is
  usually back after a refresh.
- 5a. The lifter undoes an import, as in [use-case-12](#use-case-12) 9a.

**Exercises:** [requirement-19](requirements.md#requirement-19),
[requirement-21](requirements.md#requirement-21),
[requirement-146](requirements.md#requirement-146),
[requirement-169](requirements.md#requirement-169), [rule-91](rules.md#rule-91),
[rule-93](rules.md#rule-93), [rule-94](rules.md#rule-94) <!-- requirement-179: see #2770 -->

## Settings

### use-case-16

**Status:** accepted · **Authority:** [J2][jobs]; [Training max management][p-tm]; [Body measurement tracking][p-measurements]; [Training max precision standard][s-precision]

**Job:** J2 · **Actor:** the Consistent Intermediate Lifter

**Goal:** Change the weight unit and rounding.

**Preconditions:** The lifter is signed in.

**Main steps:**

1. The lifter opens Settings and chooses the units section.
2. The app shows the weight unit and length unit in use; a lifter who never chose one sees the
   defaults.
3. The lifter changes the weight unit from pounds to kilograms, and saves.
4. The app saves the choice and says when it was saved. Every weight is now shown in kilograms;
   nothing stored changes, and a training max stored in pounds is shown converted.
5. The lifter opens weight rounding and chooses their default weight increment.
6. The app saves it as the step for any lift with no increment of its own: rows the lifter adds to
   a custom program from then on, progression, workouts outside any program and focus blocks. It
   rounds no training max.

**Alternate and failure paths:**

- 3a. The lifter picks a length unit of their own: lengths follow it instead of the weight unit.
- 4a. The API refuses the value or can't be reached: the app shows an error and keeps the previous
  setting.

**Exercises:** [requirement-62](requirements.md#requirement-62),
[requirement-193](requirements.md#requirement-193),
[requirement-195](requirements.md#requirement-195), [rule-1](rules.md#rule-1),
[rule-5](rules.md#rule-5), [rule-284](rules.md#rule-284)

## Missing training maxes

### use-case-17

**Status:** accepted · **Authority:** [J2][jobs]; [Missing training max setup][p-missing-tm]

**Job:** J2 · **Actor:** the Consistent Intermediate Lifter

**Goal:** Set up a missing training max.

**Preconditions:** The lifter is signed in, and has logged or imported sets of a lift that plans
from a training max but has none.

**Main steps:**

1. The lifter finishes a workout that logged such a lift.
2. The app looks up the lifts the workout logged that have no training max, and offers to set each
   up, prefilled with an estimate from the lift's recent sets when one can be made.
3. The lifter confirms the estimate or types another weight, and sets the max up.
4. The app saves the training max and moves to the next lift, then leaves the workout once every
   lift is answered.

**Alternate and failure paths:**

- 1a. The lifter opens the training maxes page instead: it lists the lifts without a training max,
  each with its estimate, and the hidden lifts apart.
- 1b. An import has just written sets of such lifts: its result lists them, except those the lifter
  said not to ask about.
- 2a. The lookup fails or is slow: the app leaves the workout at once without asking.
- 2b. The lift has no usable recent set: the app offers it with no estimate, and the lifter types a
  weight.
- 3a. The lifter says not to ask about a lift: the app stops asking about it everywhere and lists it
  as hidden on the training maxes page, where they can ask about it again.
- 3b. The lifter leaves the offer without answering: nothing is saved, and the lift is offered again
  next time.
- 3c. The weight is not a positive number: the app refuses it and saves nothing.
- 4a. Saving fails: the app keeps the weight and shows the error on that lift.

**Exercises:** [requirement-40](requirements.md#requirement-40),
[requirement-61](requirements.md#requirement-61), [requirement-66](requirements.md#requirement-66),
[requirement-67](requirements.md#requirement-67), [requirement-68](requirements.md#requirement-68),
[requirement-69](requirements.md#requirement-69), [requirement-70](requirements.md#requirement-70),
[rule-19](rules.md#rule-19), [rule-21](rules.md#rule-21), [rule-22](rules.md#rule-22)
<!-- cite requirement-71 once accepted (#2773) -->

## Programs

### use-case-18

**Status:** accepted · **Authority:** [J2][jobs]; owner decision, [PR #255][pr-255] (2026-05-15); [ADR-048][adr-048]

**Job:** J2 · **Actor:** the Consistent Intermediate Lifter

**Goal:** Create or edit a custom program.

**Preconditions:** The lifter is signed in.

**Main steps:**

1. The lifter opens Programs and starts a new program in the editor.
2. The lifter names it and adds rows: for each workout day, a lift, the block week, sets, reps and
   load.
3. The lifter sets the program's length, or leaves it unset to run one block.
4. The lifter saves the program.
5. The app checks the rows and the length and saves the program to the lifter's custom programs.
6. To run the program, the lifter saves and switches to it in one step. The app switches without
   asking for confirmation and opens the program's macrocycle.

**Alternate and failure paths:**

- 1a. The lifter clones a built-in program as a starting point instead of a blank one.
- 1b. The lifter edits one of their custom programs and saves the change; when the change moves the
  number of workouts, the app re-dates the current macrocycle's remaining workouts.
- 1c. The lifter deletes one of their custom programs and confirms: the app removes it from their
  programs, or says why it couldn't and keeps it.
- 5a. A row is out of range (week, sets, reps or load) or the length is outside its limits or
  shorter than the block: the app refuses the program and says what to fix.
- 5b. An edit would end the current macrocycle before a workout already logged or skipped in it: the
  API refuses it and nothing changes.

**Exercises:** [requirement-16](requirements.md#requirement-16),
[requirement-30](requirements.md#requirement-30), [rule-84](rules.md#rule-84),
[rule-86](rules.md#rule-86), [rule-88](rules.md#rule-88), [rule-89](rules.md#rule-89),
[rule-90](rules.md#rule-90)

### use-case-19

**Status:** accepted · **Authority:** [J2][jobs]; [PRD overview: program support][prd-overview]; [ADR-042][adr-042]

**Job:** J2 · **Actor:** the Consistent Intermediate Lifter

**Goal:** Switch to another program.

**Preconditions:** The lifter is signed in and has finished onboarding.

**Main steps:**

1. The lifter opens Programs and browses the built-in program catalogue.
2. The lifter chooses a built-in program and asks to switch to it.
3. The app asks them to confirm, saying their lift history and training maxes are kept.
4. The lifter confirms.
5. The app makes it the active program. If the lifter has never run it, the app starts its first
   macrocycle; otherwise it returns to that program's current macrocycle.
6. The app opens the program's macrocycle dashboard, with each workout's scheduled date.

**Alternate and failure paths:**

- 2a. The lifter wants one of their own programs: the browse list holds only built-in ones, so they
  save and switch to it from the program editor ([use-case-18](#use-case-18) step 6).
- 5a. The lifter has a training schedule: the app says the workout dates were spread by that
  schedule, and the lifter goes on to the macrocycle or closes the dialog.
- 5b. The switch fails: the app keeps the dialog open with the error, and the lifter can try again
  or cancel. The active program is unchanged.
- 5c. The program named isn't the lifter's own or a built-in one: the API refuses it, and doesn't
  confirm that another lifter's program by that id exists.

**Exercises:** [requirement-5](requirements.md#requirement-5),
[requirement-15](requirements.md#requirement-15), [requirement-19](requirements.md#requirement-19),
[requirement-28](requirements.md#requirement-28), [requirement-29](requirements.md#requirement-29)

### use-case-23

**Status:** accepted · **Authority:** [Proposed additions][p-proposed-additions]; owner decision, [#2846][i-2846] (2026-12-23)

**Job:** J3 · **Actor:** the Consistent Intermediate Lifter

**Goal:** Take lifts out of a program without losing them, and bring one back later.

**Preconditions:** The lifter has a custom program with planned rows.

**Main steps:**

1. The lifter opens the program in the editor.
2. On a planned row, the lifter chooses to move it to proposed additions. The row leaves every week
   of the plan, and an entry naming its lift, this program and its day appears in the Proposed
   additions section.
3. The lifter saves the program. The plan no longer has the row, and the entry is kept.
4. Later, the lifter opens the editor again and sees the entry first in Proposed additions, since it
   names this program.
5. The lifter promotes the entry. Its lift is added to the day the entry names, in every week, with
   the editor's defaults for a new lift.
6. The lifter adjusts its sets and reps and saves. The entry is gone from the list.

**Alternate and failure paths:**

- 2a. The lifter adds an entry by hand instead, choosing a lift and, if they want, a program, a day
  and a note. It is saved at once, without saving the program.
- 3a. The program saves but the list can't be updated: the editor says so and offers to try again;
  the program change stands.
- 4a. The program the entry named was deleted: the entry stays, with no program or day.
- 5a. The entry names another program or no day: the lifter picks the day.
- 5b. The lifter leaves the editor without saving: the plan and the list are as they were.

**Exercises:** [requirement-237](requirements.md#requirement-237),
[requirement-238](requirements.md#requirement-238),
[requirement-239](requirements.md#requirement-239),
[requirement-242](requirements.md#requirement-242),
[requirement-243](requirements.md#requirement-243)

## Mobile and sync

### use-case-20

**Status:** accepted · **Authority:** [J5][jobs]; [ADR-050][adr-050]

**Job:** J5 · **Actor:** the Consistent Intermediate Lifter

**Goal:** Use the same account in a phone's browser and on the desktop.

**Preconditions:** The lifter has an account and has logged on the desktop web app.

**Main steps:**

1. At the gym, the lifter opens the web app in their phone's browser and signs in with the same
   account.
2. The app shows the same programs, workouts, training maxes and history as on the desktop, and the
   lifter logs a workout there ([use-case-1](#use-case-1)).
3. Back at the desktop, the lifter opens the app and sees the workout they logged on the phone, with
   no export or import.

**Alternate and failure paths:**

- 1a. The lifter isn't signed in on that device: the app sends them to sign in first.
- 2a. A set is sent twice, for example after a dropped connection and a retry: the API handles it
  as in [use-case-1](#use-case-1) 4d.

**Exercises:** [requirement-1](requirements.md#requirement-1),
[requirement-197](requirements.md#requirement-197),
[requirement-200](requirements.md#requirement-200), [rule-266](rules.md#rule-266)

### use-case-21

**Status:** proposed · **Authority:** [J5][jobs]; [PRD success metric: mobile availability][metrics]; [ADR-051][adr-051]

**Job:** J5 · **Actor:** the Consistent Intermediate Lifter

**Goal:** Log a workout offline on the phone and sync it later.

**Preconditions:** The lifter is signed in on the mobile app, has a workout due, and the gym has no
connection.

**Main steps:**

1. The lifter opens the workout in the mobile app while offline.
2. The lifter logs each set; the app keeps them on the phone, each with an identifier the app made.
3. The connection returns, and the app sends the queued sets without the lifter doing anything.
4. The API stores each set under the app's identifier, and the workout shows on the web app as on
   the phone.
5. Later, the mobile app asks the API for every set changed or deleted since it last read, and
   brings the phone up to date.

**Alternate and failure paths:**

- 3a. A queued set reaches the API twice: the API handles it as in [use-case-1](#use-case-1) 4d,
  keyed by the app's identifier.
- 3b. A queued edit is of a set deleted elsewhere: the API refuses it as gone and the app drops it.
- 3c. A queued identifier is already used by another user's row: the API refuses it without
  revealing anything about that row.
- 5a. The app's last read is too old to answer: the API tells it to start over, and it reads
  everything again.

**Exercises:** [requirement-7](requirements.md#requirement-7),
[requirement-14](requirements.md#requirement-14),
[requirement-200](requirements.md#requirement-200),
[requirement-201](requirements.md#requirement-201),
[requirement-202](requirements.md#requirement-202),
[requirement-217](requirements.md#requirement-217), [rule-267](rules.md#rule-267),
[rule-268](rules.md#rule-268), [rule-269](rules.md#rule-269), [rule-270](rules.md#rule-270),
[rule-271](rules.md#rule-271)

### use-case-22

**Status:** superseded by [use-case-24](#use-case-24) · **Authority:** [J5][jobs]; [ADR-050][adr-050]

**Job:** J5 · **Actor:** the Consistent Intermediate Lifter

**Goal:** Sign in to the mobile app with the web account.

**Preconditions:** The lifter has an account, made on the web app, and has the mobile app on their
phone.

**Main steps:**

1. The lifter opens the mobile app and gives the email address of their account.
2. The app has a code sent to that address; the lifter enters it and is signed in, with no
   password typed or kept on the phone.
3. The mobile app keeps the session in the device's secure storage, shows who is signed in and
   their latest weigh-in, and follows the phone's light or dark setting.
4. The lifter opens the physique page in the mobile app, which shows the same findings as the web
   page.
5. The lifter signs out, and the app returns to signing in.

**Alternate and failure paths:**

- 1a. The lifter has no account yet: the app tells them to create one on the web app first.
- 2a. The code is wrong or the address is refused: the app shows why under the field, and the
  lifter can try again or use a different email.
- 2b. The account needs a sign-in step the mobile app doesn't support: the app starts over and
  tells the lifter to sign in on the web app.
- 3a. The latest weigh-in can't be read: the app says so and asks the lifter to check their
  connection.
- 4a. The lifter chooses something the mobile app doesn't have yet, such as recording measurements:
  the app opens that page of the web app, and the physique findings are read again on return.

**Exercises:** [requirement-145](requirements.md#requirement-145),
[requirement-167](requirements.md#requirement-167),
[requirement-198](requirements.md#requirement-198),
[requirement-199](requirements.md#requirement-199),
[requirement-203](requirements.md#requirement-203)

### use-case-24

**Status:** superseded by [use-case-25](#use-case-25) · **Authority:** [J5][jobs];
[ADR-050][adr-050] (#3104 amendment); owner decision, [#3104][i-3104] (2026-12-26)

**Job:** J5 · **Actor:** the Consistent Intermediate Lifter

**Goal:** Sign in to the mobile app with the web account.

**Preconditions:** The lifter has an account, made on the web app, and has the mobile app on their
phone.

**Main steps:**

1. The lifter opens the mobile app and gives the email address of their account.
2. The app has a sign-in link sent to that address. The lifter taps it in the email, the browser
   confirms it, and its "Return to app" brings them back signed in, with no code or password typed
   or kept on the phone.
3. The mobile app keeps the session in the device's secure storage, shows who is signed in and
   their latest weigh-in, and follows the phone's light or dark setting.
4. The lifter opens the physique page in the mobile app, which shows the same findings as the web
   page.
5. The lifter signs out, and the app returns to signing in.

**Alternate and failure paths:**

- 1a. The lifter has no account yet: the app tells them to create one on the web app first.
- 2a. The link doesn't arrive or has expired (after 10 minutes): the lifter asks for another, or
  chooses to have a code sent instead and enters it.
- 2b. The address is refused: the sign-in view says why, and the lifter can try a different email.
- 3a. The latest weigh-in can't be read: the app says so and asks the lifter to check their
  connection.
- 4a. The lifter chooses something the mobile app doesn't have yet, such as Physique settings: the
  app opens that page of the web app, and the physique findings are read again on return.

**Exercises:** [requirement-145](requirements.md#requirement-145),
[requirement-167](requirements.md#requirement-167),
[requirement-198](requirements.md#requirement-198),
[requirement-199](requirements.md#requirement-199),
[requirement-203](requirements.md#requirement-203)

### use-case-25

**Status:** accepted · **Authority:** [J5][jobs]; [ADR-050][adr-050] (#3207 amendment);
[#3207][i-3207]

**Job:** J5 · **Actor:** the Consistent Intermediate Lifter

**Goal:** Sign in to the mobile app, or make an account there.

**Preconditions:** The lifter has the mobile app on their phone.

**Main steps:**

1. The lifter opens the mobile app and gives their email address.
2. The app has a link sent to that address. The lifter taps it in the email, the browser confirms
   it, and its "Return to app" brings them back signed in, with no code or password typed or kept
   on the phone.
3. The mobile app keeps the session in the device's secure storage, shows who is signed in and
   their latest weigh-in, and follows the phone's light or dark setting.
4. The lifter opens the physique page in the mobile app, which shows the same findings as the web
   page.
5. The lifter signs out, and the app returns to signing in.

**Alternate and failure paths:**

- 1a. The address has no account yet: the sign-in view makes one. It asks for a password and
  emails a code, which the lifter types to confirm the address, and they are signed in. The
  account is the same kind the web app makes, and later sign-ins take the link as in step 2.
- 2a. The link doesn't arrive or has expired (after 10 minutes): the lifter asks for another, or
  chooses to have a code sent instead and enters it.
- 2b. The address is refused: the sign-in view says why, and the lifter can try a different email.
- 3a. The latest weigh-in can't be read: the app says so and asks the lifter to check their
  connection.
- 4a. The lifter chooses something the mobile app doesn't have yet, such as recording measurements:
  the app opens that page of the web app, and the physique findings are read again on return.

**Exercises:** [requirement-145](requirements.md#requirement-145),
[requirement-167](requirements.md#requirement-167),
[requirement-198](requirements.md#requirement-198),
[requirement-199](requirements.md#requirement-199),
[requirement-203](requirements.md#requirement-203),
[requirement-316](requirements.md#requirement-316)

[adr-017]: ../adr/ADR-017-training-max-history-table.md
[adr-042]: ../adr/ADR-042-macrocycle-table-and-numbering.md
[adr-043]: ../adr/ADR-043-lift-progression-resolution-and-storage.md
[adr-048]: ../adr/ADR-048-custom-program-length-on-spec-rows.md
[adr-050]: ../adr/ADR-050-mobile-client-architecture.md
[adr-051]: ../adr/ADR-051-offline-logging-and-sync.md
[i-1550]: https://github.com/merickvaughn/lifting-logbook/issues/1550
[i-2846]: https://github.com/merickvaughn/lifting-logbook/issues/2846
[i-3104]: https://github.com/merickvaughn/lifting-logbook/issues/3104
[i-3207]: https://github.com/merickvaughn/lifting-logbook/issues/3207
[jobs]: ../PRD.md#jobs-to-be-done
[metrics]: ../PRD.md#success-metrics
[p-any-lift]: ../proposals/2026-06-03-onboarding-any-lift-max-estimation.md
[p-body-weight]: ../proposals/2026-12-03-body-weight-history.md
[p-dashboard]: ../proposals/2026-04-29-cycle-dashboard-screen.md
[p-discovery]: ../proposals/2026-04-30-initial-training-max-discovery.md
[p-goals]: ../proposals/2026-04-29-strength-goal-tracking.md
[p-logging]: ../proposals/2026-04-29-workout-logging-screen.md
[p-macro-import]: ../proposals/2026-11-06-import-macrocycle-assignment.md
[p-measurements]: ../proposals/2026-12-08-body-measurement-tracking.md
[p-missing-tm]: ../proposals/2026-11-12-missing-training-max-setup.md
[p-progression]: ../proposals/2026-11-10-lift-progression-types.md
[p-proposed-additions]: ../proposals/2026-12-23-proposed-additions.md
[p-schedule]: ../proposals/2026-05-17-workout-scheduling-override.md
[p-seeding]: ../proposals/2026-06-28-onboarding-program-first-lift-seeding.md
[p-smart-import]: ../proposals/2026-06-09-smart-file-import.md
[p-tm]: ../proposals/2026-04-29-training-max-management.md
[p-weekly-sets]: ../proposals/2026-09-25-weekly-sets-per-muscle-group.md
[pr-185]: https://github.com/merickvaughn/lifting-logbook/pull/185
[pr-186]: https://github.com/merickvaughn/lifting-logbook/pull/186
[pr-2334]: https://github.com/merickvaughn/lifting-logbook/pull/2334
[pr-255]: https://github.com/merickvaughn/lifting-logbook/pull/255
[pr-277]: https://github.com/merickvaughn/lifting-logbook/pull/277
[prd-overview]: ../PRD.md#overview
[s-precision]: ../standards/training-max-precision.md
