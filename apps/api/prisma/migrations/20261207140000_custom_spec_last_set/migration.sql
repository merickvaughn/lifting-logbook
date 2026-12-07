-- A program row's plan for its last working set (#1740, docs/proposals/2026-12-06-grouped-and-staged-sets.md):
-- a JSON object { style, stages, reps, dropPct?, restSeconds?, rule }, a drop or rest-pause set with
-- `stages` stages after its first, and the stage rule that says how it moves the max. Null is a row
-- with no plan, which is every row stored before this migration, so no existing program changes.
-- Built-in programs are code and have no rows. Rolling back is dropping the column: only the
-- program's own reads use it.
ALTER TABLE "custom_program_spec" ADD COLUMN "lastSet" JSONB;

-- An object whose style and rule are ones the app knows. The API checks the rest of a plan (core
-- checkLastSetPlan), and a read takes a stored value that isn't a whole plan as none, logging a
-- warning, and the row's next save writes null over it. So tightening a plan limit, or renaming a
-- field, needs a data migration that rewrites or clears the stored plans it would fail.
ALTER TABLE "custom_program_spec"
  ADD CONSTRAINT "custom_program_spec_last_set_check" CHECK (
    jsonb_typeof("lastSet") = 'object'
    AND "lastSet"->>'style' IN ('drop', 'rest_pause')
    AND "lastSet"->>'rule' IN ('first', 'all')
  );
