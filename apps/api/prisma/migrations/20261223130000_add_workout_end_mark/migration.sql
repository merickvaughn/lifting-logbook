-- A workout's end mark (#2850, part of #2797): one row per workout the lifter ended, with Finish
-- workout or End workout, so a workout with sets and no mark reads "Partly logged" rather than
-- Done. Modelled on "workout_skip_override".
--
-- Backfill. Every workout with a logged set is marked ended, as the owner decided on #2797: before
-- the mark existed the app read any logged workout as Done, so each was either finished or given
-- up. Non-cycle workouts get no mark: nothing clears one, and a new non-cycle workout reuses a
-- deleted one's number, so a mark left behind would end it. The migrate job connects as the
-- migrator, which owns the tables but is neither a superuser nor BYPASSRLS, and "lift_record" has
-- FORCE ROW LEVEL SECURITY, which binds the owner too: with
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
WHERE "program" <> 'non-cycle'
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
-- new table joins macrocycle_forced_tables(), macrocycle_lock_every_user's owners,
-- macrocycle_rewrite_numbers' tables and macrocycle_unstarted_numbers' held numbers. Each is
-- unchanged from its last definition (20261112000006, 20261208200000, and 20261112000001 for the
-- last two) but for the new table.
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

CREATE OR REPLACE FUNCTION "macrocycle_rewrite_numbers"(users TEXT[], programs TEXT[], olds INTEGER[], news INTEGER[]) RETURNS INTEGER
LANGUAGE plpgsql AS $$
DECLARE
  tables CONSTANT TEXT[] := ARRAY[
    'lift_record', 'macrocycle_dashboard', 'workout_date_override', 'workout_skip_override',
    'workout_lift_override', 'focus_day_state', 'macrocycle_scheduled_workout', 'workout_end_mark', 'macrocycle'];
  key_number CONSTANT TEXT := '^(?:macrocycle-row:)?(-?[0-9]+)(?::|$)';
  tbl TEXT;
  held_user TEXT;
  held_program TEXT;
  held_num INTEGER;
  widest INTEGER;
  bound INTEGER;
  moved INTEGER;
  total INTEGER := 0;
  batches INTEGER;
