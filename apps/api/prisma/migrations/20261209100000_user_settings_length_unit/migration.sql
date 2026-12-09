-- The unit body measurements are shown in (#1865). Null means the lifter hasn't chosen, and the API
-- derives it from the weight unit (resolveLengthUnit in packages/types). It is a display preference:
-- stored measurements keep the unit they were entered in.
--
-- Adding a nullable column with no default is a catalog-only change. The CHECK then scans
-- user_settings under its lock, which is brief because the table has one row per lifter. The old API revision neither reads nor writes the column, so it can run
-- ahead of the new revision (ADR-027). Rollback: the column can stay; dropping it loses only the
-- lifters' choices.

SET LOCAL lock_timeout = '5s';

ALTER TABLE "user_settings" ADD COLUMN "lengthUnit" TEXT;

ALTER TABLE "user_settings"
  ADD CONSTRAINT "user_settings_lengthUnit_check" CHECK ("lengthUnit" IN ('in', 'cm'));
