-- A lifter's lift aliases (#1574): a sheet's spelling of a lift, and the lift it means (a catalog id
-- or a custom lift's uuid). Import resolves the spelling through it, so a sheet mapped once at Review
-- maps itself the next time.
--
-- Additive only: a new table, which no existing row refers to.
--
-- Deploy ordering: this runs in the Cloud Run migration job ahead of the new API revision
-- (ADR-027). The old API neither reads nor writes the table, so the window is harmless.
--
-- Rollback: reverting the API image alone is safe. The old code ignores the table, and imports ask
-- for the mapping again at Review. Dropping the table loses the aliases saved so far, so leave it in
-- place unless that is intended.

SET LOCAL lock_timeout = '5s';

-- CreateTable
CREATE TABLE "lift_alias" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "liftId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lift_alias_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "lift_alias_userId_name_key" ON "lift_alias"("userId", "name");

-- EnableRLS
ALTER TABLE "lift_alias" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "lift_alias" FORCE ROW LEVEL SECURITY;
CREATE POLICY "lift_alias_user_isolation" ON "lift_alias"
  USING ("userId" = current_setting('app.current_user_id', true))
  WITH CHECK ("userId" = current_setting('app.current_user_id', true));
