# ADR-049: A Lifter's Lift Aliases Are Per-Lifter Rows, Resolved Between Custom Lifts and the Catalog

**Status:** Accepted
**Date:** 2026-12-03
**Issue:** [#1574](https://github.com/merickvaughn/lifting-logbook/issues/1574) (part of [#1561](https://github.com/merickvaughn/lifting-logbook/issues/1561))
**Related:** [ADR-041](ADR-041-lift-modification-storage.md) (a lift stored by id with no foreign key); `docs/domain-model.md` → "Two name registries, one bridge"

---

## Context

A lifter's sheet often spells a lift its own way: `Sqaut`, `Incl. Bench`, `BSq`. Import resolves a
name through `buildImportSlotMap`: `DEFAULT_SLOT_MAP`, then the lifter's custom lifts, then the
catalog. A name none of them knows reaches Review, where the lifter picks the lift, and that choice
applied to one import only. Re-importing the same sheet asked again. The only choice that lasted was
creating a custom lift under the sheet's spelling, which the owner's rule
([#1555](https://github.com/merickvaughn/lifting-logbook/issues/1555)) forbids for a well-known
lift: its history would split from the catalog lift's.

On 2026-12-03 the owner decided that the spellings are a per-lifter list stored in the database, and
that Review offers to remember one ([#1561](https://github.com/merickvaughn/lifting-logbook/issues/1561)).
This ADR records how that list is stored and where it sits in name resolution.

## Decision

1. **A `lift_alias` table**, one row per lifter and spelling (`@@unique([userId, name])`), with
   forced row-level security like every other per-user table. A row stores the lift's **id**: a
   catalog id or a custom lift's uuid. There is no foreign key, because catalog lifts aren't rows
   (as for `lift_modification.lift`, ADR-041).
2. **An alias resolves to what its lift's id resolves to** in `buildImportSlotMap`, so a row named by
   an alias is stored exactly as a row named by its lift: a `DEFAULT_SLOT_MAP` lift as its id, another
   catalog lift as its display name, a custom lift as its uuid. An alias whose custom lift was deleted
   resolves nothing and isn't listed.
3. **Precedence:** `DEFAULT_SLOT_MAP`, custom lifts, aliases, catalog. Saving refuses a spelling that
   already resolves, so the order matters only when the catalog later gains an alias's name; then
   the alias keeps meaning what the lifter chose, as a custom lift does.
4. **The import commit saves aliases**, from its `rememberLifts` field (spelling → lift), after the
   import's writes succeed and in the same request transaction. A spelling that already resolves is
   left out rather than refused, so a Remember tick can't fail an import. A lift that isn't one,
   including a deleted custom lift, is a 400 before anything is written. A dry run saves nothing.
5. **Settings lists and removes aliases** (`GET` and `DELETE /lifts/aliases`). There is no create
   endpoint: Review is the only place a lifter makes one. Removing an alias changes no stored row.

## Alternatives considered

- **Add the spellings to the shared catalog** (`CatalogLift.aliases`). Rejected by the owner: one
  lifter's spelling would become every lifter's, and reserve the name against their custom lifts.
  The catalog still takes widely used spellings by PR (such as `Incline Bench P.` in
  [#1570](https://github.com/merickvaughn/lifting-logbook/pull/1570)).
- **Create a custom lift under the spelling.** Rejected by #1555: it splits the lift's history from
  the catalog lift's, and the lift's defaults, muscles and progression don't follow.
- **Store the resolved value** (what the slot map returned) instead of the id. Rejected: for a
  catalog lift that is a display name, which changes if the catalog renames the lift, and the
  Settings list would have to tell names and ids apart to show it. Resolving the id at read time
  keeps one source for how a lift is stored.
- **Refuse a commit whose `rememberLifts` names a spelling that already resolves.** Rejected: the
  spelling needs no alias, and failing the lifter's whole import over a checkbox helps nobody.

## Consequences

- Every import path that resolves lift names (lift records, training maxes, strength goals, the
  Assign step's breakdown commit) reads aliases through `effectiveSlotMapFor`, one more query per
  request inside the RLS transaction.
- Download My Data writes the aliases to `logbook.json`. Clear data keeps them, as setup.
- The Smart Import form takes six fields, up from five (`MAX_IMPORT_FIELDS`).
- Logs carry the number of aliases saved, never a spelling: lift names can be personal.

## References

- [PostgreSQL 16 — Row Security Policies](https://www.postgresql.org/docs/16/ddl-rowsecurity.html): the `lift_alias_user_isolation` policy, forced for the table owner too.
- [Prisma — CRUD, upsert](https://www.prisma.io/docs/orm/prisma-client/queries/crud#update-or-create-records): remembering a spelling again points it at the lift chosen last.
