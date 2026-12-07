-- A program row's group on its day (#1739, docs/proposals/2026-12-06-grouped-and-staged-sets.md):
-- rows of one day (week and offset) with the same letter are done together, in row order, two as a
-- superset and three or more as a circuit. Null is a row in no group, which is every row stored
-- before this migration, so no existing program changes. Built-in programs are code and have no rows.
-- Rolling back is dropping the column: nothing else reads it. The column is "specGroup", not
-- "group", which is an SQL reserved word; Prisma maps the field `group` to it, as lift_record's
-- "setGroup" (#1738) is named.
ALTER TABLE "custom_program_spec" ADD COLUMN "specGroup" TEXT;

-- One letter, A to Z, as the API and the spec import write it.
ALTER TABLE "custom_program_spec"
  ADD CONSTRAINT "custom_program_spec_spec_group_check" CHECK ("specGroup" ~ '^[A-Z]$');
