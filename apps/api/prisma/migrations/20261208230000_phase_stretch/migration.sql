-- Diet and training phases (#1562): a user's dated stretches, each a setting ('diet' or
-- 'training'), a phase, a start date and an optional end date. Keyed by user, with no program
-- column: a phase is the lifter's, whatever program they run. Stretches of one setting never share
-- a date, which the API checks. See docs/proposals/2026-12-03-diet-and-training-phases.md.
--
-- Additive only: a new table, which no existing row refers to.
--
-- Deploy ordering: this runs in the Cloud Run migration job ahead of the new API revision
-- (ADR-027). The old API neither reads nor writes the table, so the window is harmless.
--
-- Rollback: reverting the API image alone is safe. The old code ignores the table. Dropping the
-- table loses the stretches saved so far, so leave it in place unless that is intended.

SET LOCAL lock_timeout = '5s';

-- CreateTable
CREATE TABLE "phase_stretch" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "setting" TEXT NOT NULL,
    "phase" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "phase_stretch_pkey" PRIMARY KEY ("id"),
    -- The API checks these too; the table holds them whatever writes to it.
    CONSTRAINT "phase_stretch_setting_check" CHECK ("setting" IN ('diet', 'training')),
    CONSTRAINT "phase_stretch_dates_check" CHECK ("endDate" IS NULL OR "endDate" >= "startDate")
);

-- CreateIndex
CREATE INDEX "phase_stretch_userId_setting_startDate_idx" ON "phase_stretch"("userId", "setting", "startDate");

-- EnableRLS
ALTER TABLE "phase_stretch" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "phase_stretch" FORCE ROW LEVEL SECURITY;
CREATE POLICY "phase_stretch_user_isolation" ON "phase_stretch"
  USING ("userId" = current_setting('app.current_user_id', true))
  WITH CHECK ("userId" = current_setting('app.current_user_id', true));