BEGIN
  FOREACH tbl IN ARRAY tables LOOP
    EXECUTE format(
      'SELECT t."userId", t."program", t."macrocycleNum" FROM %I AS t
       JOIN unnest($1::text[], $2::text[], $4::int[]) AS m(u, p, new_num)
         ON t."userId" = m.u AND t."program" = m.p AND t."macrocycleNum" = m.new_num
       WHERE NOT EXISTS (
         SELECT 1 FROM unnest($1::text[], $2::text[], $3::int[]) AS o(u, p, old_num)
         WHERE o.u = t."userId" AND o.p = t."program" AND o.old_num = t."macrocycleNum")
       LIMIT 1', tbl)
      INTO held_user, held_program, held_num
      USING users, programs, olds, news;
    IF held_num IS NOT NULL THEN
      RAISE EXCEPTION 'Macrocycle % of program % for user % in table % would merge with the one moving onto it; nothing was moved',
        held_num, held_program, held_user, tbl;
    END IF;
  END LOOP;

  SELECT MAX(abs(n)) INTO bound FROM unnest(olds || news) AS n;
  FOREACH tbl IN ARRAY tables LOOP
    EXECUTE format('SELECT MAX(abs("macrocycleNum")) FROM %I WHERE "userId" = ANY($1::text[])', tbl)
      INTO widest USING users;
    bound := GREATEST(bound, widest);
  END LOOP;
  IF bound > 700000000 THEN
    RAISE EXCEPTION 'A stored macrocycle number reaches %, too large to move through parked numbers; nothing was moved', bound;
  END IF;
  bound := bound + 1;

  FOREACH tbl IN ARRAY tables LOOP
    EXECUTE format(
      'UPDATE %I AS t SET "macrocycleNum" = -2 * $5 - m.new_num
       FROM unnest($1::text[], $2::text[], $3::int[], $4::int[]) AS m(u, p, old_num, new_num)
       WHERE t."userId" = m.u AND t."program" = m.p AND t."macrocycleNum" = m.old_num', tbl)
      USING users, programs, olds, news, bound;
    GET DIAGNOSTICS moved = ROW_COUNT;
    total := total + moved;
  END LOOP;
  FOREACH tbl IN ARRAY tables LOOP
    EXECUTE format(
      'UPDATE %I AS t SET "macrocycleNum" = m.new_num
       FROM unnest($1::text[], $2::text[], $3::int[]) AS m(u, p, new_num)
       WHERE t."userId" = m.u AND t."program" = m.p AND t."macrocycleNum" = -2 * $4 - m.new_num', tbl)
      USING users, programs, news, bound;
  END LOOP;

  UPDATE "import_batch" AS b SET "preImage" = (
    SELECT jsonb_object_agg(
      CASE WHEN m.new_num IS NULL THEN e.key
           WHEN e.key LIKE 'macrocycle-row:%' THEN 'macrocycle-row:' || m.new_num::text
           ELSE m.new_num::text || COALESCE(substring(e.key from '^-?[0-9]+(:.*)$'), '') END,
      CASE WHEN m.new_num IS NOT NULL AND e.key LIKE 'macrocycle-row:%'
           THEN e.value || jsonb_build_object('wrote', jsonb_build_object('macrocycleNum', m.new_num))
           ELSE e.value END)
    FROM jsonb_each(b."preImage") AS e
    LEFT JOIN unnest(users, programs, olds, news) AS m(u, p, old_num, new_num)
      ON m.u = b."userId" AND m.p = b."program"
     AND m.old_num::numeric = substring(e.key from key_number)::numeric
  )
  WHERE b."destination" = 'lift-records' AND b."userId" = ANY(users)
    AND EXISTS (
      SELECT 1 FROM jsonb_object_keys(b."preImage") AS k
      JOIN unnest(users, programs, olds) AS m(u, p, old_num)
        ON m.u = b."userId" AND m.p = b."program"
       AND m.old_num::numeric = substring(k from key_number)::numeric);
  GET DIAGNOSTICS batches = ROW_COUNT;

  RAISE NOTICE 'Moved % macrocycle numbers: % rows, % import batches', cardinality(olds), total, batches;
  RETURN total;
END;
$$;

CREATE OR REPLACE FUNCTION "macrocycle_unstarted_numbers"(only_user TEXT)
RETURNS TABLE ("userId" TEXT, "program" TEXT, num INTEGER, pos INTEGER)
LANGUAGE sql AS $$
  WITH top AS (
    SELECT m."userId", m."program", MAX(m."macrocycleNum") AS top FROM "macrocycle" AS m
    WHERE only_user IS NULL OR m."userId" = only_user GROUP BY 1, 2
  ),
  held AS (
    SELECT t."userId", t."program", t."macrocycleNum" FROM "lift_record" AS t WHERE only_user IS NULL OR t."userId" = only_user
    UNION SELECT t."userId", t."program", t."macrocycleNum" FROM "macrocycle_dashboard" AS t WHERE only_user IS NULL OR t."userId" = only_user
    UNION SELECT t."userId", t."program", t."macrocycleNum" FROM "workout_date_override" AS t WHERE only_user IS NULL OR t."userId" = only_user
    UNION SELECT t."userId", t."program", t."macrocycleNum" FROM "workout_skip_override" AS t WHERE only_user IS NULL OR t."userId" = only_user
    UNION SELECT t."userId", t."program", t."macrocycleNum" FROM "workout_lift_override" AS t WHERE only_user IS NULL OR t."userId" = only_user
    UNION SELECT t."userId", t."program", t."macrocycleNum" FROM "focus_day_state" AS t WHERE only_user IS NULL OR t."userId" = only_user
    UNION SELECT t."userId", t."program", t."macrocycleNum" FROM "macrocycle_scheduled_workout" AS t WHERE only_user IS NULL OR t."userId" = only_user
    UNION SELECT t."userId", t."program", t."macrocycleNum" FROM "workout_end_mark" AS t WHERE only_user IS NULL OR t."userId" = only_user
  )
  SELECT h."userId", h."program", h."macrocycleNum",
         ROW_NUMBER() OVER (PARTITION BY h."userId", h."program" ORDER BY h."macrocycleNum")::int
  FROM held AS h JOIN top AS t ON t."userId" = h."userId" AND t."program" = h."program"
  WHERE h."macrocycleNum" > t.top;
$$;
