-- A skip's reason from a fixed list, and the lifter's compliance goal (#3436, part of #3339;
-- proposal docs/proposals/2026-12-30-program-compliance-tracking.md).
--
-- workout_skip_override gains "reasonCode": one of the six SKIP_REASONS in packages/types, which
-- the CHECK holds. Nullable, no default: every existing skip keeps a null code, and its free text
-- stays in "reason", where it now reads as the note (requirement-320).
--
-- user_settings gains "complianceGoal": the share of due workouts the lifter aims to do, a whole
-- percent. Nullable, no default: null reads as 90. The CHECK mirrors the API's limits (1 to 100), as
-- "phaseSuggestionDays" does (20261216070000_phase_focus_suggestion_dismissed).
--
-- Adding a nullable column and a CHECK needs no rewrite: a column with no value passes the CHECK
-- at once. Each takes a brief ACCESS EXCLUSIVE lock, whose wait is bounded by lock_timeout. Row-level
-- security needs no change: it keys on "userId". The file runs as one transaction.
--
-- Deploy ordering (ADR-027): the old API revision never reads or writes either column, and its
-- inserts leave them null, so it runs unchanged against the migrated schema.
--
-- Rollback: down.sql in this directory drops both columns, losing only the reasons chosen from the
-- list and the lifters' goals.

SET LOCAL lock_timeout = '40s';

ALTER TABLE "workout_skip_override" ADD COLUMN "reasonCode" TEXT;

ALTER TABLE "workout_skip_override"
  ADD CONSTRAINT "workout_skip_override_reasonCode_check"
  CHECK ("reasonCode" IN ('injury', 'excessive_fatigue', 'illness', 'travel', 'schedule_conflict', 'other'));

ALTER TABLE "user_settings" ADD COLUMN "complianceGoal" INTEGER;

ALTER TABLE "user_settings"
  ADD CONSTRAINT "user_settings_complianceGoal_check"
  CHECK ("complianceGoal" >= 1 AND "complianceGoal" <= 100);
