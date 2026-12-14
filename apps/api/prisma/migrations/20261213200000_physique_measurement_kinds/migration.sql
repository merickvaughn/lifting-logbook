-- Physique measurement kinds (#2272, proposal docs/proposals/2026-12-13-physique-explorer.md).
--
-- The catalog gains five kinds and the seven Jackson-Pollock skinfold sites. Kinds are not checked
-- in the database (20261208213000_body_measurement: the catalog owns the list), but skinfolds are
-- stored in a new unit, mm, so the unit CHECK gains it.
--
-- user_settings gains "midThighDistanceCm": how far above the top of the kneecap mid-thigh is
-- measured. Nullable, no default: null reads as 15 cm (6 in for a lifter who measures in inches).
--
-- Both changes are catalog-only: dropping and adding a CHECK scans body_measurement (a few thousand
-- rows) under an ACCESS EXCLUSIVE lock, and the nullable column needs no rewrite. lock_timeout
-- bounds the wait for a request's transaction. The file runs as one transaction.
--
-- Deploy ordering (ADR-027): the old API revision never writes mm or the new column, so it runs
-- unchanged against the migrated schema.
--
-- Rollback: down.sql in this directory. It refuses while any mm row exists, since dropping the
-- unit from the CHECK would otherwise fail on those rows or need them deleted.

SET LOCAL lock_timeout = '40s';

ALTER TABLE "body_measurement" DROP CONSTRAINT "body_measurement_unit_check";
ALTER TABLE "body_measurement"
  ADD CONSTRAINT "body_measurement_unit_check" CHECK ("unit" IN ('lbs', 'kg', 'in', 'cm', '%', 'mm'));

ALTER TABLE "user_settings" ADD COLUMN "midThighDistanceCm" DOUBLE PRECISION;

ALTER TABLE "user_settings"
  ADD CONSTRAINT "user_settings_midThighDistanceCm_check"
  CHECK ("midThighDistanceCm" >= 5 AND "midThighDistanceCm" <= 30);
