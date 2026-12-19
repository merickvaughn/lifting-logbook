-- Whether the lifter turned down the focus block a training phase suggests, and how far ahead the
-- Focus page suggests one (#2478, proposal docs/proposals/2026-12-13-strength-quality-focus.md,
-- section 4).
--
-- phase_stretch gains "focusSuggestionDismissed". Additive: every existing stretch reads as not
-- turned down. Adding a NOT NULL column with a constant default is catalog-only on PostgreSQL 11 and
-- later, so no row is rewritten.
--
-- user_settings gains "phaseSuggestionDays": how many days before a training phase starts the Focus
-- page suggests its block. Nullable, no default: null reads as 14. The CHECK mirrors the API's
-- limits (0 to 60), as "midThighDistanceCm" does (20261213200000_physique_measurement_kinds). Adding
-- the column and the CHECK needs no rewrite: a column with no value to check passes it at once.
--
-- Both changes take a brief ACCESS EXCLUSIVE lock, whose wait is bounded by lock_timeout. Row-level
-- security needs no change: it keys on "userId". The file runs as one transaction.
--
-- Deploy ordering (ADR-027): the old API revision never reads or writes either column, and inserts
-- through it take the default (false, null), so it runs unchanged against the migrated schema.
--
-- Rollback: down.sql in this directory drops both columns, losing only the dismissals and the
-- lifters' look-ahead choices.

SET LOCAL lock_timeout = '40s';

ALTER TABLE "phase_stretch" ADD COLUMN "focusSuggestionDismissed" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "user_settings" ADD COLUMN "phaseSuggestionDays" INTEGER;

ALTER TABLE "user_settings"
  ADD CONSTRAINT "user_settings_phaseSuggestionDays_check"
  CHECK ("phaseSuggestionDays" >= 0 AND "phaseSuggestionDays" <= 60);
