-- What a deload week does to a focus block's work (#2234): 'none', 'reduce' or 'skip'. The list
-- must match FOCUS_DELOADS (packages/types/src/focus.ts).
--
-- Every existing block gets 'none', which plans exactly as before, so no lifter's plan changes
-- until they pick another choice. Adding a NOT NULL column with a constant default is
-- catalog-only on PostgreSQL 11 and later; the CHECK scans focus_block (one row per block a
-- lifter set up) under an ACCESS EXCLUSIVE lock, bounded by lock_timeout. The file runs as one
-- transaction.
--
-- Deploy ordering (ADR-027): the old API revision never reads or writes the column, and inserts
-- through it take the default, so it runs unchanged against the migrated schema.
--
-- Rollback: down.sql in this directory drops the column, losing each block's choice.

SET LOCAL lock_timeout = '40s';

ALTER TABLE "focus_block" ADD COLUMN "deload" TEXT NOT NULL DEFAULT 'none';
ALTER TABLE "focus_block"
  ADD CONSTRAINT "focus_block_deload_check" CHECK ("deload" IN ('none', 'reduce', 'skip'));
