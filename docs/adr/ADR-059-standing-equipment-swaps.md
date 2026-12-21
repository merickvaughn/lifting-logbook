# ADR-059: Standing Equipment Swaps Are Worked Out, Then Stored When a Set Is Logged

**Status:** Accepted
**Date:** 2026-12-16
**Issue:** [#2288](https://github.com/merickvaughn/lifting-logbook/issues/2288)
**Related:** [ADR-036](ADR-036-muscle-group-defaults-and-fractional-set-counts.md) (the `lift_metadata` overrides), [proposal](../proposals/2026-12-13-available-equipment.md)

---

## Context

A lifter saves what they can train with, and each built-in lift says what it needs
(`isLiftDoable`). When a program plans a lift the lifter can't do, the app offers swaps. The owner
decided on 2026-12-16 that an accepted swap applies **everywhere** the lift is planned: every
workout, in every program. It is saved in the lift's `substitutions`, which nothing read before.

That leaves how a plan uses it. A workout already has a one-off swap: a `replace` row among its lift
overrides, which the plan, the logged sets, training-max progression and weekly volume all read.

## Decision

1. **A standing swap is a `replace` override worked out on each read.** `standingSwapOverrides`
   (`packages/core/src/services/workout/standingSwaps.ts`) gives a workout's overrides from the
   equipment, `substitutions` and the workout's stored overrides. They go **after** the stored ones,
   so those keep the positions they were numbered by.
2. **The swap is the first of the lift's `substitutions` the lifter can do, and only while they
   can't do the lift.** With no saved equipment there are none.
3. **It applies only to a workout with nothing logged.** The first logged set, or a change to the
   day's lifts, stores the swaps as ordinary rows in the same transaction, under the override lock.
   Progression and history then read stored rows, as before.
4. **What the lifter did by hand in a workout wins.** An added lift, or a slot they swapped there,
   gets no standing swap.

Anything that reads a planned workout's overrides goes through `loadStandingSwaps` and
`plannedOverrides` (`apps/api/src/programs/standing-swaps.util.ts`).

## Alternatives rejected

| # | Alternative | Why not |
|---|---|---|
| 1 | Change the program's rows | The program would stop saying what it is, and undoing a swap would need the old rows kept |
| 2 | Store a row on every future workout when the swap is accepted | A new macrocycle or another program would miss it, and undoing means deleting many rows |
| 3 | Always work it out, never store it | Buying dumbbells would rewrite what past workouts say was planned |
| 4 | One swap per program slot | Accepted once for each day the lift appears, and needs storage of its own |

## Consequences

- Getting the equipment, or taking the swap off, brings the lift back with nothing to clean up.
- The order of `substitutions` now matters, and a list typed before this feature starts to count
  once the lifter saves equipment that lacks what the lift needs. The lift's edit page says so.
- A new reader of a planned workout's overrides that skips the helper shows the unswapped lift.
- Once a first set has stored a swap, deleting that set leaves it stored: that workout keeps the
  swap until it is changed in Manage Lifts.
- A set logged from a page loaded before the swap stays with the lift it was logged for. A set
  logged from a page that showed a swap since taken away keeps that swap: the set says which slot
  the page showed its lift in (`replaces`), and the swap is stored there (#2533).
- Logging a set costs one more read, of the saved equipment, for a lifter with none saved, and
  three, adding the macrocycle and the workout's sets, for one with a list or a set of a swapped slot: `storeStandingSwaps`
  checks them before it reads the swaps or takes the lock, so only a workout's first set pays more.
- An import that puts a workout's first sets in the current macrocycle stores its swaps too, as a
  file's rows can join the current macrocycle's run (#2535). A slot an imported set is in keeps its
  lift. The Assign breakdown's continued macrocycle becomes current only after its rows are written,
  so its workouts store swaps from their first set logged in the app.
- The workout page reads the swaps for a workout with sets too, though it doesn't use them, since
  they are read alongside its records rather than after them.
- Going back to the program's lift takes off every substitution the lifter could do, not only the
  swap, since any of them would take its place. The page names them before the lifter goes back.
- A swap is saved over the lift's whole `substitutions` list, so the page reads the list back first
  and saves nothing when it changed since the page loaded.

## References

- Fowler, M. [Eager Read Derivation](https://martinfowler.com/bliki/EagerReadDerivation.html): deriving data when its source changes, so reads are cheap. Alternative 2 is that approach; it lost because a swap must also reach workouts that don't exist yet.
- [PostgreSQL 15: explicit locking](https://www.postgresql.org/docs/15/explicit-locking.html): the lock two simultaneous first sets take, so the swap is stored once.
