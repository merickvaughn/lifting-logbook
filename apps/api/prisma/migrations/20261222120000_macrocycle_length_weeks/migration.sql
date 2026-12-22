-- A macrocycle can run a length the lifter chose for it (#2675): "lengthWeeks", in weeks. Null runs
-- the program's own length, so every existing macrocycle keeps the length it has today.
--
-- The column is nullable with no default, which is catalog-only, so no row is rewritten. The CHECK
-- scans "macrocycle" (one row per macrocycle a lifter has) under an ACCESS EXCLUSIVE lock, bounded by
-- lock_timeout; every existing row is null and passes. The bounds match MACROCYCLE_LENGTH_MAX_WEEKS
-- (packages/core/src/presets/programLengths.ts). Row-level security needs no change: it keys on
-- "userId". The file runs as one transaction.
--
-- Deploy ordering (ADR-027): the old API revision never reads or writes the column, and rows it
-- inserts leave it null, so it runs against the migrated schema. While both serve, the old revision
-- reads a macrocycle the new one started with a chosen length at its program's length.
--
-- Rollback: down.sql in this directory.

SET LOCAL lock_timeout = '40s';

ALTER TABLE "macrocycle" ADD COLUMN "lengthWeeks" INTEGER;

ALTER TABLE "macrocycle"
  ADD CONSTRAINT "macrocycle_length_weeks_check" CHECK ("lengthWeeks" IS NULL OR "lengthWeeks" BETWEEN 1 AND 52);
