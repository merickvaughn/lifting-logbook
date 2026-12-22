-- Reverses migration.sql (#2675). Prisma never runs this file; docs/deploy.md says when and how
-- to. Run it as the migrator, in one transaction with deleting the migration's row from
-- "_prisma_migrations".
--
-- Dropping the column forgets every length a lifter chose: those macrocycles go back to their
-- program's length, which renumbers nothing logged but can move their last workout day.
-- docs/deploy.md gives the query that counts them.

SET LOCAL lock_timeout = '40s';

ALTER TABLE "macrocycle" DROP CONSTRAINT "macrocycle_length_weeks_check";
ALTER TABLE "macrocycle" DROP COLUMN "lengthWeeks";
