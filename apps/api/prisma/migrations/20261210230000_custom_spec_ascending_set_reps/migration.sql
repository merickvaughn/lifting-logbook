-- A program row's set order and per-set rep targets (#1819).
-- "ascending" is true for a row whose working sets climb, done lightest first so its top set is
-- its last. Null descends from set 1, which is every row stored before this migration, so no
-- existing program changes.
-- "setReps" gives each working set its own rep target, in the order done. [] is the row's "reps"
-- on every set, which is every row stored before this migration.
-- Rolling back is dropping both columns: nothing else reads them.
ALTER TABLE "custom_program_spec" ADD COLUMN "ascending" BOOLEAN;
ALTER TABLE "custom_program_spec" ADD COLUMN "setReps" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[];

-- Each target is at least 1, as the API and the spec import write it.
ALTER TABLE "custom_program_spec"
  ADD CONSTRAINT "custom_program_spec_set_reps_check" CHECK (0 < ALL ("setReps"));
