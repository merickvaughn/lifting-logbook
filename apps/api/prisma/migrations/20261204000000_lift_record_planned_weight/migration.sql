-- The weight the plan had for the set when it was logged, in the terms `weight` is in (lbs; the
-- added load for a bodyweight lift) (#1609). Finish workout's max reset compares a set with it
-- rather than with a plan rebuilt from today's training max. Null for a set with no plan slot (an
-- extra set, a lift added for the day, an imported set) and for every row stored before this
-- migration. Not part of the natural key.
ALTER TABLE "lift_record" ADD COLUMN "plannedWeight" DOUBLE PRECISION;
