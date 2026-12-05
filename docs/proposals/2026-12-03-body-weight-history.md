# Proposal: Body-Weight History

**Status:** `accepted`
**Date:** 2026-12-03
**Issue:** [#1605](https://github.com/merickvaughn/lifting-logbook/issues/1605) (proposed under [#1569](https://github.com/merickvaughn/lifting-logbook/issues/1569))

---

## Problem

The app records weigh-ins but never shows them. The `body_weight` table has one row per weigh-in,
keyed by user **and program**, and the API has only `POST /programs/:program/body-weight` and
`GET /programs/:program/body-weight/latest`. A lifter can't see their weight over time, can't fix a
mistyped entry, and can't set it beside the diet phases proposed in
[#1560](https://github.com/merickvaughn/lifting-logbook/issues/1560), where a Cut reads better with
the weight that went with it.

Keying by program also hides weigh-ins. One recorded during RPT isn't seen after switching
programs, or by anything outside a program, even though a lifter has one body weight whatever they
are running. And "latest" means the most recently inserted row, not the latest date
([#908](https://github.com/merickvaughn/lifting-logbook/issues/908)).

The owner's past weigh-ins are already in the app, in the wrong place. In their training sheet, the
owner wrote the morning's weight in the note of the first Chin-up set: 68 entries from 2024-05-10
to 2026-10-29. The imported lift records carry those notes. Some of those dates may also have a
`body_weight` row, since the table has existed since 2026-08-19. The repo's
fixture [`packages/core/tests/fixtures/lift_records.csv`](../../packages/core/tests/fixtures/lift_records.csv),
an earlier snapshot of the same log, shows the format:

| # | What the fixture shows | Count |
|---|---|---|
| 1 | Chin-up rows | 196 |
| 2 | Chin-up rows with a note | 57 |
| 3 | Notes that are a bare weight, such as `178.6` or `187` | 52, on 42 dates, 2024-05-10 to 2025-12-18 |
| 4 | Notes that start with a weight and go on, such as `176.6, new pre-workout` | 1 |
| 5 | Notes that are prose (`a grinder`, `Calories below 1500 the past few days.`) | 4 |
| 6 | Set number of every weight note | always set 1 |
| 7 | Range of the weights | 168.2 to 191.1 lbs |
| 8 | Dates with two different weights | none |
| 9 | Dip set 1 on the same day | 14 rows carry the same number as that day's Chin-up |

The fixture holds duplicate rows for some dates, so 52 notes give 42 dates. The 68 entries are the
owner's count from their live log, which runs ten months past the fixture.

## Proposed Solution

**Weigh-ins belong to the lifter.** The owner chose this on 2026-12-03, matching the diet and
training phases. A migration drops `body_weight.program`, keeps one weigh-in per user and date,
and adds a unique key on the two. Where a user has more than one row for a date, today possible
across programs or by entering twice, the migration keeps the most recently created one. Recording
a weigh-in for a date that has one replaces it. The endpoints move off the program route:

- `GET /body-weight?from=&to=` lists weigh-ins in date order;
- `PUT /body-weight/:date` records or replaces the weigh-in for a date;
- `DELETE /body-weight/:date` removes it;
- `GET /body-weight/latest` returns the weigh-in with the latest **date**, which settles the body
  weight half of #908 ([noted there](https://github.com/merickvaughn/lifting-logbook/issues/908#issuecomment-7400009830)).

The `/programs/:program/body-weight` routes are removed; the web app is their only caller.

**Where it shows.** The owner chose a History tab plus a calendar line (2026-12-03):

- **History → Body weight**, a fourth tab beside Lift History, TM Timeline and Macrocycles: a line
  chart of weight over time and a list of weigh-ins, newest first, with add, edit and delete. Each
  weight shows in the lifter's preferred unit.
- **Calendar**: a Body weight line drawn under the Diet phase row from #1560, on the same date
  axis, so a Cut band sits above the weight that went with it. Until #1560 ships, the line sits
  under the program rows.

**Using a past weigh-in.** A bodyweight lift (Chin-up, Dip, Pull-up, or a custom lift marked
bodyweight) stores total load, and its page shows the added weight by subtracting that day's body
weight. Today that works only when the latest weigh-in happens to share the workout's date, so a
past workout shows "body weight not logged". With a history, a workout reads the weigh-in **on its
own date**, using #1560's rule for which date that is: the date its sets were logged, or its
scheduled date when none were. A date with no weigh-in still shows "body weight not logged"; no
nearby date is borrowed. The session-start prompt asks only when that date has none. Strength
goals that are a multiple of body weight keep using the latest weigh-in.

**Finding weigh-ins in notes.** The owner chose to scan what is already stored (2026-12-03), not to
add an import-wizard step. The Body weight tab gets **Find weigh-ins in my notes**. It reads the
lifter's own lift records and returns candidates; nothing is saved until the lifter confirms.

- **Which notes.** Notes on sets of a bodyweight lift (the catalog's `isBodyweightComponent`, or a
  custom lift marked bodyweight). Notes on other lifts are not read, so "Calories below 1500" on a
  squat can't become a weigh-in.
- **What counts as a weight.** A note whose text starts with a number, optionally with one decimal
  place, followed by the end of the note, a comma or a space. That covers `178.6` and
  `176.6, new pre-workout`. The number must fall within the bounds the session-start prompt already
  uses, 50 to 500 lbs, or the same range in kg. Prose notes that only contain a number later on are
  skipped.
- **Unit.** The number is read in the lifter's preferred unit, which the list shows beside each
  value.
- **One per date.** The same number on Chin-up and Dip that day is one candidate. Two different
  numbers on one date are both listed, marked as a conflict, and neither is ticked.
- **Already recorded.** A date that has a weigh-in is listed as "already recorded" with both
  values, and is not ticked, so a re-run never overwrites one.

The list shows each candidate's date, weight and the lift and note it came from, every
non-conflicting new date ticked. **Save** writes the ticked ones in one request. Running the scan
again after saving finds nothing new to add. The notes themselves are left as they are.

**Download My Data.** The JSON bundle already includes `bodyWeights`
([`user-data-export.repository.ts`](../../apps/api/src/adapters/prisma/user-data-export.repository.ts)),
as whole rows without `userId`. After the migration the rows no longer have `program`, and they are
ordered by date. The re-importable CSVs and the Google Sheet mirror carry no body weight today and
still don't; the past weigh-ins also survive in the lift-record CSV's notes.

**Not nutrition tracking.** [`docs/PRD.md`](../PRD.md) already has the job "Bodyweight entered at
session start" (J4). This keeps the same data and shows its history. No body-fat, calorie or other
body measure is added, so the nutrition-tracking non-goal stands.

## Acceptance Criteria

- [ ] A Prisma migration drops `body_weight.program` and adds a unique key on user and date:
  `apps/api/prisma/migrations/` has the migration and `schema.prisma`'s `BodyWeight` model has
  `@@unique([userId, date])` and no `program` field.
- [ ] The migration keeps one row per user and date: a migration test seeds two rows for one user
  and date under different programs and finds only the later-created one afterwards.
- [ ] Weigh-ins are per lifter: an API DB e2e test records a weigh-in, reads it back from
  `GET /body-weight` with no program in the route, and gets nothing back as a second user.
- [ ] Recording a date that has a weigh-in replaces it: the same e2e test records 180 then 181.2
  for 2026-03-02 and lists one weigh-in, 181.2.
- [ ] Latest means latest date: an e2e test records 2026-03-02 and then 2026-03-01, and
  `GET /body-weight/latest` returns 2026-03-02.
- [ ] A weigh-in can be deleted: an e2e test deletes one with `DELETE /body-weight/:date` and no
  longer finds it in `GET /body-weight`.
- [ ] The program routes are gone: an e2e test gets a 404 from `POST /programs/rpt/body-weight`,
  and `grep -n "/body-weight" packages/api-client/src/index.ts` shows no path under `/programs/`.
- [ ] History has a Body weight tab: a `HistoryTabs` test shows the tab, a chart and a list of
  weigh-ins newest first, adds one, edits its weight, deletes it, and shows weights in kg when
  that is the preferred unit.
- [ ] The calendar draws a Body weight line: a calendar test renders a line with one point per
  weigh-in in view, and none when there are no weigh-ins.
- [ ] A past workout uses its own date's weigh-in: a workout-page test of a Chin-up workout logged
  2025-12-18, with weigh-ins on 2025-12-18 (178.6) and 2026-01-05, shows the 245 total-load set as
  "+66.4"; with only the 2026-01-05 weigh-in, it shows "body weight not logged".
- [ ] The session-start prompt asks only when the workout's date has no weigh-in: a
  `WorkoutLogger` test shows the prompt with none and skips it when one exists for that date.
- [ ] The note parser accepts and rejects the right notes: a `packages/core` unit test accepts
  `178.6`, `187` and `176.6, new pre-workout`, and rejects `a grinder`,
  `Calories below 1500 the past few days.`, `1500`, `30` and an empty note.
- [ ] The scan reads only bodyweight lifts and merges a date: a core test over rows like the
  fixture's returns one candidate for a date whose Chin-up and Dip set 1 both say 178.6, and none
  for a weight-like note on a non-bodyweight lift.
- [ ] The scan finds the fixture's weigh-ins: a test that runs it over
  `packages/core/tests/fixtures/lift_records.csv` returns 42 candidate dates from 2024-05-10 to
  2025-12-18.
- [ ] Conflicts and recorded dates aren't ticked: a component test shows a date with two different
  weights as a conflict and a date with an existing weigh-in as "already recorded", neither
  ticked, and the rest ticked.
- [ ] Nothing is saved until the lifter confirms, and a re-run adds nothing: an API e2e test calls
  the scan, finds the weigh-in table unchanged, saves the candidates, and gets no new candidates
  from a second scan.
- [ ] Download My Data exports weigh-ins by date without `program`: the export test's JSON bundle
  has `bodyWeights` in date order, each without `userId` or `program`.
- [ ] `docs/domain-model.md` says weigh-ins belong to the lifter and are keyed by date, beside the
  program ladder, like focus blocks and the #1560 stretches.

## Out of Scope

- **An import-wizard step** for weigh-ins in a sheet's notes. The owner chose the scan of stored
  records; a later sheet import of old data can be followed by another scan.
- **Editing or clearing the notes** the weigh-ins came from.
- **Other body measures** (body fat, waist, photos) and any smart-scale or health-app sync.
- **Averages, trend lines or goal weights** on the chart.
- **Borrowing a nearby weigh-in** for a workout date that has none.
- **Body weight in the CSV export or the Google Sheet mirror.**
- **Added weight on non-cycle workouts' bodyweight lifts.** Per-lifter weigh-ins make it possible,
  but the non-cycle page doesn't show added weight today; that is its own change.
- **The training-max half of #908**, which stays on that issue.

## Open Questions

- Whether the 68 entries in the owner's live log include notes in a form the fixture doesn't show.
  The first implementation PR runs the parser over the owner's export (Download My Data) and
  reports how many notes it accepts and rejects, before the scan ships.

## References

- [Diet and Training Phases proposal](2026-12-03-diet-and-training-phases.md) and its
  [naming taxonomy](assets/2026-12-03-diet-and-training-phases-naming.md): the per-lifter, dated
  model this follows and the calendar rows the weight line sits under.
- [`docs/PRD.md`](../PRD.md) → Jobs to Be Done (J4) and Non-Goals.
- [#908](https://github.com/merickvaughn/lifting-logbook/issues/908): the "latest" ordering this
  settles for body weight.
- [`docs/glossary.md`](../glossary.md): the training vocabulary; this adds no new term.
- [Download My Data proposal](2026-08-26-download-my-data-export.md)
  ([#947](https://github.com/merickvaughn/lifting-logbook/issues/947)).
- [Prisma schema reference: `@@unique`](https://www.prisma.io/docs/orm/reference/prisma-schema-reference#unique-1)
  and [`DateTime` with `@db.Date`](https://www.prisma.io/docs/orm/reference/prisma-schema-reference#datetime).
