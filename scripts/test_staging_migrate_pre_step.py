#!/usr/bin/env python3
"""Staging's migrate job rolls back other branches' failed migrations first; production's doesn't (#1522).

Every staging run, an unmerged PR's `pull_request` run included, migrates the one shared staging
database. On 2026-11-28 a PR's renamed migration failed there, and its failed _prisma_migrations
row made every later staging deploy fail with P3009 until it was resolved by hand. The migrate
Cloud Run job (infra/terraform/cloud-run.tf) now runs
apps/api/prisma/roll-back-foreign-failed-migrations.js before `prisma migrate deploy` in
staging. That script marks rolled back any failed migration the run's own build doesn't have;
apps/api/prisma/roll-back-foreign-failed-migrations.db.e2e.spec.ts shows it against Postgres.

This checks the wiring the e2e can't see:

1. The migrate job's args run the script, then the shared migrate command, when
   `var.environment == "staging"`, and run the migrate command alone otherwise, so production
   never rolls a migration back on its own.
2. The shared migrate command still runs `migrate deploy` and `migrate status`.
3. The script is where the job runs it from: the API image copies apps/api/prisma and works in
   /app/apps/api.
4. No workflow overrides the migrate job's args or command when it updates or executes the job, which
   would skip the script.

Run locally:  ``python scripts/test_staging_migrate_pre_step.py -v``
CI:           ``.github/workflows/ci.yml`` -> ``lint-and-test`` job.
"""
import os
import re
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CLOUD_RUN_TF = os.path.join(ROOT, "infra", "terraform", "cloud-run.tf")
DOCKERFILE = os.path.join(ROOT, "apps", "api", "Dockerfile")
WORKFLOWS = [os.path.join(ROOT, ".github", "workflows", n) for n in ("staging.yml", "deploy.yml")]
SCRIPT = "prisma/roll-back-foreign-failed-migrations.js"
SCRIPT_PATH = os.path.join(ROOT, "apps", "api", *SCRIPT.split("/"))

ARGS_RE = re.compile(
    r'args\s*=\s*\[\s*var\.environment\s*==\s*"staging"\s*'
    r'\?\s*"node (?P<script>\S+) && \$\{local\.migrate_command\}"\s*'
    r':\s*local\.migrate_command\s*\]'
)


