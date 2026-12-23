-- Reverses migration.sql (#2652). Prisma never runs this file; docs/deploy.md says when and how
-- to. Run it as the migrator, in one transaction with deleting the migration's row from
-- "_prisma_migrations".
--
-- Dropping the column forgets when every set since the migration was saved, so the workout log
-- completion rate can't be measured again until the column is back and new sets are saved.

SET LOCAL lock_timeout = '40s';

ALTER TABLE "lift_record" DROP COLUMN "createdAt";
