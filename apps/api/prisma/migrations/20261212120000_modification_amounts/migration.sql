-- A lift modification can take an amount, such as a vest's pounds, and a set records it per
-- modification (#2156, docs/proposals/2026-12-10-modification-load-amounts.md, ADR-041).
-- Additive only: every existing row keeps working as "takes no amount".
--
-- Restore: nothing reads these columns but the amount feature, so undoing the migration is
--   ALTER TABLE "lift_record" DROP COLUMN "modificationAmounts";
--   ALTER TABLE "lift_modification" DROP COLUMN "takesAmount", DROP COLUMN "defaultAmount";
-- which loses only the recorded amounts. Row-level security needs no change: it keys on "userId".
ALTER TABLE "lift_modification"
  ADD COLUMN "takesAmount" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "defaultAmount" DOUBLE PRECISION;

ALTER TABLE "lift_modification"
  ADD CONSTRAINT "lift_modification_default_amount_check"
  CHECK ("defaultAmount" IS NULL OR ("takesAmount" AND "defaultAmount" >= 0));

ALTER TABLE "lift_record" ADD COLUMN "modificationAmounts" JSONB NOT NULL DEFAULT '{}';