def read(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


def strip_hcl_comments(text):
    return "\n".join(line for line in text.splitlines() if not line.lstrip().startswith("#"))


def migrate_job_block(tf):
    """The body of the `google_cloud_run_v2_job "migrate"` resource, up to its closing brace."""
    start = tf.find('resource "google_cloud_run_v2_job" "migrate"')
    if start < 0:
        return None
    depth = 0
    for i in range(tf.index("{", start), len(tf)):
        depth += {"{": 1, "}": -1}.get(tf[i], 0)
        if depth == 0:
            return tf[start : i + 1]
    return None


def problems_in_terraform(tf):
    """What's wrong with the migrate job's wiring in this cloud-run.tf text, or [] if nothing."""
    tf = strip_hcl_comments(tf)
    block = migrate_job_block(tf)
    if block is None:
        return ['no google_cloud_run_v2_job "migrate" resource']
    found = []
    m = ARGS_RE.search(block)
    if not m:
        found.append(
            'the migrate job\'s args are not `var.environment == "staging" ? "node <script> && '
            '${local.migrate_command}" : local.migrate_command`'
        )
    elif m.group("script") != SCRIPT:
        found.append(f"the staging args run {m.group('script')}, not {SCRIPT}")
    cmd = re.search(r'migrate_command\s*=\s*"([^"]*)"', tf)
    if not cmd:
        found.append("no local.migrate_command")
    else:
        for part in ("npx prisma migrate deploy", "npx prisma migrate status"):
            if part not in cmd.group(1):
                found.append(f"local.migrate_command doesn't run `{part}`")
        if "roll-back" in cmd.group(1):
            found.append("local.migrate_command, which production runs, rolls migrations back")
    return found


def job_calls(text):
    """Each `gcloud run jobs update` or `execute` call, up to the first newline not escaped by a backslash.

    Both take --args and --command; `update` saves them on the job. The escaped newline comes first
    in the alternation: otherwise `[^\\n]` takes the backslash and the match ends at the newline
    after it, leaving out the call's later lines.
    """
    return re.findall(r"gcloud run jobs (?:update|execute)(?:\\\n|[^\n])*", text)


def workflow_overrides(text):
    """`gcloud run jobs update`/`execute` calls on a migrate job that pass --args or --command."""
    found = []
    for call in job_calls(text):
        if "-migrate" in call and re.search(r"--(args|command)\b", call):
            found.append(call.strip())
    return found


GOOD_TF = '''
locals {
  migrate_command = "npx prisma migrate deploy --schema=prisma/schema.prisma && npx prisma migrate status --schema=prisma/schema.prisma"
}
resource "google_cloud_run_v2_job" "migrate" {
  template {
    template {
      containers {
        command = ["/bin/sh", "-c"]
        args = [
          var.environment == "staging"
          ? "node prisma/roll-back-foreign-failed-migrations.js && ${local.migrate_command}"
          : local.migrate_command
        ]
      }
    }
  }
}
'''


class RepoWiring(unittest.TestCase):
    def test_terraform_runs_the_script_in_staging_only(self):
        self.assertEqual(problems_in_terraform(read(CLOUD_RUN_TF)), [])

    def test_script_is_in_the_api_image_where_the_job_runs_it(self):
        self.assertTrue(os.path.isfile(SCRIPT_PATH), SCRIPT_PATH)
        dockerfile = read(DOCKERFILE)
        self.assertRegex(dockerfile, r"COPY --from=builder\S* \S+ /app/apps/api/prisma \./apps/api/prisma")
        workdirs = re.findall(r"^WORKDIR (\S+)", dockerfile, re.M)
        self.assertEqual(workdirs[-1], "/app/apps/api")

    def test_no_workflow_overrides_the_migrate_jobs_args(self):
        for path in WORKFLOWS:
            text = read(path)
            calls = job_calls(text)
            # Both calls span lines; reading only their first lines would pass vacuously.
            self.assertTrue(any("-migrate" in c and "--image=" in c for c in calls), path)
            self.assertTrue(any("-migrate" in c and "--wait" in c for c in calls), path)
            self.assertEqual(workflow_overrides(text), [], path)


class CheckerCalibration(unittest.TestCase):
    """The checks above pass on the good wiring and fail on each way of breaking it."""

    def test_good_wiring_passes(self):
        self.assertEqual(problems_in_terraform(GOOD_TF), [])

    def test_script_dropped_from_staging(self):
        bad = GOOD_TF.replace("node prisma/roll-back-foreign-failed-migrations.js && ", "")
        self.assertTrue(problems_in_terraform(bad))

    def test_script_run_in_production_too(self):
        bad = GOOD_TF.replace('var.environment == "staging"', 'var.environment != "staging"')
        self.assertTrue(problems_in_terraform(bad))

    def test_script_in_the_shared_command(self):
        bad = GOOD_TF.replace('migrate_command = "', 'migrate_command = "node prisma/roll-back-foreign-failed-migrations.js && ')
        self.assertTrue(problems_in_terraform(bad))

    def test_wrong_script_name(self):
        bad = GOOD_TF.replace("roll-back-foreign-failed-migrations.js", "something-else.js")
        self.assertTrue(problems_in_terraform(bad))

    def test_status_dropped_from_the_shared_command(self):
        bad = GOOD_TF.replace(" && npx prisma migrate status --schema=prisma/schema.prisma", "")
        self.assertTrue(problems_in_terraform(bad))

    def test_wiring_only_in_a_comment(self):
        bad = GOOD_TF.replace("        args = [", "        # args = [ ...\n        args = [\"x\"]\n        dead = [", 1)
        self.assertTrue(problems_in_terraform(bad))

    def test_workflow_args_override_is_caught(self):
        text = "gcloud run jobs execute lifting-logbook-stg-migrate \\\n  --args=foo \\\n  --wait\n"
        self.assertEqual(len(workflow_overrides(text)), 1)
        self.assertEqual(workflow_overrides("gcloud run jobs execute lifting-logbook-stg-migrate --wait\n"), [])

    def test_workflow_update_override_is_caught(self):
        text = "gcloud run jobs update lifting-logbook-stg-migrate \\\n  --image=x \\\n  --command=sh \\\n  --quiet\n"
        self.assertEqual(len(workflow_overrides(text)), 1)
        self.assertEqual(workflow_overrides("gcloud run jobs update lifting-logbook-stg-migrate --image=x\n"), [])


if __name__ == "__main__":
    unittest.main()
