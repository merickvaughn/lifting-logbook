-- Reverses migration.sql (#1867): recreates body_weight as 20261205100000_body_weight_per_lifter
-- left it, and fills it from body_measurement's weigh-ins (kind weight, side none), ids kept.
-- Prisma never runs this file; docs/deploy.md says when and how to. Run it as the migrator, in one
-- transaction, then mark the migration rolled back. New tables get lifting_app's grants from
-- 20260611000000_enable_rls's default privileges, as long as the migrator creates them.
SET LOCAL lock_timeout = '40s';

CREATE TABLE "body_weight" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "weight" DOUBLE PRECISION NOT NULL,
    "unit" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "body_weight_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "body_weight_unit_check" CHECK ("unit" IN ('lbs', 'kg'))
);

CREATE UNIQUE INDEX "body_weight_userId_date_key" ON "body_weight"("userId", "date");

ALTER TABLE "body_weight" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "body_weight_user_isolation" ON "body_weight"
  USING ("userId" = current_setting('app.current_user_id', true))
  WITH CHECK ("userId" = current_setting('app.current_user_id', true));

ALTER TABLE "body_measurement" NO FORCE ROW LEVEL SECURITY;

INSERT INTO "body_weight" ("id", "userId", "date", "weight", "unit", "createdAt")
SELECT "id", "userId", "date", "value", "unit", "createdAt"
FROM "body_measurement"
WHERE "kind" = 'weight' AND "side" = 'none';

ALTER TABLE "body_measurement" FORCE ROW LEVEL SECURITY;
ALTER TABLE "body_weight" FORCE ROW LEVEL SECURITY;
