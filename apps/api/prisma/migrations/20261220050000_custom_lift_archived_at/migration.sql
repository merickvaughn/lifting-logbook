-- Deleting a custom lift archives it (#1137), so a lift's name outlives the delete and its sets,
-- which store its id, keep a name (#1293).
--
-- custom_lift gains "archivedAt", null for every existing row: they are all live. Adding a nullable
-- column with no default is catalog-only, so no row is rewritten. The (userId, name) unique index
-- still covers archived rows: an archived lift keeps its name, and creating a lift of that name
-- restores it. Row-level security needs no change: it keys on "userId".
--
-- The change takes a brief ACCESS EXCLUSIVE lock, whose wait is bounded by lock_timeout. The file
-- runs as one transaction.
--
-- Deploy ordering (ADR-027): the old API revision never reads or writes the column, so it runs
-- against the migrated schema without errors. It doesn't filter on it either: while it serves, a
-- lift the new revision archived shows as live through it, in every list and picker, and it can edit
-- one. A delete through it still removes the row.
--
-- Rollback: delete the archived lifts first, while the new revision serves, so the old one never
-- offers them; then deploy the old revision; then down.sql in this directory, which deletes any
-- archived since and drops the column. docs/deploy.md has the steps.

SET LOCAL lock_timeout = '40s';

ALTER TABLE "custom_lift" ADD COLUMN "archivedAt" TIMESTAMP(3);
