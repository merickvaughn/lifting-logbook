-- Each scheduled workout keeps the day it fell due (#2840): "firstDueDate", so re-dating a
-- macrocycle or changing its length after a workout was missed can't move the miss out of the
-- workout log completion rate (apps/api/metrics/workout-log-completion-rate.sql). The app writes
-- it on every save: a rewritten row keeps its due day once that day has passed, and otherwise it
-- follows the row's new "scheduledDate".
--
-- Nullable with no default and no backfill, so the statement is catalog-only and no row is
-- rewritten. A null means the row was saved before the column, and its due day is its
-- "scheduledDate"; the query reads COALESCE("firstDueDate", "scheduledDate"). A snapshot taken
-- before the column restores with it null. Row-level security needs no change: it keys on
-- "userId". The file runs as one transaction.
--
-- Deploy ordering (ADR-027): the old API revision never reads the column, and rows it writes
-- leave it null, which reads as their "scheduledDate", as before this change.
--
-- Lock wait: 40s, past an import's 30-second transaction (ADR-042), as the "lift_record"
-- migrations use. While this waits, requests that read the schedule queue behind it; the statement
-- takes milliseconds once the lock is held. A wait that runs out fails the migration, which then
-- changes nothing.
--
-- Rollback: down.sql in this directory.

SET LOCAL lock_timeout = '40s';

ALTER TABLE "macrocycle_scheduled_workout" ADD COLUMN "firstDueDate" DATE;
