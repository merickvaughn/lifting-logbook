-- The equipment a lifter has (#2287, proposal docs/proposals/2026-12-13-available-equipment.md).
--
-- user_settings gains one nullable column, read only through the row-level security the table
-- already has: "equipment", a JSON array of checklist ids (EQUIPMENT_ITEMS). Null means the lifter
-- has never saved a list, or cleared it, and counts as having everything. An empty array is a saved
-- list too: the lifter has none of it. So every existing lifter stays at "everything".
--
-- A CHECK keeps it an array; the API checks the ids. A nullable column with no default needs no
-- table rewrite, and the CHECK validates the existing rows, all null, under a short ACCESS EXCLUSIVE
-- lock; lock_timeout bounds the wait for a request's transaction. The file runs as one transaction.
--
-- Deploy ordering (ADR-027): the old API revision never reads or writes the new column, so it runs
-- unchanged against the migrated schema.
--
-- Rollback: down.sql in this directory drops the column, and with it every lifter's equipment.

SET LOCAL lock_timeout = '40s';

ALTER TABLE "user_settings" ADD COLUMN "equipment" JSONB;

ALTER TABLE "user_settings"
  ADD CONSTRAINT "user_settings_equipment_check" CHECK (jsonb_typeof("equipment") = 'array');
