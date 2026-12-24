-- Reverses migration.sql (#2840). Prisma never runs this file; docs/deploy.md says when and how
-- to. Run it as the migrator, in one transaction with deleting the migration's row from
-- "_prisma_migrations".
--
-- Dropping the column forgets the due day of every workout re-dated since the migration, so the
-- workout log completion rate counts those workouts on their current day again.

SET LOCAL lock_timeout = '40s';

ALTER TABLE "macrocycle_scheduled_workout" DROP COLUMN "firstDueDate";
