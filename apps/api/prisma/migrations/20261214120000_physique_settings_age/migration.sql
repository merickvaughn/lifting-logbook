-- Physique settings and the lifter's age (#2275, proposal docs/proposals/2026-12-13-physique-explorer.md).
--
-- user_settings gains three nullable columns, all health data, read only through the row-level
-- security user_settings already has:
--
-- - "age": whole years, as the lifter entered it. Not a birth date, so less personal data; the
--   page asks again once a year has passed since "ageSetOn". The Jackson-Pollock seven-site body-fat
--   method needs it.
-- - "ageSetOn": the day the age was entered. Set exactly when "age" is, which a CHECK holds.
-- - "physiqueSettings": each physique check's switch and thresholds, as core's
--   parsePhysiqueSettings reads them. Null means every default. A CHECK keeps it a JSON object;
--   the API checks the fields inside it.
--
-- Nullable columns with no default need no table rewrite, and each CHECK validates the existing
-- rows, all null, under a short ACCESS EXCLUSIVE lock; lock_timeout bounds the wait for a
-- request's transaction. The file runs as one transaction.
--
-- Deploy ordering (ADR-027): the old API revision never reads or writes the new columns, so it
-- runs unchanged against the migrated schema.
--
-- Rollback: down.sql in this directory drops the three columns, and with them every lifter's age
-- and Physique settings.

SET LOCAL lock_timeout = '40s';

ALTER TABLE "user_settings" ADD COLUMN "age" INTEGER;
ALTER TABLE "user_settings" ADD COLUMN "ageSetOn" DATE;
ALTER TABLE "user_settings" ADD COLUMN "physiqueSettings" JSONB;

ALTER TABLE "user_settings"
  ADD CONSTRAINT "user_settings_age_check" CHECK ("age" >= 13 AND "age" <= 100);

ALTER TABLE "user_settings"
  ADD CONSTRAINT "user_settings_ageSetOn_check" CHECK (("age" IS NULL) = ("ageSetOn" IS NULL));

ALTER TABLE "user_settings"
  ADD CONSTRAINT "user_settings_physiqueSettings_check" CHECK (jsonb_typeof("physiqueSettings") = 'object');
