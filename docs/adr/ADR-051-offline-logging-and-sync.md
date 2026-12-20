# ADR-051: Offline Logging and Sync — Client Record IDs, Change Tracking, Idempotency Keys and a Delta Endpoint

**Status:** Accepted
**Date:** 2026-12-05
**Issue:** [#1632](https://github.com/merickvaughn/lifting-logbook/issues/1632) (part of [#1617](https://github.com/merickvaughn/lifting-logbook/issues/1617), finding 9)
**Related:** [ADR-050](ADR-050-mobile-client-architecture.md) (mobile client architecture; its decision 4 deferred offline logging to this ADR), [ADR-008](ADR-008-mobile-strategy.md) (mobile strategy), [ADR-042](ADR-042-macrocycle-table-and-numbering.md) (macrocycle numbering), [ADR-024](ADR-024-prisma-otel-sdk-override.md) (raw SQL is not auto-traced)

---

## Context

The mobile client will log sets in a gym, where the connection drops. [ADR-050](ADR-050-mobile-client-architecture.md)
decision 4 kept the first mobile releases online-only, because the API lacks what a client queue
of writes (an outbox) needs to replay safely. This ADR decides those primitives before any outbox
code is written.

What the API does today, in `apps/api/prisma/schema.prisma` and
`apps/api/src/programs/lift-records.controller.ts`:

- **Two identities per set.** The `lift_record` row's primary key is a server-generated cuid
  (`@default(cuid())`), but the API never exposes it. The wire `id` is the natural key encoded as a
  string, `{program}-{macrocycleNum}-{workoutNum}-{YYYYMMDD}-{lift}-{set}` (`buildLiftRecordId` in
  `packages/core`), and `PATCH`/`DELETE lift-records/:id` parse it back. That id changes when the
  natural key does: macrocycle renumbering rewrites `macrocycleNum` with raw SQL `UPDATE`s
  (`apps/api/src/adapters/prisma/macrocycle.repository.ts`), so an edit queued against the old id
  would miss, or hit another set.
- **No change tracking.** `lift_record` has no `createdAt`, `updatedAt` or `deletedAt`. Deletes are
  hard deletes (`deleteLiftRecordsByNaturalKeys`), from the set's `DELETE`, import undo, macrocycle
  and program deletion, and cascades. A client can't ask what changed, and can't learn that a set
  it holds was deleted.
- **Retries are handled by payload comparison, on one endpoint only.** `POST lift-records` treats a
  natural-key collision whose stored fields equal the request's as a successful retry and anything
  else as `409`. That works for a set, whose natural key identifies it, but not for a write the
  server numbers itself: [#1662](https://github.com/merickvaughn/lifting-logbook/issues/1662) is a
  retried `POST .../lift-overrides` add after a lost response, which stores the lift twice because
  each attempt gets a fresh occurrence number.
- **No delta endpoint, no pagination.** `GET programs/:program/lift-records` returns every set the
  program holds, in one array.
- **Every request runs in one transaction.** The RLS interceptor opens an interactive transaction
  per request and every repository shares it (`apps/api/src/adapters/prisma/rls-context.ts`), with a
  15-second default timeout and 60 seconds for the longest import (`IMPORT_REPLACE_TX_TIMEOUT_MS`).

## Decision

### 1. Record IDs: the client generates a UUID for each set

A client creating a set sends `recordId`, a UUID ([RFC 9562](https://www.rfc-editor.org/rfc/rfc9562))
in lower-case canonical form, in the `POST lift-records` body. The server stores it as the row's
primary key, so the set has that identity from the moment the client creates it, and a queued
`PATCH` or `DELETE` of a set the server hasn't seen yet can name it. Mobile generates it with
`expo-crypto`'s [`randomUUID()`](https://docs.expo.dev/versions/latest/sdk/crypto/) (version 4).
The server accepts any version; it doesn't need version 7's time ordering, since the table's
lookups go through its natural-key and `(userId, lift, date)` indexes, not the primary key's order.

`recordId` is optional. Without it (web, imports) the server generates one, and existing rows keep
their cuids. Every `LiftRecordResponse` gains `recordId`, and `PATCH`/`DELETE lift-records/:id`
accept either a `recordId` or today's natural-key id: the server looks the value up as a row id
when it has a UUID's or a cuid's shape, and otherwise parses it as a natural key, as it does now. The natural-key `id` stays on the wire for web until
web moves to `recordId`. Every row in the delta (decision 4) carries `recordId`, and the mobile
client uses only `recordId`.

A `POST` whose `recordId` already exists in the user's data is a retry: same fields, the server
returns the stored set with `200`; different fields, `409`. RLS hides another user's
rows from the lookup, so a `recordId` already taken by another user reaches the insert, whose
primary-key violation becomes a `409` that says only that the id is taken and names nothing of
the other user's set. That tells a caller a random UUID is in use somewhere, which is acceptable,
since the id carries no data and can't be guessed by chance.

**Rejected: server-generated IDs, with the client holding a temporary local ID and remapping it
when the create's response arrives.** Every queued edit or delete of that set would need rewriting
on remap, and when the create's response is lost there is nothing to remap from: the client can't
tell whether the server holds the set, which is the problem this ADR exists to solve. **Also
rejected: the natural-key id as the client's identity.** The client can compute it, but it changes
when a macrocycle is renumbered, and a set logged without a `date` takes the scheduled date on the
server, which the client may not know offline.

### 2. Change tracking: `createdAt`/`updatedAt` on the row, and a tombstone table for deletions

`lift_record` gains `createdAt` and `updatedAt` (`timestamptz`, both defaulting to `now()`). A
`BEFORE UPDATE` trigger sets `updatedAt = now()` on every update. A deleted set leaves a row in a
new `lift_record_tombstone` table (`recordId`, `userId`, `program`, `deletedAt`), written by an
`AFTER DELETE` trigger on `lift_record`; the tombstone table has the same per-user RLS policy as
`lift_record`. Inserting a set whose `recordId` has a tombstone removes the tombstone (an undo that
restores a set).

The delete trigger copies `OLD."userId"` into the tombstone, and the tombstone insert has to pass
the forced RLS policy like any other insert. So a delete made outside a request's user context,
by a migration, an operator or a test teardown, either sets `app.current_user_id` to the row's
user or turns `FORCE ROW LEVEL SECURITY` off for both tables around the delete, as
[ADR-042](ADR-042-macrocycle-table-and-numbering.md)'s renumbering migration does. Otherwise the
tombstone insert fails and takes the delete down with it.

Triggers, not application code, because writes reach `lift_record` from many paths, and some are
raw SQL: macrocycle renumbering, import undo, program and macrocycle deletion, and cascades. Prisma's
[`@updatedAt`](https://www.prisma.io/docs/orm/reference/prisma-schema-reference#updatedat) is
implemented by Prisma Client, so a raw `UPDATE` or a cascade would skip it, and a set renumbered
by raw SQL would never reach a client's delta. Prisma has no schema syntax for triggers; the
migration's SQL is edited by hand, as Prisma's
[customizing migrations](https://www.prisma.io/docs/orm/prisma-migrate/workflows/customizing-migrations)
workflow describes.

Tombstones are kept for 90 days. A client whose cursor is older than that resynchronizes from
scratch (decision 4).

**Rejected: a `deletedAt` column on `lift_record` (soft delete).** Every read in
`ILiftRecordRepository` (about fifteen, plus the grouped queries, the data export and snapshots)
would have to filter it, and one that forgot would count a deleted set toward a training max. The
natural-key unique index would also block re-logging a set over its own soft-deleted row, unless it
became a partial index, which Prisma's schema doesn't express either. A tombstone table leaves
every existing read unchanged. **Also rejected: a per-row version number** in place of `updatedAt`:
see decision 4.

### 3. Idempotency keys: an `Idempotency-Key` header on writes

Writes accept the `Idempotency-Key` request header from the IETF HTTPAPI working group's
[Idempotency-Key draft](https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/),
following its error codes. The contract:

- **Which requests.** Every `POST`, `PATCH` and `DELETE` the API serves to a lifter honours the
  header when present. The mobile outbox sends one on every write; web may. A missing key means the
  request runs as today. Lift records and lift overrides ([#1662](https://github.com/merickvaughn/lifting-logbook/issues/1662))
  get it first.
- **The key.** A UUID the client generates when it queues the write, at most 255 characters, kept
  with the queued write and resent unchanged on every retry. Keys are scoped to the user: two
  users' identical keys never meet.
- **What is stored.** An `idempotency_key` row (`userId`, `key`, a SHA-256 fingerprint of the
  method, route and body, the response status and body, `createdAt`), with the same per-user RLS
  policy. It is written inside the request's RLS transaction, so it commits with the write or not
  at all: a write that rolled back leaves no key, and its retry runs again.
- **Replays.** The same key with the same fingerprint returns the stored status and body without
  running the handler, with `Idempotent-Replayed: true` (the header
  [Stripe](https://docs.stripe.com/error-low-level#idempotency) uses). The same key with a different
  fingerprint is `422`. A second request with the same key while the first is still running
  can't see the first's uncommitted key row, so its insert of the key waits on the unique index
  until the first finishes. It then replays the first's response if that committed, or runs
  itself if the first rolled back. If the wait outlasts a short lock timeout, it answers `409` and
  the client retries later. Responses with status `500` and above aren't stored, so a retry runs again;
  everything below `500` is.
- **Expiry.** Keys are kept for 7 days, then pruned. The outbox doesn't replay a write queued
  longer ago than that on its own. A lift-record write is replayed only after the client has
  pulled the delta (decision 4) and found the write didn't land; a create is safe anyway, through
  its `recordId` (decision 1). The delta covers lift records only, so any other stale write (a
  lift-override add, say) is shown to the lifter to retry or discard. This policy is published in
  the API's docs, as the draft asks.

**Rejected: payload comparison per endpoint**, which `POST lift-records` does today. It can't tell
a retry from a second deliberate write with the same payload, which is exactly #1662's case (two
adds of the same lift), and every endpoint would need its own rule. **Also rejected: making every
write idempotent by design** (client IDs everywhere, `PUT` instead of `POST`). It fits sets
(decision 1), but writes like an add that the server numbers, or an import, have no natural
client-side identity to put in a URL.

### 4. The delta endpoint: `GET /lift-records/changes?since=`

One user-scoped endpoint returns what changed in the user's sets, across programs:

```
GET /lift-records/changes?since=<cursor>&limit=<n>
→ { records: LiftRecordResponse[], deleted: { recordId, program, deletedAt }[], cursor, hasMore }
```

- Without `since`, it returns everything, paged, so the first sync and a resync use the same call.
- Records and tombstones form one stream ordered by `(timestamp, recordId)`, where a record's
  timestamp is its `updatedAt` and a tombstone's is its `deletedAt`. A page is the next `limit`
  items of that stream after the cursor, split into `records` and `deleted` for the response.
  `limit` defaults to 500, is capped at 1000, and counts both kinds together.
- `cursor` is opaque to the client (a server-encoded `(timestamp, recordId)` pair). While
  `hasMore` is true it is the last item's position in the stream, so pages never repeat or skip
  a record or a tombstone. On the last page
  it is moved back to the server's time minus two minutes, so the next sync re-reads the recent
  window.
- A cursor older than the tombstone retention (decision 2) gets `410 Gone`; the client drops its
  local copy and syncs from scratch.

The look-back exists because `now()` in Postgres is the
[start of the transaction](https://www.postgresql.org/docs/current/functions-datetime.html#FUNCTIONS-DATETIME-CURRENT),
and a write's transaction can run for up to 60 seconds before it commits. A delta read during that
time can pass a timestamp that a slower transaction then commits behind. Two minutes covers the
longest transaction plus clock skew between API instances. The client upserts by `recordId`, so
seeing a row twice is harmless.

**Rejected: a per-row sequence number (`version`) as the cursor.** A sequence value is taken
before commit too, so it has the same gap, and it adds a sequence and a trigger to buy nothing the
timestamp doesn't. **Also rejected: logical replication to a sync service** (for example
[PowerSync](https://docs.powersync.com/configuration/source-db/setup.md), which needs
`wal_level = logical`, a replication role and its own service). It solves this generally, but adds a
hosted service and a replication role that bypasses RLS, for one table of one user's sets.

### 5. `lift-records` pagination: keyset cursor, with a `Link` header

`GET programs/:program/lift-records` takes optional `limit` (capped at 1000) and `cursor`. With
`limit`, it returns one page, ordered by `(date, recordId)`, and the next page's URL in a `Link`
header with `rel="next"` ([RFC 8288](https://www.rfc-editor.org/rfc/rfc8288)); the body stays a
`LiftRecordResponse[]`, so current callers are unaffected. Without `limit` it returns every set, as
today, until web pages its History tab; then the default becomes 500.

**Rejected: offset pagination (`page`, `offset`).** A set logged or deleted between two page reads
shifts every later row, so a page skips or repeats one, and the database still reads every skipped
row. **Also rejected: wrapping the body in an envelope** (`{ items, nextCursor }`). It changes the
response type, so every current caller of the endpoint breaks at once.

### 6. The conflict rule: the server's order wins, and a delete wins over an edit

The outbox replays writes in the order the lifter made them, one at a time. When they conflict
with what the server holds:

- **Edit vs. edit:** the later-arriving `PATCH` wins, field by field, since a `PATCH` carries only
  the fields the lifter changed. Two devices editing different fields of a set both keep their
  change.
- **Edit vs. delete:** the delete wins. A `PATCH` of a set with a tombstone is `410 Gone`; the
  client drops the edit and the set.
- **Two creates in one slot:** two devices logging the same set of the same lift in the same
  workout collide on the natural key with different `recordId`s. The first to arrive keeps the
  slot; the second gets `409` with the stored set, and the client shows both and asks the lifter to
  keep one or log theirs as the next set.
- **Queue collapse:** a create and a later delete of the same set, both still queued, are dropped
  together; several queued edits of one set are merged into one `PATCH`.

**Rejected: last-writer-wins by the client's timestamp.** It would let an edit made offline
yesterday overwrite one made online an hour ago, if the phone's clock says so, and device clocks
are often wrong. **Also rejected: optimistic concurrency** (`If-Match` with a version, `412` on a
stale write). Every offline edit made after any other change to the set would fail and need a merge
screen, for one lifter's data, where the latest edit is nearly always the one meant. **Also
rejected: CRDTs**, which solve concurrent editing by many people that this app doesn't have.

### 7. The client queue: SQLite on the device

Mobile keeps the outbox, and its local copy of the lifter's sets, in
[`expo-sqlite`](https://docs.expo.dev/versions/latest/sdk/sqlite/): an `outbox` table (the
request's method, path, body and `Idempotency-Key`, when it was queued, attempts, state) and a
`lift_record` table the delta upserts into. Logging a set writes the local row and the outbox
entry in one SQLite transaction, so neither exists without the other. The outbox drains in order
when the device is online, stops at the first entry that fails for a reason other than the network
or a `5xx`, and shows that entry to the lifter.

This is a second store beside ADR-050's key-value port, which stays for small settings and drafts.

**Rejected: AsyncStorage through ADR-050's key-value port.** The queue would be one JSON value
rewritten on every change, with no transaction tying a local set to its outbox entry, so a crash
between two writes could lose a set or queue it twice. **Also rejected: a sync framework**
(PowerSync, WatermelonDB). Each brings its own server protocol or replication service (decision 4),
and WatermelonDB its own sync endpoints, to sync one table.

## Consequences

### Positive

- A replayed write after a lost response stores nothing twice, on every endpoint that honours the
  key, including the lift-override add that #1662 double-stored (fixed for lift overrides by
  [#1791](https://github.com/merickvaughn/lifting-logbook/pull/1791); see Amendment 1).
- A set has one stable identity from the moment it is logged, through renumbering, on every
  device.
- Every write path, raw SQL and cascades included, updates `updatedAt` or leaves a tombstone,
  without a code change on that path.
- Existing reads are unchanged: the tombstone table, the optional `recordId`, the optional key and
  the optional pagination add to the API without altering any current response. Web's lift and
  complex pickers send a key since Amendment 1.

### Negative / Risks

- Two triggers, two new tables (`lift_record_tombstone`, `idempotency_key`) and the delta's
  `(userId, updatedAt, id)` index add schema the Prisma schema file doesn't fully show; the migration must say so
  in comments, and the triggers' raw SQL needs manual spans if it is ever called from application
  code ([ADR-024](ADR-024-prisma-otel-sdk-override.md)).
- Every idempotent request writes an extra row in its transaction, and the keys and tombstones
  need pruning jobs (keys are instead pruned on write; see Amendment 2).
- The two-minute look-back resends recent rows on every sync: a few rows normally, more just after
  an import.
- Two devices logging the same slot offline still need the lifter to choose; the API can only
  detect it.
- The wire carries two ids for a set until web moves to `recordId`.

## Implementation

Each API change is its own issue, in this order (the outbox in `apps/mobile` comes after all four):

1. [#1696](https://github.com/merickvaughn/lifting-logbook/issues/1696): schema migration: client-supplied `recordId`, `createdAt`/`updatedAt` with
   the update trigger, and `lift_record_tombstone` with the delete trigger (decisions 1 and 2).
2. [#1697](https://github.com/merickvaughn/lifting-logbook/issues/1697): `Idempotency-Key` support, starting with lift records and lift overrides (decision 3).
3. [#1698](https://github.com/merickvaughn/lifting-logbook/issues/1698): `GET /lift-records/changes?since=` (decision 4).
4. [#1699](https://github.com/merickvaughn/lifting-logbook/issues/1699): `lift-records` pagination (decision 5).

## Amendment 1 (2026-12-07): decision 3 as built for lift overrides (#1662)

[#1791](https://github.com/merickvaughn/lifting-logbook/pull/1791) builds decision 3 for
`POST .../lift-overrides` only. The owner chose that over a count-based stopgap for #1662; lift
records and pruning stay with #1697. Three parts of the contract changed in the building:

- **Only successful responses are stored, not everything below `500`.** The key is written in the
  request's RLS transaction, as decided, and a `4xx` throws and rolls that transaction back, so
  there is nothing left to store it in. Storing refusals would mean a second transaction, which
  could leave a key for a write that didn't happen. A retried `4xx` runs again and, unless the
  lifter's data changed meanwhile, is refused again.
- **A second request waits on a per-key advisory lock, not the unique index.** The key row is
  written after the handler runs, so before the handler there is no row to wait on. Each keyed
  request first takes `pg_advisory_xact_lock(hashtextextended(userId:key, 1662))` with a
  `lock_timeout` of a third of the route's request transaction timeout (5 s of the default 15 s),
  then reads the key
  row. That gives the decided behaviour: wait, then replay if the first committed or run if it
  rolled back, and a `409 idempotency-key-in-use` if the wait runs out. The lock holds a pooled
  connection while it waits, which is why the wait is short.
- **A replay is sent with the route's own success status.** Nest applies the route's `@HttpCode`
  after the interceptor, and every keyed route so far has one success status, which is the status
  stored. A route whose success status varies needs `reply.status(stored.status)` on replay too.

Two details the decision left open: the fingerprint covers the method, route, path parameters,
body and the `X-Macrocycle-Id` header, which the handler acts on; and the Postgres key store refuses
to run outside the request transaction, so the SystemDb factory uses a per-process store. Where the
request sends `X-Macrocycle-Id`, the id stands for the macrocycle and its number is left out of the
fingerprint, because the number changes when an earlier macrocycle is deleted: a retry sent to the
macrocycle's new number replays rather than running again. Web keeps a failing save's key in
`sessionStorage` per whole request for 10 minutes, naming the macrocycle by its id in the same way,
so a retry from a reopened picker or the renumbered page sends it again.

## Amendment 2 (2026-12-07): lift-record writes, and keys are kept 7 days (#1697)

`POST`, `PATCH` and `DELETE` on `programs/:program/lift-records` honour the `Idempotency-Key`
header under Amendment 1's contract. Each has one success status (`201`, `200`, `204`), and a
replayed `DELETE` answers `204` with no body even though the set is already gone. `POST
lift-records` keeps comparing payloads for a client that sends no key. The CSV import
(`POST lift-records/import`) doesn't take a key: it is a multipart upload, which the fingerprint
doesn't cover.

**The expiry policy the draft asks a server to publish: a key is kept for 7 days.** After that it is
never replayed, and the same key with any request runs as new. The decision named a pruning job;
pruning is instead a delete on write. Once a keyed request holds its key's lock, it deletes the
user's keys older than 7 days in its own transaction, then reads its key. A daily job would have
to see every user's rows, which row-level security hides from the migrator, so it would need the
owner-only policies and Cloud Run job that [ADR-044](ADR-044-data-snapshots-and-expiry-job.md)
built for snapshots. The delete on write runs under the user's own policy, and a failed write rolls
it back with everything else. The cost is that a user who stops sending keys keeps their last
week of keys until their next keyed write. `createdAt` is set from the API's clock, the clock the
cutoff uses.

A stored body is replayed as it was saved, so a replay inside the 7 days returns the response
shape the first request got, even if the route's shape has changed since. No version is stored with
the key: lift-record responses only gain optional fields, and the window is short.

## Amendment 3 (2026-12-15): creating a focus block (#2404)

`POST /focus/blocks` honours the `Idempotency-Key` header under Amendment 1's contract. Web sends a
key with every focus block it creates, from one function in `apps/web/lib/client-api.ts`, because
the page can't always tell that a create was sent twice: Chromium sends a request again by itself,
a `POST` included, when a reused connection closes before any response bytes arrive. `?today=` isn't
in the fingerprint, so a retry after midnight still matches its first request.

Web also drops the keys of failed creates when a focus block is deleted. One of them may have stored
the block just deleted, and for the next 10 minutes its key would answer a new create of the same
block with the deleted one, storing nothing.

## References

- [IETF HTTPAPI — The Idempotency-Key HTTP Header Field (draft-ietf-httpapi-idempotency-key-header)](https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/) — the header, UUID keys, `422` for a reused key with a different payload, `409` while the first request runs, and a published expiry policy (decision 3).
- [Stripe — Idempotent requests](https://docs.stripe.com/api/idempotent_requests) — a provider's published contract: keys pruned after at least 24 hours, results saved once execution begins, and parameters compared with the original request's (decision 3).
- [Stripe — Low-level error handling: idempotency](https://docs.stripe.com/error-low-level#idempotency) — the `Idempotent-Replayed: true` response header (decision 3).
- [PostgreSQL — Advisory lock functions](https://www.postgresql.org/docs/current/functions-admin.html#FUNCTIONS-ADVISORY-LOCKS), [`lock_timeout`](https://www.postgresql.org/docs/current/runtime-config-client.html#GUC-LOCK-TIMEOUT) — the per-key transaction lock and its bounded wait (Amendment 1).
- [NestJS — Interceptors](https://docs.nestjs.com/interceptors) — the route interceptor that runs inside the global RLS interceptor's transaction (Amendment 1).
- [RFC 9562 — Universally Unique IDentifiers (UUIDs)](https://www.rfc-editor.org/rfc/rfc9562) — the UUID format clients generate (decisions 1 and 3).
- [RFC 9110 — HTTP Semantics, §9.2.2 Idempotent Methods](https://www.rfc-editor.org/rfc/rfc9110#section-9.2.2) — why `POST` needs a key and `PUT`/`DELETE` are idempotent by definition (decision 3).
- [RFC 8288 — Web Linking](https://www.rfc-editor.org/rfc/rfc8288) — the `Link` header carrying the next page (decision 5).
- [Prisma — Schema reference: `@updatedAt`](https://www.prisma.io/docs/orm/reference/prisma-schema-reference#updatedat) — set by Prisma Client, not the database (decision 2).
- [Prisma — Customizing migrations](https://www.prisma.io/docs/orm/prisma-migrate/workflows/customizing-migrations) — `migrate dev --create-only` and hand-edited migration SQL, how the triggers are added (decision 2).
- [PostgreSQL — Current date/time functions](https://www.postgresql.org/docs/current/functions-datetime.html#FUNCTIONS-DATETIME-CURRENT) — `now()` is the transaction's start time, the reason for the look-back (decision 4).
- [PostgreSQL — CREATE TRIGGER](https://www.postgresql.org/docs/current/sql-createtrigger.html) — row-level `BEFORE UPDATE` and `AFTER DELETE` triggers (decision 2).
- [PowerSync — Source database setup](https://docs.powersync.com/configuration/source-db/setup.md) — logical replication and a replication role, the sync-service option rejected (decisions 4 and 7).
- [Expo — Crypto](https://docs.expo.dev/versions/latest/sdk/crypto/) — `randomUUID()`, a version 4 UUID (decision 1).
- [Expo — SQLite](https://docs.expo.dev/versions/latest/sdk/sqlite/) — the on-device database and its transactions (decision 7).
