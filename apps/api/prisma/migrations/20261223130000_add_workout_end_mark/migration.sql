-- A workout's end mark (#2850, part of #2797): one row per workout the lifter ended, with Finish
-- workout or End workout, so a workout with sets and no mark reads "Partly logged" rather than
-- Done. Modelled on "workout_skip_override".
--
-- Backfill. Every workout with a logged set is marked ended, as the owner decided on #2797: before
-- the mark existed the app read any logged workout as Done, so each was either finished or given
-- up. The migrate job connects as the migrator, which owns the tables but is neither a superuser
-- nor BYPASSRLS, and "lift_record" has FORCE ROW LEVEL SECURITY, which binds the owner too: with
-- "app.current_user_id" unset its policy matches no row, so an INSERT ... SELECT would insert
-- nothing and still succeed (#1236, 20261127000000). So FORCE is turned off on "lift_record" for
-- the INSERT and back on after it, and the new table's own row-level security is switched on only
-- once it is filled. Prisma Migrate sends the file as one query string, which PostgreSQL runs as
-- one transaction, so a failure leaves FORCE on and changes nothing.
--
-- "endedAt" for a backfilled row is the latest "createdAt" of the workout's sets where known
-- (20261223120000), else the migration's time.
--
-- Locks. Turning FORCE off takes an ACCESS EXCLUSIVE lock on "lift_record" until the migration
-- commits. 40s, past an import's 30-second transaction on the table (ADR-042), as the other
-- "lift_record" migrations wait. A wait that runs out fails the migration, which then changes
-- nothing.
--
-- Deploy ordering (ADR-027): the old API revision never reads the table.
--
-- Rollback: down.sql in this directory.

SET LOCAL lock_timeout = '40s';

CREATE TABLE "workout_end_mark" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "program" TEXT NOT NULL,
    "macrocycleNum" INTEGER NOT NULL,
    "workoutNum" INTEGER NOT NULL,
    "endedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "workout_end_mark_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "workout_end_mark_userId_program_macrocycleNum_workoutNum_key" ON "workout_end_mark"("userId", "program", "macrocycleNum", "workoutNum");

CREATE INDEX "workout_end_mark_userId_program_macrocycleNum_idx" ON "workout_end_mark"("userId", "program", "macrocycleNum");

ALTER TABLE "lift_record" NO FORCE ROW LEVEL SECURITY;

INSERT INTO "workout_end_mark" ("id", "userId", "program", "macrocycleNum", "workoutNum", "endedAt")
SELECT gen_random_uuid()::text, "userId", "program", "macrocycleNum", "workoutNum",
       COALESCE(MAX("createdAt"), CURRENT_TIMESTAMP)
FROM "lift_record"
GROUP BY "userId", "program", "macrocycleNum", "workoutNum";

ALTER TABLE "lift_record" FORCE ROW LEVEL SECURITY;

ALTER TABLE "workout_end_mark" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "workout_end_mark" FORCE ROW LEVEL SECURITY;
CREATE POLICY "workout_end_mark_user_isolation" ON "workout_end_mark"
  USING ("userId" = current_setting('app.current_user_id', true))
  WITH CHECK ("userId" = current_setting('app.current_user_id', true));
-- The default privileges in 20260611000000 already give lifting_app these; stated so the table
-- reads whole, as 20261122000000 does.
GRANT SELECT, INSERT, UPDATE, DELETE ON "workout_end_mark" TO "lifting_app";

-- The renumbering steps (ADR-042) read and write every table holding a macrocycle number, so the
-- new table joins macrocycle_forced_tables() and macrocycle_lock_every_user's owners. Both are
-- unchanged from 20261112000006 and 20261208200000 but for the new table.
CREATE OR REPLACE FUNCTION "macrocycle_forced_tables"() RETURNS TEXT[]
LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['macrocycle', 'lift_record', 'macrocycle_dashboard', 'workout_date_override',
               'workout_skip_override', 'workout_lift_override', 'focus_day_state',
               'macrocycle_scheduled_workout', 'import_batch', 'workout_end_mark']
$$;

CREATE OR REPLACE FUNCTION "macrocycle_lock_every_user"(only_user TEXT, wait_for_locks BOOLEAN DEFAULT true) RETURNS VOID
LANGUAGE plpgsql AS $$
DECLARE
  owner_id TEXT;
  hidden TEXT;
BEGIN
  SELECT t INTO hidden FROM unnest("macrocycle_forced_tables"()) AS t
  WHERE row_security_active(format('%I', t)::regclass) LIMIT 1;
  IF hidden IS NOT NULL THEN
    RAISE EXCEPTION 'Row-level security hides % from %, so it would see no rows; call a macrocycle_runbook_* function instead',
      hidden, current_user;
  END IF;
  FOR owner_id IN
    SELECT u FROM (
      SELECT "userId" AS u FROM "macrocycle"
      UNION SELECT "userId" FROM "lift_record"
      UNION SELECT "userId" FROM "macrocycle_dashboard"
      UNION SELECT "userId" FROM "workout_date_override"
      UNION SELECT "userId" FROM "workout_skip_override"
      UNION SELECT "userId" FROM "workout_lift_override"
      UNION SELECT "userId" FROM "focus_day_state"
      UNION SELECT "userId" FROM "macrocycle_scheduled_workout"
      UNION SELECT "userId" FROM "workout_end_mark"
    ) AS owners
    WHERE only_user IS NULL OR u = only_user
    ORDER BY 1
  LOOP
    IF wait_for_locks THEN
      PERFORM pg_advisory_xact_lock(hashtextextended(owner_id, 1171));
    ELSIF NOT pg_try_advisory_xact_lock(hashtextextended(owner_id, 1171)) THEN
      RAISE NOTICE 'Skipped the macrocycle lock of user %, held by a request waiting on the table', owner_id;
    END IF;
  END LOOP;
END;
$$;
