-- Rewords macrocycle_lock_every_user's guard error and comment (#1238, PR #1231 twelfth review,
-- style notes 82 and 83). The error said FORCE ROW LEVEL SECURITY was on whenever
-- row_security_active() was true, which also holds for a role that isn't the owner, with FORCE
-- off. The comment still said "the nine tables" where macrocycle_forced_tables() is now the list.
--
-- A new migration because staging has applied 20261112000006.

-- Unchanged from 20261112000006 but for the error's wording.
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

COMMENT ON FUNCTION "macrocycle_lock_every_user"(TEXT, BOOLEAN) IS
  'Takes every user''s macrocycle lock, or only_user''s. Raises an error when row-level security applies to the caller on any of macrocycle_forced_tables(). wait_for_locks => false skips held locks, which is safe only while the caller holds the tables in macrocycle_forced_tables() (macrocycle_set_forced_rls(false) or an ALTER TABLE on them): then a request holding a lock has not used the tables, and waiting on it would deadlock.';
