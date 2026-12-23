# Runbook: Move a lifter's history from one catalog lift to another

**Triggers:** a catalog lift is split in two, and history imported under the old id belongs to the new
one. First use: [#2845](https://github.com/merickvaughn/lifting-logbook/issues/2845), the owner's cable
sets moving from Lateral Raise (`lateral-raise`) to Cable Lateral Raise (`cable-lateral-raise`).
**Default severity:** SEV4. Until it runs, the moved lift's history and max show under the old lift.
**Dashboard:** none; the script prints what it changed.

---

## Symptom

The lifter's sets and training max for a lift show under another lift's name. Import stores a
built-in lift by its catalog id (#1118), and while the catalog had only one lift, every spelling went
to that id. Once a second lift exists, new imports of its spellings store the new id, but rows
already stored keep the old one.

## Why a plan, not a rule

An import keeps no record of the spelling a row came from: the batch pre-image keys rows by catalog
id, and notes don't name the lift. So the script can't tell which rows to move. Work that out from
the lifter's own source (for #2845, the `LIFT_RECORDS` and `TRAINING_MAXES` tabs of their logbook
sheets, matched to stored rows by date, set number and weight), then name each row in a plan file:

```json
{
  "userId": "<user id>",
  "from": "lateral-raise",
  "to": "cable-lateral-raise",
  "rows": {
    "liftRecord": ["<id>", "..."],
    "trainingMax": ["<id>"],
    "trainingMaxHistory": [],
    "customProgramSpec": []
  },
  "createFromMaxes": [{ "program": "<program id>", "weight": 15, "dateUpdated": "2024-06-29" }]
}
```

`createFromMaxes` puts back a max for `from` that an import overwrote, from the training-max batch's
pre-image (`before`). Leave it out when there's none. Keep the plan outside the repository: it holds
a user id. Rows that can't be told apart stay where they are; list them on the issue.

## Remediation

1. Check out a `main` that includes the release with the new catalog lift, and `npm ci`.
2. Connect as the migrator, following [`docs/deploy.md` → Connecting as the migrator](../deploy.md#connecting-as-the-migrator),
   and in place of its `psql` line run, from `apps/api`:

   ```bash
   DATABASE_URL="$MIGRATOR_URL" npx ts-node scripts/move-lift-history.ts --plan "$PLAN" --dry-run
   ```

   The dry run makes every change, reads it back, prints how many rows it would move per table, and
   rolls back. It refuses the whole plan, naming each problem, when a row is missing, belongs to
   another user, isn't on `from`, or would collide with a set or max already on `to`.
3. Post the counts on the issue and get the lifter's approval before the real run.
4. Apply, with a backup directory outside the repository that outlives the shell:

   ```bash
   DATABASE_URL="$MIGRATOR_URL" npx ts-node scripts/move-lift-history.ts --plan "$PLAN" --backup-dir "$HOME/move-lift-history"
   ```

   Before the first write it saves each row's id and lift, and the ids of the maxes it will create,
   to `move-lift-history-<time>.json.pending` in that directory, refusing to write if it can't, and
   drops `.pending` once the transaction commits. A file still ending `.pending` means the outcome
   is unknown: the run may have rolled back, or committed and died before the rename. Never delete
   it unread; check the rows, or run `--restore` with it, which is safe either way. The run takes
   one transaction scoped to the plan's user.
5. Check in the app, signed in as the lifter: the new lift lists the moved sets and max, and the old
   one keeps the rest.

### Undo

```bash
DATABASE_URL="$MIGRATOR_URL" npx ts-node scripts/move-lift-history.ts --restore "$HOME/move-lift-history/move-lift-history-<time>.json"
```

It puts each saved row back on the lift it had and deletes the maxes it created. Running it again
changes nothing.
