-- Proposed additions (#2846, #2853): lifts a lifter might add to a program, kept apart from any
-- program's plan. Keyed by user. Each names a lift (a catalog lift by its name, a custom lift by
-- its id), and optionally a custom program, a 1-based day in it, and a note. Deleting the program
-- sets programId null and keeps the entry; the trigger below clears its day in the same write, so
-- the table never holds a day without a program.
-- See docs/proposals/2026-12-23-proposed-additions.md.
--
-- Additive only: a new table. It refers to custom_program; nothing refers to it.
--
-- Deploy ordering: this runs in the Cloud Run migration job ahead of the new API revision
-- (ADR-027). The old API neither reads nor writes the table, so the window is harmless.
--
-- Rollback: reverting the API image alone is safe. The old code ignores the table. Dropping the
-- table loses the entries saved so far, so leave it in place unless that is intended.

SET LOCAL lock_timeout = '5s';

-- CreateTable
CREATE TABLE "proposed_addition" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "lift" TEXT NOT NULL,
    "programId" TEXT,
    "day" INTEGER,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "proposed_addition_pkey" PRIMARY KEY ("id"),
    -- The API checks these too; the table holds them whatever writes to it.
    CONSTRAINT "proposed_addition_day_check" CHECK ("day" IS NULL OR "day" >= 1),
    CONSTRAINT "proposed_addition_note_check" CHECK ("note" IS NULL OR char_length("note") <= 500),
    CONSTRAINT "proposed_addition_day_needs_program_check" CHECK ("day" IS NULL OR "programId" IS NOT NULL)
);

-- CreateIndex
CREATE INDEX "proposed_addition_userId_idx" ON "proposed_addition"("userId");

-- CreateIndex: deleting a custom program finds its entries by this column (ON DELETE SET NULL).
CREATE INDEX "proposed_addition_programId_idx" ON "proposed_addition"("programId");

-- A day needs a program. ON DELETE SET NULL clears programId alone; this BEFORE trigger, which the
-- referential action fires, clears the day with it, ahead of the check above.
CREATE FUNCTION "proposed_addition_clear_day"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."programId" IS NULL THEN
    NEW."day" := NULL;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "proposed_addition_clear_day"
  BEFORE INSERT OR UPDATE ON "proposed_addition"
  FOR EACH ROW EXECUTE FUNCTION "proposed_addition_clear_day"();

-- EnableRLS
ALTER TABLE "proposed_addition" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "proposed_addition" FORCE ROW LEVEL SECURITY;
CREATE POLICY "proposed_addition_user_isolation" ON "proposed_addition"
  USING ("userId" = current_setting('app.current_user_id', true))
  WITH CHECK ("userId" = current_setting('app.current_user_id', true));

-- AddForeignKey
ALTER TABLE "proposed_addition" ADD CONSTRAINT "proposed_addition_programId_fkey" FOREIGN KEY ("programId") REFERENCES "custom_program"("id") ON DELETE SET NULL ON UPDATE CASCADE;
