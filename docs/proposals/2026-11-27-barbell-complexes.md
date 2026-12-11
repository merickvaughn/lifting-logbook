# Proposal: Barbell Complexes

**Status:** `shipped`
**Date:** 2026-11-27
**Issue:** [#1493](https://github.com/merickvaughn/lifting-logbook/issues/1493) ([#1494](https://github.com/merickvaughn/lifting-logbook/issues/1494)–[#1496](https://github.com/merickvaughn/lifting-logbook/issues/1496))

---

## Problem

A barbell complex is several lifts done back to back with one bar and one weight, for a number of
rounds (Power Clean × 5, Front Squat × 5, Push Press × 5, three rounds at 95). The app has no idea
what a complex is. A logged set belongs to one lift, nothing groups sets, and a program row plans
one lift. The only place complexes are handled is the one-off sheet converter
(`scripts/convert-lifting-reference.mjs`, #1478, #1482), which writes each round as one ordinary
set of each component with the complex's name in the set's notes, and nothing reads that note.

So complex sets work against the training maxes. The complex weight is limited by its weakest
lift and is well below most components' maxes, yet:

- `updateMaxes` reads set 1 of a component as a normal attempt and proposes `complex weight +
  increment` as the new max. That is lower than the real one, so every complex raises a false
  "max reduction" for review.
- The missing-max offer (#1246) estimates a max from a lift's best recent set. A lift done only in
  complexes gets a max estimated from the complex weight.
- Sets are numbered per lift per day, so a lift done on its own and in a complex the same day has
  its complex sets counted in the same session, which `linear` and `double` progression read.

There is also no way to plan a complex's weight from the maxes, or to log one without entering
every round of every component as its own set.

## Proposed Solution

Make the complex a first-class part of the logbook, with its weight tied to the training maxes by
the weakest-link rule:

- **Complex sets are tagged.** A logged set can name the complex and the round it belonged to.
  Component sets stay ordinary sets of their own lifts, so per-lift history and volume keep
  working.
- **Tagged sets never move or estimate a lift's max.** They are left out at the same gate that
  already keeps a lift's later occurrences and `none` modifications out (`movesLiftMax`), so they
  are out of the missing-max estimate and out of the session a `linear` or `double` lift is judged
  on, even when they share its set numbers. A lift's last session, which plans its next one, skips
  them too.
- **Import and export carry the tag** as optional `Complex` and `Round` columns, and the converter
  writes them.
- **A lifter can define a complex** (a name and its components in order, each with its reps) and a
  program can plan one. Its weight is a percentage of the **lowest** component max, rounded the same
  way as any planned set, and the workout shows which lift limits it. A component with no max
  leaves the complex unplanned and offers to set that max (#1246).
- **A complex is logged as one card**: the weight once, a tap per completed round, and each
  component's reps prefilled from the definition and editable. It saves tagged component sets.

There is no separate complex max: a complex gets heavier when its weakest lift does. (Reversed
in part on 2026-12-03: a complex can now have a training max of its own. See the addendum below.)

## Acceptance Criteria

- [ ] A set tagged with a complex does not move its lift's training max or a modification's own
  max, and raises no reduction flag: a `packages/core` test with a tagged set 1 below the max
  returns it unchanged and unflagged, and the same set untagged is flagged.
- [ ] A tagged set feeds no missing-max estimate: a `missingTrainingMaxes` test where a lift's only
  sets are tagged offers no estimate from them.
- [ ] `lift_record` has nullable `complex` and `complexRound` columns, added by a migration, and the
  API reads and writes them (DB e2e test).
- [ ] The lift-record import accepts optional `Complex` and `Round` columns and the export writes
  them: a core round-trip test.
- [ ] The converter writes `Complex` and `Round` for every expanded complex:
  `node --test scripts/convert-lifting-reference.test.mjs`.
- [x] A lifter can create, edit and delete a complex definition (API e2e test and web component
  test).
- [x] A program can plan a complex, and its planned weight is the lowest component max times the
  row's percentage, rounded to the row's increment: a planning unit test with three components
  whose lowest max decides the weight.
- [x] The workout page names the limiting lift, and a complex with a component lacking a max shows
  unplanned with the offer to set it (web component test).
- [x] The complex logging card records rounds and saves one tagged set per component per round
  (web component test and Playwright e2e).

## Out of Scope

- A training max of the complex's own. Decided against at first: weakest-link loading moves with
  the lifts. Since added as an option; see the addendum on the complex's own training max.
- Tagging complex sets already imported before this ships. They carry the complex's name in their
  notes, so a one-off backfill can tag them later if wanted.
- Complexes with a different weight per component, or timed complexes (EMOM, AMRAP rounds for time).
  Interval timing (a work window, a rest and a round cap) was added later; see below.
- Reading complexes from the column-per-lift sheets, which give no reps per component.

## Addendum: interval timing (2026-12-03, [#1556](https://github.com/merickvaughn/lifting-logbook/issues/1556))

A complex can carry interval timing: seconds of work per round, seconds of rest between rounds,
and the most rounds to do, set in Settings → Complexes. A complex with timing plans its warm-ups,
then one `Round k` set per round at the first working weight its program row plans, and the
workout timer counts each round's work and rest.

**The timing is part of the complex, not of the program row that plans it.** It says how the
complex is done, as its components and reps do, and holds in every program that plans it. A
program row already says how heavy and how many sets, and names the complex. Timing on the row
was rejected: it needs new program-spec columns, their CSV import and export, and an edit in every
program that uses the complex, for a value that doesn't change between them. If a program needs a
different timing for the same complex, a per-row override can be added on top later.

**It reuses the rest timer** ([ADR-035](../adr/ADR-035-client-side-rest-timer-state.md)) rather
than adding an interval timer. A timed complex brings its own `workSet`, `restWork` and a `prep`
of zero, the way a focus lift brings its block's times
([#1060](https://github.com/merickvaughn/lifting-logbook/issues/1060)), so its rounds run as the
timer's set and rest phases, with their colors, ahead of the lifter's preset and per-lift
overrides.

`complexes.csv` carries the timing in its `Work Seconds`, `Rest Seconds` and `Rounds` columns, all
three or none, and the import restores it ([#1558](https://github.com/merickvaughn/lifting-logbook/issues/1558)).

## Addendum: a complex's own training max, and complexes outside a program (2026-12-03, [#1571](https://github.com/merickvaughn/lifting-logbook/issues/1571))

**A complex can have a training max of its own**, set in Settings → Complexes, which reverses the
"no separate complex max" decision above for the complexes that use it. When it is set it
**replaces** the weakest-link max as the complex's training max: a program row's percentages apply
to it as they do to any lift's training max, so a row at 50% of an own max of 67.5 lb plans
33.75 lb, and a component with no max of its own no longer holds the complex up. Without one,
planning stays weakest-link, as before.

Why: weakest-link loading assumes the complex is limited by one lift's strength, and it isn't
always. The owner's `Row, Clean, Press, Front Squat` is done for 10 rounds of a minute each, so
what limits it is the work capacity of the whole sequence, which no component's max measures. Its
working weight (65 lb, then 67.5 lb) sits far below every component's max, so planning it as a
percentage of the weakest lift meant a percentage chosen only to land on that weight, and redone
whenever any component's max moved. The lifter knows the weight; recording it is simpler and
exact.

The alternative was to pre-fill the own max whatever the row says, treating it as a working
weight rather than a training max. The owner chose the training-max reading (option (a) on
#1571): it keeps a program row meaning the same thing for a complex as for a lift.

The own max is still not a progression: **no set moves it**. Complex sets are kept out of every
max as before (`movesLiftMax`), and the complex's max changes only when the lifter edits it.

**A complex can be done in a non-cycle workout.** The non-cycle page (`/non-cycle/new`) offers the
lifter's complexes and logs one on the same card a program's workout uses. It has no row to plan
from, so the card starts at the complex's own max, or empty without one. A timed complex's rounds
are timed on that page, through the workout timer's dock, since a non-cycle workout has no details
page. The first set saved, single or complex, starts the workout, so `POST /non-cycle-workouts`
takes `complex` and `complexRound` like the lift-record route.

`complexes.csv` carries the own max in its `Training Max` column, blank for none
([#1558](https://github.com/merickvaughn/lifting-logbook/issues/1558)).

## Addendum: offering a complex's own max at Finish workout (2026-12-03, [#1594](https://github.com/merickvaughn/lifting-logbook/issues/1594))

Finish workout's training-max reset ([#1580](https://github.com/merickvaughn/lifting-logbook/issues/1580))
now also asks about a complex with a max of its own whose rounds that day were at a weight its
plan doesn't have, or that the day added. It proposes the heaviest round read as a max the way the
complex is planned: through its row's load share, floored to the row's increment, or as the max
itself for an added complex, which has no row. Yes writes the complex's own max; No keeps it; no
lift's max moves either way. So the own max still moves only by the lifter's hand, in Settings or
by this Yes, never by a set on its own. Either answer holds one set of the heaviest round
(`holdsMax`). Complex sets already move no max, so the held set only marks the complex answered,
and a complex answered No isn't asked again on a later Finish, from any of its slots that day.

Alternatives not taken:

- **The lifts' rule**: add the increment when every set at the top weight reached its target. A
  complex has no rep target or progression of its own, so the heaviest round alone is read.
- **Offering a complex that plans weakest-link an own max.** Yes would quietly take it off its
  lifts' maxes for good, which belongs in Settings, so only a complex that already has an own max
  is asked about.
- **Asking about an added complex logged at its max.** The issue left this open. The proposal at
  the complex's own max equals that max, so it isn't offered, as for any proposal equal to the
  current max.
- **Holding every set of the complex.** It marks the complex answered no better than one set does,
  and costs a request per set, each of which can fail and leave the answer to undo.

## Addendum: built-in complexes (2026-12-10, [#1818](https://github.com/merickvaughn/lifting-logbook/issues/1818))

A built-in program is code shared by every lifter, so it had no complex id to name: complexes were
only rows in each lifter's own table. **Built-in complexes are a catalog** (owner's decision,
2026-12-10), as lifts are. `packages/core/src/catalog/complexes.ts` defines them with fixed ids
that are never UUIDs, so they can't collide with a lifter's own: Javorek's Barbell Complex 1
(`javorek-1`) and 2 (`javorek-2`). A built-in program row plans one as `complex:javorek-1`, and
every lifter has it without defining it.

- **Listed with the lifter's own.** `GET /lifts/complexes` returns the lifter's complexes, then the
  built-in ones marked `builtIn: true`. The workout page, the program editor and the logger plan
  and pick them like any complex. Settings → Groups lists them under their own heading, without
  Edit or Delete.
- **Read-only.** `PATCH` and `DELETE` read only the lifter's own complexes, so a built-in's id is a
  404 there. A lifter who wants one changed adds a complex of their own under another name.
- **Names.** A built-in's name is refused, in any case, for a new or renamed complex, saved group
  or custom lift, as a catalog lift's name is refused for a custom lift. A lifter's own complex
  that already held the name before this keeps it, and a name finds it first (a program row naming
  a complex, an import). The built-in stays listed and found by its id, so a built-in program's row
  still plans. Amended 2026-12-10 after review of PR #2093: hiding the built-in left that lifter's
  Javorek program planning nothing. Logged sets name a complex by its name, so that lifter's sets of
  either complex share the name; no account is known to hold one.
- **Planning.** A built-in has no timing and no training max of its own. It plans from its weakest
  component's max (owner's decision, 2026-12-10), as Javorek loads a complex from its hardest lift.
  Its sets move no max, like any complex's.
- **Import and export.** A program-spec import resolves a built-in by id or by name. Export writes
  a custom program's built-in row by its id, which every account has, and `complexes.csv` holds
  only the lifter's own.

Alternatives not taken:

- **Copy on first use**: copy a built-in into the lifter's table the first time a workout plans it.
  The copy could be edited, but it needs a table mapping built-in ids to copies, and a later fix to
  the built-in would never reach the copies.
- **A per-lifter max for a built-in**: a table keyed by built-in id holding an own training max.
  It adds a table, an API and an editor path for one field, and Javorek loads from the hardest
  lift anyway.

## Sequence

1. Tag complex sets, keep them out of max logic, carry the tag through import, export and the
   converter.
2. Complex definitions, a program row that names a complex, and weakest-link planning.
3. The complex logging card.

## References

- [ADR-041 — Lift modification storage](../adr/ADR-041-lift-modification-storage.md): the existing gate on which
  sets move which max.
- [#1027](https://github.com/merickvaughn/lifting-logbook/issues/1027): occurrences of one lift in a
  workout.
- [#1246](https://github.com/merickvaughn/lifting-logbook/issues/1246): the missing-max offer.
