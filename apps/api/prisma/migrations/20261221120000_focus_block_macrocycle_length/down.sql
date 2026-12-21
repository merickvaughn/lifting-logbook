-- Reverses migration.sql (#2672). Prisma never runs this file; docs/deploy.md says when and how
-- to. Run it as the migrator, in one transaction with deleting the migration's row from
-- "_prisma_migrations".
--
-- It refuses while any focus block has period 'macrocycle', rather than deleting or changing it:
-- the narrower CHECK validates every existing row (row-level security doesn't apply to that check),
-- so such a block fails it with a "focus_block_period_check" violation and the transaction rolls
-- back. docs/deploy.md gives the query that counts those blocks. Delete or edit them deliberately
-- first if going back is worth that.

SET LOCAL lock_timeout = '40s';

ALTER TABLE "focus_block" DROP CONSTRAINT "focus_block_macrocycle_dates_check";

ALTER TABLE "focus_block" DROP CONSTRAINT "focus_block_period_check";
ALTER TABLE "focus_block"
  ADD CONSTRAINT "focus_block_period_check" CHECK ("period" IN ('monthly', 'quarterly'));

ALTER TABLE "focus_block" DROP COLUMN "end";
ALTER TABLE "focus_block" DROP COLUMN "macrocycleStart";
