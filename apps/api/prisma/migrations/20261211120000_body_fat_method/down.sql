-- Reverses migration.sql (#2071). Prisma never runs this file; docs/deploy.md says when and how
-- to. Run it as the migrator, in one transaction, then mark the migration rolled back.
--
-- The old unique key allows one body_fat value per lifter and date, so where several methods share
-- a date only the newest row (by createdAt, then id) is kept and the others are deleted. The
-- methods and the body-fat formula setting are dropped. That loss is the cost of going back.

SET LOCAL lock_timeout = '40s';

ALTER TABLE "body_measurement" NO FORCE ROW LEVEL SECURITY;
DELETE FROM "body_measurement" AS m
WHERE m."kind" = 'body_fat'
  AND EXISTS (
    SELECT 1 FROM "body_measurement" AS n
    WHERE n."userId" = m."userId" AND n."date" = m."date" AND n."kind" = m."kind" AND n."side" = m."side"
      AND (n."createdAt", n."id") > (m."createdAt", m."id")
  );
ALTER TABLE "body_measurement" FORCE ROW LEVEL SECURITY;

DROP INDEX "body_measurement_userId_date_kind_side_method_key";

CREATE UNIQUE INDEX "body_measurement_userId_date_kind_side_key"
  ON "body_measurement"("userId", "date", "kind", "side");

ALTER TABLE "body_measurement" DROP CONSTRAINT "body_measurement_method_check";
ALTER TABLE "body_measurement" DROP COLUMN "method";

ALTER TABLE "user_settings" DROP CONSTRAINT "user_settings_bodyFatFormula_check";
ALTER TABLE "user_settings" DROP COLUMN "bodyFatFormula";
