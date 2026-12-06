# Proposal: Supersets, Circuits, Drop Sets and Rest-Pause Sets

**Status:** `accepted`
**Date:** 2026-12-06
**Issue:** [#1736](https://github.com/merickvaughn/lifting-logbook/issues/1736)

---

## Problem

A logged set belongs to one lift and stands alone. The app can't record four common ways of
organizing sets:

1. **Supersets**: two different lifts done alternately, set by set, with little rest (bench, row,
   bench, row). Each lift keeps its own weight and reps.
2. **Circuits** (giant sets): three or more lifts done in turn for several rounds.
3. **Drop sets**: one set of one lift continued at lower weights with no rest (225 × 8, then
   185 × 6, then 135 × 8).
4. **Rest-pause sets**, including myo-reps and cluster sets: one set at one weight broken up by
   short rests (8 + 3 + 2 reps with 15 s between them).

Lifters work around this today. A superset is logged as two separate lifts and the pairing is
lost. A drop set is either logged as extra sets, which then count as sets of their own and are
read as attempts at the training max, or written into a note that nothing reads. The only
grouping the app has is the barbell complex
([proposal](2026-11-27-barbell-complexes.md)). A complex is one weight for several lifts and never
moves a max, so it fits none of these four.

The domain model already describes a lift planned twice in a day as "a superset"
([domain-model.md](../domain-model.md), Occurrences). But that is just a second slot for the same
lift. It doesn't pair different lifts, and its sets never move a max.

## Proposed Solution

The four structures fall into two families. Each family gets one model.

- **Grouped sets** (supersets and circuits) group **different lifts' sets**. Each set is still an
  ordinary set of its own lift.
- **Staged sets** (drop sets and rest-pause sets) **continue one set** past its first stage. The
  later stages are part of that set, not sets of their own.

### Grouped sets: supersets and circuits

A group is two or more lifts on one day, done in turn, round by round. **A superset and a circuit
are the same model**; they differ only in member count. A group of two is labelled "Superset", and
a group of three or more is labelled "Circuit".

- **Each member keeps its own slot.** It has its own prescription, its weight comes from its own
  training max, and it has its own reps and its own set numbers. Round *k* of a group is each
  member's set *k*. A member with fewer sets than the others drops out of the later rounds.
- **The complex tag is not reused.** A complex set is defined by a shared weight and never moves a
  max. Both are wrong for a group, so a group gets its own tag.
- **Logged sets carry the group's label.** `LiftRecord.setGroup` is a short label, `A`, `B` and so
  on, unique within the workout. It is a new nullable `set_group` column, outside the natural key.
  The day's sets are re-grouped from it on reload, in History and in export. No set number
  changes, so complexes' `complexSetKey` trick isn't needed.
- **A complex is a kind of group to the lifter, but not in storage** (owner's decision,
  2026-12-06). To a lifter, a complex is lifts done in rounds that share one bar and one weight, so
  the app shows it as one of three kinds of group (see [One idea for the lifter](#one-idea-for-the-lifter-groups)).
  Underneath, complexes keep their own table, their reserved set numbers (`complexSetKey`) and
  their rule that no set moves a max. Moving them into the group tag would mean migrating shipped
  data. The rules would still branch on "one shared weight", so the migration would share little
  logic and change nothing the lifter sees.
- **Training maxes are read as usual** (owner's decision, 2026-12-06). A grouped set is a set of
  its lift's slot. Progression, Finish workout's max reset and the missing-max estimate all read
  it unchanged. A program that doesn't want a grouped slot to move a max uses the existing
  `Holds Max?` row setting.
- **Planned in a program:** a program row gets an optional `group` (CSV column `Group`). Rows of
  one day with the same group letter form the group, and they are done in row order. The program
  editor gets a Group select on each lift of a day. A preset program has no rows to edit, so its
  groups come from the next point.
- **Made on the spot in the logger** (owner's decision, 2026-12-06): **Superset with…** on a lift
  card pairs it with one or more other lifts of the day. The pairing applies either to **this
  workout only** or to **every Day *N* of this program**:
  - **This workout only.** It works like the day's other edits (**+ Set**, and **Drop**, which
    takes a planned set off the day and has nothing to do with drop sets): it is kept on the
    device until a set is logged. From then on the logged sets' `setGroup` holds it, so the day is
    grouped again on reload and on another device.
  - **Every Day *N*** (owner's decision, 2026-12-06). This is stored as a program-day group: a
    `program_day_group` row of user, program, the day's offset in the program week, the group label
    and the member lifts. Every later workout on that day of the program opens with the group.
    The owner chose this so that a superset in a preset program (5/3/1, Leangains), whose rows
    can't be edited, doesn't need pairing again each week, the way a complex is defined once and
    reused. A program-day group whose members aren't all in a day, after a swap or a remove,
    applies to the members that are there, or not at all if fewer than two are.

  **Ungroup** removes a pairing. If the group came from a program-day group, it asks whether to
  ungroup this workout or every Day *N*. Ungrouping a group with logged sets clears the tag on its
  sets.
- **Logged on one card.** The members of a group show as one position in the logger's lift
  navigation. The card lists the rounds in order (A1 set 1, A2 set 1, A1 set 2, …), and each set
  row is the ordinary working-set row with its own weight, reps, Log and Edit.
- **The rest timer runs a group round by round.** Each member's set follows the previous one with
  no rest phase between them, only the next set's prep. After a round's last member comes one
  rest, the longest work rest among the members. The timer's queue is built lift by lift today
  (`flattenSets`), and its resume ordering (`comparePhaseKeys`) assumes each lift's sets are
  contiguous. Both get a group-aware ordinal: group, round, member.

### One idea for the lifter: groups

To a lifter, a superset, a circuit and a complex are all lifts done in turn, round by round. The
app presents them as **one concept, a group**, in three kinds named by their training terms
(owner's decision, 2026-12-06):

| # | Kind | Lifts | Weight | Training maxes |
|---|---|---|---|---|
| 1 | Superset | 2 | each lift its own, from its own max | moved as usual |
| 2 | Circuit | 3 or more | each lift its own, from its own max | moved as usual |
| 3 | Complex | 2 or more, one bar | one shared weight, from the weakest lift's max or the complex's own | never moved |

- **One add control.** The bottom of the logger reads **+ Lift · + Group**. **+ Group** offers the
  lifter's saved groups, or **New group**: pick the lifts, then answer **One bar, one weight for
  every lift?** Yes makes a complex, no makes a superset or circuit. **Superset with…** on a lift
  card is a shortcut to the same picker with that lift already chosen. **+ Complex** is folded
  into **+ Group**.
- **One card.** Every kind is logged on the same group card, rounds in order. A complex has one
  weight field, and a superset or circuit has a weight per lift. The card says what the kind does
  to maxes. For example, a complex reads "One weight for every lift. Doesn't change your training
  maxes."
- **Saved groups in Settings.** Settings → Complexes becomes **Settings → Groups**. It lists saved
  complexes as before, plus saved supersets and circuits: a name and the lifts in order. Picking a
  saved superset groups those lifts of the day, and adds any lift the day doesn't have for the day
  only (as **+ Lift** does, so its sets hold the max). A saved superset or circuit is stored in a
  new `saved_group` table. Complexes keep `barbell_complex`, and the Settings page lists both.
  Import and export get a `groups.csv` beside `complexes.csv`.
- **One History format.** `Superset with Barbell Row, round 2`, `Circuit with Dips, Face Pulls,
  round 1` and #1721's `Complex: Bear, round 2`.
- **Programs.** A program row names a complex as `complex:<id>`, and plans a superset or circuit
  with its `Group` letter. A program-day group (see "Every Day *N*" above) can also come from
  picking a saved group.

### Staged sets: drop sets and rest-pause sets

A staged set is **one logged set**. Its `weight` and `reps` are the **first stage**: 225 × 8 for
the drop set above, 185 × 8 for the rest-pause set. The later stages are a list on the same set.

- `LiftRecord.setStyle` is `'drop' | 'rest_pause'`. Myo-reps and cluster sets are rest-pause sets
  under another name, so they use `rest_pause`.
- `LiftRecord.stages` lists the later stages as `{ weight, reps, restSeconds? }[]`. A drop
  set's weights go down and it has no rests. A rest-pause set keeps one weight and records the
  rest before each stage.
- These are two new nullable columns, `set_style` (text) and `stages` (JSON). The natural key, the
  set number and the public id don't change, so a staged set is still set *N* of its lift and
  counts as one set.
- A staged set can be in a group, since the fields are independent. A complex set can't have
  stages: the API refuses it, because a complex round is one weight for every lift.

**One stored set, not linked sets.** Storing each stage as its own record was considered and
rejected. Each stage would need a set number of its own that the lift's own sets don't use, which
is the trick complexes need for a different reason. Every set count would also read a drop set as
three sets, and every reader would need a new rule to skip the later stages for maxes. With one
record, every reader that reads a set reads the first stage, which is the right answer for
progression, PRs and the e1RM estimate. Only volume (weight × reps) has to add the stages.

**Training maxes: the rule belongs to the program** (owner's decision, 2026-12-06). How a staged
set moves a max depends on the program. A program like reverse pyramid training reads the first
stage. Other programs only count the set when every planned stage was completed.

- **The later stages never count on their own.** They never move a max, raise a reduction flag,
  or feed the missing-max estimate. The e1RM estimate always reads the first stage.
- **A planned staged set** follows its row's **stage rule**:
  - `first`, the default: the first stage alone is the set, read by the row's progression as any
    set is.
  - `all`: the set reaches its target only when the first stage reaches the row's reps **and**
    every planned stage was logged with at least its planned reps (any reps when the row leaves
    stage reps blank). The weight a passing set proposes is still the first stage's.
- **A staged set with no plan** (added in the logger, or on the non-cycle page) uses `first`.
- Finish workout's max reset reads the same rule.

**Planned in a program on the row's last working set** (owner's decision, 2026-12-06). A program row
gets an optional `lastSet` plan:

| # | Field | Drop set | Rest-pause set |
|---|---|---|---|
| 1 | Style | `drop` | `rest-pause` |
| 2 | Stages | how many drops | how many mini-sets |
| 3 | Stage reps | the reps each drop aims for; blank means as many as possible | the reps each mini-set aims for; blank means as many as possible |
| 4 | Drop % | each drop's weight cut, as a percentage of the previous stage, rounded as any planned weight is ([training-max precision](../standards/training-max-precision.md)) | n/a |
| 5 | Stage rest | n/a | seconds between stages (default 15) |
| 6 | Stage rule | `first` or `all` | `first` or `all` |

These are the program CSV columns `Last Set`, `Stages`, `Stage Reps`, `Drop %`, `Stage Rest` and
`Stage Rule`, stored as one nullable JSON column on the custom program row. The program editor
shows them under each week's parameters.

**Entry:**

- Any working set's row in the logger gets **Add a drop** and **Add a rest-pause**. Each adds
  stage inputs (weight and reps) under the set before it is logged, or when it is edited.
- A planned staged set opens with its stages filled in from the plan: the weight cut by the drop
  %, or the same weight for a rest-pause, and the planned reps.
- The existing **Drop** button, with its label "Drop set N", removes a planned set for the day.
  So the new controls never use the bare words "drop set" as a button name.

**The rest timer:**

- A drop set's drops are part of the set phase, with no rest between them.
- A rest-pause set's mini-sets are queued as set phases with the stage rest between them. These
  rests move on by themselves the way an interval complex's rests do (`autoAdvance`). The
  lifter's rest presets don't apply to them.

### Non-cycle workouts

The non-cycle page gets both families without a plan:

- **+ Group** works as in the logger: a saved group, or a new one picked there. Its rounds are
  logged on the shared group card. "Add a complex" folds into it.
- The single-set form gets **Add a drop** and **Add a rest-pause**.

Sets are tagged the same way, so a non-cycle workout's groups and stages show in History.

### Import and export

- **Lift-record CSV:**
  - New optional columns: `Group` (the label), `Set Style` (`drop` or `rest-pause`) and `Stages`.
  - A `Stages` cell lists the later stages as `weight x reps`, separated by `;`. A rest-pause
    stage adds its rest, as in `185x3@15s; 185x2@15s`.
  - Export writes them, and import reads them back, so export and import round-trip.
  - The column mapper offers them as optional fields, as it does `Complex` and `Round`.
- **Program CSV:** gets `Group` and the six last-set columns above.
- **Sheets that log each drop as a row of its own** aren't detected. Detecting them would mean
  guessing from weights and notes. They import as ordinary sets, as they do today.

### History

The `/history` Lift history tab and the lift detail page's Set History label each set, in the same
style #1721 uses for complexes (`Complex: <name>, round <n>`):

- A grouped set: `Superset with Barbell Row, round 2`, or `Circuit with Dips, Face Pulls, round 1`.
  It names the other members, from the same workout's sets with the same label. The round is the
  set's number.
- A drop set: `Drop set: then 185 × 6, 135 × 8`.
- A rest-pause set: `Rest-pause: 185 × 8 + 3 + 2`.

The first stage stays in the Weight and Reps columns, so PR detection and the % of training max
read it unchanged. Volume figures, which today means only the focus block summary's tonnage, add
the later stages' weight × reps.

## Acceptance Criteria

- [ ] `lift_record` has nullable `set_group`, `set_style` and `stages` columns, added by a
  migration. `POST`/`PATCH` lift records and `POST /non-cycle-workouts` read and write them, and
  refuse stages on a complex set or stages that don't match their style. Checked by an API DB e2e
  test.
- [ ] A staged set's later stages move no max and raise no flag. Checked by a `packages/core`
  `updateMaxes` test in which a drop set's first stage reaches the target with stages below it,
  which moves the max under rule `first`. With rule `all` and a stage short of its planned reps,
  the same set doesn't move the max.
- [ ] A grouped set moves its lift's max as an ungrouped set would. Checked by an `updateMaxes` test
  in which the same records with and without `setGroup` give the same result.
- [ ] `missingTrainingMaxes` estimates from a staged set's first stage only. Checked by a core test.
- [ ] The lift-record CSV export writes `Group`, `Set Style` and `Stages`, and import reads them
  back. Checked by a core round-trip test that includes a rest-pause stage's rest.
- [ ] A custom program row stores `group` and the last-set plan. The program CSV imports and
  exports them, and the program editor edits them. Checked by a core round-trip test, an API e2e
  test and a web component test.
- [ ] The workout response plans a row's last-set stages (drop weights rounded as any planned
  weight is) and names each lift's group. Checked by an API e2e test.
- [ ] The logger shows a planned group as one card, rounds in order, and logs each member's set
  with `setGroup`. **Superset with…** pairs two lifts of the day, and the pairing survives a reload
  once a set is logged. Checked by web component tests and a Playwright e2e test.
- [ ] A pairing saved for every Day *N* is stored as a program-day group, and the next workout on
  that day opens with it. Ungroup can remove it for one workout or for every Day *N*. Checked by an
  API DB e2e test and a web component test.
- [ ] The logger's and the non-cycle page's **+ Group** offers saved groups and **New group**.
  "One bar, one weight" makes a complex, and otherwise a superset or circuit. Every kind is logged on
  the same card. **+ Complex** and "Add a complex" are gone. Checked by web component tests and a
  Playwright e2e test.
- [ ] Settings → Groups lists, creates, edits and deletes saved supersets and circuits beside
  complexes. `groups.csv` exports and imports them. Checked by an API e2e test, a web component test
  and a core round-trip test.
- [ ] The logger's **Add a drop** and **Add a rest-pause** log one set with its stages, prefilled
  from the plan when the row plans them. Checked by web component tests.
- [ ] The timer runs a group's members back to back with one rest per round, and a rest-pause
  set's mini-sets with the stage rest. Checked by `packages/core` timer queue tests, including
  resuming in the middle of a group.
- [ ] The non-cycle page logs a superset and a staged set. Checked by web component tests.
- [ ] History's Lift history tab and Set History label grouped, drop and rest-pause sets as above.
  Checked by web component tests.

## Out of Scope

- Detecting drop sets or supersets in imported sheets that log them as ordinary rows or in notes.
- Timed circuits (EMOM, AMRAP for time). An interval complex covers one weight. Timed circuits of
  different lifts can be added later, on top of a group's round timing.
- Counting a drop set as more than one set in weekly sets per muscle group. Those counts are
  planned, and nothing shows them yet.
- Staged sets on any set but the row's last in a program plan. A cluster program that splits every
  set needs one row per set for now.
- Changing a lift's second occurrence in a day (#1027). It stays a second slot of the same lift.
  It is not a group.

## Sequence

Each step is one PR under its own sub-issue of [#1736](https://github.com/merickvaughn/lifting-logbook/issues/1736):
[#1738](https://github.com/merickvaughn/lifting-logbook/issues/1738) to
[#1746](https://github.com/merickvaughn/lifting-logbook/issues/1746), in this order.

1. **Logged-set model and API.** Add the three `lift_record` columns, the DTOs, the max rules for
   stages (`first` for now), and the lift-record CSV columns.
2. **Groups in programs.** Add the `group` program row field, the program CSV `Group` column, the
   program editor's Group select, and the workout response naming each lift's group.
3. **Staged sets in programs.** Add the last-set plan on rows, its program CSV columns, the editor,
   the workout response's planned stages, and the `all` stage rule in `updateMaxes` and Finish
   workout.
4. **Staged sets in the logger.** Add **Add a drop** and **Add a rest-pause**, the planned
   prefill, and the rest-pause timer phases.
5. **Saved groups.** Add the `saved_group` table and API, Settings → Complexes becoming Settings →
   Groups, and `groups.csv`.
6. **Program-day groups.** Add the `program_day_group` table and API, and the workout response
   applying them.
7. **Groups in the logger.** Add the shared group card (the complex card generalized), **+ Group**
   replacing **+ Complex**, **Superset with…** and **Ungroup**, and the group-aware timer queue.
8. **Non-cycle workouts.** Add **+ Group** and staged sets.
9. **History.** Add the labels in the Lift history tab and Set History, built on #1721.

## References

- [Barbell complexes proposal](2026-11-27-barbell-complexes.md): the complex tag and
  `movesLiftMax`, which this extends.
- [ADR-041: Lift modification storage](../adr/ADR-041-lift-modification-storage.md): the existing
  gate on which sets move which max.
- [ADR-035: Client-side rest timer state](../adr/ADR-035-client-side-rest-timer-state.md): the
  timer whose queue gains groups and stage rests.
- [#1027](https://github.com/merickvaughn/lifting-logbook/issues/1027): occurrences of one lift in a
  workout.
- [#1721](https://github.com/merickvaughn/lifting-logbook/issues/1721): the complex tag in History,
  whose wording these labels follow.
