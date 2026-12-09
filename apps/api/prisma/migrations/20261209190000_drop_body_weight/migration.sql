-- Drops body_weight (#1867), which nothing has written since 20261208213000_body_measurement (#1864)
-- copied its rows into body_measurement.
--
-- Catch-up first: while that migration's deploy rolled out, the previous API revision still wrote
-- weigh-ins to body_weight. Copy the rows created after it finished, as kind weight, side none.
-- ON CONFLICT DO NOTHING: a value the new revision recorded for that date wins. Older rows are not
-- copied again: each was copied by #1864, and one missing from body_measurement now is a weigh-in
-- the lifter deleted. A change or deletion made in the deploy window is lost, as docs/deploy.md
-- says. createdAt is a timestamp without time zone written in UTC, so finished_at is read in UTC.
--
-- RLS: both tables have FORCE ROW LEVEL SECURITY, which binds the migrate job's role (the owner,
-- neither superuser nor BYPASSRLS) and would hide every row from it; lift it for the copy only.
--
-- One transaction: a failure changes nothing. To reverse it, run down.sql beside this file
-- (docs/deploy.md, "If the body_weight drop needs reversing"); Prisma runs only migration.sql.
SET LOCAL lock_timeout = '40s';

LOCK TABLE "body_weight" IN ACCESS EXCLUSIVE MODE;

ALTER TABLE "body_weight" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "body_measurement" NO FORCE ROW LEVEL SECURITY;

INSERT INTO "body_measurement" ("id", "userId", "date", "kind", "side", "value", "unit", "createdAt")
SELECT bw."id", bw."userId", bw."date", 'weight', 'none', bw."weight", bw."unit", bw."createdAt"
FROM "body_weight" AS bw
WHERE bw."createdAt" > (
  SELECT max("finished_at") AT TIME ZONE 'UTC'
  FROM "_prisma_migrations"
  WHERE "migration_name" = '20261208213000_body_measurement' AND "rolled_back_at" IS NULL
)
ON CONFLICT DO NOTHING;

ALTER TABLE "body_weight" FORCE ROW LEVEL SECURITY;
ALTER TABLE "body_measurement" FORCE ROW LEVEL SECURITY;

DROP TABLE "body_weight";
