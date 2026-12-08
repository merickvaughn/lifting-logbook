# Runbook: Renumber lift-override occurrences after #1637

**Triggers:** the release with PR [#1774](https://github.com/merickvaughn/lifting-logbook/pull/1774) ([#1637](https://github.com/merickvaughn/lifting-logbook/issues/1637)) has reached an environment. Run this once per environment, staging first.
**Default severity:** SEV3. Until it runs, a workout with a swap saved before the release can show a swapped slot's logged sets under the other slot of the same lift.
**Dashboard:** none; the script prints what it changed.

---

## Symptom

On a workout with a swap saved before #1637, to a lift the day also plans (Bench Press swapped to
Squat on a day that also plans Squat):

- the swapped slot and the day's own Squat show each other's logged sets;
- re-saving an older swap on the day renumbers another one;
- on a day that plans a lift twice, a swap or removal saved before the release now changes only
  the first of the two, where it used to change both.

Before #1637 each planned lift was numbered by its position (the nth Squat in the list), and sets
were stored under that number. #1637 numbers a lift by its identity: a spec lift is its nth spec
row, and a swap is the number stored on its row (`replacedByOccurrence`). A swap saved before the
release has no stored number, and its sets are under the old one. And a swap or removal saved
before the release acted on every occurrence of its lift; now a row acts on one, so the script
adds a row for each other occurrence it acted on. An added row's id is the original's with
`~01`, `~02`… on the end.

## Likely causes

1. The release deployed and this runbook hasn't been run in that environment yet.
2. It ran, but skipped the workout. The script lists each workout whose sets it left alone, with the
   reason:
   - `already-new`: the workout has a change saved after the release (a removal written on or
     after `--deployed-on` counts as one);
   - `plan-differs`: two of the workout's override rows have the same write time, so the order
     they applied in isn't known and the old plan can't be rebuilt;
   - `logged-since-deploy`: an affected lift has a set dated on or after `--deployed-on`;
   - `occurrence-taken`: a moved set would land on a number that holds sets of its own;
   - `in-import-batch`: a set it would move is one an import's undo finds by its key, which
     holds the number.

   The swap's number is still backfilled in each case. Only the sets stay where they are, and no
   rows are added.
3. Data from before the release came back after the run: a snapshot restore, or an import undo
   that put back override rows or sets. Run the script again; it handles only what still needs it.
   One case it can't: an import undo re-saves the overrides it removed with the time of the undo,
   so a removal it puts back counts as new and its workout is reported as `already-new`. If that
   workout lists the removed lift twice, the removal now drops only the first; ask the lifter
   which they meant and fix it in the app.

## Diagnosis

Run the script with `--dry-run`. It makes every change in a transaction it then rolls back, and
prints how many workouts, swaps, rows and sets it would change, and each workout it would skip. It
takes the same table locks as the apply (below), so run it while nobody is using the app too.

## Remediation

Run it as soon as the release has deployed, while nobody is using the app: anything saved in
between may already use the new numbers, and the script can only tell by date. The script works
in one transaction that turns FORCE ROW LEVEL SECURITY off on the tables `macrocycle_set_forced_rls`
covers and back on before it commits ([ADR-042](../adr/ADR-042-macrocycle-table-and-numbering.md)),
so it locks those tables until it finishes. It waits up to 40 seconds for each lock, and the
whole transaction may take up to 5 minutes. If either runs out, it rolls back and nothing changed;
run it again once the app is idle.

`--deployed-on` is the **day before** the release reached this environment, in UTC. The script
treats a set dated on or after that day, or a removal written on or after it, as saved under the
new numbers and leaves it alone, so an earlier date only skips more.

1. Before connecting, so the connection isn't left open while it builds: check out an up-to-date
   `main` that includes the deployed commit, install (which also generates the Prisma client with
   the new column), and build the workspace libraries. From the repo root:

   ```bash
   git switch main && git pull --ff-only && npm ci
   npx turbo run build --filter=@lifting-logbook/core --filter=@lifting-logbook/types
   ```

2. Connect as the migrator, following [`docs/deploy.md` → Connecting as the migrator](../deploy.md#connecting-as-the-migrator),
   and in place of its `psql` line put the lines below. They run the dry run, wait for you to
   read it, then apply, and save both outputs. Set the date, and a backup directory outside the
   repository that outlives the shell (`--backup-dir` is required to apply: the backup is the only
   way back). If Prisma reports a TLS or SSL error through the proxy, add `?sslmode=disable` to
   `MIGRATOR_URL`, as that section says for `psql`.

   ```bash
     cd ../../apps/api
     DEPLOYED_ON=<YYYY-MM-DD> BACKUP_DIR="$HOME/renumber-override-occurrences"
     mkdir -p "$BACKUP_DIR"
     STAMP=$(date -u +%Y%m%dT%H%M%SZ)
     DATABASE_URL="$MIGRATOR_URL" npx ts-node scripts/renumber-override-occurrences.ts \
       --deployed-on "$DEPLOYED_ON" --dry-run 2>&1 | tee "$BACKUP_DIR/dry-run-$STAMP.log"
     read -r -p "Apply? [y/N] " ok
     case "$ok" in
       y|Y|yes) DATABASE_URL="$MIGRATOR_URL" npx ts-node scripts/renumber-override-occurrences.ts \
                  --deployed-on "$DEPLOYED_ON" --backup-dir "$BACKUP_DIR" 2>&1 | tee "$BACKUP_DIR/apply-$STAMP.log" ;;
       *) echo "Not applied." ;;
     esac
   ```

   The dry run's first line should read "Row-level security hid other users’ rows" in staging
   and production, where the migrator isn't a superuser. If its counts are all 0 where you
   expected workouts, answer no: the script isn't seeing the rows. The dry run makes every write
   and reads it back before rolling back, so the time it prints is the apply's; if it's over two
   minutes, answer no and run it per user with `--user`.

   Before the apply writes anything, it saves every row it will change, with its current value,
   and the ids of the rows it will add, to `$BACKUP_DIR/renumber-override-occurrences-<time>.json.pending`,
   and drops the `.pending` once the transaction commits: a file still ending `.pending`
   describes a run that rolled back, and can be deleted. It refuses to write if it can't save
   that file, and never overwrites an earlier one. It checks its options before connecting, so a
   mistyped command fails without touching the database. It reads
   every changed row back before committing, and a mismatch rolls the whole run back.
   `--user <userId>` limits a run to one user.
3. Check one affected workout in the app: each slot shows its own sets.
4. Running the apply again changes nothing: every workout it handled now plans as it did before
   the release.

### Undo

```bash
  cd ../../apps/api
  BACKUP_DIR="$HOME/renumber-override-occurrences"
  DATABASE_URL="$MIGRATOR_URL" npx ts-node scripts/renumber-override-occurrences.ts \
    --restore "$BACKUP_DIR/renumber-override-occurrences-<time>.json" 2>&1 | tee "$BACKUP_DIR/restore-$(date -u +%Y%m%dT%H%M%SZ).log"
```

Connect as in step 2 and put these lines in place of the `psql` line. Like the apply, it locks
the tables until it finishes, so run it while nobody is using the app. In one
transaction it deletes the rows the apply added, then puts back every value the backup holds that
it still can, reads them back, and can be run again safely. The app keeps changing rows after
the apply, so it skips, and prints, a row that no longer exists (a swap re-saved or removed, a set
deleted) and a row whose old number another row now holds; the log keeps that list for follow-up.
A swap saved after the apply isn't in the backup and keeps its number.

## Escalation

The repository owner. Keep the backup file until the owner agrees the run is good.
