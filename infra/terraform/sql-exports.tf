# ─── Cloud SQL logical exports to GCS (#946) ─────────────────────────────────
# The managed backups in main.tf live with the instance: deleting it takes them too, and they keep
# at most 7 days. These exports are portable pg_dump files in a bucket the instance doesn't own,
# kept daily for 30 days, weekly for 90 and monthly for a year. Restore procedures, RPO and RTO:
# docs/runbooks/database-restore.md.
#
# Each export writes to a fixed name per tier and database (daily/lifting_logbook.sql.gz, ...).
# Bucket versioning keeps the previous exports as noncurrent versions, and the lifecycle rules
# below delete a noncurrent version once its tier's retention has passed. So the newest export of
# every tier is always kept, whatever its age, and no job needs a dated file name, which Cloud
# Scheduler can't template.
#
# The bucket is in the environment's own project, so losing the project still loses it. It
# protects against losing the instance, a bad migration and slow-to-notice corruption.

locals {
  # Retention in days of a noncurrent (replaced) export, per tier.
  sql_export_tiers = {
    daily   = { schedule_hour = 3, schedule_rest = "* * *", retain_days = 30 }
    weekly  = { schedule_hour = 4, schedule_rest = "* * 0", retain_days = 90 }
    monthly = { schedule_hour = 5, schedule_rest = "1 * *", retain_days = 365 }
  }

  # Cloud SQL runs one export at a time per instance, so the second database starts 30 minutes
  # after the first. The PostgreSQL SQL export takes one database per call.
  sql_export_databases = {
    (google_sql_database.app.name)    = 17
    (google_sql_database.system.name) = 47
  }

  sql_export_jobs = {
    for pair in setproduct(keys(local.sql_export_tiers), keys(local.sql_export_databases)) :
    "${pair[0]}-${pair[1]}" => {
      tier     = pair[0]
      database = pair[1]
      schedule = "${local.sql_export_databases[pair[1]]} ${local.sql_export_tiers[pair[0]].schedule_hour} ${local.sql_export_tiers[pair[0]].schedule_rest}"
    }
  }
}

resource "google_project_service" "cloud_scheduler" {
  project                    = var.project_id
  service                    = "cloudscheduler.googleapis.com"
  disable_dependent_services = false
  disable_on_destroy         = false
}

resource "google_storage_bucket" "sql_exports" {
  name     = "${var.project_id}-sql-exports"
  location = var.region

  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  versioning {
    enabled = true
  }

  dynamic "lifecycle_rule" {
    for_each = local.sql_export_tiers
    content {
      condition {
        matches_prefix             = ["${lifecycle_rule.key}/"]
        with_state                 = "ARCHIVED"
        days_since_noncurrent_time = lifecycle_rule.value.retain_days
      }
      action {
        type = "Delete"
      }
    }
  }

  # A teardown must empty the bucket deliberately; an apply never deletes exports.
  force_destroy = false
}

# The instance's own service agent writes the export and reads it back on import. objectAdmin
# because each export overwrites the tier's object (a delete of the current version), on this
# bucket only.
resource "google_storage_bucket_iam_member" "sql_exports_instance" {
  bucket = google_storage_bucket.sql_exports.name
  role   = "roles/storage.objectAdmin"
  member = "serviceAccount:${google_sql_database_instance.main.service_account_email_address}"
}

# Cloud Scheduler calls the Cloud SQL Admin API as this account. It can start an export and nothing
# else: Cloud SQL has no instance-level IAM, and every predefined role with export also edits the
# instance.
resource "google_service_account" "sql_export_scheduler" {
  account_id   = "sql-export-scheduler"
  display_name = "${var.app_name} Cloud SQL export scheduler (${var.environment})"
}

resource "google_project_iam_custom_role" "sql_exporter" {
  role_id     = "sqlExporter"
  title       = "Cloud SQL exporter"
  description = "Start a Cloud SQL export, and nothing else (#946)."
  permissions = ["cloudsql.instances.export"]
}

resource "google_project_iam_member" "sql_export_scheduler" {
  project = var.project_id
  role    = google_project_iam_custom_role.sql_exporter.id
  member  = "serviceAccount:${google_service_account.sql_export_scheduler.email}"
}

resource "google_cloud_scheduler_job" "sql_export" {
  for_each = local.sql_export_jobs

  name      = "sql-export-${each.key}"
  region    = var.region
  schedule  = each.value.schedule
  time_zone = "Etc/UTC"

  # A rejected start (another operation running) is retried; Scheduler sees only whether the
  # export started, so a failed export shows in `gcloud sql operations list` (see the runbook).
  retry_config {
    retry_count          = 3
    min_backoff_duration = "300s"
    max_backoff_duration = "1800s"
  }

  http_target {
    http_method = "POST"
    uri         = "https://sqladmin.googleapis.com/v1/projects/${var.project_id}/instances/${google_sql_database_instance.main.name}/export"
    headers     = { "Content-Type" = "application/json" }
    body = base64encode(jsonencode({
      exportContext = {
        fileType  = "SQL"
        uri       = "gs://${google_storage_bucket.sql_exports.name}/${each.value.tier}/${each.value.database}.sql.gz"
        databases = [each.value.database]
      }
    }))

    oauth_token {
      service_account_email = google_service_account.sql_export_scheduler.email
      scope                 = "https://www.googleapis.com/auth/cloud-platform"
    }
  }

  depends_on = [
    google_project_service.cloud_scheduler,
    google_project_iam_member.sql_export_scheduler,
    google_storage_bucket_iam_member.sql_exports_instance,
  ]
}
