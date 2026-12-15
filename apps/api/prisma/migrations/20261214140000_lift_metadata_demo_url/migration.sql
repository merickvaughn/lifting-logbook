-- The lifter's own how-to video link per lift (#2293, part C of #2284).
-- Additive only: every existing row reads as no link, so the catalog's video or the search link shows.
--
-- Restore: nothing but the link reads this column, so undoing the migration is
--   ALTER TABLE "lift_metadata" DROP COLUMN "demoUrl";
-- which loses only the links lifters typed. Row-level security needs no change: it keys on "userId".
ALTER TABLE "lift_metadata" ADD COLUMN "demoUrl" TEXT;
