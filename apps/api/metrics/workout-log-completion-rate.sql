-- The PRD's workout log completion rate (#2652; docs/spec/quality.md, quality-5): of the workouts
-- planned in a window, the percentage logged within 24 hours of the day they were planned for.
-- docs/runbooks/prd-metrics.md says how to run it against production.
--
-- Run with psql, giving the window's first and last planned days:
--   psql -X "$URL" -v from=2026-12-01 -v to=2026-12-31 -f apps/api/metrics/workout-log-completion-rate.sql
--
-- A planned workout is a macrocycle_scheduled_workout row, on the day a workout_date_override moved
-- it to, or else the day it fell due, unless a workout_skip_override skipped it or it falls after
-- its macrocycle's end. The window stops two days before today, so every workout in it has had its
-- 24 hours.
--
-- It counts as logged within 24 hours when its first set was saved before the end of the day after
-- its planned day. Days and save times are both UTC, so a lifter far from UTC can be judged up to
-- about half a day early or late. A workout with a set that has no save time is left out: one saved
-- before lift_record."createdAt" existed, or imported from a file, was logged at a time the app
-- doesn't know.
--
-- The day it fell due is "firstDueDate" (#2840): a row keeps it once that day has passed, so
-- re-dating a macrocycle or changing its length after a miss still counts the miss, while a re-date
-- before the day comes is a re-plan. A row saved before the column has none, and its due day is its
-- "scheduledDate". Re-dating with no workout schedule saved deletes the rows of unlogged workouts,
-- taking the macrocycle out of schedule mode, so those workouts are no longer planned at all.
--
-- The result is totals only, with no user column (CLAUDE.md Observability rule 5).

WITH planned AS (
  SELECT
    s."userId",
    s.program,
    s."macrocycleNum",
    s."workoutNum",
    COALESCE(o."newDate"::date, s."firstDueDate", s."scheduledDate") AS planned_date,
    m."endDate" AS macrocycle_end
  FROM macrocycle_scheduled_workout s
  LEFT JOIN workout_date_override o
    ON o."userId" = s."userId" AND o.program = s.program
   AND o."macrocycleNum" = s."macrocycleNum" AND o."workoutNum" = s."workoutNum"
  LEFT JOIN macrocycle m
    ON m."userId" = s."userId" AND m.program = s.program AND m."macrocycleNum" = s."macrocycleNum"
  WHERE NOT EXISTS (
    SELECT 1 FROM workout_skip_override k
    WHERE k."userId" = s."userId" AND k.program = s.program
      AND k."macrocycleNum" = s."macrocycleNum" AND k."workoutNum" = s."workoutNum"
  )
),
judged AS (
  SELECT p.planned_date, sets.first_saved, sets.untimed
  FROM planned p
  -- One pass over the workout's sets; a workout with none has no first save and isn't untimed.
  CROSS JOIN LATERAL (
    SELECT
      min(r."createdAt") AS first_saved,
      COALESCE(bool_or(r."createdAt" IS NULL), false) AS untimed
    FROM lift_record r
    WHERE r."userId" = p."userId" AND r.program = p.program
      AND r."macrocycleNum" = p."macrocycleNum" AND r."workoutNum" = p."workoutNum"
  ) sets
  WHERE p.planned_date >= :'from'::date
    AND p.planned_date <= LEAST(:'to'::date, (now() AT TIME ZONE 'UTC')::date - 2)
    AND (p.macrocycle_end IS NULL OR p.planned_date <= p.macrocycle_end)
)
SELECT
  count(*)::int AS planned,
  (count(*) FILTER (WHERE first_saved < planned_date + interval '2 days'))::int AS logged_within_24h,
  round(100.0 * count(*) FILTER (WHERE first_saved < planned_date + interval '2 days')
        / NULLIF(count(*), 0), 1)::float AS percent
FROM judged
WHERE NOT untimed;
