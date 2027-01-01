-- Reverses migration.sql (#3436). Prisma never runs this file; docs/deploy.md says when and how
-- to. Run it as the migrator, in one transaction with deleting the migration's row from
-- "_prisma_migrations".
--
-- Only the reasons chosen from the list and the lifters' compliance goals are lost: each skip
-- keeps its note, and the goal reads as 90 for everyone.

SET LOCAL lock_timeout = '40s';

ALTER TABLE "user_settings" DROP CONSTRAINT "user_settings_complianceGoal_check";
ALTER TABLE "user_settings" DROP COLUMN "complianceGoal";

ALTER TABLE "workout_skip_override" DROP CONSTRAINT "workout_skip_override_reasonCode_check";
ALTER TABLE "workout_skip_override" DROP COLUMN "reasonCode";
