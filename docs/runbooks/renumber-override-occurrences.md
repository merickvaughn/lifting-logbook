# Runbook: Renumber lift-override occurrences after #1637

**Triggers:** the release with PR [#1774](https://github.com/merickvaughn/lifting-logbook/pull/1774) ([#1637](https://github.com/merickvaughn/lifting-logbook/issues/1637)) has reached an environment. Run this once per environment, staging first.
**Default severity:** SEV3. Until it runs, a workout with a swap saved before the release can show a swapped slot's logged sets under the other slot of the same lift.
**Dashboard:** none; the script prints what it changed.

---

## Symptom

On a workout with a swap saved before #1637, to a lift the day also plans (Bench Press swapped to
Squat on a day that also plans Squat):

- the swapped slot and the day's own Squat show each other's logged sets;
- re-saving an older swap on the day renumbers another one.

Before #1637 each planned lift was numbered by its position (the nth Squat in the list), and sets
were stored under that number. #1637 numbers a lift by its identity: a spec lift is its nth spec
row, and a swap is the number stored on its row (`replacedByOccurrence`). A swap saved before the
release has no stored number, and its sets are under the old one.

## Likely causes

1. The release deployed and this runbook hasn't been run in that environment yet.
2. It ran, but skipped the workout. The script lists each workout whose sets it left alone, with the
   reason:
   - `already-new`: the workout has a change saved after the release;
   - `plan-differs`: the old and new plans list different lifts;
   - `logged-since-deploy`: an affected lift has a set dated on or after `--deployed-on`;
   - `occurrence-taken`: a moved set would land on a number that holds sets of its own.

   The swap's number is still backfilled in each case. Only the sets stay where they are.

## Diagnosis

Run the script with `--dry-run`. It reads, changes nothing, and prints how many workouts, swaps and
sets it would change, and each workout it would skip.

## Remediation

Run from `apps/api` as the migrator role, while nobody is using the app. The script works in one
transaction that turns FORCE ROW LEVEL SECURITY off on the tables `macrocycle_set_forced_rls`
covers and back on before it commits ([ADR-042](../adr/ADR-042-macrocycle-table-and-numbering.md)),
so it locks those tables until it finishes. It waits up to 40 seconds for each lock; if it times
out, nothing changed, so run it again once the app is idle.

1. Connect as the migrator, following [`docs/deploy.md` → Connecting as the migrator](../deploy.md#connecting-as-the-migrator).
   In place of the `psql` line, `cd ../../apps/api` and run the commands below with
   `DATABASE_URL="$MIGRATOR_URL"`. Build the workspace libraries first:
   `npx turbo run build --filter=@lifting-logbook/core --filter=@lifting-logbook/types`.
2. Dry run. `--deployed-on` is the day the release reached this environment, in UTC:

   ```bash
   DATABASE_URL="$MIGRATOR_URL" npx ts-node scripts/renumber-override-occurrences.ts --deployed-on <YYYY-MM-DD> --dry-run
   ```

   The first line it prints should read "Row-level security hid other users’ rows" in staging and
   production, where the migrator isn't a superuser. If the counts are all 0 where you expected
   workouts, stop: the script isn't seeing the rows.
3. Apply, keeping the backup somewhere that outlives the shell:

   ```bash
   DATABASE_URL="$MIGRATOR_URL" npx ts-node scripts/renumber-override-occurrences.ts --deployed-on <YYYY-MM-DD> --backup-dir <dir>
   ```

   Before it writes anything, it saves every row it will change, with its current value, to
   `<dir>/renumber-override-occurrences-<time>.json`. It refuses to write if it can't save that
   file, and never overwrites an earlier one. It reads every changed row back before committing,
   and a mismatch rolls the whole run back. `--user <userId>` limits a run to one user.
4. Check one affected workout in the app: each slot shows its own sets.
5. Running the apply again changes nothing: every swap it handled now has its number.

### Undo

```bash
DATABASE_URL="$MIGRATOR_URL" npx ts-node scripts/renumber-override-occurrences.ts --restore <dir>/renumber-override-occurrences-<time>.json
```

It puts back every value the backup holds, in one transaction, reads them back, and can be run
again safely. A swap saved after the apply isn't in the backup and keeps its number.

## Escalation

The repository owner. Keep the backup file until the owner agrees the run is good.
