-- Reverses migration.sql (#2478). Prisma never runs this file; docs/deploy.md says when and how
-- to. Run it as the migrator, in one transaction with deleting the migration's row from
-- "_prisma_migrations".
--
-- Only the dismissals are lost: a suggestion turned down before can show again.

SET LOCAL lock_timeout = '40s';

ALTER TABLE "phase_stretch" DROP COLUMN "focusSuggestionDismissed";
