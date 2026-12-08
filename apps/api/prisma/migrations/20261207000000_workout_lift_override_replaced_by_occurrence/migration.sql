-- Which occurrence of the replacement a replace made its slot (#1637), chosen when the swap is
-- saved. Working it out by replaying the rows let the numbers shift: saving an override deletes the
-- rows it supersedes, and a deleted replace took its number with it, so later rows named the wrong
-- slot.
--
-- Every existing row is null: applyLiftOverrides numbers a replace without it by replay, as before.
--
-- Deploy ordering: this runs in the Cloud Run migration job ahead of the new API revision
-- (ADR-027). Rolling the API image back alone is safe: the old code ignores the column. Dropping the
-- column is safe too; replaces saved since then fall back to replay numbering.

SET LOCAL lock_timeout = '5s';

-- AlterTable
ALTER TABLE "workout_lift_override" ADD COLUMN "replacedByOccurrence" INTEGER;
