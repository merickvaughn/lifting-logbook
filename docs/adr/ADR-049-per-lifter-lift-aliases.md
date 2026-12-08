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
   catalog id or a custom lift's uuid, or, where import stores a built-in name as written rather
   than as its id's value, that name (see 2). There is no foreign key, because catalog lifts aren't
   rows (as for `lift_modification.lift`, ADR-041).
2. **An alias resolves through `liftAliasTargets`** to what import stores for its key: every
   built-in name import knows (a catalog id, display name or per-entry alias, or a `DEFAULT_SLOT_MAP`
   name) maps to what import stores for it with no custom lifts, and a custom lift's uuid maps to
   itself. So a row named by an alias is stored exactly as a row named by its lift. The saved key is
   the lift's id where the id resolves to what the lift as chosen stores; otherwise it is the name as
   chosen. That covers a preset's per-entry alias such as `Weighted Pull-ups`, which import keeps as
   written (#947), and a catalog name such as `Back Squat`, which import stores as written while
   its id `back-squat` is stored as `back-squat`. Custom lift names aren't keys, so a custom lift
   named like a catalog id or name can't take over an alias. An alias whose lift is gone resolves
   nothing. A name-keyed alias is gone in that sense if the catalog renames or drops the name, just
   as rows imported under that name stop matching it (see Consequences).
3. **Precedence:** `DEFAULT_SLOT_MAP`, custom lifts, aliases, catalog. Saving skips a spelling that
   already resolves, so the order matters only when a name is taken later. A custom lift taking an
   alias's name, by create or rename, removes the alias, since the lift outranks it. The catalog
   gaining the name doesn't: the alias keeps meaning what the lifter chose, as a custom lift does.
4. **The import commit saves aliases**, from its `rememberLifts` field (spelling → lift), after the
   import's writes succeed and in the same request transaction. Nothing in the field refuses a
   commit except malformed JSON or more than 500 entries, so a Remember tick, which Review sets by
   default, can't fail an import. A spelling that already resolves, is empty or is longer than a
   lift name may be is skipped, and so is a lift that isn't one, such as a custom lift deleted since
   Preview: the commit's own row check reports that row. The id saved is one whose resolution
   equals what the lift as chosen stores. A dry run saves nothing.
5. **Settings lists and removes aliases** (`GET` and `DELETE /lifts/aliases`). There is no create
   endpoint: Review is the only place a lifter makes one. Removing an alias changes no stored row.
   Deleting a custom lift removes the aliases meaning it, so none is left that Settings can't show.
   That holds for every path that deletes one: Settings, and undoing the `custom-lifts.csv` import
   that created it. A `custom-lifts.csv` import creating a lift under an alias's name removes the
   alias, as creating it in Settings does, and undoing that import doesn't bring the alias back.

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
- **Refuse a commit whose `rememberLifts` names a spelling that already resolves, or a lift that
  isn't one.** Rejected: the spelling needs no alias, a deleted lift is the row's problem, which
  the row check reports in the wizard's own terms, and failing the lifter's whole import over a
  checkbox helps nobody.
- **Always store the catalog lift's id.** Rejected in review of PR #1590: a lift chosen by a
  preset's per-entry alias (`Weighted Pull-ups`) would come back on re-import as the lift's display
  name (`Pull-up`), a different string from the first import, which the preset's plan and maxes
  don't match.

## Consequences

- Every import path that resolves lift names (lift records, training maxes, strength goals, the
  Assign step's breakdown commit, and since Amendment 1 program specs and complexes) reads
  aliases, inside the RLS transaction. A program-spec or strength-goal import reads them once per
  request, with the custom lifts and what the program stores, as the context its rows resolve
  against; a complexes preview reads them once as it plans.
- Download My Data writes the aliases to `logbook.json`. Clear data keeps them, as setup.
- The Smart Import form takes six fields, up from five (`MAX_IMPORT_FIELDS`).
- Logs carry the number of aliases saved and skipped, never a spelling: lift names can be personal.
- An alias keyed by a catalog name or per-entry alias stops resolving if the catalog renames or
  drops that name, and Settings then hides it, since it means no lift. A catalog rename is already a
  data change for rows imported under the old name, so it needs a migration for both.
- Settings labels an alias by what it means when saved. If the lifter later creates a custom lift
  named like a catalog lift, an alias saved for the catalog lift still lists under that name and
  still stores the catalog lift, while a row typed with the name now stores the custom lift.
- The Smart Import form takes seven fields since Amendment 1 added `liftNames`.

## Amendment 1 (2026-12-03): program specs, complexes and strength goals

[#1575](https://github.com/merickvaughn/lifting-logbook/issues/1575) extends aliases, and Review's
mapping, to the three imports that didn't resolve names through them: a program spec stored every
`lift` as written, a strength goal stored an unknown name as written, and a complex was skipped
when a component named a lift the account lacked.

1. **A program row** naming a lift as written (a slot-map name, a catalog name, id or alias, or a
   custom lift's name or id) is stored as written, as before. So is a row naming a lift the
   program's spec already stores, such as an unknown name a program stored before this amendment:
   the spec's natural key includes the lift, so resolving it would add a second row beside the
   stored one rather than update it. A row named by an alias, or mapped at Review, is stored as the
   spec already spells that lift, preferring the stored row in the same slot, so mapping a typo onto
   a stored `Squat` updates that row rather than adding a Back Squat beside it. A lift the spec
   doesn't plan is stored as the alias's lift resolves, with a catalog id turned into the catalog
   lift's display name (`programSpecLift`). A plan shows a row's `lift` as it is, so `back-squat`
   would read as an id. Both routes use the same function, so a second import of a remembered
   spelling stores the same string, and the natural key matches.
2. **A complex component** resolves as the complex editor resolves it, else through an alias, and
   is stored through `programSpecLift` too, so a catalog lift is stored by its name as the editor
   stores it.
3. **A strength goal** already resolved aliases through `effectiveSlotMapFor`; only the unknown
   name changes. A goal naming a lift the program already has a goal for, such as an unknown name a
   goal stored before this amendment, is kept as written, as a program row is, so re-importing an
   exported goals file updates that goal rather than asking for a lift and adding a second goal. A
   goal naming a complex is no longer accepted.
4. **Review maps by spelling.** The preview lists each name the account doesn't know as
   `unknownLifts` (spelling and the delta keys using it). For complexes, only a complex whose
   unknown lifts are all that skips it is listed: mapping a lift of a complex skipped for its name
   wouldn't import it, and Remember would save an alias for nothing. Review shows one lift box per
   name, pre-filled with the catalog suggestion (#1573) and with the Remember tick (#1574), and holds
   Next until each name whose rows aren't all excluded is mapped. The dry run and commit send the
   choices as `liftNames` (spelling → lift), applied to every row using the spelling before
   validation. Spelling, not row position, because a complex's rows share one preview delta.
5. **The commit refuses** a program row or goal naming no lift it knows (`unrecognized-lift`), where before
   it stored the name as written. A complex with such a component is still skipped with its reason,
   so one complex can't fail the import. A `liftNames` choice that names no lift, such as a custom
   lift deleted since Preview, is refused for every kind, on each row using its spelling, and so is a
   goal mapped onto a lift another row of the file sets a goal for (`goal-lift-duplicate`): goals
   keep one per lift, so one would be dropped, and the #1169 preview check can't see a lift chosen
   at Review.

**Alternatives considered.** Mapping row by row through `liftOverrides`, as lift records do:
rejected, because a complex's preview delta covers all its rows and has no position, and a name
used on twenty program rows would need twenty boxes. Storing a resolved program row as the slot
map's value: rejected, because that is an id for a `DEFAULT_SLOT_MAP` lift, which a plan would show
as `back-squat`.

## References

- [PostgreSQL 16 — Row Security Policies](https://www.postgresql.org/docs/16/ddl-rowsecurity.html): the `lift_alias_user_isolation` policy, forced for the table owner too.
- [Prisma — CRUD, create multiple records](https://www.prisma.io/docs/orm/prisma-client/queries/crud#create-multiple-records): `createMany` with `skipDuplicates`, after deleting the names being saved, so remembering a spelling again points it at the lift chosen last.
