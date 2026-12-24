# Proposal: Proposed Additions — Lifts Kept Apart from a Program's Plan

**Status:** `shipped` (the read-only list went under each custom program in My Programs → Edit
Custom, since Browse lists only built-in programs: [#2854](https://github.com/merickvaughn/lifting-logbook/issues/2854), requirement-268)
**Date:** 2026-12-23
**Issue:** [#2846](https://github.com/merickvaughn/lifting-logbook/issues/2846)

---

## Problem

A lifter trimming a custom program has nowhere to keep the lifts they cut but might bring back.
The owner is cutting `LG_Modified` to a base A/B/C plan and taking eight lifts out of it (Spider
Curl, Face Pull, Incline Bench Press, Reverse Lunge, Wide-Grip Cable Curl, Upright Row, a
high-volume Overhead Press and Cable Lateral Raise). The only place a lift can sit in a program is
a planned row, which workouts, the planner and weekly set counts all read. So a lift either stays
in the plan or is forgotten, and the lifter keeps the list in their head or a note. This is Job 3
(track progress within a block): deciding what to add next block is part of running the block.

## Proposed Solution

Add **proposed additions**: a list of lifts the lifter might add to a program, separate from any
program's planned rows. The list belongs to the lifter, not to one program. Each entry holds:

- a lift, from the catalog or one of the lifter's custom lifts;
- optionally, a program and a day in it where the lift would go;
- optionally, a short note ("add back once the shoulder settles").

The program editor gets a **Proposed additions** section under the days. It lists every entry,
with those aimed at the program being edited first, and the lifter can add, edit and remove
entries there. Two actions move lifts between the list and the plan, and both take effect when
the program is saved, like any other editor change:

- **Promote** an entry: adds the lift to a day (pre-selected when the entry names this program
  and a day) as an ordinary row in every week, with the editor's usual defaults for a new lift,
  and removes the entry.
- **Move to proposed additions** on a planned row: removes the row from every week and adds an
  entry naming this program and day.

The program's details on Programs → Browse list the entries aimed at that program, read-only.

Proposed additions are notes for the lifter. Workouts, the macrocycle planner, weekly sets per
muscle group, import suggestions and every LLM prompt ignore them. Deleting a program clears the
program and day from entries that named it, and keeps the entries. **Download my data** includes
the list.

## Acceptance Criteria

- [ ] `GET/POST /proposed-additions` and `PATCH/DELETE /proposed-additions/:id` create, list,
      edit and delete the caller's entries; another lifter's id returns 404: in-memory e2e tests in
      `apps/api/src/proposed-additions/`.
- [ ] Creating an entry with an unknown lift, another lifter's program, or a note over 500
      characters returns 400: e2e tests.
- [ ] Deleting a custom program leaves its entries with no program and no day: DB e2e test.
- [ ] The editor's Proposed additions section adds, edits and removes an entry, and lists those
      aimed at the open program first: component test on `ProgramEditor`.
- [ ] Promoting an entry adds a row for that lift to the chosen day in every week and, after
      Save, the entry is gone: component test.
- [ ] "Move to proposed additions" on a row removes it from every week and, after Save, an entry
      naming this program and day exists: component test.
- [ ] Programs → Browse details show the entries aimed at that program: component test on
      `BrowseTab`.
- [ ] Workouts, the planner, weekly set counts and suggestions never read the list: no import of
      the new module outside `apps/api/src/proposed-additions/`, its port and adapters, and the data
      export (checked by `grep` in the PR's evidence).
- [ ] Download my data's `logbook.json` contains the proposed additions, and no CSV does, since no
      import reads them: data-export test.
- [ ] `docs/spec/` gains requirement and use-case entries for the list, promote and demote, and
      `docs/glossary.md` defines "proposed addition": files and their content.
- [ ] After deploy, the owner's list holds the seven lifts cut from `LG_Modified` under catalog
      names, and Cable Lateral Raise once
      [#2845](https://github.com/merickvaughn/lifting-logbook/issues/2845) is in production: seen in
      the production editor, screenshot on the issue.

## Out of Scope

- The mobile app (a follow-up issue).
- Sets, reps, progression or weeks on an entry; they are chosen after promoting.
- Showing proposed additions in volume counts, the planner or suggestions.
- Copying entries when a program is cloned (entries belong to the lifter, not the program).

## References

- [ADR-060 — Specification catalogue](../adr/ADR-060-specification-catalogue.md)
- [Hexagonal architecture, Alistair Cockburn](https://alistair.cockburn.us/hexagonal-architecture/)
- [Prisma referential actions (`onDelete: SetNull`)](https://www.prisma.io/docs/orm/prisma-schema/data-model/relations/referential-actions)
