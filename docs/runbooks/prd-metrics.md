# Measuring the PRD success metrics

How each success metric in [`docs/PRD.md`](../PRD.md#success-metrics) is measured, and how to run
the one that needs production data ([#2652](https://github.com/merickvaughn/lifting-logbook/issues/2652)).
The specification catalogue holds the same metrics as [quality-4 to quality-9](../spec/quality.md).

| # | Metric | How it is measured |
|---|---|---|
| 1 | Workout log completion rate | The query below, against the production database |
| 2 | Time to log a workout | Not measured; [the PRD](../PRD.md#success-metrics) says why |
| 3 | Data loss incidents | Review of the incident records in the [on-call guide](../operations/on-call.md)'s template |
| 4 | Mobile availability | Not measured until the mobile offline queue exists ([#2809](https://github.com/merickvaughn/lifting-logbook/issues/2809)) |
| 5 | Training max updated correctly | The tests in `packages/core/tests/core/services/maxes/`, which CI runs |

## Workout log completion rate

[`apps/api/metrics/workout-log-completion-rate.sql`](../../apps/api/metrics/workout-log-completion-rate.sql)
returns, for the planned days in a window, how many workouts were planned, how many were logged
within 24 hours of their planned day, and the percentage. The target is at least 90%. The file's
header says what counts as planned and as logged; in short:

- A workout counts on the day it was moved to, and not at all if it was skipped or falls after its
  macrocycle ended.
- Logged within 24 hours means its first set was saved before the end of the day after its planned
  day. Planned days and save times are both UTC, so a lifter far from UTC can be judged up to about
  half a day early or late.
- Sets record when they were saved only since `20261223120000_lift_record_created_at`. A workout
  with a set saved before that is left out, so start the window after that migration reached
  production.
- The window stops two days before today, so every workout in it has had its 24 hours.

The result is three totals with no user column. Don't add one: telemetry and reports carry a lifter
only as `user_tag` (CLAUDE.md, Observability rule 5), and the database can't compute it.

### Running it against production

Connect as the migrator the way [`docs/deploy.md`](../deploy.md#connecting-as-the-migrator) says, and
run the command below in place of its last `psql` line. Run it from the repo root, since `-f` names
the query file.

The migrator sees no rows while FORCE ROW LEVEL SECURITY is on, so the command turns it off for the
five tables the query reads, in a transaction that ends in `ROLLBACK`, which puts it back and
changes nothing else. It holds those tables exclusively while the query runs (well under a second
at today's size), so pages that read them wait that long; each table's wait for its lock is capped
at one second, and if one gives up, nothing has changed: run it again. A result of `planned` 0 for a
window with planned workouts means FORCE was still on.

```bash
psql -X "$MIGRATOR_URL" -v ON_ERROR_STOP=1 -v from=2026-12-24 -v to=2027-01-31 \
  -c "BEGIN" \
  -c "SET LOCAL lock_timeout = '1s'" \
  -c "ALTER TABLE lift_record NO FORCE ROW LEVEL SECURITY" \
  -c "ALTER TABLE macrocycle NO FORCE ROW LEVEL SECURITY" \
  -c "ALTER TABLE macrocycle_scheduled_workout NO FORCE ROW LEVEL SECURITY" \
  -c "ALTER TABLE workout_date_override NO FORCE ROW LEVEL SECURITY" \
  -c "ALTER TABLE workout_skip_override NO FORCE ROW LEVEL SECURITY" \
  -f apps/api/metrics/workout-log-completion-rate.sql \
  -c "ROLLBACK"
```

Set `from` and `to` to the window's first and last planned days. psql runs the `-c` and `-f`
options in order in one session ([psql](https://www.postgresql.org/docs/current/app-psql.html)).
[`workout-log-completion-rate.db.e2e.spec.ts`](../../apps/api/src/metrics/workout-log-completion-rate.db.e2e.spec.ts)
runs the query on a test database, and reads the table list above from this file to check that the
migrator sees every lifter's rows with exactly those tables switched.
