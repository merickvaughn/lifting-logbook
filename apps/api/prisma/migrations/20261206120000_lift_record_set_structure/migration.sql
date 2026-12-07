-- A set can belong to a superset or circuit, and can continue in drop or rest-pause stages (#1738,
-- docs/proposals/2026-12-06-grouped-and-staged-sets.md). `setGroup` is the group's label in its
-- workout (A, B, ...); `setStyle` is 'drop' or 'rest_pause'; `stages` is a JSON array of the stages
-- after the first, each { weight, reps, restSeconds? }. The row's own weight and reps are the first
-- stage. All three are null for an ordinary set, which is every row stored before this migration.
-- None is part of the natural key: a grouped or staged set is numbered like any other set.
ALTER TABLE "lift_record" ADD COLUMN "setGroup" TEXT;
ALTER TABLE "lift_record" ADD COLUMN "setStyle" TEXT;
ALTER TABLE "lift_record" ADD COLUMN "stages" JSONB;
