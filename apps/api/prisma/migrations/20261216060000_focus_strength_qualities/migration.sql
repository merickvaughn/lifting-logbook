-- Strength qualities as focus block targets (#2477, proposal
-- docs/proposals/2026-12-13-strength-quality-focus.md).
--
-- A focus block can target a strength quality as well as a muscle area, so the area and next-area
-- CHECKs gain the eight STRENGTH_QUALITIES (packages/types/src/strength-qualities.ts). The lists
-- must match FOCUS_TARGETS; focus-qualities-migration.db.e2e.spec.ts checks that they do.
--
-- Additive: no column, row or existing value changes. Dropping and adding a CHECK scans focus_block
-- (one row per block a lifter set up) under an ACCESS EXCLUSIVE lock. lock_timeout bounds the wait
-- for a request's transaction. The file runs as one transaction.
--
-- Deploy ordering (ADR-027): the old API revision never writes a quality, so it runs unchanged
-- against the migrated schema. It can't plan a workout for a block that has one (the area has no
-- muscles it knows), so going back to it means changing those blocks first: docs/deploy.md.
--
-- Rollback: down.sql in this directory. It refuses while any block uses a quality as its area or
-- next area, since the narrower CHECKs would otherwise fail on those rows or need them changed.

SET LOCAL lock_timeout = '40s';

ALTER TABLE "focus_block" DROP CONSTRAINT "focus_block_area_check";
ALTER TABLE "focus_block"
  ADD CONSTRAINT "focus_block_area_check"
    CHECK ("area" IN ('Shoulders', 'Biceps', 'Triceps', 'Back', 'Chest', 'Calves', 'Glutes', 'Core', 'Quads', 'Hamstrings', 'Forearms', 'Maximal strength', 'Power', 'Isometric strength', 'Eccentric strength', 'Strength endurance', 'Grip', 'Unilateral and stability', 'Rotational'));

ALTER TABLE "focus_block" DROP CONSTRAINT "focus_block_next_area_check";
ALTER TABLE "focus_block"
  ADD CONSTRAINT "focus_block_next_area_check"
    CHECK ("nextArea" IS NULL OR "nextArea" IN ('Shoulders', 'Biceps', 'Triceps', 'Back', 'Chest', 'Calves', 'Glutes', 'Core', 'Quads', 'Hamstrings', 'Forearms', 'Maximal strength', 'Power', 'Isometric strength', 'Eccentric strength', 'Strength endurance', 'Grip', 'Unilateral and stability', 'Rotational'));
