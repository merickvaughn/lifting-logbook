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
-- Locking. ALTER TABLE "body_weight" takes an ACCESS EXCLUSIVE lock on it, held until commit, so a
-- request writing weigh-ins (one PUT, or a batch of up to 1,000 from the note scan, inside its
-- request transaction) makes the migration wait, and the migration makes later weigh-in requests
-- wait for the few statements left. `lock_timeout` bounds the wait at 40 seconds, as
-- 20261205120000_lift_record_logged_body_weight chose. A timeout rolls everything back;
-- `docs/deploy.md` ("If the body measurement migration fails") says how to retry.
--
-- Deploy ordering: this runs in the migration job ahead of the new API revision (ADR-027), and the
-- revision takes minutes to start serving. Until it does, the old revision keeps using body_weight,
-- and the new revision reads weigh-ins from body_measurement only. So in that window a weigh-in the
-- old revision adds, changes or deletes (the workout logger's weigh-in gate writes one on its own)
-- is not reflected in body_measurement. #1867 copies the added ones (created after this migration
-- finished) before it drops body_weight; a change or deletion made in the window is lost and has
-- to be made again. Approve the production deploy while nobody is logging.
--
-- Rollback: reverting the API image alone is safe for reads of body_weight (it is untouched), but a
-- weigh-in recorded by the new revision lives only in body_measurement. Dropping the new table loses
-- those weigh-ins and every other measurement, so leave it in place unless that is intended.

SET LOCAL lock_timeout = '40s';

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

-- Copy the weigh-ins. No ON CONFLICT: the table is new and body_weight is unique on id and on
-- (userId, date), so a conflict can't happen, and if one did the migration should fail, not skip.
ALTER TABLE "body_weight" NO FORCE ROW LEVEL SECURITY;

INSERT INTO "body_measurement" ("id", "userId", "date", "kind", "side", "value", "unit", "createdAt")
SELECT "id", "userId", "date", 'weight', 'none', "weight", "unit", "createdAt"
FROM "body_weight";

ALTER TABLE "body_weight" FORCE ROW LEVEL SECURITY;
ALTER TABLE "body_measurement" FORCE ROW LEVEL SECURITY;
