-- Reverses migration.sql (#1137, #1293). Prisma never runs this file; docs/deploy.md says when and
-- how to. Run it as the migrator, in one transaction with deleting the migration's row from
-- "_prisma_migrations".
--
-- Without the column an archived lift would read as live and come back in every list, so the
-- archived lifts are deleted, as a delete did before #1137. Their sets keep the lift's id, and show
-- it in place of a name again: that is the cost of going back.

SET LOCAL lock_timeout = '40s';

ALTER TABLE "custom_lift" NO FORCE ROW LEVEL SECURITY;
DELETE FROM "custom_lift" WHERE "archivedAt" IS NOT NULL;
ALTER TABLE "custom_lift" FORCE ROW LEVEL SECURITY;

ALTER TABLE "custom_lift" DROP COLUMN "archivedAt";
