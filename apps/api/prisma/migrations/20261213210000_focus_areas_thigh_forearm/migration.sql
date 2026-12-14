-- Focus areas for the thigh and forearm (#2273, proposal docs/proposals/2026-12-13-physique-explorer.md).
--
-- FOCUS_AREAS (packages/types/src/focus.ts) gains Quads, Hamstrings and Forearms, so the area and
-- next-area CHECKs from 20261025000000_add_focus_work gain them too. The lists must match
-- FOCUS_AREAS; focus-areas-migration.db.e2e.spec.ts checks that they do.
--
-- Catalog-only: dropping and adding a CHECK scans focus_block (one row per block a lifter set up)
-- under an ACCESS EXCLUSIVE lock. lock_timeout bounds the wait for a request's transaction. The file
-- runs as one transaction.
--
-- Deploy ordering (ADR-027): the old API revision never writes a new area, so it runs unchanged
-- against the migrated schema.
--
-- Rollback: down.sql in this directory. It refuses while any block uses a new area as its area or
-- next area, since the narrower CHECKs would otherwise fail on those rows or need them changed.

SET LOCAL lock_timeout = '40s';

ALTER TABLE "focus_block" DROP CONSTRAINT "focus_block_area_check";
ALTER TABLE "focus_block"
  ADD CONSTRAINT "focus_block_area_check"
    CHECK ("area" IN ('Shoulders', 'Biceps', 'Triceps', 'Back', 'Chest', 'Calves', 'Glutes', 'Core', 'Quads', 'Hamstrings', 'Forearms'));

ALTER TABLE "focus_block" DROP CONSTRAINT "focus_block_next_area_check";
ALTER TABLE "focus_block"
  ADD CONSTRAINT "focus_block_next_area_check"
    CHECK ("nextArea" IS NULL OR "nextArea" IN ('Shoulders', 'Biceps', 'Triceps', 'Back', 'Chest', 'Calves', 'Glutes', 'Core', 'Quads', 'Hamstrings', 'Forearms'));
