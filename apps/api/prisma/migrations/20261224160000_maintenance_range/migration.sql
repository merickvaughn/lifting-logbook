-- The maintenance body-weight range (#2874, proposal docs/proposals/2026-12-23-maintenance-weight-range.md).
--
-- user_settings gains three nullable columns, read only through the row-level security
-- user_settings already has:
--
-- - "maintenanceRangeBottom" and "maintenanceRangeTop": the range's edges, as the lifter entered
--   them, never converted or rounded (docs/standards/training-max-precision.md).
-- - "maintenanceRangeUnit": the unit both edges were entered in, 'lbs' or 'kg'.
--
-- CHECKs hold all three null or all three set, the unit to a weight unit, and the bottom below the
-- top. The API also checks each edge against a weigh-in's bounds (20 to 1000 lb), which need a unit
-- conversion and so stay out of the CHECK.
--
-- Nullable columns with no default need no table rewrite, and each CHECK validates the existing
-- rows, all null, under a short ACCESS EXCLUSIVE lock; lock_timeout bounds the wait for a
-- request's transaction. The file runs as one transaction.
--
-- Deploy ordering (ADR-027): the old API revision never reads or writes the new columns, so it
-- runs unchanged against the migrated schema.
--
-- Rollback: down.sql in this directory drops the three columns, and with them every lifter's range.

SET LOCAL lock_timeout = '40s';

ALTER TABLE "user_settings" ADD COLUMN "maintenanceRangeBottom" DOUBLE PRECISION;
ALTER TABLE "user_settings" ADD COLUMN "maintenanceRangeTop" DOUBLE PRECISION;
ALTER TABLE "user_settings" ADD COLUMN "maintenanceRangeUnit" TEXT;

ALTER TABLE "user_settings"
  ADD CONSTRAINT "user_settings_maintenanceRange_set_check" CHECK (
    ("maintenanceRangeBottom" IS NULL) = ("maintenanceRangeTop" IS NULL)
    AND ("maintenanceRangeBottom" IS NULL) = ("maintenanceRangeUnit" IS NULL)
  );

ALTER TABLE "user_settings"
  ADD CONSTRAINT "user_settings_maintenanceRangeUnit_check" CHECK ("maintenanceRangeUnit" IN ('lbs', 'kg'));

ALTER TABLE "user_settings"
  ADD CONSTRAINT "user_settings_maintenanceRange_order_check" CHECK ("maintenanceRangeBottom" < "maintenanceRangeTop");
