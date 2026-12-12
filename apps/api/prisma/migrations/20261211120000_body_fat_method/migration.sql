-- Body-fat method (#2071, proposal docs/proposals/2026-12-10-body-fat-projection-by-method.md).
--
-- body_measurement gains "method": how a body-fat reading was measured. It is NOT NULL with
-- default 'none', like "side", because PostgreSQL treats nulls as distinct in a unique index: every
-- kind but body_fat keeps 'none', and every body_fat row has a method. The existing body_fat rows
-- become 'not_recorded'. The unique key gains the method, so two methods can share a date while a
-- second reading of one method on a date still replaces the first. The CHECK holds both rules and
-- lists only the methods a lifter can record: the two calculated methods (us_navy,
-- relative_fat_mass) are computed on read and never stored.
--
-- user_settings gains "bodyFatFormula" ('male' or 'female'; null leaves the calculated methods
-- unavailable). Nullable, no default: a catalog-only change.
--
-- RLS: body_measurement has FORCE ROW LEVEL SECURITY, which binds the table owner too, so with
-- app.current_user_id unset the UPDATE would match no rows. FORCE is lifted for the UPDATE and
-- restored after it, as in 20261208213000_body_measurement. The file runs as one transaction, so a
-- failure leaves everything as it was.
--
-- Locking: ALTER TABLE takes an ACCESS EXCLUSIVE lock on body_measurement until commit; adding a
-- column with a constant default is catalog-only, and the UPDATE, CHECK and index scan the table,
-- which holds a few thousand rows. lock_timeout bounds the wait for a request's transaction.
--
-- Deploy ordering (ADR-027): once this runs, the old unique index is gone. The old API revision's
-- measurement upserts name that index, so they fail until the new revision serves. Approve the
-- deploy while nobody is logging. Reads by the old revision are unaffected.
--
-- Rollback: down.sql in this directory; docs/deploy.md says when and how.

SET LOCAL lock_timeout = '40s';

ALTER TABLE "body_measurement" ADD COLUMN "method" TEXT NOT NULL DEFAULT 'none';

ALTER TABLE "body_measurement" NO FORCE ROW LEVEL SECURITY;
UPDATE "body_measurement" SET "method" = 'not_recorded' WHERE "kind" = 'body_fat';
ALTER TABLE "body_measurement" FORCE ROW LEVEL SECURITY;

ALTER TABLE "body_measurement"
  ADD CONSTRAINT "body_measurement_method_check" CHECK (
    ("kind" = 'body_fat') = ("method" <> 'none')
    AND "method" IN (
      'none', 'calipers', 'dexa', 'air_displacement', 'underwater_weighing', 'bioimpedance',
      'body_scan_3d', 'visual_estimate', 'not_recorded'
    )
  );

DROP INDEX "body_measurement_userId_date_kind_side_key";

CREATE UNIQUE INDEX "body_measurement_userId_date_kind_side_method_key"
  ON "body_measurement"("userId", "date", "kind", "side", "method");

ALTER TABLE "user_settings" ADD COLUMN "bodyFatFormula" TEXT;

ALTER TABLE "user_settings"
  ADD CONSTRAINT "user_settings_bodyFatFormula_check" CHECK ("bodyFatFormula" IN ('male', 'female'));
