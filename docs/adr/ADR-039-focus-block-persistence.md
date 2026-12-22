# ADR-039: Focus Block Persistence — Server-Stored, Date-Derived, JSON Pools

**Status:** Accepted
**Date:** 2026-10-25
**Issue:** [#1056](https://github.com/merickvaughn/lifting-logbook/issues/1056) (top-level [#1053](https://github.com/merickvaughn/lifting-logbook/issues/1053))
**Related:** [Focus work proposal](../proposals/2026-10-24-focus-work-accessory-blocks.md), [`docs/domain-model.md` §3](../domain-model.md#focus-blocks-sit-beside-the-ladder-not-on-it), [ADR-035](ADR-035-client-side-rest-timer-state.md) (why the timer is client-side), [ADR-037](ADR-037-schedule-dates-program-days.md) (derive, don't store)

---

## Context

A **focus block** is extra accessory work for one muscle area over a calendar month or quarter,
or one period from a custom start date. It runs on dates, separate from the program, and is
layered onto every workout. The core domain (`packages/core/src/focus`, #1055) is pure: it
takes blocks, the workout's planned lifts and the user's calendar day, and returns the day's
focus work. This ADR settles how the blocks, the user's per-workout choices and the daily focus
guide are stored and served.

Five questions needed an answer:

1. **Where** blocks live: the server or the browser.
2. **Whether status is stored.** A block is queued, active or ended.
3. **How the pool and timer are stored.** A pool is up to 20 lifts, each with about a dozen
   prescription fields.
4. **When auto-roll successors are created.** A block set to auto-roll into a next area owes a
   successor once it has started.
5. **Which day it is.** Status and the day's plan depend on the user's calendar day.

## Decision

1. **Server-persisted, mirroring custom lifts.** Two tables, `focus_block` and `focus_day_state`,
   each with a `userId` column and forced row-level security with one isolation policy. The
   daily focus guide is two nullable columns on `user_settings` (`focusBudgetSets`,
   `focusBudgetMinutes`), falling back to `DEFAULT_FOCUS_BUDGET` (9 sets, 20 minutes, the
   prototype's values). A block is durable configuration that follows the user across devices,
   unlike the transient timer state ADR-035 keeps in `localStorage`.

2. **Status is derived from dates on every read and never stored.** `blockStatus(block, today)`
   computes it from `start`, `period` and `align`. A stored status would be a second copy of
   what the dates already say, and would go stale at midnight without a job to update it — the
   redundancy Codd §2 warns about [1], and the reasoning ADR-037 applied to scheduled workouts.
   There is no `cancelledAt` column either: cancelling a queued block deletes it (below), so
   no stored flag competes with the dates.

3. **Pool and timer are JSON columns** (`jsonb`), validated by class-validator DTOs on write
   (`apps/api/src/focus/focus-block.dto.ts`) and re-parsed on read
   (`apps/api/src/adapters/prisma/focus-json.ts`), which drops entries that no longer read as
   pool entries. The day state (`FocusDayState`: per-block mode overrides, picks and trims,
   placement, order, dismissal) is one JSON column on `focus_day_state`, keyed by
   `(userId, program, macrocycleNum, workoutNum)` like the workout override side-tables. The
   enum columns (`area`, `nextArea`, `period`, `align`, `selection`, `overlap`, `progression`,
   `onEnd`) are plain text with CHECK constraints, as `body_weight.unit` is.

4. **Auto-roll successors materialize on read.** `GET /focus/blocks` and a workout's
   `GET .../focus` run core's `expandRollovers` and store any successor now due with
   `createMany({ skipDuplicates: true })` [3], against a unique constraint on
   `(userId, series, start)`. Concurrent reads therefore store a successor once, and a block
   that ended while nobody opened the app still gets its successor on the next read. A
   successor's pool is `defaultFocusPool(area)`: the first catalog accessory lifts with a
   primary muscle in the area (ranked since Amendment 11). **Declining** a successor is deleting it: `DELETE
   /focus/blocks/:id` also sets to `onEnd: 'prompt'` every predecessor the deleted block was
   keeping from rolling, so the next read does not create a successor in its place. "Keeping
   from rolling" is decided by `expandRollovers` itself (owed without the block, not with it),
   so a user-queued block that starts mid-period is handled the same as an auto-created one.
   **Priority** orders only blocks that have not ended: a reorder lists exactly those, and a
   new block goes below them. Ended blocks keep their last priority, which nothing reads, so
   their unbounded accumulation never limits a reorder.

5. **The client sends `today`.** Every endpoint whose answer depends on the day takes a
   required `?today=YYYY-MM-DD` query parameter: the server cannot know the user's time zone,
   and the core date math runs on UTC midnights. A workout's rotation counter is its
   `workoutNum − 1`, which keeps counting across weeks, so a pool larger than a week's workouts
   still cycles through every lift.

## Alternatives Considered

| # | Alternative | Why not |
|---|---|---|
| 1 | Keep blocks in `localStorage`, as the prototype does | Blocks are configuration the user expects on every device, and the ended-block summary reads server-side lift records. ADR-035's reasons for client-side timer state (transient, per-device) do not apply. |
| 2 | A `status` column updated by a scheduled job | A second source of truth that is wrong between midnight and the job's run, plus a job to operate. Derivation is a string comparison. |
| 3 | A `focus_pool_entry` child table instead of a JSON pool | The pool is always read and written whole, with its block, and never queried by field. A child table adds a relation, a cascade and per-entry writes for no query it serves; JSON validated at the boundary keeps the block one row [2]. |
| 4 | Create successors with a scheduled job | The same staleness as alternative 2, and a job to run; the read path already has the blocks in hand, and the unique constraint makes creation on read idempotent. |
| 5 | A `cancelledAt` soft-delete column for Cancel | It would make "cancelled" a stored status beside the date-derived one. Deleting the block and flipping its predecessor to Prompt says the same thing with no new state. |
| 6 | Take the user's time zone and compute `today` on the server | No time zone is stored for the user today, and the client already knows its own calendar day. |

## Consequences

- **Positive:** status can never drift from the dates; the pool and timer round-trip as one row;
  successors appear without any background process; the tables inherit the repo's RLS model
  unchanged (the generic "every `userId` table forces RLS" guard in `rls.db.e2e.spec.ts` covers
  them, and targeted cases prove isolation under the restricted role).
- **Negative:** reads that materialize successors write, so `GET /focus/blocks` is not purely
  read-only; JSON columns get no database-level shape checking beyond `jsonb` validity, so the
  DTOs and read-side guards are the only shape enforcement. Every block endpoint that returns a
  status needs `today` from the client.
- **Neutral:** the ended-block summary needs a user's records for a few lifts across programs,
  so `lift_record` gains an index on `(userId, lift, date)` and `ILiftRecordRepository` gains
  `getRecordsForLifts`.

## Amendment 1 — `today` from `apps/web` Server Components (#1072)

Decision 5 assumed the caller knows the user's day. In `apps/web`, most callers are Server
Components, and their clock is UTC: for a user west of UTC that is tomorrow every evening.
The browser now records its IANA time zone in a `tz` cookie (`components/TimeZoneCookie.tsx`),
and `getUserToday()` (`lib/userToday.ts`) reads it to give the user's ISO day, falling back to
UTC when the cookie is missing or holds a zone `Intl` doesn't recognise [5][6]. The API contract
doesn't change: it still takes `?today=` and still stores no time zone, so alternative 6 stays
rejected. Client Components keep computing the day from the browser clock (`localToday`).

## Amendment 2 — progression types and the successor pool (#1213)

The `progression` column now holds the shared lift vocabulary
([proposal](../proposals/2026-11-10-lift-progression-types.md), "Focus blocks"): `double`,
`manual` (was `fixed`), `percent_wave` (was `tm`) and `rpe`. Migration
`20261111120000_focus_progression_types` renames the stored values and swaps the CHECK. It is
the first migration to update `focus_block` rows, and the table has `FORCE ROW LEVEL SECURITY`
[4], which binds the table owner. For a role that doesn't bypass RLS, an UPDATE with no
`app.current_user_id` matches nothing. `docs/deploy.md` says the migrator bypasses it, but the
migration doesn't depend on that: it turns FORCE off around its one UPDATE, so the owner sees
every row either way, and back on after it [7]. PostgreSQL runs a multi-statement
query string as one transaction [8], and Prisma Migrate sends a migration file that way, as the
"cannot run inside a transaction block" error from `CREATE INDEX CONCURRENTLY` in a migration
shows. So a failure leaves FORCE on. While the migration was rolling out, a read mapped an old value
to its new name; once production had run it,
[#1220](https://github.com/merickvaughn/lifting-logbook/issues/1220) removed that mapping, and the
repository now throws on any stored value outside the vocabulary. The DB e2e suite
runs the file as one query, as a table owner that is neither superuser nor `BYPASSRLS`, so it fails
if the FORCE handling is removed.

**Deploy window and rollback.** Migrations run before the new API revision serves (ADR-027), so
for a short window the old API reads rows the migration renamed. The old `prescribe` has no case
for `manual` or `percent_wave` and throws, so the focus plan for such a block returns 500 until the
new revision takes traffic. The web treats that like any failed focus plan (`loadFocusPlan`): the
workout shows its planned lifts and the details page says the focus plan didn't load. The same
fallback covers the next window, the new API with the old web, whose shape check doesn't know the
new values. Block reads are unaffected, because the old repository casts the stored value without
checking it, and only writes are validated. Rolling back the API alone after the migration has run hits the same
500, so a rollback reverses the data first:

```sql
ALTER TABLE "focus_block" DROP CONSTRAINT "focus_block_progression_check";
ALTER TABLE "focus_block" NO FORCE ROW LEVEL SECURITY;
UPDATE "focus_block" SET "progression" = CASE "progression" WHEN 'manual' THEN 'fixed' WHEN 'percent_wave' THEN 'tm' END
WHERE "progression" IN ('manual', 'percent_wave');
ALTER TABLE "focus_block" FORCE ROW LEVEL SECURITY;
ALTER TABLE "focus_block" ADD CONSTRAINT "focus_block_progression_check"
  CHECK ("progression" IN ('double', 'fixed', 'tm', 'rpe'));
```

Decision 4 changes for `percent_wave`. A block is one wave, so its training maxes carry into
the successor: a successor lift that the block also had keeps the block's entry, with its max
raised by the user's `defaultWeightIncrement`. Other successor lifts still come from
`defaultFocusPool(area)`, and the other progression types are unchanged. The successor is stored
on the first read after its block starts, so a max edited later in the block would otherwise never
reach it: while the successor is still queued, an edit to a block's training max moves the
successor's max for the same lift by the same amount, which keeps any edit already made to the
successor. Amendment 4 covers the block's other settings.

A `double` entry progresses in the prescription instead: once every rep in its `lastReps` reached
`repsHigh`, it plans its weight plus the increment. Nothing extra is stored for that, so whatever
writes `lastReps` must also write the weight those reps were done at
([#1221](https://github.com/merickvaughn/lifting-logbook/issues/1221)).

The two use different increments on purpose. A `double` bump is planned inside a workout, so it
uses the increment that workout's weights round to: the program day's increment, or the user's
default when the day has none, the same increment a `percent_wave` weight in that workout rounds to.
A successor is created when focus blocks are read, outside any workout and any program, so it
uses the user's default.

## Amendment 3 — recording a `double` entry's last session (#1221)

Amendment 2 left `lastReps` with no writer. A workout's focus plan read now writes it
(`recordFocusSessions` in `focus.util.ts`, over core's `recordLastSessions`), the same way the
blocks read creates a successor. For each `double` block active on `today`, each pool lift's last
session is its sets on the latest day inside the block's range and before `today`. The entry takes
that day's reps in set order as `lastReps`, the lightest of those sets' weights as `weight`, and
the day as a new `lastDate`. The block is stored only when an entry changed.

- **Before `today`, not including it.** The details page, the logger and the timer all re-read the
  plan during a session. If today's sets counted, logging the last set at the top of the range
  would raise the weight of the sets still to do. Two workouts on one day see the same last
  session. Amendment 9 covers a workout dated before `today`.
- **Once per session.** A session later than the entry's `lastDate` is recorded once. A weight the
  user edits in setup afterwards stands until the next session, rather than being reset from the
  same records on the next read. A correction to that session's sets after it was recorded isn't
  picked up. The setup page sends an entry back whole, so a block update that changes an entry's
  weight but returns its `lastReps` unchanged drops them (`withoutStaleLastReps`): they were done
  at the old weight, and would otherwise bump the new one.
- **The lightest set's weight.** `prescribe` adds the increment to `weight` once every rep in
  `lastReps` reached `repsHigh`, so `weight` has to be a load every one of those sets was done at
  or above.
- **Inside the block's range.** A new block starts from its configured weight, not from the same
  lift's sets in an earlier block.

The recorded values are capped at the bounds the block DTOs accept (`FOCUS_LIMITS`), which are
tighter than a lift record's, so the setup page can still send the pool back. `GET /focus/blocks`
doesn't record sessions: the setup page shows an entry's weight as of the last plan read.

**Rejected: write on each lift-record write.** A lift record doesn't say which block it was logged
for, and a pool lift can also be a planned lift or sit in two blocks. Writing per set would also
move the session's own plan mid-session, which a "before `today`" read avoids without a second
field for the session in progress.

## Amendment 4 — a queued successor follows its block's settings (#1222)

A successor is stored on the first read after its block starts, with a copy of the block's
settings at that moment. A lifter who sets a block up and then adjusts it in its first days (the
setup page creates a block on `double`; the lifter switches it to `percent_wave`) found the
successor still holding the old settings. Now, while the successor is queued, an edit to the
block's `selection`, `overlap`, `progression` or one of its `timer` values is copied to the
successor, field by field, when the successor still holds what the block held before the edit.
A field the lifter has already changed on the successor keeps the successor's value. Nothing new
is stored to tell the two apart: a successor field that differs from its block's was edited. A
successor edited back to its block's value follows again, which is the same thing the lifter
would see if the successor had never been edited.

The successor is the queued block in the series that starts the day after the block, as before
the edit, ends. That includes a block the lifter queued in the series by hand, because decision 4
already treats it as the roll's successor. Like the training-max carry in Amendment 2, this runs
on `PATCH /focus/blocks/:id` (`carryEditsToSuccessor` in `apps/api/src/focus/focus.util.ts`, now
`saveBlockEdit` and `successorPatch`, Amendment 6), and
the two land in one update to the successor.

What does not follow, and why:

- **`area`, `nextArea`, `onEnd` and the pool's lifts.** The successor's area is the block's
  `nextArea`, its own `nextArea` is null and it prompts when it ends, so none of these is a copy of
  the block's value. Its pool is a new area's lifts. The lifter edits these on the successor.
  Changing the block's `onEnd` doesn't remove a stored successor either: declining one is still
  deleting it.
- **`priority`.** A reorder lists every block that has not ended, the successor included, so the
  successor's position is always set directly. `PATCH` doesn't take a priority.
- **`start`, `period` and `align`.** They decide where the successor starts, so following them
  means moving the successor, which the unique `(userId, series, start)` constraint can refuse.
  Amendment 6 ([#1226](https://github.com/merickvaughn/lifting-logbook/issues/1226)) since moves
  the successor and lets `period` and `align` follow.
- **The pool when `progression` follows into `percent_wave`.** The successor keeps its pool, so a
  lift both pools share keeps the successor's max rather than the block's max plus the increment
  a successor created under `percent_wave` would get. Later max edits on the block carry as
  Amendment 2 says. Shared lifts are rare, because a successor's pool is another area's lifts.

**Alternatives considered.** Storing a successor only once its block has ended would leave
nothing to copy into, but the lifter could then no longer see, edit or decline the successor
during the block, which is what materializing it on read was for. Overwriting the successor with
every block edit would discard edits made to the successor. A per-field "edited" flag on the
successor would separate the two exactly, but it is stored state that the compare above already
gives for every case except a successor edited back to its block's value.

## Amendment 5 — pool writes read the block under a row lock (#1230)

Two server paths write a block's whole pool computed from the pool they read: the training-max
carry into a queued successor (`carryEditsToSuccessor`, Amendments 2 and 4; now `saveBlockEdit`,
Amendment 6) and the session
recording on a workout's focus plan read (`recordFocusSessions`, Amendment 3). Each read the block
earlier in the request, so a `PATCH /focus/blocks/:id` that saved between that read and the write
was overwritten without an error: an edited entry went back to its old weight or max.

Each of these writes now reads the block again with `IFocusRepository.lockBlocks`, a `SELECT …
FOR UPDATE` [9] on the block's row, and computes the new pool from that read. `PATCH` takes the
same lock before it reads the block it compares the edit against. A request that finds the row
locked waits for the other request's transaction to end, then reads what it saved: under the READ
COMMITTED isolation the request transactions run at, each statement sees the rows committed before
it began, so the read after the lock sees the other request's write. The lock lasts until the
request's transaction ends (`RlsInterceptor`), so nothing has to release it. One `lockBlocks` call
locks its blocks in id order, so two plan reads that lock overlapping sets queue rather than
deadlock. `PATCH` takes a second lock after its own block: the block's queued successor. That
order can't form a cycle, because the second lock is always on a block that starts later in the
same series, and a plan read locks only active blocks, never a queued one.

- **Locked only when there is something to write.** A plan read locks the `double` blocks that
  have a session to record, not every active block, so plan reads that record nothing never wait
  on each other or on a setup edit.
- **A lift the setup edit added** isn't in the records the plan read loaded, so its session is
  recorded on the next plan read.
- **What it doesn't cover.** The setup page sends a block's whole pool, as it loaded it, and a row
  lock can't see a client's stale copy. A `PATCH` that saves after a plan read recorded a session
  writes back the entry's older `lastReps` and `lastDate`. That one heals: the session is newer
  than the entry's `lastDate` again, so the next plan read records it again. A carried training
  max doesn't heal. A successor saved from a page that loaded it before the carry writes the
  pre-carry max back, and nothing recomputes the carry. Two tabs editing one block are the same
  case: the later save wins. Preventing these needs the client to say which version it edited
  (the version check below), which
  [#1287](https://github.com/merickvaughn/lifting-logbook/issues/1287) adds in Amendment 7.

**Alternatives considered.** A version column checked on update (optimistic locking [10]) would
refuse a write based on a stale read with a 409, which also covers the setup page's own stale
pool, but every client that writes a block would have to send the version and retry on a 409,
and a plan read that refused its own write would have to retry inside the request. A per-entry
update (`jsonb_set` on one array element) would keep concurrent changes to different entries,
but a pool entry has no stable key in the JSON (entries are matched by lift name, and a setup
edit can rename or reorder them), and the training-max carry moves several entries at once. A row
lock keeps one read-modify-write per block at a time with no new column and no client change.

## Amendment 6 — a date edit moves the queued successor (#1226)

A block's `start`, `period` and `align` decide where its range ends, and its queued successor
starts the day after. Before this amendment, an edit to any of them on the API left the successor
where it was: a longer block overlapped it and a shorter one left a gap. The setup page covered
for that with a second save that moved the successor, so other clients, and a page whose second
save failed, left the series out of step. Now the API moves it, in the same
`PATCH /focus/blocks/:id` (`saveBlockEdit` in `apps/api/src/focus/focus.util.ts`, which replaces
the `carryEditsToSuccessor` that Amendments 4 and 5 name and computes the carry in
`successorPatch`):

- **Where it moves.** The successor (as Amendment 4 finds it, from the block's range before the
  edit) moves to `nextStart` of the block as edited, if that differs from its start. Lengthening
  October to a quarter moves November's successor to January 1; shortening it back moves the
  successor back.
- **A follow-on the lifter queued later** also moves when there is no successor on the day after
  the block, and the lengthened range now reaches it: the first queued block in the series that
  starts after the block's old range and inside its new one. This is the case the setup page's
  second save used to cover, such as a follow-on moved to start November 15. It only moves; it
  takes none of the block's settings, because it doesn't start where a successor would.
- **`period` and `align` follow** under Amendment 4's rule: when the successor still holds the
  block's value from before the edit. A successor the lifter gave its own align keeps it and still
  moves. `start` itself never copies: the successor's start is always the day after the block.
- **Order of the two writes.** The unique `(userId, series, start)` constraint is checked per
  statement, so a successor moving later is updated first, in case the block's new start is the
  successor's old one. One moving earlier is updated after the block, whose old range it moves into.
- **A move onto a taken start, or into another queued block, fails whole.** The `PATCH` is refused
  with the focus-block conflict `409` before either write when the successor's new start, or the
  block's own new start, is already another block's start in the series. It is also refused when
  the block's new range, or the moved successor's, would overlap a queued block in the series that
  the old range didn't overlap. An example is a block the lifter queued further out, which
  lengthening the block would run into. The check reads the blocks as listed, so a start taken
  after that read is refused by the unique constraint, and the request's transaction rolls back the
  other write. The lifter moves or deletes the other block first.
- **A successor deleted after it was read** (declined in another tab, on a repository with no
  transaction to hold the lock) is skipped in either write order, and the block's edit is saved.
- **The setup page** no longer moves the follow-on itself (`shiftedFollowOn` is gone from
  `apps/web/lib/focusSetup.ts`). It saves the block, and the re-read after the save shows where the
  API put the successor.
- **An edge it leaves alone.** A successor whose own align is `calendar` while its block is custom
  (the lifter changed one of them) moves to the day after the block, which can be mid-month; its
  calendar range then snaps to the whole month and overlaps the block's last days. Setting the
  successor's align to custom, or the block's to calendar, removes the overlap. Choosing an align
  for the lifter would override a value they set.

**Alternatives considered.** Keeping the move on the setup page leaves every other client to
repeat it and keeps the two saves separate, so a failed second save leaves an overlap. Moving the
successor and shifting every later queued block in the series along with it would avoid the
`409`, but it would move blocks the lifter placed by hand without their asking. Skipping the move
when the new start is taken would save the block and leave the overlap the move exists to remove,
with nothing to tell the lifter.

## Amendment 7 — a save from a stale read is refused by version (#1287)

Amendment 5's lock keeps server writes from overwriting each other, but the setup page sends a
block's whole pool as it loaded it. A successor it loaded before a training max was carried in
got the pre-carry max back on its next save, and nothing carried it again. Each block now has a
version, and `PATCH /focus/blocks/:id` can refuse a write based on an older read [10]:

- **The version.** A `version` column (migration `20261114120000_focus_block_version`) starts at
  1 and goes up by one on every `updateBlock`. That covers the lifter's own edits and everything
  the API writes to a block: a setting or max carried into a successor, a successor moved by a
  date edit, a session recorded on a plan read, a predecessor set to prompt when its successor is
  deleted. Every block the API returns carries it (`StoredFocusBlock`).
- **The check.** `PATCH` takes an optional `version`. When sent, it is compared with the block
  read under Amendment 5's row lock, so no write can land between the check and the update. Like
  that lock, this holds only inside the request's RLS transaction; on the bare
  `SYSTEM_DATABASE_URL` client, which no deployment sets (#534), the check and the update are
  separate statements. A mismatch is a `409` with the code `focus-block-stale` (`FOCUS_BLOCK_STALE_CODE`), and nothing
  is written. Without a version the update isn't checked. That keeps every existing client
  working, and the web only sends a version the API returned, so a new web on the old API
  during a deploy sends none.
- **A reorder leaves it alone.** Priority is written only by a reorder, and `PATCH` never writes
  it, so a stale save can't undo a reorder. Raising the version there would refuse the page's
  next edit after its own reorder.
- **The setup page** sends the version of the block it showed when the lifter made the edit, or
  its own earlier checked save's answer when that is later. Versions only go up, so it keeps the
  higher one. A save queued behind the page's own save therefore isn't refused, but one made
  before another client's write is. Every card edit is checked, not only pool edits: the page
  builds them from what it showed (a period change on an active block also sends a start
  anchored to the shown dates). The successor retarget or removal that follows a next-area or
  prompt edit runs only once the block's own save succeeds, and the retarget sends no version:
  it replaces the successor's area and pool whatever they hold. Its answer isn't kept, since its
  version covers writes the page never showed. On the `409` the page re-reads, as it does after
  any failed save, and says the block changed after the page loaded it, so the lifter's change
  didn't save. The lifter makes it again on the block as stored.
- **What it covers.** All three cases Amendment 5 left: the carried max, a recorded session that
  a stale save would have overwritten until the next plan read, and two tabs editing one block,
  where the second save now gets the `409` instead of winning silently.
- **What it costs.** A refused edit has to be made again. The setup page reads the blocks and
  this week's plans at the same time, and a plan read can record a session, so the first edit to
  a `double` block right after a workout can be refused once. That refusal is correct: the
  block's weight did change.

**Alternatives considered.** Sending only the entries and fields the page changed, merged by the
server into the current pool by lift name, would need no redo. But it needs a new partial-pool
request shape, removing or reordering entries need operations of their own, entries have no
stable key (Amendment 5), and the same field changed in two places still goes to the later save
without a word. An `updatedAt` timestamp as the token gives two writes in the same millisecond
the same value; a counter can't. A required version would refuse every client that doesn't send
one, including the web during a deploy. Retrying a refused save on the page by reapplying it to
the fresh read would put the whole stale pool back, which is the overwrite this prevents.

## Amendment 8 — what a deload week does to focus work (#2234)

Nothing read a program week's `weekType`, so a deload week (Boring But Big's week 4) planned
focus work in full while the main lifts dropped. A Delphi consensus of coaches accepts removing
or reducing accessory work in a deload [11], Wendler cuts Boring But Big's 5×10 to 3×10 in his
deload week [12], and a full week off cost strength in Coleman et al. [13]. No source supports
full volume, but the owner wants it offered.

- **The choice is stored per block.** A `deload` column (migration
  `20261214130000_focus_block_deload`), `none`, `reduce` or `skip` under a CHECK, default `none`.
  `none` plans exactly as before, so no existing block and no client that omits the field changes
  behaviour. There is no account default: blocks train different areas, and one more setting
  would decide nothing a block's own choice doesn't.
- **A deload week is derived.** A workout is in one when one of its program rows has
  `weekType: 'deload'`; nothing new is stored for it.
- **Reduce halves the sets, rounded up, never below 1** (`deloadSets`: 5 → 3, 4 → 2, 3 → 2,
  2 → 1). Reps and weight stay, so a `double` lift's progression reads the session as usual: a
  halved deload session is recorded as the lift's last session and can earn the next weight
  increase, though fewer sets make the top of the rep range easier to reach. (Amendment 10 changed
  this: a session Reduce cut is no longer recorded.) Reduce applies after the
  overlap response, so an overlap Reduce and a deload Reduce both cut, and
  before the day's trims, so the guide totals count the halved sets.
- **Skip plans no lifts**, offers none to pick in `pick` mode, and lists each one it would have planned as skipped with reason
  `deload`, so the workout page can say why.
- **The suggestion** (`suggestDeload`, `packages/view-models`) reads only what the block already
  stores: each pool lift's last recorded session. A set below the bottom of the rep range is
  missed reps, a sign of fatigue, so it suggests Skip; otherwise Reduce. It never suggests No
  change. It is advice on the setup card, never applied on its own.
- **Successors.** An auto-roll successor copies the block's choice like its other settings, and
  while it is queued an edit to the block's choice follows into it (Amendment 4).

**Alternatives considered.** One set fewer, as the overlap Reduce does, cuts only a third of a
three-set lift and leaves a one-set lift alone. Lowering the weight would move a `double` lift's
recorded weight and so its progression. Defaulting to Reduce would change every existing block's
plan without the lifter choosing it. Suggesting from the block summary's PRs or volume would need
a read of the lift records on every card render; the last session is already on the pool entry.

## Amendment 9 — a workout's own sets never move its own plan (#2439)

Amendment 3 kept a session in progress from moving its own plan by counting only sets dated before
`today`. That misses a workout dated in the past: one the lifter back-dates, or starts one day and
finishes the next. Its first set at the top of the range raised the weight of the sets still to
do. The read also stored that one set as the whole session, and Amendment 3's "once per session"
then ignored the rest, so the next workout went up even when the later sets fell short.

- **The planned workout's own sets are left out.** `recordFocusSessions` takes the workout being
  planned (program, macrocycle and workout number) and neither records its sets nor progresses
  from them, whatever their date. The next workout's plan records them.
- **A session recorded part way through is recorded again** when its day has gained sets. Another
  workout's plan can be read while this one is being logged: the focus setup page reads the whole
  week's plans. A corrected or deleted set still isn't picked up, and a weight edited in setup
  still stands, because that edit drops `lastReps`.
- **A session another workout's plan already recorded** is taken out of the workout's own plan
  (`withoutOwnSession`), in the response only. The weight stays at the lightest of the sets logged
  so far. The reps the lifter sees come from the top of the range again, so a workout that opened
  on a raised weight suggests the top, not the bottom, for its last sets. Keeping the bottom would
  need the previous session stored beside the new one, for a case that needs both a past date and
  another workout's plan read between two sets.

**Alternatives considered.** Counting only sets dated before the workout's own date needs the date
before any set is logged, which the plan read doesn't have: the lifter picks it on the page.
Freezing the plan in the browser when the page opens would leave the timer, a reload and a second
device raising it, and would leave the stored half session wrong. Recording a session only once
every planned set is logged would never record a workout the lifter ended early.

## Amendment 10 — a session Reduce cut doesn't count for progression (#2363)

Amendment 8 let a halved deload session stand as a `double` lift's last session. Two sets at the
top of the range are easier than four, so a deload week could raise a weight that no full session
had earned. The owner chose to ignore only the sessions the deload choice cut.

- **A session Reduce cut isn't recorded.** `recordLastSessions` leaves out a lift's sets logged in a
  deload week when the block's choice is `reduce` and `deloadSets` gives fewer sets than the lift
  has. The lift's `weight`, `lastReps` and `lastDate` stay at the last full session, so the week
  after the deload plans from that one, and so does the setup card's suggestion.
- **Every other deload-week session counts as before:** under `none`, which plans the full sets; for
  a one-set lift, which `reduce` leaves alone; and under `skip`, where any sets were the lifter's
  own choice.
- **The deload week and the choice are read as they are now,** not as they were when the sets were
  logged, because neither is stored on a lift record. A lifter who changes a block from Reduce to
  another choice after the deload, before logging a later session, has the halved session counted.
  A session recorded before this amendment stays recorded until the next one replaces it.
- **Cost.** A focus plan read with a `reduce` block also reads the program of each record in the
  block's range, usually one program. A read with no `reduce` block is unchanged.

**Alternatives considered.** Ignoring every deload-week session, whatever the choice, is a simpler
rule, but a lifter who kept full volume under No change would lose a session they had earned.
Counting every one, as Amendment 8 did, keeps the unearned increase. Storing on each record whether
its session was cut would fix the past exactly, but it adds a column to every lift record for a
case that lasts until the next session.

## Amendment 11 — default lifts are ranked by how specifically they train the area (#2336)

`defaultFocusPool(area)` took the first three catalog accessories with *any* primary muscle in the
area. A lift that mostly trains another area could take the place of one that trains only this one:
Hamstrings started with High-pull Snatch and left out Leg Curl, and Back included Upright Row.

It now orders the candidates by:

1. fewest primary muscles outside the area;
2. the area's muscle listed first among the primaries;
3. catalog order.

No two areas share a default lift. The owner chose this rule on 2026-12-15. A stored block keeps its
pool; the rule applies to new blocks, to a change of area, and to auto-roll successors not yet
stored. A `percent_wave` successor keeps a lift's training max only when the new pool also holds that
lift (Amendment 2), so a block rolling into its own area can lose the max of a lift the new pool
leaves out.

**Alternatives considered.** Putting every lift that lists the area first ahead of the rest, without
counting the other muscles, gives Glutes High-pull Snatch, which also trains hamstrings and traps. A
curated list for each area gives the most control, but has to be kept up by hand as the catalog
grows.

## Amendment 12 — a focus block can target a strength quality (#2477)

A focus block targets one thing: a muscle area, or one of the eight strength qualities
([proposal](../proposals/2026-12-13-strength-quality-focus.md)). `area` and `nextArea` keep their
names and hold either, as a `FocusTarget`; migration `20261216060000_focus_strength_qualities` adds
the qualities to both CHECKs.

**The default pool.** Lifts tagged with the quality, those it is the main quality of first, then
catalog order, one per movement pattern while there are enough. Compounds and timed lifts count,
unlike in an area's pool (Amendment 11), since they are most of what trains a quality. Starting reps
follow the quality: 3–5 for Maximal strength and Power, 5–8 for Eccentric strength, 15–20 for
Strength endurance, one for a hold or a carry, and 10–12 otherwise. A `manual` lift, a
push-up and an inverted row start with no weight. Each lift sits out a workout that already plans it, through the pool's own `rule` include,
so the lifter sees the rule and can change it.

**Whose set it is.** A lift record doesn't say which block it was for, and a quality's lifts are often
ones the program plans. So in a quality's block, a set of a lift the program planned in that workout
is the program's: `recordLastSessions` and `summarizeBlock` leave it out. Otherwise a program day's
260 lb Deadlift became the block's next weight, and counted toward its totals. The workout page
already lists such a lift once, as the program's, so no focus set is lost. The lift's include setting
isn't asked, since changing it later would change whose past sets they were. The planned lifts are
the program day's as it is now, with the lift changes made to that workout, read once per macrocycle.
An area block still counts every set of its lifts.

One case stays wrong: a program lift logged and then removed or swapped in that workout is no longer
planned, so its sets count for the block. Nothing on the record tells it from a lift swapped out
first and then done as focus work, which is the likelier order.

**Rotation.** Every lift in a default quality pool can sit a workout out, so Rotate now steps through
the whole pool and takes the next lift when the one whose turn it is sits out. Stepping through only
the day's eligible lifts gave Deadlift 7 of 12 workouts and Overhead Press 1 on a program that plans
both. When the week's workouts and the pool line up (three lifts, three days), a lift's turn would
always fall on the same day, and never come if that day plans it, so the order moves on by one each
time they do. This holds for area blocks too, where it changes only a pool with a `rule` lift.

**Selection and progression.** A quality's block rotates one lift per workout, and progresses by hand
when a default lift is `manual`, else by double progression. These belong to the target, so moving a
block to or from a quality (an edit, a queued follow-on, an auto-roll successor) replaces both, and
an edit to them isn't carried into a successor across that line (Amendment 4). Between two areas
nothing changes.

**Overlap.** A quality isn't a muscle. A planned lift overlaps the block's lifts that share a primary
muscle with it, and the overlap choice changes only those lifts.

**Alternatives considered.**

| # | Alternative | Why not |
|---|---|---|
| 1 | A second column for the quality | Two nullable columns need a rule that exactly one is set, and every reader needs both |
| 2 | The first three tagged lifts in catalog order, as the proposal said | Maximal strength starts with two squats, and Isometric strength with a carry |
| 3 | A list picked by hand for each quality | The equipment filter ([#2289](https://github.com/merickvaughn/lifting-logbook/issues/2289)) needs a ranked list to draw from |
| 4 | A quality's muscles as the union of its pool's, with area overlap unchanged | One squat on the plan would cut sets from a Power block's presses |
| 5 | Leaving planned lifts out with a new rule in the planner | The pool's `rule` include already does it, in view of the lifter |

## Amendment 13 — a training phase suggests a focus block (#2478)

A Strength or Peaking phase suggests a Maximal strength block, and a Power phase a Power block.
Hypertrophy and Maintenance suggest none. `phaseFocusBlock` (`packages/view-models/src/phaseFocus.ts`)
decides whether there is a block to offer and which one; two screens show it, and neither creates
anything until the lifter confirms:

- **Settings → Phases**, as a mapped phase is saved, however far off it starts.
- **The Focus page**, while the phase covers today or starts within the lifter's look-ahead:
  14 days unless they set another, 0 to 60, in Settings → Phases (`user_settings.phaseSuggestionDays`,
  null for the default).

**The block.** It has `custom` alignment and starts with the phase. It runs a quarter when the phase
has ten weeks or more to run, or no end date, and a month otherwise. When the phase began so long ago
that such a block would already be over, it starts today, sized by the weeks left. There is nothing
to offer once any block for the quality runs on a day of the phase, or on a day the offered block
would run: a Strength phase followed by Peaking would otherwise get two Maximal strength blocks at
once.

**The dismissal** is `phase_stretch.focusSuggestionDismissed`, added by migration
`20261216070000_phase_focus_suggestion_dismissed` and set through `PATCH /phases/:id`. It belongs to
that phase, so changing the phase clears it, and the request names the phase it is for (`ifPhase`):
when the phase was changed meanwhile, the API answers 409 `phase-stretch-changed` and the page shows
what the phase suggests now. Only the Focus page stores it. "Not now" in Settings
stores nothing, so a lifter who passes the offer by there still meets it once on the Focus page.

**A block left behind.** A block and the phase that suggested it aren't linked, so changing, moving or
deleting the phase, or adding one that ends it early, leaves the block planned. Settings then names
each block that no longer runs on any day of a phase for its quality, and links to the first
(`leftoverFocusBlocks`). None is removed, because only the lifter removes a block.

**The extra reads.** The Focus page also reads the phases, and Settings reads the focus blocks when a
phase that works on a quality is added, changed or deleted, or may be ended by one added. Settings
waits three seconds for them at most. Without an answer the phase is still saved, and nothing is said
about blocks.

**Alternatives considered.**

| # | Alternative | Why not |
|---|---|---|
| 1 | Keep the dismissal in the browser, as the renewal prompt's "Let it end" is | The suggestion would come back on the lifter's other devices |
| 2 | A table of dismissed suggestions | There is one yes or no per phase, so a table adds a join and a delete rule for nothing |
| 3 | A checkbox in the phase form that creates the block with the phase | The lifter confirms each block, and a ticked box is easy to miss |
| 4 | Compute the suggestion in the API | It depends on the lifter's calendar day, which only the browser knows. The cost is one more read on each screen |
| 5 | Remove or convert the block when its phase changes | It may hold edits or logged sessions, and nothing records which phase it came from |

## Amendment 14 — a rule lift can do another lift instead of skipping (#2539)

A pool entry gains an optional `ruleInstead`: on the days its `ruleLift` is planned, a `rule` lift
does that other pool lift rather than being skipped. The pool is JSON, so there is no migration; an
entry saved without the field reads as Skip. The write is refused with a 400 when `ruleInstead`
names a lift outside the same pool or the entry itself. At plan time the substitute is chosen after
the block's selection mode, so the rotation turn is unchanged; it falls back to Skip when it is off,
kept out by its own rule, or already on the day's list, and it uses its own prescription. The plan
item carries `insteadOf`, the lift it replaced.

## Amendment 15 — a pool lift can run a catalog program's progression style (#2540)

**Decision.** A pool entry gains an optional `style`, `reverse_pyramid` or `ten_by_ten`
(`FOCUS_STYLES`). A lift with a style runs that program's sets and max rule, whatever its block's
`progression`; a lift without one follows the block, as before. The pool is JSON, so there is no
migration, and the block's `progression` column and its database check are unchanged. The API
refuses an unknown style with a 400; the JSON reader reads one as absent.

- **The numbers are copied into core once** (`FOCUS_STYLE_SPECS`), not read from the program rows,
  so a later change to the RPT or German Volume Training program doesn't move a focus block. A core
  test pins each style to its row.
  - Reverse pyramid: 3 x 6, each set 10% lighter, the top set first and all-out; `amrap_gated`.
  - 10x10: 10 x 10 at 2/3 of the max; `linear`.
- **The anchor is the entry's `trainingMax`.** `prescribe` plans the top weight as the style's
  share of it, rounded to the program increment, plus the increment when the last session met the
  style's rule (the top set reached its reps, or every set did). Each set is its percent of that.
  Like `double`, the bump is derived when the plan is read.
- **The last session is recorded as for `double`** (Amendment 3), in a block of any progression:
  `recordLastSessions` writes the session's `lastReps`, `lastDate`, and as `trainingMax` the max it
  was done at (the heaviest set's weight over the share, unrounded but for float noise, per the
  training-max precision standard's rule 1). It skips every set logged in a deload week, so a
  deload week leaves the max, and an edit to the max or the style drops the stale `lastReps`. A
  block's auto-roll successor carries a style lift's max unchanged, and an edit to it in a
  percent-wave block isn't carried into the successor's.
- **Sets the session can't judge by don't count.** The program's own sets of the lift are left out
  in any block, not only a strength quality's: they were done at the program's weight. A 10x10
  session with fewer than 10 sets, cut by an overlap or the time budget, isn't recorded, since it
  can't show whether every set reached 10.
- **A style lift's sessions follow it across a series.** Its sessions are read from its own
  `lastDate` when that is before the block's start, so a successor, which copied the entry when
  the block was rolled over, still sees what its predecessor logged after that.
- **The style decides the sets.** `withStyleShape` sets the entry's `sets`, `repsLow` and
  `repsHigh` to the style's when the API saves a pool and when the JSON reader reads one, so the
  day's selection, time budget and deload cut plan the sets the style does, whoever saved it.
  Leaving a style in the setup page puts back the sets and rep range the block's new lifts start
  with. The deload suggestion leaves style lifts out: their sets fall short by design.
- **The plan response** gains a `style` prescription with each set's reps and weight and the
  all-out set. An older web build treats it as an unknown shape and falls back, as it does for
  any newer progression.

**Alternatives rejected.** New block-level progression types, which would force every lift in the
block onto the style and need a migration of the database check; reading the program's rows live,
which the owner declined (#2540 decision 2); a stored week or top-set counter, which the owner also
declined (decision 3). The 5/3/1 wave, which needs a week counter, is #2570.

## Amendment 16 — a pool lift can run the 5/3/1 wave (#2570)

**Decision.** `FOCUS_STYLES` gains `wave_531`, Wendler's 5/3/1 wave, as a third style. It is a
pool-entry style like the two in Amendment 15, so a block can mix it with plain lifts, and there
is no migration.

- **Its four weeks are copied from the catalog's 5/3/1 program** (`bbbRows`, the main lift's row),
  and a core test pins each week to its row:
  - each week is three ascending sets, each 10 points of the max under the next;
  - week 1 is 5s up to 85% of the max, week 2 is 3s up to 90%, and week 3 is 5, 3 and 1 up to 95%;
  - in weeks 1 to 3 the last set is all-out;
  - week 4 is the deload, 5s at 40, 50 and 60%, with no set all-out.

  The style's spec (`FOCUS_STYLE_SPECS`) holds the weeks; week 1's row sets the stored sets and rep
  range.
- **The week comes from the calendar** (the owner's decision 1): whole weeks since the entry's
  `waveStart`, modulo 4, for the plan's `today`. A missed week still moves the wave on.
  - The API sets `waveStart` when a lift is put on the wave (`withWaveStarts`): today, or the
    block's start if the block hasn't started. Later saves keep it, and a value a client sends is
    replaced.
  - A block created in a series keeps the `waveStart` of each lift on the wave in the series
    block it follows, so queuing the next block from the calendar doesn't restart the wave.
  - A rollover successor copies the entry with its `waveStart`. Amendment 18 says when a
    successor has the block's lifts, and how a lift put on the wave after the successor was
    stored reaches it.
  - An entry with no `waveStart` plans week 1.
- **The max rises once per wave** (the owner's decision 2), as the app's 5/3/1 program's
  `percent_wave` rule does. On the plan read, `recordLastSessions` raises `trainingMax` by the
  increment once for each wave with a session in its 5/3/1 week (week 3) after the entry's
  `lastDate`, and doesn't count again a wave already counted at `lastDate`.
  - The max is not worked out from the session's weights, unlike the other styles.
  - The sessions that count are the same as for the other styles: no program deload-week sets,
    and none of the program's own sets of the lift. A copy in a successor with no session yet
    counts from its `waveStart` (`sessionsFrom`), so the raises the earlier block earned aren't
    lost.
  - **The raise is for the next wave.** The rest of the wave plans from the max before it: the
    later days of week 3, the deload week, and a workout still being logged after another
    workout's plan recorded it (Amendment 9). `prescribe` takes the raise back while the entry's
    `lastDate` is in the 5/3/1 week of the wave being planned. It takes back the user's default
    increment as it is at the plan read, so changing that setting during a raising wave moves the
    rest of that wave by the difference, and nothing after it (Amendment 19 takes back the amount
    recorded instead).
  - The increment is the user's default weight increment, as for a `percent_wave` successor
    (Amendment 19 replaces it with an amount set per lift). It
    isn't the program's increment, because a session is recorded by whichever workout's plan is
    read first, and the raise mustn't depend on which one that is. It comes from the settings the
    plan read already loads.
  - A session counts in the week of its record's date. The plan showed the week of the read's
    `today`, so a workout logged on a later day than its date could show a different week from
    the one its sets count in; Amendment 17 plans it for the workout's date
    ([#2581](https://github.com/merickvaughn/lifting-logbook/issues/2581)).
- **The plan response's** style prescription gains `waveWeek`. The workout names the week ("Week 3
  of 4: 5/3/1, last set all-out") and says when the max rises. In a program deload week the 5/3/1
  week's hint says its sets don't count.
- **What the lifter sees of a wave
  ([#2582](https://github.com/merickvaughn/lifting-logbook/issues/2582)).**
  - The style prescription also gains `waveMax`, the max the wave's weeks plan from (less a raise
    that waits for the next wave), and `waveRaise`, the user's default increment (Amendment 19: the
    lift's raise). The workout's
    hint uses them to name the raise and the max it gives. An older API sends neither, and the hint
    then says only when the max rises.
  - The Focus page lists the wave's four weeks with their sets, worked out by core's `styleSets` at
    each week from the max the lift's wave plans from today (core's `waveMax`). Once week 3 is
    logged, it says the raise is in and names the max it rose to.
  - The week list's weights round to the program's first row's increment. The API rounds each
    day's focus weights to that day's first row's, so when the program's rows use more than one
    increment the list says a day's weights can differ a little.
  - A "What the styles do" disclosure explains every style before one is chosen, the block's own
    progression too, and links the glossary's training max, deload and all-out set.
  - Each of a wave's sets is its own percentage of the max, rounded once, as the program plans its
    main lift ([`docs/standards/training-max-precision.md`](../standards/training-max-precision.md)).
    Before, each set was rounded from its week's rounded top set, so at a max of 65 week 3's 75%
    set planned 45 while week 1's planned 50.

**Alternatives rejected.**
- Counting the week from logged sessions, which would run a wave in about 10 days for a lift picked
  2 or 3 times a week.
- Counting from the block's start, which repeats week 1 at each new block of 4 to 5 weeks.
- Raising the max only when the 5/3/1 week's top set made its reps.
- Raising it on every top set, as the reverse pyramid does.
- A block-level wave.

## Amendment 17 — a wave lift plans the week of the workout's date (#2581)

**Decision.** A 5/3/1 wave lift's week, and the max it plans from, are worked out for the
workout's own date, not the plan read's `today`. The workout's date is the day its sets are logged
at: the day they were logged once any are, else the day it falls on (the web's `sessionDateOf`).
Its sets count in the week of that date (Amendment 16), so the week shown and the week counted
are now the same week.

- The workout pages (details, logging, timer) send that date as the plan read's optional `date`
  query parameter, beside `today`. Without it the API plans for `today`, as before, which is
  what the Focus setup page's preview of the coming workouts still asks for.
- Only the wave's week and max (`prescribe`'s day) use `date`. Which blocks are active, and which
  sessions the read records, still go by `today`: a back-dated workout's plan still comes from the
  blocks running today, and its own sets are left out as before (Amendment 9).
- An invalid `date` is a 400, like an invalid `today`.
- The date is read when the page loads. A date the lifter changes on the logging page before any
  set is logged isn't replanned until the page loads again.

**Alternatives rejected.**
- **Planning for `today` and counting a session by the day it was logged.** A lift record stores
  only the workout's date, not when it was entered, so this would need a new column, and it would
  move a back-dated session's raise to a different wave from the one its date is in.
- **Working the workout's date out in the API.** The date is derived from the logged records, the
  reschedule override, the macrocycle schedule, or the program's start and offset. The workout
  read already does this, and the pages already hold its answer; a second derivation in the focus
  read could drift from it.

## Amendment 18 — a successor in the same target copies the block's pool (#2580)

**Date:** 2026-12-20. **Status:** Accepted (the owner's decision on
[#2580](https://github.com/merickvaughn/lifting-logbook/issues/2580)).

**Context.** A rollover successor took its pool from `poolFor(nextArea)`, the target's default
lifts, even when it rolled into the block's own target. Under `percent_wave` it laid the block's
entries over the lifts the two pools shared (Amendment 2). So on any other progression, the lifts
the lifter added, their styles (Amendment 15) and a 5/3/1 wave (Amendment 16) never reached the
next block. A pool edit made after the successor was stored didn't reach it either, apart from a
`percent_wave` max change.

**Decision.**
- **Same target: copy the pool.** When `nextArea` is the block's own target, `expandRollovers`
  copies the block's pool, with each entry's style, `waveStart` and last session. Under
  `percent_wave` a copied lift without a style still has its max raised by the increment. A new
  target keeps the default pool, since its lifts are another area's.
- **A copied lift counts its sessions from its own last one** (`sessionsFrom`), as a copied style
  lift already did, so sessions logged after the copy are still read.
- **Later pool edits follow the copy** by the rule the settings follow (Amendment 4), for each
  lift:
  - A field the edit changed takes the new value where the successor still holds the old one. A
    field the lifter changed on the successor stays.
  - A lift the edit added is added, unless the successor already has it.
  - A lift the edit removed goes from the successor, unless the lifter edited it there.
  - A carried weight drops the copy's `lastReps`, which were done at the old weight.
  - The recorded `lastReps` and `lastDate` never carry; they are written on each block by its
    own plan reads.
  - Under `percent_wave` a max change still moves the successor's max by the same amount
    (Amendment 2), which keeps the rollover raise.
- **The setup page does the same** when the lifter points the next area back at the block's own:
  the successor it retargets takes the block's pool, selection and progression. So that this
  edit doesn't restart the wave, a pool edit keeps the `waveStart` a lift newly put on the wave
  has in the series block the edited one follows, as a block created in the series does
  (Amendment 16).
- The successor only follows edits while it is queued, as before.

**Alternatives rejected.**
- Keeping the default pools and carrying only the lifts with a style or the wave: other changes
  the lifter made to the pool would still reset at each block.
- Carrying edits only for lifts both pools have, which is what the issue first asked for: a lift on
  the wave that the default pool doesn't have would still never reach the next block.

## Amendment 19 — a wave lift's raise is set per lift (#2595)

**Date:** 2026-12-21. **Status:** Accepted (the owner's decision on
[#2595](https://github.com/merickvaughn/lifting-logbook/issues/2595)).

**Context.** Amendment 16 raised a wave lift's max once per wave by the user's default weight
increment, 1.25 lb unless set. The wave's weights round to the program's increment, typically 5 lb,
so a 1.25 lb raise often moved none of the next wave's weights, and a max of "41.25 lbs" read as
wrong beside weights that move in 5s. Wendler's 5/3/1, and the catalog's 5/3/1 program
(`bbbRows`), raise the max 5 lb for upper-body lifts and 10 lb for lower-body ones (reference 12).

**Decision.**
- **A pool entry stores `waveRaise`**, what its max rises by once per wave. The Focus setup page
  shows it as a **Raise per wave** stepper on a wave lift's row, next to its training max, in steps
  of 2.5 from `FOCUS_LIMITS.MIN_WAVE_RAISE` (2.5) to `MAX_WAVE_RAISE` (50). The DTO accepts a
  number in that range, and the JSON reader drops a stored value outside it. A lift taken off the
  wave keeps its `waveRaise`, so the lifter's choice is back if it returns to the wave.
- **Without one, the raise is Wendler's for the lift** (core's `defaultWaveRaise`): 10 when one of
  the catalog lift's primary muscles is a leg or hip muscle (quads, hamstrings, glutes, adductors,
  calves), else 5. A custom lift, which the catalog can't place, gets 5. Nothing is stored until
  the lifter changes it, so no migration is needed, and an entry saved before this amendment gets
  its lift's default.
- **Everything that used the user's default increment uses the entry's raise** (`waveRaiseOf`):
  the raise `recordLastSessions` adds, the prescription's `waveRaise`, and the Focus page's
  preview.
- **The rest of a raising wave takes back what was added, not the current raise.**
  `recordLastSessions` stores the amount as `lastRaise`, and `waveMax` takes that back, so
  changing the raise mid-wave moves only the next wave. Once week 3 is logged, the prescription's
  `waveRaise` and the preview name that amount (core's `waveRaiseOn`). A max raised before this
  amendment has no `lastRaise` and takes back the lift's raise for the rest of that one wave; the
  next wave plans from the stored max, which is right. That affects at most the two weeks after
  week 3 of a wave in progress at the release, so no migration was written.
- It is still independent of the program's increment, so Amendment 16's reason holds: the raise
  doesn't depend on which workout's plan records the session first.

**Alternatives rejected.**
- Wendler's 5 or 10 with no control: the lift's own amount was chosen so a lifter can follow a
  slower or faster progression, at the cost of one more control on the row.
- The larger of the default increment and the program's rounding increment: the program's
  increment can differ by day (5 on press day, 10 on deadlift day), so the raise would depend on
  which workout recorded the wave first.
- Keeping the default increment and rewording the raise line: a raise that moves no weight stays.

## Amendment 20 — a focus block can last a macrocycle (#2672)

**Date:** 2026-12-21. **Status:** Accepted (the owner's decision on
[#2672](https://github.com/merickvaughn/lifting-logbook/issues/2672), through the session's
question).

**Context.** A block ran a month or a quarter, derived from its start. A lifter setting up the
next macrocycle who wanted a block to last that macrocycle had to pick a quarter and edit it
afterwards, and nothing kept it in step with the macrocycle.

**Decision.**
- `period` gains `'macrocycle'`. Such a block stores `macrocycleStart`, the start date of the
  macrocycle it lasts for, and `end`, the last day it was saved with. A CHECK keeps both set
  exactly when the period is `'macrocycle'`.
- **The end is looked up live.** `MacrocycleEndFocusRepository`, wrapped around each repository
  factory's focus repository, sets `end` on every read to the day of the last workout of the
  lifter's macrocycle starting on `macrocycleStart` (its scheduled day, or the day it was moved to,
  leaving out skipped workouts), or that macrocycle's end date when it ended sooner. Until that
  macrocycle exists, the saved `end` stands: the wizard saves the block before the lifter presses
  Start. If the lookup's reads fail, the saved `end` stands too and a warning is logged, so a
  failed macrocycle read never fails a focus read. Core's `blockRange` reads `end`, so status,
  days left, the label, the calendar band and the successor logic all follow.
- **The macrocycle is named by its start date, not its id,** since the block exists before the
  macrocycle does. Two macrocycles start on one day only when the lifter switched program that
  day; the one still running, else the one that ended last, is the block's.
- **No renewal prompt.** The block ends with the program; the next macrocycle's setup is where
  the lifter chooses what follows. Programs → Focus says so under "When it ends".
- **Nothing is placed after it until it has ended,** because its end can still move. An auto-roll
  successor is created only once the block has ended, and runs a month from the day after, since
  it belongs to no macrocycle. The API refuses a block queued in its series before then, and a
  macrocycle block always starts its own series. A follow-on placed after an end that later moved
  would overlap the block, doubling the focus work, or leave a gap nothing fills.
- A PATCH can switch a macrocycle block to a month or a quarter, which drops its dates, but can't
  make another block a macrocycle one, or move its start past its end. Both are checked under the
  block's row lock.

**Alternatives rejected.**
- A fixed end saved with the block: it would not follow a macrocycle ended early or lengthened.
- An optional end date on any block with no new period: nothing would mark the block as the
  program's, so it would prompt for renewal like a month's block.
- Resolving the end in each reader rather than in the repository: every reader (list, day plan,
  summaries, physique suggestions, roll-overs, the successor logic of a PATCH) would have to
  remember to ask.
- Moving a queued follow-on whenever the looked-up end changes: a read would then have to write,
  carrying the series logic of an edit into every read path, for a case that waiting until the
  block has ended avoids.

## Amendment 21 — any lift can be chosen for a focus block (#2702)

**Date:** 2026-12-21. **Status:** Proposed (the owner decides at sign-off on
[#2702](https://github.com/merickvaughn/lifting-logbook/issues/2702)).

**Context.** The owner asked to choose any lift for a focus block, not just the suggestions. A
workout's "I pick" offered only the pool's lifts, "+ Add lift…" offered no custom lifts, and a rule
lift's substitute (`ruleInstead`) and an overlap swap target (`swapTo`) had to be pool lifts.

**Decision.**
- **A day's `picks` may name any lift.** In `pick` mode core plans a pick that names no offered
  pool lift: an Off or "Only in its place" pool lift with its own entry, and a lift the pool doesn't
  have with `focusPoolEntryFor`'s prescription (a strength quality's starting reps, no made-up
  weight for a hold or a bodyweight lift). A rule lift its rule keeps out today stays out, so the
  workout's list doesn't offer pool lifts the planner chooses by their own setting. The pool is
  unchanged, so the block's rotation and rules on other days are too. The day-state format is
  unchanged: `picks` already held any string.
- **A lift picked from outside the pool isn't tracked.** Sessions are recorded and summed only for
  pool lifts, so it starts at the same prescription each time and doesn't count in the block's
  summary. The workout says so under it. To have it progress, the lifter adds it to the pool.
- **A planned item carries `offTarget`** when its lift doesn't train the block's area (none of its
  primary muscles, with the lifter's overrides, is in the area) or, in a strength-quality block,
  is a catalog lift not tagged with the quality (core's `suitsFocusTarget`). A lift whose muscles or
  qualities aren't known isn't flagged. The workout says so under the lift; it is never refused.
  Programs → Focus loads the lifter's muscle settings and says the same of a pool lift by the same
  function, so the two screens agree.
- **A substitute chosen from outside the pool joins it** as `include: 'swap'` ("Only in its place")
  with `focusPoolEntryFor`'s prescription, in the same save that sets `ruleInstead` or `swapTo`, so
  the DTO's rule that they name a pool lift still holds. When the substitute moves to another lift,
  a stand-in left as it was added and used by no lift is dropped in that save, so trying
  substitutes doesn't fill the pool. A full pool (`MAX_POOL`) offers only its own lifts.
- **The pickers share one list** (view-models' `focusLiftOptions`): the lifts that suit the target
  by `suitsFocusTarget` first, tagged with it, then every other catalog lift, then the lifter's own
  lifts, archived ones left out.

**Alternatives rejected.**
- Adding a lift picked in a workout to the pool: it would join the block's rotation on every later
  day, which a one-day pick shouldn't do.
- Refusing a lift that doesn't train the area: the owner wants any lift.
- Storing a substitute outside the pool: it would have no sets or reps, and the DTO check that
  `ruleInstead` and `swapTo` name a pool lift would have to go.

## Amendment 22 — a focus pool's weights are stored in lbs (#2585)

**Date:** 2026-12-22. **Status:** Accepted.

**Context.** A pool entry's `weight`, `trainingMax` and `waveRaise` are plain numbers with no unit,
and this ADR didn't say which unit they are in. The workout converted them from lbs, while the
Focus page once showed them as entered in the lifter's unit, so a kg lifter's "100 kg" showed as
about 45 kg in the workout ([#2585](https://github.com/merickvaughn/lifting-logbook/issues/2585)).

**Decision.** A focus pool's weights are stored in lbs, as the app stores training maxes and logged
weights. Every screen converts them to the lifter's unit with core's `formatWeight(value, 'lbs',
unit)`: the Focus page's Weight, Training max and Raise per wave steppers, the wave's week list, and
the workout. Core plans from the stored numbers, so its planned weights are in lbs too. A unit change leaves the stored
numbers alone, so the same load shows in the new unit. `FocusPoolRow.units.test.tsx` checks that the
Focus page and the workout show the same kg weight for the same stored value.

**Alternatives rejected.**
- Storing the number in the lifter's unit: every pool would need its unit stored beside it, and a
  unit change would have to convert every pool, or the workout would read a number in the wrong
  unit.

## References

1. E. F. Codd, ["A Relational Model of Data for Large Shared Data Banks"](https://doi.org/10.1145/362384.362685), *Communications of the ACM* 13(6), 1970 — §2, redundancy and derivable data.
2. PostgreSQL 16 documentation, [§8.14 JSON Types](https://www.postgresql.org/docs/16/datatype-json.html) — `jsonb` storage and when to use JSON over relational columns.
3. Prisma documentation, [`createMany` and `skipDuplicates`](https://www.prisma.io/docs/orm/reference/prisma-client-reference#createmany) — insert that skips rows violating a unique constraint (`ON CONFLICT DO NOTHING`).
4. PostgreSQL 16 documentation, [§5.8 Row Security Policies](https://www.postgresql.org/docs/16/ddl-rowsecurity.html) — `ENABLE`/`FORCE ROW LEVEL SECURITY` and policy `USING`/`WITH CHECK`.
5. ECMA-402, [`Intl.DateTimeFormat` — `timeZone` option](https://tc39.es/ecma402/#sec-createdatetimeformat) — IANA zone names, and the `RangeError` for an unknown one.
6. IETF [RFC 6265](https://www.rfc-editor.org/rfc/rfc6265), *HTTP State Management Mechanism* — the `Path` and `Max-Age` cookie attributes the `tz` cookie sets.
7. PostgreSQL 16 documentation, [`ALTER TABLE`](https://www.postgresql.org/docs/16/sql-altertable.html) — `NO FORCE ROW LEVEL SECURITY` / `FORCE ROW LEVEL SECURITY`.
8. PostgreSQL 16 documentation, [§55.2.2.1 Multiple Statements in a Simple Query](https://www.postgresql.org/docs/16/protocol-flow.html#PROTOCOL-FLOW-MULTI-STATEMENT) — a multi-statement query string runs as one implicit transaction.
9. PostgreSQL 16 documentation, [§13.3.2 Row-Level Locks](https://www.postgresql.org/docs/16/explicit-locking.html#LOCKING-ROWS) and [§13.2.1 Read Committed Isolation Level](https://www.postgresql.org/docs/16/transaction-iso.html#XACT-READ-COMMITTED) — `FOR UPDATE` waits for a concurrent writer and locks the row until the transaction ends; each later statement sees rows committed before it began.
10. M. Fowler, ["Optimistic Offline Lock"](https://martinfowler.com/eaaCatalog/optimisticOfflineLock.html), *Patterns of Enterprise Application Architecture* — the version-check alternative.
11. Bell et al., ["Integrating Deloading into Strength and Physique Sports Training Programmes: An International Delphi Consensus Approach"](https://pmc.ncbi.nlm.nih.gov/articles/PMC10511399/), *Sports Medicine – Open*, 2023 — coaches' consensus on reducing or removing accessory work in a deload.
12. J. Wendler, ["Boring But Big"](https://www.jimwendler.com/blogs/jimwendler-com/101077382-boring-but-big) — the 5×10 cut to 3×10 in the deload week.
13. Coleman et al., ["Gaining more from doing less? The effects of a one-week deload period during supervised resistance training on muscular adaptations"](https://pmc.ncbi.nlm.nih.gov/articles/PMC10809978/), *PeerJ*, 2024 — a full week off cost strength gains.
