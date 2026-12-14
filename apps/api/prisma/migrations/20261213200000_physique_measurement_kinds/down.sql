-- Reverses migration.sql (#2272). Prisma never runs this file; docs/deploy.md says when and how
-- to. Run it as the migrator, in one transaction, then mark the migration rolled back.
--
-- It refuses while any skinfold (mm) row exists rather than deleting it: adding the CHECK without
-- mm validates every existing row (row-level security doesn't apply to that check), so a skinfold
-- reading fails it with a "body_measurement_unit_check" violation and the transaction rolls back.
-- docs/deploy.md gives the query that counts those rows. A lifter's readings are not dropped by a
-- rollback; delete them deliberately first if going back is worth that. The mid-thigh distance
-- setting is dropped; mid-thigh readings stay, as plain lengths.

SET LOCAL lock_timeout = '40s';

ALTER TABLE "body_measurement" DROP CONSTRAINT "body_measurement_unit_check";
ALTER TABLE "body_measurement"
  ADD CONSTRAINT "body_measurement_unit_check" CHECK ("unit" IN ('lbs', 'kg', 'in', 'cm', '%'));

ALTER TABLE "user_settings" DROP CONSTRAINT "user_settings_midThighDistanceCm_check";
ALTER TABLE "user_settings" DROP COLUMN "midThighDistanceCm";
