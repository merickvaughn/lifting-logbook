-- A focus block can last a macrocycle (#2672): period 'macrocycle', with the start date of the
-- macrocycle it lasts for and its last day as saved. The API replaces that last day on every read
-- with the macrocycle's last scheduled workout, once the macrocycle exists. The period list must
-- match FOCUS_PERIODS (packages/types/src/focus.ts).
--
-- Both new columns are nullable with no default, which is catalog-only, so no row is rewritten and
-- every existing block keeps its period with both columns null. The CHECKs scan focus_block (one row
-- per block a lifter set up) under an ACCESS EXCLUSIVE lock, bounded by lock_timeout. Row-level
-- security needs no change: it keys on "userId". The file runs as one transaction.
--
-- Deploy ordering (ADR-027): the old API revision never reads or writes the new columns, and
-- inserts through it leave them null with a period it knows, so it runs against the migrated
-- schema. It can't create a macrocycle block. It can read one made by the new revision while both
-- serve: it lists its period as 'macrocycle' but works out its dates as a custom month.
--
-- Rollback: down.sql in this directory, which refuses while any macrocycle block exists.

SET LOCAL lock_timeout = '40s';

ALTER TABLE "focus_block" ADD COLUMN "macrocycleStart" DATE;
ALTER TABLE "focus_block" ADD COLUMN "end" DATE;

ALTER TABLE "focus_block" DROP CONSTRAINT "focus_block_period_check";
ALTER TABLE "focus_block"
  ADD CONSTRAINT "focus_block_period_check" CHECK ("period" IN ('monthly', 'quarterly', 'macrocycle'));

-- Both dates with period 'macrocycle', neither with another period.
ALTER TABLE "focus_block"
  ADD CONSTRAINT "focus_block_macrocycle_dates_check" CHECK (
    ("period" = 'macrocycle') = ("macrocycleStart" IS NOT NULL)
    AND ("period" = 'macrocycle') = ("end" IS NOT NULL)
  );
