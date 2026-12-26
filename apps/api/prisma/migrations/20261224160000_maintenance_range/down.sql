-- Reverses migration.sql (#2874). Prisma never runs this file; docs/deploy.md says when and how
-- to. Run it as the migrator, in one transaction, then mark the migration rolled back.
--
-- It drops every lifter's maintenance range. Weigh-ins are untouched; Physique settings needs the
-- API revision that reads these columns, so roll the API back first.

SET LOCAL lock_timeout = '40s';

ALTER TABLE "user_settings" DROP CONSTRAINT "user_settings_maintenanceRange_order_check";
ALTER TABLE "user_settings" DROP CONSTRAINT "user_settings_maintenanceRangeUnit_check";
ALTER TABLE "user_settings" DROP CONSTRAINT "user_settings_maintenanceRange_set_check";

ALTER TABLE "user_settings" DROP COLUMN "maintenanceRangeUnit";
ALTER TABLE "user_settings" DROP COLUMN "maintenanceRangeTop";
ALTER TABLE "user_settings" DROP COLUMN "maintenanceRangeBottom";
