-- Program-day groups (#1743): a superset or circuit a lifter made for every workout on one day of a
-- program, the day named by its offset in the program week (the spec rows' `offset`). Its members
-- are `[{"lift": "Bench Press"}, {"lift": "<custom lift id>", "occurrence": 1}]`, each lift stored
-- as a complex component stores its lift. No label is stored: the workout response letters each
-- group it applies. A workout opts out through a `workout_lift_override` row with the action
-- `ungroup`, which needs no schema change. See docs/proposals/2026-12-06-grouped-and-staged-sets.md.
--
-- Additive only: a new table, which no existing row refers to.
--
-- Deploy ordering: this runs in the Cloud Run migration job ahead of the new API revision
-- (ADR-027). The old API neither reads nor writes the table, so the window is harmless.
--
-- Rollback: reverting the API image alone is safe. The old code ignores the table, and its
-- applyLiftOverrides ignores an `ungroup` override. One thing it can't read: an import batch whose
-- continued run removed an empty macrocycle holding an `ungroup` override reads that run as
-- unreadable (`parseBatchMacrocycles`), so the old code refuses to undo that import rather than
-- dropping the override. Dropping the table loses the groups made so far, so leave it in place
-- unless that is intended.

SET LOCAL lock_timeout = '5s';

-- CreateTable
CREATE TABLE "program_day_group" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "program" TEXT NOT NULL,
    "offset" INTEGER NOT NULL,
    "lifts" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "program_day_group_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "program_day_group_userId_program_offset_idx" ON "program_day_group"("userId", "program", "offset");

-- EnableRLS
ALTER TABLE "program_day_group" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "program_day_group" FORCE ROW LEVEL SECURITY;
CREATE POLICY "program_day_group_user_isolation" ON "program_day_group"
  USING ("userId" = current_setting('app.current_user_id', true))
  WITH CHECK ("userId" = current_setting('app.current_user_id', true));
