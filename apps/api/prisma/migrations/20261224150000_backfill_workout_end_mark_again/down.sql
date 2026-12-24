-- Rollback for 20261224150000_backfill_workout_end_mark_again: nothing to undo. The marks it adds
-- can't be told from marks Finish workout or End workout wrote, and deleting them would turn ended
-- workouts back into partly logged ones. Rolling back the table itself is
-- 20261223130000_add_workout_end_mark/down.sql.
SELECT 1;
