-- Reverses migration.sql (#2478). Prisma never runs this file; docs/deploy.md says when and how
-- to. Run it as the migrator, in one transaction with deleting the migration's row from
-- "_prisma_migrations".
--
-- Only the dismissals and the lifters' look-ahead choices are lost: a suggestion turned down before
-- can show again, and the Focus page reads 14 days ahead for everyone.

SET LOCAL lock_timeout = '40s';

ALTER TABLE "user_settings" DROP CONSTRAINT "user_settings_phaseSuggestionDays_check";
ALTER TABLE "user_settings" DROP COLUMN "phaseSuggestionDays";

ALTER TABLE "phase_stretch" DROP COLUMN "focusSuggestionDismissed";
