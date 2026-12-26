-- The second backfill of "workout_end_mark" (#2797, #2851). 20261223130000 marked every logged
-- workout ended when the API that reads the mark deployed. Until the web app that writes it
-- (Finish workout and End workout, #2851) deployed, the old web app went on logging sets with no
-- mark, so a workout logged in that gap would now read "Partly logged". This marks every logged
-- workout still without a mark, as the first backfill did, and runs at #2851's deploy.
--
-- It may mark a workout someone is logging during that deploy as ended; logging the rest and
-- finishing leaves it ended, as it should be (#2797's design record, accepted for a single-lifter
-- app with deploys the owner approves).
--
-- Row-level security, as in 20261223130000: the migrate job connects as the tables' owner, which is
-- neither superuser nor BYPASSRLS, and both "lift_record" and "workout_end_mark" have FORCE ROW
-- LEVEL SECURITY. With "app.current_user_id" unset the SELECT would read no row and the INSERT's
-- WITH CHECK would refuse every row, so FORCE is turned off on both for the INSERT and back on
-- after it. Prisma Migrate sends the file as one transaction, so a failure leaves FORCE on and
-- changes nothing.
--
-- Locks: turning FORCE off takes an ACCESS EXCLUSIVE lock on both tables until commit; 40s, as the
-- other "lift_record" migrations wait (ADR-042).
--
-- Rollback: down.sql in this directory changes nothing; see there.

SET LOCAL lock_timeout = '40s';

ALTER TABLE "lift_record" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "workout_end_mark" NO FORCE ROW LEVEL SECURITY;

INSERT INTO "workout_end_mark" ("id", "userId", "program", "macrocycleNum", "workoutNum", "endedAt")
SELECT gen_random_uuid()::text, "userId", "program", "macrocycleNum", "workoutNum",
       COALESCE(MAX("createdAt"), CURRENT_TIMESTAMP)
FROM "lift_record"
WHERE "program" <> 'non-cycle'
GROUP BY "userId", "program", "macrocycleNum", "workoutNum"
ON CONFLICT ("userId", "program", "macrocycleNum", "workoutNum") DO NOTHING;

ALTER TABLE "workout_end_mark" FORCE ROW LEVEL SECURITY;
ALTER TABLE "lift_record" FORCE ROW LEVEL SECURITY;
