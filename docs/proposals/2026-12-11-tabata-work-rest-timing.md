# Proposal: Tabata-Style Work/Rest Timing for a Lift or a Group

**Status:** `shipped`
**Date:** 2026-12-11
**Issue:** [#2150](https://github.com/merickvaughn/lifting-logbook/issues/2150)

---

## Problem

A lifter who wants to train Tabata-style (20 seconds of work, 10 seconds of rest, eight rounds,
four minutes on one movement) can't plan it. The nearest options each miss:

- A group's `interval` timing ([timed groups](2026-12-10-timed-groups.md), `every 60s x10`) has
  one length per round and no work/rest split, and a group of one is refused.
- A `cap` timing has no rounds.
- A barbell complex has the work/rest/rounds shape (`Work Seconds`, `Rest Seconds`, `Rounds`,
  [#1556](https://github.com/merickvaughn/lifting-logbook/issues/1556)) but needs 2–8 lifts.
- Plain sets and reps have no clock, so the 20/10 split would be done from memory or an outside timer.

Timed groups already carry the plan, the editor and the timer for time-boxed work. A work/rest
kind is the same idea with a split, and the one change needed is to let it name one lift.

## Proposed Solution

A third kind of group timing, **work/rest**, written `20s on 10s off x8` in the program row's
`Group Timing` column and chosen in the editor's Timing select beside `cap` and `interval`.

- **Where it applies.** One lift or a group of lifts. This kind relaxes the "a group of one is
  refused" and "timed single lifts" limits of timed groups for itself only; `cap` and `interval`
  keep them.
- **Running it.** The rest timer builds the rounds through the same queue it uses for interval
  groups, but each round is a work phase of the planned seconds then a rest phase of the planned
  seconds, the way a complex brings its own work and rest into the timer. Work and rest are
  stored in the timing, so they don't drift with the lifter's timer settings.
- **Logging.** After the run, the logger shows one row of rep steppers, one per round, prefilled
  from last time, and stores the rounds as ordinary sets at one weight (eight sets for `x8`).
  Nothing about the stored set shape changes.
- **Progression.** The existing `linear` rule, with a target of reps per round: when every round
  meets its target, the weight rises by the row's increment. No new progression type.
- **Sequencing.** Built after the timed-groups logger and timer work
  ([#2066](https://github.com/merickvaughn/lifting-logbook/issues/2066), PR
  [#2144](https://github.com/merickvaughn/lifting-logbook/pull/2144)) merges, because both change
  the same timer queue and logger files.

## Acceptance Criteria

- [ ] A program row's `Group Timing` accepts `20s on 10s off x8` on a one-lift group and on a
  multi-lift group, and `formatGroupTiming` round-trips it. Checked by a core unit test; a
  malformed value (zero work, zero rest, rounds above the maximum) is refused with the existing
  validation message style.
- [ ] `cap` and `interval` timings still refuse a group of one. Checked by the existing
  `singletonGroups` tests, unchanged and passing.
- [ ] The program editor's Timing select offers work/rest with work seconds, rest seconds and
  rounds fields, and saves the value to the CSV column. Checked by a web component test and a
  CSV import/export round trip.
- [ ] Starting the workout for a work/rest row runs `rounds` pairs of a work phase and a rest
  phase of the planned lengths, ignoring the lifter's own rest and prep settings for this row.
  Checked by `buildTimerQueue` unit tests on the queue's phase kinds and seconds.
- [ ] After a work/rest row, the logger shows one rep stepper per round, prefilled from the last
  matching workout, and saving stores one set per round at one weight. Checked by a web test and
  an API e2e test reading back the stored sets.
- [ ] A `linear` row raises its weight only when every round meets the target reps. Checked by an
  `updateMaxes` test with all rounds met, and one with a single round short.
- [ ] No migration is needed: the stored set shape is unchanged. Checked by
  `git diff --stat origin/main -- apps/api/prisma/` showing no change.

## Out of Scope

- A free-form interval builder (unequal work and rest per round, ramps, mixed movements within a
  round), which timed groups already leave out.
- Timing a lift outside a program: a non-cycle workout has no `Group Timing` column. Revisit if
  non-cycle workouts get a timing field.
- A new progression type that scores total reps across rounds; `density` stays for `cap` groups.
- Logging reps live, round by round, during the run. The first version logs after the run.
- Audible or haptic cues beyond what the rest timer already gives its phases.
- Building before the timed-groups logger and timer land.

## Open Questions

- What are the bounds? A default of up to 60 seconds of work, 60 seconds of rest and the existing
  maximum rounds keeps a Tabata (20/10/8) and common variants (30/15, 40/20) in range; the exact
  limits are set against `GROUP_TIMING_LIMITS` when building.
- Should the over-time flag of timed groups mean anything here? A round ending before its
  reps are done has no natural meaning on a fixed clock, so the likely answer is no.

## Design Alternatives Rejected

- **Allow `interval` on a single lift.** Smallest change, but one round length can't say 20 on
  and 10 off, so the split would come from the timer settings and drift between lifters and runs.
- **An ad hoc block outside the program.** Can't be planned in a program, can't progress, and
  gives no history to prefill from.
- **Total reps across rounds as the progression rule.** Needs a new progression type for little
  gain: `linear` with a per-round target already says "every round did its reps".

## References

- [Timed groups proposal](2026-12-10-timed-groups.md) and its parent issue
  [#1820](https://github.com/merickvaughn/lifting-logbook/issues/1820).
- [Barbell complexes proposal](2026-11-27-barbell-complexes.md), the precedent for a work/rest
  split brought into the rest timer.
- [Domain model → Progression](../domain-model.md).
- Tabata, Izumi et al., "Effects of moderate-intensity endurance and high-intensity intermittent
  training on anaerobic capacity and VO2max", *Medicine & Science in Sports & Exercise*, 1996 —
  the 20 s on, 10 s off, eight-round protocol:
  <https://pubmed.ncbi.nlm.nih.gov/8897392/>.
