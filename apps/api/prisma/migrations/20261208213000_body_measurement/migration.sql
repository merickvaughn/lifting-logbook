-- Body measurements (#1864, proposal docs/proposals/2026-12-08-body-measurement-tracking.md): one
-- table for every measurement, weight included, one row per value. `side` is NOT NULL with default
-- 'none' because PostgreSQL treats nulls as distinct in a unique index, so a nullable side would let
-- two "no side" values exist for one date and kind.
--
-- Every body_weight row is COPIED in as kind 'weight', side 'none', keeping its id, date, value,
-- unit and createdAt. body_weight stays in place and is not changed: a later PR (#1867) drops it
-- once production reads correctly from body_measurement. Copy-then-drop keeps this reversible.
--
-- RLS: body_weight has FORCE ROW LEVEL SECURITY (20260819010947_add_body_weight), which binds the
-- table owner too. For a role that doesn't bypass RLS, a SELECT with app.current_user_id unset
-- matches no rows, so the copy would silently copy nothing. FORCE is lifted on body_weight for the
-- one INSERT ... SELECT and restored after it, as in 20261205100000_body_weight_per_lifter. The new
-- table is only FORCEd after the copy, for the same reason (its WITH CHECK would refuse the rows).
-- Prisma Migrate sends this file as one query string, which PostgreSQL runs as one transaction, so
-- a failure leaves everything as it was (ADR-039, Amendment 2).
--
-- Deploy ordering: this runs in the Cloud Run migration job ahead of the new API revision
-- (ADR-027). The old API keeps writing body_weight until the new revision serves, and the new
-- revision reads weigh-ins from body_measurement only. So a weigh-in the old revision records after
-- this migration and before the switch is not copied; that window is seconds, and the owner's
-- account is the only one with weigh-ins.
--
-- Rollback: reverting the API image alone is safe for reads of body_weight (it is untouched), but a
-- weigh-in recorded by the new revision lives only in body_measurement. Dropping the new table loses
-- those weigh-ins and every other measurement, so leave it in place unless that is intended.

SET LOCAL lock_timeout = '5s';

-- CreateTable
CREATE TABLE "body_measurement" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "kind" TEXT NOT NULL,
    "side" TEXT NOT NULL DEFAULT 'none',
    "value" DOUBLE PRECISION NOT NULL,
    "unit" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "body_measurement_pkey" PRIMARY KEY ("id"),
    -- The catalog's sides and units (packages/core/src/measurements/catalog.ts). kind is not
    -- checked here: the catalog owns the list and can grow without a migration.
    CONSTRAINT "body_measurement_side_check" CHECK ("side" IN ('none', 'left', 'right')),
    CONSTRAINT "body_measurement_unit_check" CHECK ("unit" IN ('lbs', 'kg', 'in', 'cm', '%'))
);

-- CreateIndex
CREATE UNIQUE INDEX "body_measurement_userId_date_kind_side_key" ON "body_measurement"("userId", "date", "kind", "side");

-- CreateIndex
CREATE INDEX "body_measurement_userId_kind_date_idx" ON "body_measurement"("userId", "kind", "date");

-- EnableRLS (FORCE comes after the copy)
ALTER TABLE "body_measurement" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "body_measurement_user_isolation" ON "body_measurement"
  USING ("userId" = current_setting('app.current_user_id', true))
  WITH CHECK ("userId" = current_setting('app.current_user_id', true));

-- Copy the weigh-ins.
ALTER TABLE "body_weight" NO FORCE ROW LEVEL SECURITY;

INSERT INTO "body_measurement" ("id", "userId", "date", "kind", "side", "value", "unit", "createdAt")
SELECT "id", "userId", "date", 'weight', 'none', "weight", "unit", "createdAt"
FROM "body_weight"
ON CONFLICT DO NOTHING;

ALTER TABLE "body_weight" FORCE ROW LEVEL SECURITY;
ALTER TABLE "body_measurement" FORCE ROW LEVEL SECURITY;
