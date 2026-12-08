-- A set can belong to a superset or circuit, and can continue in drop or rest-pause stages (#1738,
-- docs/proposals/2026-12-06-grouped-and-staged-sets.md). `setGroup` is the group's label in its
-- workout (A, B, ...); `setStyle` is 'drop' or 'rest_pause'; `stages` is a JSON array of the stages
-- after the first, each { weight, reps, restSeconds? }. The row's own weight and reps are the first
-- stage. All three are null for an ordinary set, which is every row stored before this migration.
-- None is part of the natural key: a grouped or staged set is numbered like any other set.
ALTER TABLE "lift_record" ADD COLUMN "setGroup" TEXT;
ALTER TABLE "lift_record" ADD COLUMN "setStyle" TEXT;
ALTER TABLE "lift_record" ADD COLUMN "stages" JSONB;

-- A style and its stages are stored together or not at all, the style is one the app knows, and the
-- stages are a non-empty list. The app reads a row breaking any of these as an ordinary set, so a
-- write that broke one would otherwise be hidden on every read but a snapshot's.
ALTER TABLE "lift_record"
  ADD CONSTRAINT "lift_record_set_style_check" CHECK ("setStyle" IN ('drop', 'rest_pause'));
ALTER TABLE "lift_record"
  ADD CONSTRAINT "lift_record_set_style_stages_check" CHECK (("setStyle" IS NULL) = ("stages" IS NULL));
ALTER TABLE "lift_record"
  ADD CONSTRAINT "lift_record_stages_list_check"
  CHECK (jsonb_typeof("stages") = 'array' AND jsonb_array_length("stages") > 0);
