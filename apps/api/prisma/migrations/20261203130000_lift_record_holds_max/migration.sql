-- A set that never moves a training max (#1578): an extra set past the plan, a set of a lift
-- added for the day, or a set whose max the lifter decided at Finish workout. Every row stored
-- before this migration moves a max as it always did, so the default is false. Not part of the
-- natural key: it is still set N of its lift.
ALTER TABLE "lift_record" ADD COLUMN "holdsMax" BOOLEAN NOT NULL DEFAULT false;
