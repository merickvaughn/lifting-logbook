-- Reverses migration.sql (#2234). Prisma never runs this file; docs/deploy.md says when and how
-- to. Run it as the migrator, in one transaction, then mark the migration rolled back.
--
-- Each block's deload choice is lost: after a rollback every block plans a deload week as it
-- did before the choice existed, which is what 'none' already does.

SET LOCAL lock_timeout = '40s';

ALTER TABLE "focus_block" DROP CONSTRAINT "focus_block_deload_check";
ALTER TABLE "focus_block" DROP COLUMN "deload";
