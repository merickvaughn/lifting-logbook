# Runbook: Database Restore

**Triggers:** data lost or corrupted (a bad migration, a bad write, a user reporting missing
records); the Cloud SQL instance deleted or unusable; a scheduled export failing
**Default severity:** SEV1 when production data is lost; SEV3 for a failed export or a drill
**Dashboard:** Google Cloud console → SQL → the instance → Operations and Backups;
Cloud Storage → `<project>-sql-exports`

---

## Recovery objectives

The instance is single-zone (`db_availability_type = ZONAL`, #860), so these backups are what
protect the data. Each objective names the mechanism that meets it.

| # | Environment | Loss | Mechanism | RPO (data lost at most) | RTO (time to restore) |
|---|---|---|---|---|---|
| 1 | production | anything within the last 7 days, instance still present | point-in-time recovery (transaction logs, 7 days) | about 5 minutes | 1 hour |
| 2 | production | instance intact, problem older than 7 days, or one table or user to recover | nightly logical export (`daily/`, 30 days; `weekly/`, 90; `monthly/`, 1 year) | 24 hours | 2 hours |
| 3 | production | instance deleted | logical export, imported into a new instance | 24 hours | 4 hours |
| 4 | staging | any | managed backup (2 kept) or logical export; no point-in-time recovery | 24 hours | 4 hours |

The RTO figures are targets. The staging drill on #946 measured the real times, recorded on that
issue. Update this table if a drill misses one.

**What survives what.** Managed backups and point-in-time recovery live with the instance, so
deleting the instance removes them. The logical exports live in the bucket
`<project>-sql-exports`, which `infra/terraform/sql-exports.tf` creates outside the instance.
Losing the whole GCP project loses both, and nothing here covers that.

## Symptom

- Rows a user expects are missing, or a migration rewrote data wrongly
- `gcloud sql instances describe` returns `NOT_FOUND`, or the instance is stuck in `FAILED`
- A scheduled export failed: an `EXPORT` operation with `status: DONE` and an `error`, or no new
  object version in the bucket for over a day

## Likely causes

1. A migration or a code change wrote or deleted the wrong rows
2. A manual SQL session against the wrong database
3. Instance loss: deleted by mistake (staging has no deletion protection) or a zone failure
4. Export failure: another operation (backup, maintenance, import) was running when every retry
   ran, or the instance's service agent lost its role on the bucket

## Diagnosis

Set the environment first. Every command below uses these.

```bash
PROJECT=lifting-logbook-prod          # or lifting-logbook-staging
INSTANCE=$(gcloud sql instances list --project="$PROJECT" --format='value(name)' --filter='name~-db-')
BUCKET="$PROJECT-sql-exports"
```

1. **When did the damage start?** Find the first bad write or the migration's time in Loki
   (`{service_name="lifting-logbook-api"}`) or with `git log` and the deploy history. That time
   decides the mechanism: within 7 days in production is point-in-time recovery; otherwise a
   logical export.
2. **What backups exist?**
   ```bash
   gcloud sql backups list --instance="$INSTANCE" --project="$PROJECT"
   gcloud storage ls --all-versions --long "gs://$BUCKET/daily/" "gs://$BUCKET/weekly/" "gs://$BUCKET/monthly/"
   ```
   Each export overwrites its tier's object, so earlier exports are the older generations in
   that listing (the `#<generation>` suffix), dated by their creation time.
3. **Are exports running?**
   ```bash
   gcloud sql operations list --instance="$INSTANCE" --project="$PROJECT" --filter='operationType=EXPORT' --limit=12
   gcloud scheduler jobs list --project="$PROJECT" --location=us-central1
   ```
   Six jobs run: `sql-export-<daily|weekly|monthly>-<database>`, for `lifting_logbook` and
   `lifting_logbook_system`. A job's last attempt succeeding means only that the export *started*;
   the operation list shows whether it finished.

## Remediation

Restore into something new first, check it, then replace the live data. Restoring straight over
the live instance discards everything written since the restore point and can't be undone.

### A. Point-in-time recovery (production, damage within 7 days)

1. Clone the instance to just before the damage. The clone is a new instance; the live one is
   untouched.
   ```bash
   gcloud sql instances clone "$INSTANCE" "$INSTANCE-pitr" --project="$PROJECT" \
     --point-in-time='2026-12-10T11:59:00Z'
   ```
2. Check the clone: connect through Cloud SQL Studio in the console, or export one table, and
   confirm the missing rows are there.
3. Move the data back with a logical export of the clone (procedure C, using `$INSTANCE-pitr` as
   the source and `gs://$BUCKET/restore/` as the path), imported into the live instance. For a
   whole-database rollback, import into a new database and swap, as in C.
4. Delete the clone once the live data is right:
   `gcloud sql instances delete "$INSTANCE-pitr" --project="$PROJECT"`.

### B. Restore a managed backup

Use it when the whole instance should go back to a backup, for example after a failed migration on
staging.

1. Pick the backup from Diagnosis step 2, then restore it. Restoring onto the live instance
   replaces all its data:
   ```bash
   gcloud sql backups restore BACKUP_ID --restore-instance="$INSTANCE" --project="$PROJECT"
   ```
   To restore into a scratch instance instead, create one with the same version and tier first
   (`gcloud sql instances create "$INSTANCE-restore" --database-version=POSTGRES_15 --tier="$(gcloud sql instances describe "$INSTANCE" --project="$PROJECT" --format='value(settings.tier)')" --region=us-central1 --project="$PROJECT"`)
   and pass it as `--restore-instance`, with `--backup-instance="$INSTANCE"`.
2. Check the API's `/health` and a page that reads data. The app's passwords and roles come back
   with the backup, so no secret changes are needed for an in-place restore.

### C. Restore a logical export

Works with the instance present or rebuilt, and can recover one database or one table.

1. Copy the generation you want to a path the lifecycle rules don't touch (the import takes a
   plain object name):
   ```bash
   gcloud storage cp "gs://$BUCKET/daily/lifting_logbook.sql.gz#GENERATION" "gs://$BUCKET/restore/lifting_logbook.sql.gz"
   ```
