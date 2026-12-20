# Proposal: Available Equipment

**Status:** `accepted`. Parts 1–4 have shipped (#2286, #2287, #2288, #2289). Part 5, the planning agent (#2290), is held until the owner decides.
**Date:** 2026-12-13
**Issue:** [#2285](https://github.com/merickvaughn/lifting-logbook/issues/2285)

---

## Problem

The app doesn't know what equipment a lifter has, so it recommends lifts they can't do. The
built-in programs plan Leg Curl, Lat Pulldown, Cable Row and four dumbbell lifts. A new focus block
starts with the first three accessory lifts for its area, in catalog order. The macrocycle planning
agent is told nothing about equipment, and the + Workout Lift list shows every catalog lift. The
lifter swaps each lift by hand, every time. Each lift already has a `substitutions` list for this,
which the lifter types in themselves. The app saves it but never reads it.

The catalog records one fact about equipment: `barbell`, which exists only so the planner never
plans below the empty bar ([#2094](https://github.com/merickvaughn/lifting-logbook/issues/2094)).
This serves J2 (know what weight to use next session): a weight is only useful for a lift the
lifter can do.

**Worked example (the owner's setup):** a place to deadlift (barbell and plates), an adjustable
bench, a power rack with a chin-up bar and dip bars, and a single-pulley cable tower. No dumbbells,
kettlebells or machines.

## Proposed Solution

A lifter ticks the equipment they have from a fixed checklist in **Settings → Equipment**. A new
user is offered the same checklist as an optional onboarding step. Each catalog lift says which
**setups** it can be done with, and a lift is **doable** when the lifter owns everything in at
least one of them. A lifter who hasn't saved a list is treated as owning everything, so nothing
changes for anyone until they opt in.

Once a list is saved:

- **Programs** keep their lifts. A lift the lifter can't do is marked with what it needs ("needs a
  leg curl machine"), and the app suggests doable swaps that share a primary muscle, those in the
  same movement pattern first. One tap accepts a swap, which is saved to the lift's `substitutions` list.
  Nothing is swapped without the lifter's say.
- **Focus blocks** start their pool from doable lifts only.
- **The + Workout Lift list** shows doable lifts first and labels the rest with what they need.
- **The macrocycle planning agent** gets the equipment list and the doable lifts as context, and is
  told to plan only doable lifts.

### The checklist

| # | Item | Notes |
|---|---|---|
| 1 | Barbell and plates | Also covers the floor space to deadlift |
| 2 | Squat or power rack | Includes squat stands |
| 3 | Flat bench | |
| 4 | Adjustable bench | Counts as a flat bench too |
| 5 | Pull-up bar | |
| 6 | Dip bars | |
| 7 | Single cable stack | One pulley that adjusts in height |
| 8 | Dual cable or crossover | Counts as a single cable stack too |
| 9 | Dumbbells | |
| 10 | Kettlebells | |
| 11 | Resistance bands | |
| 12 | Battle ropes | |
| 13 | Leg curl machine | |
| 14 | Calf raise machine | Seated or standing |
| 15 | Lat pulldown machine | |

A machine has its own item only where a catalog lift needs that machine. A catalog lift that needs
a new kind of equipment adds an item in the same PR. A lift that needs nothing (Reverse Lunge, an
unloaded Calf Raise) has an empty setup and is always doable.

### Setups on a lift

A setup is a list of items, and a lift has one or more of them:

- Lat Pulldown: [single cable stack] or [lat pulldown machine]
- Hip Thrust: [barbell, flat bench]
- Skull Crusher: [barbell, flat bench] or [dumbbells, flat bench]
- Hanging Leg Raise: [pull-up bar]

The existing `barbell` flag stays as it is. It answers a different question: whether a planned
set's weight includes the bar.

### Worked example: what changes for the owner

With the setup above, these catalog lifts would be marked not doable: Goblet Squat, Dumbbell Lunge,
Kettlebell Swing, Incline Dumbbell Press, Dumbbell Bench Press, Dumbbell Row, Arnold Press,
Incline Dumbbell Curl, Chest-Supported Row, Farmer's Carry, Battle Ropes, Leg Curl and Seated
Calf Raise. The barbell, rack, bench, bar and cable lifts all stay doable, including Lat Pulldown,
Cable Row and the single-arm cable lifts. In a built-in program, Leg Curl would offer a swap such
as Romanian Deadlift or Good Morning, hamstring lifts the owner can do. Dumbbell Row
would offer Barbell Row or Cable Row. The exact list comes from the setups part 1 assigns, so
part 1's tests fix this example.

### Design choices

| # | Choice | Why | Rejected |
|---|---|---|---|
| 1 | A fixed checklist of about 15 items | Lifts can declare their needs against it exactly, and it is quick to tick | Presets only (Full gym, Home rack): the owner's setup falls between presets. Free-form tags: lifts can't declare needs against free text. A preset plus the checklist: one more screen, which can be added later |
| 2 | Lifts list alternative setups, and any one complete setup makes the lift doable | Many lifts can be done more than one way (a pulldown on a cable or a machine), and a single required list would hide them from lifters with the other setup | One required list per lift; one main-implement tag per lift, which ignores benches, racks and bars |
| 3 | A lift the lifter can't do is warned about, with suggested swaps the lifter accepts | The program stays what it says it is, and nothing changes without the lifter's say. The accepted swap goes to `substitutions`, which nothing reads today | Swapping automatically; hiding the lift, which drops that week's volume; warning only |
| 4 | No saved list means owning everything | No existing lifter sees a change until they opt in, and onboarding stays as short as today | A required onboarding step; assuming a basic home gym, which would warn a lifter at a full gym about every cable and machine lift |
| 5 | Equipment is per lifter, not per program or location | One home setup is the case in front of us | Several named locations (home, travel, gym), listed under Out of Scope |

### Build order (one issue and PR each)

Sub-issues of #2285: [#2286](https://github.com/merickvaughn/lifting-logbook/issues/2286),
[#2287](https://github.com/merickvaughn/lifting-logbook/issues/2287),
[#2288](https://github.com/merickvaughn/lifting-logbook/issues/2288),
[#2289](https://github.com/merickvaughn/lifting-logbook/issues/2289) and
[#2290](https://github.com/merickvaughn/lifting-logbook/issues/2290), in this order.

1. **Core:** the checklist vocabulary, setups on every catalog lift, the doable rule, and the
   swap suggester (doable, sharing a primary muscle, same pattern first), with tests. Nothing visible changes.
2. **Storage and Settings:** per-user equipment stored behind a port, `GET`/`PUT` endpoints,
   export and import, a Settings → Equipment page, and the optional onboarding step.
3. **Programs:** the not-doable mark and suggested swaps on the program and workout views, with
   an accepted swap saved to `substitutions`.
4. **Focus blocks and + Workout Lift:** doable-only starting pools, and the list ordered and
   labelled by what each lift needs.
5. **Planning agent:** equipment and doable lifts in the agent's context and instructions.

## Acceptance Criteria

- [ ] Every catalog lift has at least one setup; a core test fails if any `LIFT_CATALOG` entry has none, or if a setup names an item outside the checklist.
- [ ] The doable rule treats an unsaved list as owning everything, an adjustable bench as a flat bench, and a dual cable as a single cable stack; core tests cover each.
- [ ] With the owner's worked-example equipment, the doable rule marks exactly the lifts listed under "Worked example" as not doable; a core test pins the list.
- [ ] The swap suggester returns only doable lifts sharing a primary muscle with the original, those sharing a movement pattern first; a core test checks Leg Curl and Dumbbell Row for the worked example.
- [ ] A lifter can save, change and clear their equipment in Settings → Equipment, and it survives Download My Data and re-import; an API e2e test and a web component test cover it.
- [ ] A program lift the lifter can't do shows what it needs and its suggested swaps, and accepting one saves it to that lift's `substitutions`; a web component test covers it, and Playwright runs because display strings change.
- [ ] A new focus block's pool and the + Workout Lift list respect equipment; tests in core and web check the worked example.
- [ ] The planning agent's request includes the equipment list and doable lifts when the lifter has saved equipment; an agent spec test checks the payload.
- [ ] `docs/domain-model.md` describes equipment and setups (part 1), and `docs/glossary.md` with its in-app mirror `packages/view-models/src/glossary.ts` defines Equipment once the word reaches the UI (part 2).

## Out of Scope

- Several equipment profiles or locations (home, travel, gym) and switching between them.
- Weight limits on equipment (the heaviest dumbbell, the stack's top weight, the plates owned).
- Equipment for custom lifts. A custom lift has no setups and is always treated as doable; letting
  a lifter set them is a follow-up.
- Rewriting the built-in programs into equipment-specific variants.
- Suggesting new lifts for a setup beyond the catalog, which the sibling strength-type work may cover.

## Open Questions

1. Does the owner's cable tower adjust in height? A fixed-height pulley would need two items (high
   and low pulley), since Lat Pulldown needs it high and Cable Row needs it low.
2. Should Calf Raise and Reverse Lunge count as needing nothing (bodyweight), even though they are
   usually loaded once the lifter is strong enough?
3. Should an accepted swap apply to that one program slot, or everywhere the lift appears? This
   proposal saves it to the lift's `substitutions`, which applies everywhere; part 3 decides how
   the plan uses it. **Decided 2026-12-16 by the owner: everywhere**
   ([ADR-059](../adr/ADR-059-standing-equipment-swaps.md)).

## References

1. Cockburn, A. (2005). *Hexagonal Architecture* (ports and adapters), the pattern part 2's
   storage port follows: https://alistair.cockburn.us/hexagonal-architecture/
2. [ADR-036: Muscle-group defaults and fractional set counts](../adr/ADR-036-muscle-group-defaults-and-fractional-set-counts.md), the muscle and pattern data the swap suggester matches on.
3. [Focus Work proposal](2026-10-24-focus-work-accessory-blocks.md), for the focus-block pool part 4 changes.
