-- Weigh-ins belong to the lifter, one per date (#1627, proposal
-- docs/proposals/2026-12-03-body-weight-history.md). `program` goes, and a user has at most one
-- weigh-in per date. Where a user has more than one row for a date, today possible across
-- programs or by entering twice, the most recently created one is kept (ties broken by id, so the
-- result doesn't depend on scan order).
--
-- RLS: body_weight has FORCE ROW LEVEL SECURITY (20260819010947_add_body_weight), which binds the
-- table owner too. For a role that doesn't bypass RLS, a DELETE with app.current_user_id unset
-- matches no rows, and the unique index would then fail on the duplicates left behind. FORCE is
-- lifted for the one DELETE and restored after it, as in 20261111120000_focus_progression_types.
-- Prisma Migrate sends this file as one query string, which PostgreSQL runs as one transaction,
-- so a failure leaves FORCE on (ADR-039, Amendment 2).
--
-- Deploy window: the migration runs before the new API revision serves (ADR-027). Until it does,
-- the old revision's `/programs/:program/body-weight` routes fail, since their Prisma client still
-- reads `program`; the workout pages treat a failed body-weight read as no weigh-in. Rolling the
-- API back past this migration leaves those routes failing for good, and the rows deleted here and
-- their programs can't be restored (ADR-027: forward-only). Production had no body_weight rows for
-- the owner when this was written (the 2026-12-03 export's `bodyWeights` is empty).

ALTER TABLE "body_weight" NO FORCE ROW LEVEL SECURITY;

DELETE FROM "body_weight" AS older
USING "body_weight" AS newer
WHERE older."userId" = newer."userId"
  AND older."date" = newer."date"
  AND (newer."createdAt", newer."id") > (older."createdAt", older."id");

ALTER TABLE "body_weight" FORCE ROW LEVEL SECURITY;

DROP INDEX "body_weight_userId_program_idx";

ALTER TABLE "body_weight" DROP COLUMN "program";

CREATE UNIQUE INDEX "body_weight_userId_date_key" ON "body_weight"("userId", "date");
