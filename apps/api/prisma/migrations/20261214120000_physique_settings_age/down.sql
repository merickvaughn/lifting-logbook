-- Reverses migration.sql (#2275). Prisma never runs this file; docs/deploy.md says when and how
-- to. Run it as the migrator, in one transaction, then mark the migration rolled back.
--
-- It drops every lifter's age and Physique settings. Measurements are untouched; the Physique page
-- and the Jackson-Pollock body-fat method need the API revision that reads these columns, so roll
-- the API back first.

SET LOCAL lock_timeout = '40s';

ALTER TABLE "user_settings" DROP CONSTRAINT "user_settings_physiqueSettings_check";
ALTER TABLE "user_settings" DROP CONSTRAINT "user_settings_ageSetOn_check";
ALTER TABLE "user_settings" DROP CONSTRAINT "user_settings_age_check";

ALTER TABLE "user_settings" DROP COLUMN "physiqueSettings";
ALTER TABLE "user_settings" DROP COLUMN "ageSetOn";
ALTER TABLE "user_settings" DROP COLUMN "age";
