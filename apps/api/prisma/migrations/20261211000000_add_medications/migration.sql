-- A lifter's private medications list (#1382), used to flag supplement interactions.
--
-- Additive only: a new table, which nothing else references.
--
-- Deploy ordering: this runs in the Cloud Run migration job ahead of the new API revision
-- (ADR-027). The old API neither reads nor writes the table, so the window is harmless.
--
-- Rollback: reverting the API image alone is safe; the old code ignores the table. Dropping it
-- deletes the lifters' medications lists.

SET LOCAL lock_timeout = '5s';

-- CreateTable
CREATE TABLE "medication" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "drugClass" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "medication_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "medication_userId_idx" ON "medication"("userId");

-- EnableRLS
ALTER TABLE "medication" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "medication" FORCE ROW LEVEL SECURITY;
CREATE POLICY "medication_user_isolation" ON "medication"
  USING ("userId" = current_setting('app.current_user_id', true))
  WITH CHECK ("userId" = current_setting('app.current_user_id', true));
