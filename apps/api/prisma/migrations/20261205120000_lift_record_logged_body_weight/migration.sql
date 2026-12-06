-- The body weight, in lbs, the workout logger subtracted to store `weight` as the added load alone
-- (#1613). The logger stores a bodyweight lift's sets this way; an import stores the whole load, as
-- the sheets this app grew out of recorded it, and leaves this null. Not part of the natural key.
--
-- Rows stored before this migration carry no mark of where they came from, so they are classified
-- by what the logger needed to store an added load (the owner chose this rule on 2026-12-05). The
-- logger subtracts body weight only with a weigh-in in hand dated the workout's date, which its
-- gate writes while the workout is logged. So a set gets that weigh-in, in lbs, only when all of these hold, and every other row
-- stays null (whole load):
--
--   * the logger reads it as a bodyweight lift, resolving its name as `lookupLift` does:
--       - a reserved bodyweight spelling (`Dip`, `dip`, `Dips`, `Chin-up`, `chin-up`: slot-map
--         names, which always mean the built-in, whatever custom lift shares them);
--       - a non-reserved bodyweight spelling (`Pull-up`, `pull-up`, `Weighted Pull-ups`) that no
--         unflagged custom lift of the user's shares;
--       - or one of the user's custom lifts marked as bodyweight, stored by id, or by a name that
--         isn't reserved (a reserved name means the built-in, so a flagged custom `Squat` is a
--         squat).
--     `logged-body-weight-migration.spec.ts` checks these lists against the catalog;
--   * it was logged in a program's workout: not a non-cycle workout, and not a complex set, neither
--     of which subtracts body weight;
--   * it isn't a focus-block set: the logger never subtracts body weight from those, and nothing on
--     the row says which they are, so no set is filled on or after the start of a focus block of
--     the user's whose pool holds a bodyweight lift;
--   * it isn't certainly imported: not in an `imported` macrocycle, and not among the rows an
--     import batch records as created, under the current key or the date-less key batches used
--     before #884;
--   * the user has a weigh-in on the set's date, recorded within 14 days of it, as the gate records
--     one. A weigh-in entered long afterwards, such as a past weight from a history import, is no
--     sign the logger had it. 20261205100000_body_weight_per_lifter (#1627), which runs first,
--     leaves one weigh-in per user and date, the newest recorded, and drops `body_weight.program`,
--     so the match is on user and date alone.
--
-- A set whose date the lifter moved after the gate's weigh-in no longer shares its date, so it
-- stays null and reads as the whole load, as every set did before. An owner with no weigh-ins keeps
-- every row null.
--
-- Row-level security. The migrate job's role owns these tables but isn't a superuser or BYPASSRLS,
-- and each has FORCE ROW LEVEL SECURITY, which binds the owner too: with `app.current_user_id`
-- unset the UPDATE would see no row and still succeed, as 20261127000000 found. So FORCE is turned
-- off on the six tables the UPDATE reads, and back on after it. Prisma Migrate sends the file as
-- one query string, which PostgreSQL runs as one transaction, so a failure leaves FORCE on and
-- changes nothing.
--
-- Locking. The six tables are locked ACCESS EXCLUSIVE first, in one statement, before any other
-- statement, and held until commit; `lift_record`, which every request reads, is taken last, so the
-- app waits on it for the shortest time. `lock_timeout` bounds each wait: 40 seconds, as the
-- renumbering migrations chose, since an import holds its tables for up to 30 seconds. A request
-- holding one of the tables while it waits for another the migration holds can still deadlock it;
-- either failure rolls everything back, and `docs/deploy.md` ("If the logged body weight migration
-- fails") says how to retry.
--
-- The cheap tests (lift, complex, program, a weigh-in on the date) run first, in a materialized
-- CTE, so the focus-block test, which reads whole JSON values, runs only on the few rows that pass
-- them. The import-batch keys are expanded once, for the users those rows belong to, so each batch's
-- `preImage` is read once rather than once per row.

SET LOCAL lock_timeout = '40s';

LOCK TABLE "macrocycle", "import_batch", "focus_block", "custom_lift", "body_weight", "lift_record" IN ACCESS EXCLUSIVE MODE;

ALTER TABLE "lift_record" ADD COLUMN "loggedBodyWeight" DOUBLE PRECISION;

ALTER TABLE "lift_record" NO FORCE ROW LEVEL SECURITY;

ALTER TABLE "body_weight" NO FORCE ROW LEVEL SECURITY;

ALTER TABLE "custom_lift" NO FORCE ROW LEVEL SECURITY;

ALTER TABLE "focus_block" NO FORCE ROW LEVEL SECURITY;

ALTER TABLE "macrocycle" NO FORCE ROW LEVEL SECURITY;

ALTER TABLE "import_batch" NO FORCE ROW LEVEL SECURITY;

WITH "candidate" AS MATERIALIZED (
  SELECT lr."id", lr."userId", lr."program", lr."macrocycleNum", lr."workoutNum", lr."date", lr."lift",
    lr."setNum", lr."occurrence", (
      SELECT CASE WHEN bw."unit" = 'kg' THEN bw."weight" / 0.45359237 ELSE bw."weight" END
      FROM "body_weight" AS bw
      WHERE bw."userId" = lr."userId"
        AND bw."date" = lr."date"
        AND bw."createdAt" < lr."date" + INTERVAL '15 days'
      ORDER BY bw."createdAt" DESC
      LIMIT 1
    ) AS "bodyWeight"
  FROM "lift_record" AS lr
  WHERE lr."complex" IS NULL
    AND lr."program" <> 'non-cycle'
    AND (
      lr."lift" IN ('Dip', 'dip', 'Dips', 'Chin-up', 'chin-up')
      OR (
        lr."lift" IN ('Pull-up', 'pull-up', 'Weighted Pull-ups')
        AND NOT EXISTS (
          SELECT 1 FROM "custom_lift" AS cl
          WHERE cl."userId" = lr."userId"
            AND cl."name" = lr."lift"
            AND NOT cl."isBodyweightComponent"
        )
      )
      OR EXISTS (
        SELECT 1 FROM "custom_lift" AS cl
        WHERE cl."userId" = lr."userId"
          AND cl."isBodyweightComponent"
          AND (
            cl."id" = lr."lift"
            OR (
              cl."name" = lr."lift"
              AND lr."lift" NOT IN (
                'Squat', 'back-squat', 'Bench Press', 'bench-press', 'Deadlift', 'deadlift',
                'Overhead Press', 'overhead-press', 'Barbell Row', 'barbell-row', 'Chin-up', 'chin-up',
                'Cable Curls', 'cable-curl', 'Calf Raise', 'calf-raise', 'Dips', 'dip', 'Face Pulls',
                'face-pull', 'Cable Lat Raise', 'lateral-raise', 'Upright Row', 'upright-row',
                'Bench P.', 'BB Row', 'Dip', 'OH Press', 'OH Press-HV', 'CBL Curls', 'C. Lat Raise',
                'Lat Raise'
              )
            )
          )
      )
    )
), "batch_key" AS MATERIALIZED (
  SELECT ib."userId", ib."program", k."key"
  FROM "import_batch" AS ib
  CROSS JOIN LATERAL jsonb_object_keys(
    CASE WHEN jsonb_typeof(ib."preImage") = 'object' THEN ib."preImage" ELSE '{}'::jsonb END
  ) AS k("key")
  WHERE ib."userId" IN (SELECT c."userId" FROM "candidate" AS c WHERE c."bodyWeight" IS NOT NULL)
)
UPDATE "lift_record" AS lr
SET "loggedBodyWeight" = c."bodyWeight"
FROM "candidate" AS c
WHERE lr."id" = c."id"
  AND c."bodyWeight" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM "focus_block" AS fb
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(fb."pool") = 'array' THEN fb."pool" ELSE '[]'::jsonb END
    ) AS entry
    WHERE fb."userId" = c."userId"
      AND fb."start" <= c."date"
      AND (
        entry ->> 'lift' IN ('Dip', 'dip', 'Dips', 'Chin-up', 'chin-up', 'Pull-up', 'pull-up', 'Weighted Pull-ups')
        OR EXISTS (
          SELECT 1 FROM "custom_lift" AS cl
          WHERE cl."userId" = fb."userId"
            AND cl."isBodyweightComponent"
            AND (cl."name" = entry ->> 'lift' OR cl."id" = entry ->> 'lift')
        )
      )
  )
  AND NOT EXISTS (
    SELECT 1 FROM "macrocycle" AS m
    WHERE m."userId" = c."userId"
      AND m."program" = c."program"
      AND m."macrocycleNum" = c."macrocycleNum"
      AND m."origin" = 'imported'
  )
  AND NOT EXISTS (
    SELECT 1 FROM "batch_key" AS bk
    WHERE bk."userId" = c."userId"
      AND bk."program" = c."program"
      AND bk."key" = (
        c."macrocycleNum" || ':' || c."workoutNum" || ':' || to_char(c."date", 'YYYYMMDD') || ':' ||
        c."lift" || ':' || c."setNum" ||
        CASE WHEN c."occurrence" > 0 THEN '~' || c."occurrence" ELSE '' END
      )
  )
  AND NOT EXISTS (
    SELECT 1 FROM "batch_key" AS bk
    WHERE bk."userId" = c."userId"
      AND bk."program" = c."program"
      AND c."occurrence" = 0
      AND bk."key" = (c."macrocycleNum" || ':' || c."workoutNum" || ':' || c."lift" || ':' || c."setNum")
  );

ALTER TABLE "import_batch" FORCE ROW LEVEL SECURITY;

ALTER TABLE "macrocycle" FORCE ROW LEVEL SECURITY;

ALTER TABLE "focus_block" FORCE ROW LEVEL SECURITY;

ALTER TABLE "custom_lift" FORCE ROW LEVEL SECURITY;

ALTER TABLE "body_weight" FORCE ROW LEVEL SECURITY;

ALTER TABLE "lift_record" FORCE ROW LEVEL SECURITY;
