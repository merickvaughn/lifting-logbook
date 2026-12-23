-- Each set records when it was first saved (#2652): "createdAt", for the PRD's workout log
-- completion rate (apps/api/metrics/workout-log-completion-rate.sql).
--
-- The column is added nullable with no default, then given its default, so every existing row
-- stays null: when those sets were saved is unknown, and the metric leaves them out rather than
-- invent a time. Both statements are catalog-only, so no row is rewritten. Row-level security
-- needs no change: it keys on "userId". The file runs as one transaction.
--
-- Deploy ordering (ADR-027): the old API revision never reads the column, and rows it inserts get
-- the default, so it runs against the migrated schema.
--
-- Lock wait: 40s, past an import's 30-second transaction on this table (ADR-042), as the earlier
-- "lift_record" migrations use. While this waits behind an import, requests that read
-- "lift_record" queue behind it too; the statements themselves take milliseconds once the lock is
-- held. A wait that runs out fails the migration, which then changes nothing.
--
-- Rollback: down.sql in this directory.

SET LOCAL lock_timeout = '40s';

ALTER TABLE "lift_record" ADD COLUMN "createdAt" TIMESTAMP(3);

ALTER TABLE "lift_record" ALTER COLUMN "createdAt" SET DEFAULT CURRENT_TIMESTAMP;
