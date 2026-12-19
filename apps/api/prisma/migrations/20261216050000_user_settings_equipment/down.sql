-- Reverses migration.sql (#2287). Prisma never runs this file; docs/deploy.md says when and how
-- to. Run it as the migrator, in one transaction, then mark the migration rolled back.
--
-- It drops every lifter's saved equipment, after which each counts as having everything again.
-- Settings > Equipment needs the API revision that reads this column, so roll the API back first.

SET LOCAL lock_timeout = '40s';

ALTER TABLE "user_settings" DROP CONSTRAINT "user_settings_equipment_check";
ALTER TABLE "user_settings" DROP COLUMN "equipment";
