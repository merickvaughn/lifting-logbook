-- Whether the lifter turned down the focus block a training phase suggests (#2478, proposal
-- docs/proposals/2026-12-13-strength-quality-focus.md, section 4).
--
-- Additive: every existing stretch reads as not turned down. Adding a NOT NULL column with a
-- constant default is catalog-only on PostgreSQL 11 and later, so no row is rewritten; the brief
-- ACCESS EXCLUSIVE lock's wait is bounded by lock_timeout. Row-level security needs no change: it
-- keys on "userId". The file runs as one transaction.
--
-- Deploy ordering (ADR-027): the old API revision never reads or writes the column, and inserts
-- through it take the default, so it runs unchanged against the migrated schema.
--
-- Rollback: down.sql in this directory drops the column, losing only the dismissals.

SET LOCAL lock_timeout = '40s';

ALTER TABLE "phase_stretch" ADD COLUMN "focusSuggestionDismissed" BOOLEAN NOT NULL DEFAULT false;
