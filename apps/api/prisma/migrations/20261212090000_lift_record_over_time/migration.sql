-- A set logged after its group's time cap ran out (#2066, docs/proposals/2026-12-10-timed-groups.md):
-- kept, but outside the zone, so the density progression doesn't count it. False for every row
-- stored before this migration, none of which was in a timed group.
ALTER TABLE "lift_record" ADD COLUMN "overTime" BOOLEAN NOT NULL DEFAULT false;
