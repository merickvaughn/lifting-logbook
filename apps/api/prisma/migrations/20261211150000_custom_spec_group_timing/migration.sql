-- How a program row's group is timed (#2064, docs/proposals/2026-12-10-timed-groups.md): a cap
-- ("cap 15m", "cap 90s"), the members done in turn until the time runs out, or a round every
-- interval ("every 60s x10"). Every row of a group carries the same value. Null is an untimed
-- group or a row in no group, which is every row stored before this migration, so no existing
-- program changes. Built-in programs are code and have no rows.
-- Rolling back is dropping the column: nothing else reads it.
ALTER TABLE "custom_program_spec" ADD COLUMN "groupTiming" TEXT;

-- The form core formatGroupTiming writes. The bounds (a cap of 1 to 60 minutes, an interval of 1
-- to 600 seconds for 1 to 25 rounds) are the API's and the spec import's to check.
ALTER TABLE "custom_program_spec"
  ADD CONSTRAINT "custom_program_spec_group_timing_check"
  CHECK ("groupTiming" ~ '^(cap [0-9]+[ms]|every [0-9]+s x[0-9]+)$');
