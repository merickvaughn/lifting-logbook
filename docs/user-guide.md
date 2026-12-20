# User Guide

This guide is for lifters using the Lifting Logbook web app. It walks through every screen the app currently ships, in the order you would encounter them. If you are looking for architecture, deployment, or contributor documentation, start at [docs/README.md](README.md) instead.

## Table of contents

1. [What this app is for](#what-this-app-is-for)
2. [Getting started](#getting-started)
3. [Macrocycle dashboard](#macrocycle-dashboard)
4. [Logging a workout](#logging-a-workout)
5. [Workout detail](#workout-detail)
6. [Training maxes](#training-maxes)
7. [Strength goals](#strength-goals)
8. [Workout schedule](#workout-schedule)
9. [Diet and training phases](#diet-and-training-phases)
10. [Equipment](#equipment)
11. [History](#history)
12. [Programs](#programs)
13. [Glossary](#glossary)

---

## What this app is for

Lifting Logbook runs a structured strength program for you. You pick a program (5/3/1 and its common variants are built in), tell it your current training maxes, and it lays out a macrocycle — one full run of the program — with the right sets, reps, and weights for each session. You log what you actually lifted, and over time your training maxes adjust as you get stronger.

The home screen at `/` is a small landing card with three shortcuts: **Current Macrocycle**, **Training Maxes**, and **Get Started**. If you have never used the app before, start with **Get Started**.

---

## Getting started

### Sign in

The app uses Clerk for authentication. Visit `/sign-in` and follow the prompts.

### Onboarding

`/onboarding` is a five-step wizard. The progress dots at the top of the page show where you are.

| Step | What you do |
|---|---|
| 1. Choose Method | Pick how to find your maxes: from a recent set (the app estimates your 1RM with the Brzycki formula), a test week, 1RMs you already know, training maxes you already use, or a file. |
| 2. Your Equipment | Optional. Say what you can train with, as under [Equipment](#equipment), and choose **Save and continue**, or **Skip**. |
| 3. Choose Program | Filter the catalog by experience level (Beginner / Intermediate / Advanced) and pick a program card. |
| 4. Enter Lifts | Enter a weight (and reps, for a set) for each of the program's lifts, or import them from a file. **Next** stays disabled until every lift has its numbers. |
| 5. Confirm Maxes | Review the training maxes. Confirming creates your first macrocycle and opens it. |

You can go back a step with the **Back** button.

---

## Macrocycle dashboard

**Route:** `/macrocycle` (redirects to your active macrocycle) → `/macrocycle/<n>`

A **macrocycle** is one complete run through your program (12 weeks for 5/3/1). Terms like macrocycle, mesocycle and block are explained on the in-app [Glossary](#glossary) page — every heading with a small **?** next to it links straight to its entry.

The dashboard is a grid: one row per training week, one cell per workout. When a program repeats in blocks longer than a week — 5/3/1's 3-week mesocycles — the weeks are grouped under **Mesocycle** headings (Mesocycle 1 · Weeks 1–3, and so on). The first week with a workout still to do is marked **Current week** and opens by itself. Each cell shows the workout's date, the lifts planned for it, and a status badge:

| Badge | Meaning |
|---|---|
| **Upcoming** | Scheduled for today or later, not yet logged |
| **Completed** | At least one set has been logged for this workout |
| **Missed** | The date has passed and nothing was logged. It doesn't change your training maxes, and you can still open the workout and log it |
| **⊘ Skipped** | You explicitly marked the workout skipped (see [Workout detail](#workout-detail)) |

Click any cell to open that workout's detail screen.

Two related routes give you a broader view of the macrocycle:

- `/macrocycle/<n>/program` (**Current Program**) — the program's full lift list and bulk-import form for backfilling records.
- `/macrocycle/<n>/plan` (**Macrocycle Plan**) — the start date and estimated completion of the macrocycle, plus its mesocycles with status icons. 5/3/1 shows four 3-week mesocycles; programs that repeat a single week (Leangains, RPT) show one **Training** span.

---

## Logging a workout

**Route:** `/macrocycle/<n>/workout/<m>`

This is the page you'll use most. For each lift in the workout it shows:

- **Warm-up sets** — computed from your training max and the program spec. These are reference numbers; you don't log them.
- **Working sets** — what you actually perform. Each row is a weight and a rep count.
- **AMRAP** ("as many reps as possible") — one working set of certain lifts is flagged AMRAP: the heaviest, or the last when they all use the same weight. You enter the rep count you actually hit; AMRAP performance is what the app uses to decide whether to bump your training max later.
- **How to** — a link under each lift's name that opens a short video of the lift in a new tab, or a YouTube search for its form when the app has no video for it. The sets you've typed stay as they are. **Change** beside it sets your own link, such as a clip from your coach: it opens the lift's settings at the video field, and saving brings you back. The link then shows the site it opens, for example "How to (instagram.com)".

If any lift in the workout is a bodyweight component (chin-ups, pull-ups, dips), a **body weight gate** asks you to confirm or enter your body weight for this workout before the form unlocks. The gate is keyed on the workout's date, not on today — so if you enter a body weight, then later open a different-dated workout (e.g., backfilling last week or logging a rescheduled session), the gate fires again for that date.

Submitting writes a `LiftRecord` per set. As soon as the first set is logged, the dashboard badge flips to **Completed**. Once every working set has a record, the page itself becomes read-only.

---

## Workout detail

**Route:** `/macrocycle/<n>/workout/<m>/detail`

A summary view with the workout's status badge, date, week number, total lifts, total sets, and an expandable list of planned lifts (warm-up plus work sets, with weights filled in from your current training max). If the workout's date falls in a [diet or training phase](#diet-and-training-phases), a small tag under the date names it, such as "Cut · Strength".

Actions available from here:

- **Manage Lifts** (`.../detail/manage-lifts`) — edit the lifts in the workout. The list lets you add, remove, or reorder lifts. From there you can:
  - **Pick** (`.../manage-lifts/pick?action=add|replace&replacing=<lift>`) — type-ahead search the built-in catalog of ~20 barbell, dumbbell, and bodyweight movements by name. Confirm to add to the workout or replace an existing slot.
  - **Edit** (`.../manage-lifts/edit/<lift>`) — change a lift's own settings: the muscles it counts toward, substitutions, whether it is foundational, how its training max progresses, and its modifications. You can also set your own how-to video link, which must start with https://; leave it blank to go back to the app's own.
- **Start Logging** — shortcut to the logging page above. Hidden once the workout is completed or skipped.
- **Reschedule** — set a different date for this workout. The dashboard, the plan and this page then use the new date, and this page marks it "(rescheduled)". Sets you have already logged move with it. Once you log the workout, all three show the day you logged it, even if that isn't the day you moved it to.
- **Skip** — mark the workout skipped, with a reason if you like. This page then shows the reason under the date. Skipped workouts show the **⊘ Skipped** badge, don't count as done in your progress, and stay in the macrocycle for the record. Hidden once the workout is completed.

There is also `/macrocycle/<n>/workout/<m>/detail/<lift>` — a per-lift drilldown showing your current training max, the training max history for that lift, and every set you've ever logged for it.

---

## Training maxes

**Route:** `/settings/training-maxes`

Your training max is a working-weight number, usually around 85–90 % of your true one-rep max, that every percentage in the program is calculated from. It is not your PR — it is intentionally conservative so the program is repeatable.

The page has two parts:

- **Training Maxes Editor** — one input per lift. Saving writes a new entry to history and updates the value used by future workouts.
- **Max History** — a table of every change with the date and a PR badge when the new value is your highest ever. Useful for sanity-checking long-term progress.

### Rep max calculator

The **Rep max** button in the header, on this page and on every workout view, opens a calculator over the page you're on. Enter a weight and reps from one set, and it shows your estimated one-rep max and the estimated weight for 1 to 10 reps, in your preferred unit. Estimates round down to the nearest 2.5, and you can change that to 1.25, 5 or 10 to suit your plates. It only calculates: it saves nothing and changes no training max, and closing it leaves the page as it was, including any set you've typed but not logged.

---

## Strength goals

**Route:** `/settings/strength-goals`

Optional targets per lift. Two goal types:

- **Absolute** — a specific weight (e.g., "I want a 405 lb deadlift").
- **Relative** — a multiple of body weight (e.g., "I want a 2× body-weight squat"). Relative goals require your current body weight, which you can enter at the top of the page.

Progress is shown as a percentage of your training max against the goal, with a strength-tier label on the standard novice → intermediate → advanced → elite scale.

---

## Workout schedule

**Route:** `/settings/schedule`

Optional. If you don't set a schedule, each workout's date is set when you log it. If you do set one, the app distributes upcoming workouts across the calendar for you.

Three modes:

- **No schedule** — dates are decided at log time.
- **Fixed days** — pick the days of the week you train (Mon–Sun). The app schedules workouts onto the next available training day.
- **Rotating weeks** — define up to eight different weekly patterns that cycle. Useful if you train M/W/F one week and Tue/Thu/Sat the next, for example.

A schedule only sets the dates. Your program's workouts keep their order, one per training day, so a schedule that trains more or fewer days a week than your program finishes it sooner or later. For example, 5/3/1's 24 workouts on a Mon/Wed/Fri schedule take eight calendar weeks instead of twelve. The Macrocycle Plan's estimated completion date follows your schedule. Saving a schedule also re-dates the workouts left in your current macrocycle, unless you clear that checkbox; logged, skipped and rescheduled workouts keep their dates.

The form validates that you've picked at least one day before saving, and re-seeds from the server response after save so you see the canonical stored value.

---

## Diet and training phases

**Route:** `/settings/phases`

Record what you were eating for and training for over a stretch of time: a diet phase (such as Cut, Bulk or Maintenance) and a training phase (such as Strength or Hypertrophy). Each has a start date and an optional end date; leave the end empty while it is still going. Two stretches of the same kind can't overlap, and adding one that starts while another is open ends the open one the day before.

The phases then show where you read your training:

- **Workouts** — the [workout detail](#workout-detail) page and a non-cycle workout show a tag such as "Cut · Strength" for the workout's date: the day its sets were logged, or its scheduled date before then. Maintenance names its kind ("Diet maintenance").
- **History** — each Lift History row carries the tag for its date.
- **Calendar** (`/calendar`) — a Diet phase row and a Training phase row draw each stretch as a band. Tap a band to see its dates and a link back to this page.

A Strength, Power or Peaking phase also suggests a focus block for the matching strength quality (Maximal strength or Power). Settings offers it as you save the phase, and the Focus work page (`/programs/focus`) offers it while the phase is running or starts within two weeks. Nothing is added unless you say so, and **Don’t suggest for this phase** on the Focus work page turns the suggestion off for good.

---

## Equipment

**Route:** `/settings/equipment`

Tell the app what you can train with. The app then points out the lifts you can't do and suggests ones you can.

- **I have everything** — for a full gym, and what the app assumes until you save a list.
- **Only what I tick** — tick what you have from the checklist. An adjustable bench also counts as a flat bench, and a dual cable station as a single cable stack. Saving with nothing ticked is different from having everything: only lifts that need no equipment count as ones you can do.

Once you save a list, your program's lifts and each workout mark a lift you can't do with what it needs, such as "Needs a leg curl machine." Choose a swap there:

- **Choose a swap** — lists lifts for the same muscles that you can do. Your pick takes the lift's place in every program, in workouts with nothing logged yet. A workout says "In place of Leg Curl" under the swap.
- **Change swap** — picks another, or goes back to the program's lift. Going back also takes off any other substitution you could do, since it would take the lift's place; the choices name them first.
- Getting the equipment brings the lift back: tick it and save. A workout you have logged, or whose lifts you changed in Manage Lifts, stays as it is.

Your pick is saved first in the lift's **Substitutions**, on its **Edit** page. If you had already listed substitutions there, the first one you can do is used without asking again.

Once you save a list, **Download My Data** includes it as `equipment.csv`, and `/import` reads that file back.

---

## History

**Route:** `/history`

Four tabs:

- **Lift History** — every set you've ever logged. Search by lift name, filter by lift, sort by date. PR rows are flagged, and a row whose date falls in a [diet or training phase](#diet-and-training-phases) carries its tag.
- **TM Timeline** — the chronological feed of training max changes across all lifts, with the percentage delta from the previous value.
- **Macrocycles** — the program's macrocycles, and the imports you can undo.
- **Measurements** — your weigh-ins and your other body measurements, described below.

### Measurements

The **Weight** section keeps your weigh-ins: a chart of weight over time, the list to add, correct or delete one, and **Find weigh-ins in my notes**, which offers the body weights you wrote in Chin-up notes.

The **Body measurements** section covers everything else you can measure: height and reach, circumferences such as chest, waist and upper arm, clothing sizes such as inseam and sleeve, and body fat.

- **Record measurements** is a dated form. Every field is optional, so fill in only what you measured. A measurement already recorded for that date gets the new value; the others stay as they are. Each field has an **i** button that says where the tape goes and how to hold it. It opens when the button has focus or the pointer, or when you tap it, and Escape closes it.
- **Add other side** on upper arm, forearm, thigh and calf records left and right separately. **Use one value** goes back to a single field. A date holds one or the other for a limb, so saving sides replaces that date's single value, and the other way round.
- **Around / Flat** on chest, natural waist, hips / seat and pant waist chooses how you enter the measurement. Around is the tape all the way around the body. Flat is the width across the front, as a garment is measured laid flat. A flat entry is saved doubled, as the circumference, and the form shows what it will save ("Flat 52 cm → saves 104 cm around") before you press **Save measurements**.
- The **Latest** table shows each measurement's newest value and the date it was taken. **Show flat widths** shows the four flat-span measurements as half their circumference, marked "flat", for comparing with a size chart that lists flat measurements. It changes only the table.
- The chart shows one measurement over time; pick it with **Chart**. A limb measured left and right gets a line per side, told apart by its pattern: dotted for left, dashed for right.
- **Lengths in** switches lengths between inches and centimetres. Until you choose one, it follows your weight unit: inches with lbs, centimetres with kg. You can also set it with **Length unit** in Settings → Units, where changing the weight unit changes the length unit too, unless you pick one. Changing it changes only how lengths are shown. Each value keeps the unit it was entered in.

---

## Programs

**Route:** `/programs`

Two tabs:

- **Browse Programs** — the built-in catalog (5/3/1, BBB and other 5/3/1 variants, etc.). The card for your active program is highlighted. Switching programs opens a confirmation dialog explaining that your lift history and training maxes for the current program are kept.
- **My Programs** — custom programs you have authored. The editor lets you define week-by-week percentage and rep schemes, save the program, and (separately) switch the active program to it.

---

## Glossary

The app has its own glossary at `/glossary` (the **Glossary** link in the top navigation), and headings throughout the app link into it with a small **?**. It also explains what the same words mean in other programs and coaching writing. The developer version, with sources, is [docs/glossary.md](glossary.md).

**How training time is organized**, largest to smallest:

- **Macrocycle** — one complete run through a program, start to finish (12 weeks for 5/3/1 here). To start the next macrocycle, use **Start next macrocycle** under the dashboard. It ends the current one, recalculates your training maxes from the sets you logged in it (a max that would go down stays as it is), and shows each max before and after. You can’t undo it in the app.
- **Mesocycle (block)** — a block of weeks that repeats as a unit inside a macrocycle. 5/3/1 here uses four 3-week mesocycles; Leangains and RPT repeat a single week.
- **Microcycle (week)** — one training week.
- **Workout (session)** — one training day's lifts, numbered in order across the macrocycle.

**Words used differently elsewhere:**

- **Cycle** — the app avoids the bare word. Jim Wendler's 5/3/1 "cycle" is a 4-week block (three work weeks plus a deload) — a mesocycle here. Juggernaut's and Smolov's "cycle" is a whole 13–16-week program — a macrocycle here.
- **Wave** — usually a block of weeks (Juggernaut's 10s/8s/5s/3s waves) — a mesocycle here. "Wave loading" also names sets that climb, drop back and climb again within one workout.
- **Phase** — a stretch of training defined by its goal (hypertrophy, peaking); one mesocycle or several.

**Weights and sets:**

- **Lift** — a named movement you train and log, such as Back Squat, Bench Press or Face Pull, either built in or one you create. Every movement is a lift here, accessories included. Other apps and most training writing call it an exercise; the two words mean the same thing. In powerlifting, "the lifts" means only the squat, bench press and deadlift.
- **1RM (one-rep max)** — the heaviest weight you can manage for a single rep of a given lift. The onboarding flow can estimate it from a heavier-rep set using the [Brzycki formula](https://en.wikipedia.org/wiki/One-repetition_maximum#Brzycki).
- **Rep max (RM)** — the heaviest weight you can manage for a given number of reps of a lift, so your 5-rep max (5RM) is the most you can lift for 5. The [rep max calculator](#rep-max-calculator) estimates these from one set.
- **Training max (TM)** — a working number, typically 85–90 % of your 1RM, that every percentage in the program is calculated from. Lower than your true 1RM by design.
- **AMRAP** — "as many reps as possible." Don't stop at the target on this set: keep going until you can't do another rep with good form. Reaching the target can raise your training max. It is the heaviest working set (a set after the warm-ups) of certain lifts, or the last working set when they all use the same weight.
- **Deload** — a planned lighter week to manage fatigue. Commonly scheduled every fourth week in strength programming generally. Of the built-in programs, only **5/3/1 Boring But Big** schedules one, as week 4 of each cycle, because Wendler's template includes it. Automatic deloads, where the app adds a lighter week when you stall, remain a v1.0 non-goal (see [PRD.md](PRD.md)). Each focus block's **In a deload week** setting, under Programs → Focus work, chooses what a deload week does to its focus work: **No change**, **Reduce** (half the sets per lift, rounded up) or **Skip** (none that day). With **Double progression**, sets that Reduce cut don't count toward the next weight increase: the week after plans from your last full session. The card suggests one: Skip when a lift fell short of its rep range last session, otherwise Reduce.
- **PR (personal record)** — your best logged result for a lift: the heaviest weight, the most reps, or the highest training max.
- **Bodyweight component** — a lift where your body weight is part of the load (chin-ups, pull-ups, dips). Logging a workout that includes one triggers the body-weight gate.
- **Brzycki formula** — `1RM ≈ weight × 36 / (37 − reps)`. Reasonably accurate for sets of 1–10 reps.
