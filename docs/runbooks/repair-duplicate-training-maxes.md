# Runbook: Repair two training maxes for one lift in an account

**Triggers:** an account holds two or more training maxes for one catalog lift in one program, one
under each spelling (`Back Squat` beside `Squat`). Before #3303's fix, a training-max import stored a
file's other spelling as a second max instead of writing over the stored one
([#3513](https://github.com/merickvaughn/lifting-logbook/issues/3513)). First use: the owner's
account ([#3558](https://github.com/merickvaughn/lifting-logbook/issues/3558)).
**Default severity:** SEV4. Until it runs, the Training Maxes page lists the lift twice and a program
reads whichever max matches its slot's spelling.
**Dashboard:** none; the script prints what it changed.

---

## Why a plan, not a rule

No rule picks the right max: the newer one may come from an old file, and the heavier one may be a
typo. The lifter decides each pair. The script lists the pairs, the lifter writes the id of the max
to keep, and the script deletes the others.

The kept max keeps its spelling. Since #3303's fix, an import writes over the lift's stored max
whatever spelling the file uses, so the spelling needs no change. Training-max history is left alone:
past values stay true under either spelling.

## Remediation

Each step that reads or writes production waits on the owner's go-ahead. The plan file holds a user
id: keep it, and the backup, outside the repository.

1. Check out `main` and `npm ci`.
2. Connect as the migrator, following [`docs/deploy.md` → Connecting as the migrator](../deploy.md#connecting-as-the-migrator),
   and in place of its `psql` line run, from `apps/api`:

   ```bash
   DATABASE_URL="$MIGRATOR_URL" npx ts-node scripts/repair-duplicate-training-maxes.ts --make-plan --user "$USER_ID" --out "$PLAN"
   ```

   It reads the user's maxes in a transaction that rolls back, and writes nothing to the database.
   It refuses to overwrite an existing plan file. The file lists each pair with each max's id,
   spelling, weight and date, oldest first, and `"keep": ""`:

   ```json
   {
     "userId": "<user id>",
     "madeAt": "2027-01-01T12:00:00.000Z",
     "pairs": [
       {
         "program": "<program>",
         "catalogLift": "back-squat",
         "maxes": [
           { "id": "<id>", "lift": "Squat", "weight": 325, "dateUpdated": "2026-10-01T00:00:00.000Z" },
           { "id": "<id>", "lift": "Back Squat", "weight": 305, "dateUpdated": "2026-11-02T00:00:00.000Z" }
         ],
         "keep": ""
       }
     ]
   }
   ```

3. The lifter fills in each `keep` with the id of the max to keep and approves the file.
4. Dry-run:

   ```bash
   DATABASE_URL="$MIGRATOR_URL" npx ts-node scripts/repair-duplicate-training-maxes.ts --plan "$PLAN" --dry-run
   ```

   It makes every deletion, reads it back, prints how many it would delete and keep, and rolls
   back. It refuses the whole plan, naming each problem, when a `keep` is empty or isn't one of its
   pair's ids, or a listed max is missing, belongs to another user, or has changed spelling, weight
   or date since the plan was made. On a change, make a new plan; don't edit the old one to match.
5. Apply, with a backup directory outside the repository that outlives the shell:

   ```bash
   DATABASE_URL="$MIGRATOR_URL" npx ts-node scripts/repair-duplicate-training-maxes.ts --plan "$PLAN" --backup-dir "$HOME/repair-duplicate-training-maxes"
   ```

   Before the first delete it saves every row it will delete, whole, to
   `repair-duplicate-training-maxes-<time>.json.pending`, refusing to write if it can't, and drops
   `.pending` once the transaction commits. A file still ending `.pending` means the outcome is
   unknown; never delete it unread. Check the maxes, or run `--restore` with it, which is safe
   either way.
6. Check in the app, signed in as the lifter: the Training Maxes page lists each lift once, at the
   kept weight.

### Undo

```bash
DATABASE_URL="$MIGRATOR_URL" npx ts-node scripts/repair-duplicate-training-maxes.ts --restore "$HOME/repair-duplicate-training-maxes/repair-duplicate-training-maxes-<time>.json"
```

It re-creates each deleted max with its id, spelling, weight and date. Running it again changes
nothing. It refuses, naming the max, when the lifter has since saved a new max under a deleted
spelling; decide with the lifter which to keep before going further.
