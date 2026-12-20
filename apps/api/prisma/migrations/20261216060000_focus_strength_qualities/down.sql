-- Reverses migration.sql (#2477). Prisma never runs this file; docs/deploy.md says when and how
-- to. Run it as the migrator, in one transaction with deleting the migration's row from
-- "_prisma_migrations".
--
-- It refuses while any focus block uses a strength quality as its area or next area, rather than
-- deleting or changing it: adding the narrower CHECKs validates every existing row (row-level
-- security doesn't apply to that check), so such a block fails it with a "focus_block_area_check"
-- or "focus_block_next_area_check" violation and the transaction rolls back. docs/deploy.md gives
-- the query that counts those blocks. A lifter's blocks are not changed by a rollback; delete or
-- edit them deliberately first if going back is worth that.

SET LOCAL lock_timeout = '40s';

ALTER TABLE "focus_block" DROP CONSTRAINT "focus_block_area_check";
ALTER TABLE "focus_block"
  ADD CONSTRAINT "focus_block_area_check"
    CHECK ("area" IN ('Shoulders', 'Biceps', 'Triceps', 'Back', 'Chest', 'Calves', 'Glutes', 'Core', 'Quads', 'Hamstrings', 'Forearms'));

ALTER TABLE "focus_block" DROP CONSTRAINT "focus_block_next_area_check";
ALTER TABLE "focus_block"
  ADD CONSTRAINT "focus_block_next_area_check"
    CHECK ("nextArea" IS NULL OR "nextArea" IN ('Shoulders', 'Biceps', 'Triceps', 'Back', 'Chest', 'Calves', 'Glutes', 'Core', 'Quads', 'Hamstrings', 'Forearms'));
