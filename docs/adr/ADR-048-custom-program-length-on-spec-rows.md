# ADR-048: A Custom Program's Macrocycle Length Travels on Its Spec Rows

**Status:** Accepted
**Date:** 2026-12-01
**Issue:** [#1552](https://github.com/merickvaughn/lifting-logbook/issues/1552)
**Related:** [ADR-037](ADR-037-schedule-dates-program-days.md) (`programWorkoutKeys` is the one numbering of a macrocycle's workouts); `docs/domain-model.md` → "Programs are one mesocycle, tiled"

---

## Context

A program's spec is one repeating block, tiled to the program's length at read time by
`expandSpecToLength`. Built-ins get their length from the `PROGRAM_LENGTHS` registry. A custom
program had no length of its own, so `programLengthWeeks(program, spec)` fell back to the block's
weeks, and every custom macrocycle ran one block: three weeks, since the editor always writes three.
The owner runs a one-week reverse-pyramid block and wants it to run twelve weeks.

[#1552](https://github.com/merickvaughn/lifting-logbook/issues/1552) adds a nullable
`custom_program.lengthWeeks`. The question this ADR records is how that value reaches the code that
tiles. About twenty call sites, in the API and on the web, compute a macrocycle's weeks or number its
workouts through `programLengthWeeks(program, spec)` or `programWorkoutKeys(program, spec)`:
schedule generation, the macrocycle dashboard, the workout, reschedule and skip endpoints,
training-data snapshots, `updateMaxes`, import continuation and segmentation, the plan view and the
dashboard grid. Every one already has the spec, read through `ILiftingProgramSpecRepository.getProgramSpec`
or the `GET /programs/:program/spec` endpoint. They must all agree: a workout numbered against one
length and resolved against another was the #740 and #1023 class of bug.

## Decision

The spec repository copies the program's length onto every row it returns, as
`LiftingProgramSpec.lengthWeeks` (`withLengthWeeks` in `packages/core/src/presets/programLengths.ts`),
and `toLiftingProgramSpecResponse` passes it on to the web. `programLengthWeeks` reads it after the
registry, and never returns less than the block's weeks, so a short setting can't drop spec weeks.
The API refuses such a setting anyway (400), so a stored length is always the one that runs.
A null length leaves the rows without the field, which is the old behaviour.

The field is read-time only. No write stores it per row, and a spec file never carries it.

## Alternatives considered

- **Pass the length as a new argument to `programLengthWeeks` and `programWorkoutKeys`.** The
  signatures would say plainly where the length comes from. But each of the twenty call sites would
  need its own lookup of the custom program, and a site that missed it would silently tile to one
  block and number workouts differently from the rest. Nothing would catch that until a lifter's
  workout opened the wrong day.
- **A `ProgramDefinition { spec, lengthWeeks }` returned by the repository in place of the rows.**
  The right shape if the model were being designed now, but it changes the port and every caller and
  test for one value. It remains open if programs gain more metadata that readers need.
- **Lift the 1–3 week cap and have the lifter write all twelve weeks.** It needs no length at all, but
  changes `WeekNumber`, the DTO, the spec-file validator and the editor's grid, and makes a repeating
  program twelve identical copies to keep in step.

## Consequences

- Every reader gets the same length with no change, including ones added later, as long as they read
  the spec through the repository or the spec endpoint.
- A spec read some other way doesn't carry the length. `ICustomProgramRepository.listKnownPrograms`,
  which selects rows directly for import segmentation, adds it with `withLengthWeeks`, and a new
  direct read must do the same.
- A program attribute sits on row objects. The `LiftingProgramSpec` doc comment says so, so a reader
  doesn't take it for a per-row setting.
- Every reader sees a length change at once, including for the program's current macrocycle. So an
  update that would end that macrocycle before a workout already logged or skipped is refused (400),
  and after a length change the editor re-dates the current macrocycle's scheduled days, as saving a
  schedule does. The web reads a custom program's spec uncached for the same reason; a built-in's
  keeps its hour-long revalidation.

## Amendment 1: a length chosen for one macrocycle (#2675, 2026-12-22)

The lifter can choose how long one macrocycle runs, in the next-macrocycle wizard (#2675). The owner
decided (comment on #2675, 2026-12-21) that the length belongs to the macrocycle, as an override for
that run, so the program's own length stays the default for every later macrocycle.

The same mechanism carries it: `macrocycle.lengthWeeks` (null runs the program's own) is copied onto
every row of the spec as `macrocycleLengthWeeks` (`withMacrocycleLength`), and `programLengthWeeks`
reads it **first**, before the registry, still floored at the block. It has to come before the
registry, or it could not lengthen a built-in program; that is also why it is a second field rather
than this ADR's `lengthWeeks`, which stays the program's default and comes after the registry. The
API applies it in one helper, `macrocycleProgramSpec(repos, program, macrocycleNum)`, at each place
that schedules, numbers, closes or plans a macrocycle's workouts; the web applies it from the
`lengthWeeks` the macrocycle responses carry. A length is whole blocks: a program built from
mesocycles runs whole mesocycles, a repeating program any number of weeks, at most 52.

The tradeoff is this ADR's, again: a reader that forgets to apply the macrocycle's length silently
gets the program's. The rejected alternative of a new `programLengthWeeks` parameter was rejected for
the same reason as above.

## Amendment 2: changing a running macrocycle's length (#2726, 2026-12-22)

The length chosen in Amendment 1 can also change while the macrocycle runs, from its dashboard
(`POST /programs/:program/macrocycles/:macrocycleNum/length`). It writes the same column, so every
reader that applies the macrocycle's length follows without change; a length equal to the program's
own is stored as null. Workout numbers come from the tiled spec, so lengthening adds numbers after the
last and shortening removes the last ones, and no logged workout is renumbered except on the lifter's
explicit choice to move the ones logged past a shortened end onto the last unlogged days.

The owner decided (in #2726's Design record) to let the lifter choose, at the moment of the change,
both what happens to workouts logged past the new end (keep as extra, move, or shorten less) and how
the schedule follows (keep every date and extend or trim the end, or re-date every unlogged workout
from today). Rejected: always refusing a shortening past logged work, and always redistributing,
which overwrites dates rescheduled by hand. The route takes `dryRun`, and the dashboard checks each
length with it, so what the lifter sees (the new last day, the logged workouts past the end, the
shortest length that holds them) comes from the same planner as the write. Specification:
requirement-236.

## References

- [Prisma — Relation queries (nested `select`)](https://www.prisma.io/docs/orm/prisma-client/queries/relation-queries), used to read a program's length and its rows in one call.
- [class-validator — Validation decorators](https://github.com/typestack/class-validator#validation-decorators), for the `@IsInt`, `@Min` and `@Max` bounds on the length.
- Alistair Cockburn, [Hexagonal Architecture](https://alistair.cockburn.us/hexagonal-architecture/), the ports-and-adapters split that keeps the length lookup in the spec repository adapter.