2. Import into a new, empty database on the instance:
   ```bash
   gcloud sql databases create lifting_logbook_restore --instance="$INSTANCE" --project="$PROJECT"
   gcloud sql import sql "$INSTANCE" "gs://$BUCKET/restore/lifting_logbook.sql.gz" \
     --database=lifting_logbook_restore --user=lifting-logbook-app --project="$PROJECT"
   ```
   `--user` matters: the dump sets each table's owner to `lifting-logbook-app`, and the default
   import user isn't a member of that role, so without it the import stops at
   `must be member of role "lifting-logbook-app"` (found in the #946 drill).
3. Check it, then either copy the needed rows into `lifting_logbook`, or, for a full rollback,
   swap the databases. Connect to the `postgres` database as the `lifting-logbook-app` user
   (Cloud SQL Studio in the console) and run the swap. The API's open connections are cut, so
   requests fail for the few seconds it takes; no Cloud Run change is needed.
   ```sql
   ALTER DATABASE lifting_logbook WITH ALLOW_CONNECTIONS false;
   SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'lifting_logbook';
   ALTER DATABASE lifting_logbook RENAME TO lifting_logbook_bad;
   ALTER DATABASE lifting_logbook_restore RENAME TO lifting_logbook;
   ```
4. If the instance is gone, create a new one before importing. Its name ends in
   `random_id.db_suffix`, which is still in Terraform state, and Cloud SQL won't reuse a deleted
   instance's name for up to a week, so replace the suffix too. This runs outside CI, as a project
   owner with the environment's backend (see [`docs/deploy.md`](../deploy.md)):
   ```bash
   terraform apply -var-file=terraform.tfvars.<env> -replace=random_id.db_suffix
   ```
   The export bucket survives this. Re-run the `INSTANCE=` line from Diagnosis to pick up the new
   name, then import into the new instance's empty `lifting_logbook` database. The secrets holding
   the database URLs are rebuilt by the same apply; redeploy the API so it reads them.
5. Delete `gs://$BUCKET/restore/` and any `_bad` or `_restore` database when done.

## Escalation

The instance, the bucket and the backups are the owner's GCP projects; there is no second
operator. If a restore fails, open a Google Cloud support case from the console naming the
instance and the operation ID from `gcloud sql operations list`, and record the incident on the
issue tracker. See [`docs/operations/on-call.md`](../operations/on-call.md).
