# Proposal: Timed Groups — Density Zones and Every-Interval Work

**Status:** `accepted`
**Date:** 2026-12-10
**Issue:** [#1820](https://github.com/merickvaughn/lifting-logbook/issues/1820)

---

## Problem

A program can't plan work by the clock across different lifts. A group (a superset or circuit,
[#1736](https://github.com/merickvaughn/lifting-logbook/issues/1736)) is done round by round with
a set count per member. Only a barbell complex has interval timing
([#1556](https://github.com/merickvaughn/lifting-logbook/issues/1556)), and a complex uses one
weight for every lift. Credited programs plan by the clock:

- Charles Staley's **Escalating Density Training**: two paired lifts alternated for as many sets
  as fit in a timed zone of about 15 minutes, aiming to beat the last session's total reps.
- **Every minute on the minute** (EMOM) work, such as Dan John's double-kettlebell complex aimed
  at 30 rounds in 5 minutes.

The grouped-programs research
([#1817](https://github.com/merickvaughn/lifting-logbook/issues/1817)) found these, and the
grouped-sets proposal left them out of scope.

## Proposed Solution

A program group can be **timed**, in one of two ways:

- **A time cap** (`cap 15m`): the group's members are done in turn, round after round, until the
  time runs out. There is no set count. Each member logs as many sets as the lifter fits in.
- **An interval** (`every 60s x10`): a round starts every 60 seconds, for 10 rounds. Each member
  does its planned reps in each round, and the rest of the interval is rest.

### Where it is planned (owner's decision, 2026-12-10)

A program row gains an optional **group timing**, CSV column `Group Timing`. It holds `cap <n>m`,
`cap <n>s`, or `every <n>s x<rounds>`. Every member row of a group carries the same value. The
import refuses a group whose rows disagree, and a timing on a row with no `Group`. Built-in
programs set the same field in code. The program editor shows one Timing select per group.

Rejected: a separate per-day group table. It would leave rows unchanged, but custom programs and
the CSV would need a second place to edit, and built-in programs would need a new code shape.

### How it is logged and timed

- The workout response names each group's timing, and the logger shows the group on its one
  card (the shared group card from #1736).
- **Capped:** the timer counts down the zone from the first logged set. The card offers the next
  member's set until the zone ends, then marks the group done, whatever the set count. Sets logged
  after the zone ends are kept but flagged as over time.
- **Interval:** the timer starts a round every interval and counts the rest of each interval as
  rest. A round missed or cut short is logged as done.
- The interval bounds reuse the complex limits (`MAX_INTERVAL_SECONDS`, `MAX_ROUNDS`). A cap runs
  from 1 to 60 minutes.

### How a training max moves (owner's decision, 2026-12-10)

- **Capped groups use a new `density` progression.** A member's max rises when
  its **total reps in the zone beat its last zone's total by 20% or more**, which is Staley's own
  rule as the secondary summary describes it. The previous zone is the member's last workout on
  the same program day with the same group timing. A first zone moves nothing; it sets the mark.
  `density` is the default for a capped group's members, and a row's own progression wins, as
  elsewhere.
- **The raise is Staley's: the lesser of 5% of the max and 5 lb** (owner's decision, 2026-12-11,
  #2065), floored to the row's increment so the planned weight stays loadable, and never less
  than one increment. Sets logged after the cap ran out (#2066) don't count toward a zone.
- **Interval groups progress like any group.** Each round's set is one of the member's sets, so
  its existing progression reads them unchanged: `linear` raises the max when every round reached
  its reps.
- `Holds Max?` still keeps a timed member's max where it is.

Rejected: holding the max (it tracks progress without acting on it), and raising it on any rep
increase (that moves maxes on small, noisy gains that the 20% rule waits out).

## Acceptance Criteria

- [ ] A program row's `Group Timing` reads `cap 15m` and `every 60s x10`, round-trips through the
  program CSV, and is refused on rows that disagree or have no group. Checked by core parser and
  import-validator tests.
- [ ] A custom program stores and returns a group timing, and the workout response names it.
  Checked by an API in-memory e2e test and the custom-program DB e2e test.
- [ ] A capped group's members progress by `density`. A zone whose total reps beat the last
  zone's by 20% raises the max, one that beats it by less doesn't, and a first zone moves nothing.
  Checked by `updateMaxes` tests.
- [ ] An interval group's members progress by their own type, reading each round's set. Checked by
  an `updateMaxes` test.
- [ ] The logger runs a capped zone to its end and an interval group round by round. Checked by web
  component tests and a Playwright spec on the e2e mock.

## Sequence

Each step is one PR under its own sub-issue of
[#1820](https://github.com/merickvaughn/lifting-logbook/issues/1820):

1. **Group timing in programs.** Add the row field, the `Group Timing` CSV column and its
   validation, storage, the API and the workout response.
2. **Density progression.** Add the `density` type, the previous-zone read, and the default for
   capped members, in `updateMaxes` and Finish workout's reset.
3. **Timed groups in the logger and timer.** Add the zone countdown and the every-interval round
   starts on the group card and in the timer queue.
4. **Program editor.** Add the Timing select per group.

## Out of Scope

- Timing a group made on the spot in the logger or saved in Settings → Groups. Timing is planned
  in a program first; a later issue can add it to saved groups.
- Timed single lifts (an AMRAP-for-time of one lift). A group of one isn't a group.
- A built-in Escalating Density Training program. It needs this, but it is a program PR of its own.

## Open Questions

- ~~Staley's rule also raises the weight by about 5% rather than a fixed increment.~~ Answered in
  #2065: Staley's own articles confirm the 20% bar and raise by "5% or 5 pounds (whichever is
  less)"; the owner chose that rule on 2026-12-11 (see *How a training max moves*). Sources:
  https://t-nation.com/t/escalating-density-training-revisited/285271,
  https://archive.t-nation.com/workouts/compound-edt/,
  https://archive.t-nation.com/workouts/escalating-density-training-phase-2/.

## References

- [Supersets, Circuits, Drop Sets and Rest-Pause Sets](2026-12-06-grouped-and-staged-sets.md): the
  group model, card and timer queue this extends.
- [Barbell Complexes](2026-11-27-barbell-complexes.md): the complex interval timing whose limits
  this reuses.
- [Progression Type per Lift](2026-11-10-lift-progression-types.md): the progression types that
  `density` joins.
- [Grouped training programs research](../research/2026-12-07-grouped-training-programs.md): the
  programs and sources, including Escalating Density Training (secondary:
  https://experiencelife.lifetime.life/article/density-intensity/) and Dan John's complex
  (https://danjohn.net/2017/02/changing-lives-with-one-piece-of-equipment/, snippet only).
