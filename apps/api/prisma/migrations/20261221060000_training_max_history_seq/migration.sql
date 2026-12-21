-- A tiebreaker for training-max history entries on the same date (#908).
--
-- History is read newest first by `date`, which is a day: a test and a program update on the
-- same day, or the several rows one import writes, tie, and Postgres returns tied rows in no
-- fixed order. `createdAt` can't break the tie, since every row one `createMany` writes gets the
-- same `now()`, and `id` is a random cuid. `seq` is a sequence, so it orders rows by when they
-- were written; reads order by `date desc, seq desc`.
--
-- Existing rows get sequence values in the order this statement scans them, which is fixed from
-- then on but says nothing about when they were recorded. Clear data's undo writes rows back with
-- the `seq` it read, so restored rows keep their order.
--
-- The two indexes gain `date` and `seq`, so the read is an index scan in the order it returns
-- rather than a sort, and the new indexes are created before the old ones are dropped.
-- lock_timeout bounds how long the column's table rewrite can wait behind another statement.

SET LOCAL lock_timeout = '5s';

-- AlterTable
ALTER TABLE "training_max_history" ADD COLUMN "seq" SERIAL NOT NULL;

-- The app role inserts history rows, so it takes values from the column's sequence. The default
-- privileges 20260611000000_enable_rls set up cover tables only: this is the schema's first
-- sequence, so it is granted here, or every insert fails with "permission denied for sequence".
GRANT USAGE ON SEQUENCE "training_max_history_seq_seq" TO "lifting_app";
-- And for sequences later migrations create, as the RLS migration does for tables; like that
-- default, it covers objects created by the role running migrations (ADR-027).
ALTER DEFAULT PRIVILEGES IN SCHEMA "public" GRANT USAGE ON SEQUENCES TO "lifting_app";

-- CreateIndex
CREATE INDEX "training_max_history_userId_program_date_seq_idx" ON "training_max_history"("userId", "program", "date", "seq");

-- CreateIndex
CREATE INDEX "training_max_history_userId_program_lift_date_seq_idx" ON "training_max_history"("userId", "program", "lift", "date", "seq");

-- DropIndex
DROP INDEX "training_max_history_userId_program_idx";

-- DropIndex
DROP INDEX "training_max_history_userId_program_lift_idx";
