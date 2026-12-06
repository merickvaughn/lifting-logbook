-- Which add of a lift a workout_lift_override row is (#1109), so a lift added a second time, after
-- a replace of the first add, is a second row rather than an overwrite of the first. Also the home
-- of nothing else: the Combine / Leave as-is answers are ordinary rows with action 'combine' or
-- 'keep' (the column is free text).
--
-- Every existing row is occurrence 0, which satisfies the widened unique key.
--
-- Deploy ordering: this runs in the Cloud Run migration job ahead of the new API revision
-- (ADR-027). Rolling the API image back alone is safe: the old code ignores the column and
-- deletes a lift's add before saving it.
-- Reverting the index is not, once a lift has two add rows; delete the later one first.

SET LOCAL lock_timeout = '5s';

-- AlterTable
ALTER TABLE "workout_lift_override" ADD COLUMN "occurrence" INTEGER NOT NULL DEFAULT 0;

-- DropIndex
DROP INDEX "workout_lift_override_userId_program_macrocycleNum_workoutN_key";

-- CreateIndex
CREATE UNIQUE INDEX "workout_lift_override_userId_program_macrocycleNum_workoutN_key" ON "workout_lift_override"("userId", "program", "macrocycleNum", "workoutNum", "lift", "action", "occurrence");
