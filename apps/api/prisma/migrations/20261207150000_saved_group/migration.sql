-- Saved supersets and circuits (#1742): a user's groups, each a name and its lifts in order
-- (`["Bench Press", "<custom lift id>"]`), stored as a complex component stores its lift. Two lifts
-- are a superset and three or more a circuit, so the kind isn't stored. Complexes keep their own
-- table. See docs/proposals/2026-12-06-grouped-and-staged-sets.md.
--
-- Additive only: a new table, which no existing row refers to.
--
-- Deploy ordering: this runs in the Cloud Run migration job ahead of the new API revision
-- (ADR-027). The old API neither reads nor writes the table, so the window is harmless.
--
-- Rollback: reverting the API image alone is safe. The old code ignores the table. Dropping the
-- table loses the groups saved so far, so leave it in place unless that is intended.

SET LOCAL lock_timeout = '5s';

-- CreateTable
CREATE TABLE "saved_group" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "lifts" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "saved_group_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "saved_group_userId_name_key" ON "saved_group"("userId", "name");

-- EnableRLS
ALTER TABLE "saved_group" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "saved_group" FORCE ROW LEVEL SECURITY;
CREATE POLICY "saved_group_user_isolation" ON "saved_group"
  USING ("userId" = current_setting('app.current_user_id', true))
  WITH CHECK ("userId" = current_setting('app.current_user_id', true));
