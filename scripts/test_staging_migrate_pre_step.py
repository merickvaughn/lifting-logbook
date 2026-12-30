#!/usr/bin/env python3
"""Staging's migrate job rolls back other branches' failed migrations first; production's doesn't (#1522).

Every merge-queue entry migrates the one shared staging database, and until #1540 every unmerged
PR's `pull_request` run did too. On 2026-11-28 a PR's renamed migration failed there, and its failed _prisma_migrations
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

And, since #1540, that the workflow never routes a pull_request run to the shared staging database
(routing only: both databases share an instance and its roles, so this is not an access boundary):

5. staging.yml picks the -migrate-pr job and the PR database's secret for pull_request runs, and
   the shared job and secret otherwise; its migrate step, its GKE secret sync and its API deploy
   use those, and nothing in it names the shared job or secret directly.
6. The -migrate-pr job exists in staging only, connects through the PR migrator secret, and refuses
   any database but the PR one before it resets; both PR secrets point at the PR database.
7. deploy.yml's post-merge staging deploy migrates with the shared job and points the API at the
   shared database's secret.

Run locally:  ``python scripts/test_staging_migrate_pre_step.py -v``
CI:           ``.github/workflows/ci.yml`` -> ``lint-and-test`` job.
"""
import os
import re
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CLOUD_RUN_TF = os.path.join(ROOT, "infra", "terraform", "cloud-run.tf")
MAIN_TF = os.path.join(ROOT, "infra", "terraform", "main.tf")
DOCKERFILE = os.path.join(ROOT, "apps", "api", "Dockerfile")
STAGING_YML = os.path.join(ROOT, ".github", "workflows", "staging.yml")
DEPLOY_YML = os.path.join(ROOT, ".github", "workflows", "deploy.yml")
WORKFLOWS = [STAGING_YML, DEPLOY_YML]

SHARED_JOB = "lifting-logbook-stg-migrate"
PR_JOB = "lifting-logbook-stg-migrate-pr"
SHARED_SECRET = "lifting-logbook-stg-database-url"
PR_SECRET = "lifting-logbook-stg-pr-database-url"
LOOKUP = "python3 scripts/staging-migrate-unreachable.py --list"
SCRIPT = "prisma/roll-back-foreign-failed-migrations.js"
SCRIPT_PATH = os.path.join(ROOT, "apps", "api", *SCRIPT.split("/"))

ARGS_RE = re.compile(
    r'args\s*=\s*\[\s*var\.environment\s*==\s*"staging"\s*'
    r'\?\s*"echo \\"\[staging-migrate\] Migrating database \$\$\{DATABASE_URL##\*/\}\\" && '
    r'node (?P<script>\S+) && \$\{local\.migrate_command\}"\s*'
    r':\s*local\.migrate_command\s*\]'
)


def read(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


def strip_hash_comments(text):
    return "\n".join(line for line in text.splitlines() if not line.lstrip().startswith("#"))


def resource_block(tf, kind="google_cloud_run_v2_job", name="migrate"):
    """The body of the `<kind> "<name>"` resource, up to its closing brace."""
    start = tf.find(f'resource "{kind}" "{name}"')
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
    tf = strip_hash_comments(tf)
    block = resource_block(tf)
    if block is None:
        return ['no google_cloud_run_v2_job "migrate" resource']
    found = []
    m = ARGS_RE.search(block)
    if not m:
        found.append(
            'the migrate job\'s args are not `var.environment == "staging" ? "echo <database name> && '
            'node <script> && ${local.migrate_command}" : local.migrate_command`'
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
        if is_migrate_call(call) and re.search(r"--(args|command)\b", call):
            found.append(call.strip())
    return found


def is_migrate_call(call):
    """A job call on a migrate job, by name or through staging.yml's STAGING_MIGRATE_JOB."""
    return "-migrate" in call or "$STAGING_MIGRATE_JOB" in call


def migrate_job_targets(text):
    """(verb, job) for every `gcloud run jobs update|execute <job>` whose job is a migrate job.

    Read per call site rather than per job_calls() match: staging.yml chains execute onto update
    with `&&` across a continued line, so one job_calls() match holds both.
    """
    return [
        (verb, target)
        for verb, target in re.findall(r"gcloud run jobs (update|execute)\s+(\S+)", text)
        if "-migrate" in target or "MIGRATE_JOB" in target
    ]


def event_choice(text, var):
    """For `VAR: ${{ github.event_name == 'pull_request' && 'a' || 'b' }}`, return ('a', 'b').

    Returns None unless VAR is defined exactly once, in exactly that form: a second definition (a
    job-level env, say) would shadow the first for some steps.
    """
    defs = re.findall(rf"^\s*{var}:.*$", text, re.M)
    if len(defs) != 1:
        return None
    m = re.fullmatch(
        rf"\s*{var}:\s*\$\{{\{{\s*github\.event_name == 'pull_request' && '([^']+)' \|\| '([^']+)'\s*\}}\}}\s*",
        defs[0],
    )
    return m.groups() if m else None


def problems_in_staging_workflow(text):
    """What lets a pull_request run reach the shared staging database in this staging.yml, or []."""
    text = strip_hash_comments(text)
    found = []
    if event_choice(text, "STAGING_MIGRATE_JOB") != (PR_JOB, SHARED_JOB):
        found.append(
            f"STAGING_MIGRATE_JOB is not defined once as `github.event_name == 'pull_request' && "
            f"'{PR_JOB}' || '{SHARED_JOB}'`"
        )
    if event_choice(text, "STAGING_DATABASE_URL_SECRET") != (PR_SECRET, SHARED_SECRET):
        found.append(
            f"STAGING_DATABASE_URL_SECRET is not defined once as `github.event_name == "
            f"'pull_request' && '{PR_SECRET}' || '{SHARED_SECRET}'`"
        )
    targets = migrate_job_targets(text)
    for verb in ("update", "execute"):
        if (verb, '"$STAGING_MIGRATE_JOB"') not in targets:
            found.append(f'no `gcloud run jobs {verb} "$STAGING_MIGRATE_JOB"`')
    for verb, target in targets:
        if target != '"$STAGING_MIGRATE_JOB"':
            found.append(f"`gcloud run jobs {verb} {target}` doesn't go through $STAGING_MIGRATE_JOB")
    if "DATABASE_URL=${{ env.STAGING_DATABASE_URL_SECRET }}\n" not in api_deploy_step(text, "lifting-logbook-stg-api"):
        found.append("the API deploy step doesn't set DATABASE_URL=${{ env.STAGING_DATABASE_URL_SECRET }}")
    if '--secret="$STAGING_DATABASE_URL_SECRET"' not in text:
        found.append('the GKE secret sync doesn\'t read --secret="$STAGING_DATABASE_URL_SECRET"')
    # Every mention, quoted or not, flags first or last: only the event choice may name them.
    if len(re.findall(re.escape(SHARED_SECRET), text)) != 1 or len(re.findall(rf"{re.escape(SHARED_JOB)}(?!-pr)", text)) != 1:
        found.append("staging.yml names the shared migrate job or database secret outside the event choice")
    if re.search(r"\bSTAGING_(MIGRATE_JOB|DATABASE_URL_SECRET)=", text):
        found.append("staging.yml reassigns STAGING_MIGRATE_JOB or STAGING_DATABASE_URL_SECRET (e.g. via $GITHUB_ENV)")
    # An execution left running by a cancelled run must not overlap this run's `migrate reset`, and
    # a failed lookup must not read as "nothing running": the step runs without pipefail, so the
    # lookup's own exit status has to be checked.
    wait = text.find(f'if ! EXECUTIONS=$({LOOKUP} --job="$STAGING_MIGRATE_JOB"')
    execute = text.find('gcloud run jobs execute "$STAGING_MIGRATE_JOB"')
    if wait < 0 or execute < 0 or wait > execute:
        found.append(
            "the migrate step doesn't wait out a running $STAGING_MIGRATE_JOB execution, checking that "
            "the lookup succeeded, before it executes"
        )
    return found


def api_deploy_step(text, service):
    """The workflow step that deploys `service`: from its `service:` line to the next step."""
    start = text.find(f"service: {service}\n")
    if start < 0:
        return ""
    end = text.find("\n      - name:", start)
    return text[start : end if end >= 0 else len(text)] + "\n"


def problems_in_deploy_workflow(text):
    """What's wrong with deploy.yml's post-merge staging migrate and deploy, or []."""
    text = strip_hash_comments(text)
    found = []
    targets = [t for t in migrate_job_targets(text) if "-stg-" in t[1] or "STAGING" in t[1]]
    for verb in ("update", "execute"):
        if (verb, SHARED_JOB) not in targets:
            found.append(f"deploy.yml doesn't `gcloud run jobs {verb} {SHARED_JOB}`")
    for verb, target in targets:
        if target != SHARED_JOB:
            found.append(f"deploy.yml's staging deploy runs `gcloud run jobs {verb} {target}`")
    if f"DATABASE_URL={SHARED_SECRET}\n" not in api_deploy_step(text, "lifting-logbook-stg-api"):
        found.append(f"deploy.yml's staging API deploy doesn't set DATABASE_URL={SHARED_SECRET}")
    if PR_SECRET in text:
        found.append(f"deploy.yml uses {PR_SECRET}")
    return found


def staging_only(block):
    return re.search(r'count\s*=\s*var\.environment\s*==\s*"staging"\s*\?\s*1\s*:\s*0', block) is not None


def job_shape(block):
    """A migrate job's body without what the two jobs are meant to differ in, whitespace collapsed.

    Pull_request runs should test the job merge-queue runs use, so the service account, VPC
    access, resources and lifecycle must stay the same.
    """
    body = block[block.index("{") :]
    body = re.sub(r"args\s*=\s*\[.*?\n\s*\]", "", body, flags=re.S)
    body = re.sub(r"^\s*(count|name|secret|depends_on)\s*=.*$", "", body, flags=re.M)
    return re.sub(r"\s+", " ", body).strip()


def problems_in_pr_terraform(cloud_run_tf, main_tf):
    """What's wrong with the PR database, its secrets and the -migrate-pr job, or []."""
    cloud_run_tf, main_tf = strip_hash_comments(cloud_run_tf), strip_hash_comments(main_tf)
    found = []
    if not re.search(r'pr_db_name\s*=\s*"\$\{var\.db_name\}_pr"', main_tf):
        found.append('no local.pr_db_name = "${var.db_name}_pr"')
    db = resource_block(main_tf, "google_sql_database", "pr")
    if db is None or not staging_only(db) or not re.search(r"\bname\s*=\s*local\.pr_db_name\b", db):
        found.append("google_sql_database.pr isn't a staging-only database named local.pr_db_name")
    for secret in ("pr_database_url", "pr_migrator_database_url"):
        version = resource_block(main_tf, "google_secret_manager_secret_version", secret)
        if version is None or not staging_only(version):
            found.append(f"no staging-only google_secret_manager_secret_version.{secret}")
        elif not re.search(r":5432/\$\{google_sql_database\.pr\[0\]\.name\}(\?|\")", version):
            found.append(f"{secret} doesn't connect to google_sql_database.pr")
    job = resource_block(cloud_run_tf, "google_cloud_run_v2_job", "migrate_pr")
    if job is None:
        return found + ['no google_cloud_run_v2_job "migrate_pr"']
    if not staging_only(job):
        found.append("the migrate_pr job isn't staging-only")
    shared = resource_block(cloud_run_tf)
    if shared is not None and job_shape(shared) != job_shape(job):
        found.append("the migrate_pr job differs from the migrate job beyond its name, count, args, secret and dependencies")
    if not re.search(r'name\s*=\s*"\$\{local\.name_prefix\}-migrate-pr"', job):
        found.append("the migrate_pr job isn't named ${local.name_prefix}-migrate-pr")
    secrets = re.findall(r"secret\s*=\s*(\S+)", job)
    if secrets != ["google_secret_manager_secret.pr_migrator_database_url[0].secret_id"]:
        found.append(f"the migrate_pr job's DATABASE_URL comes from {secrets}, not the PR migrator secret")
    derive = job.find("DB=$${DATABASE_URL##*/}; DB=$${DB%%\\\\?*};")
    guard = job.find('case \\"$DB\\" in ${local.pr_db_name}) ;; *)')
    if derive < 0 or derive > guard:
        found.append("the migrate_pr job doesn't take DB from DATABASE_URL, without its query string, before the check")
    reset = job.find("npx prisma migrate reset")
    if guard < 0 or reset < 0 or guard > reset:
        found.append("the migrate_pr job doesn't refuse a database other than local.pr_db_name before it resets")
    elif "exit 1" not in job[guard:reset]:
        found.append("the migrate_pr job's database check doesn't exit 1")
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
          ? "echo \\"[staging-migrate] Migrating database $${DATABASE_URL##*/}\\" && node prisma/roll-back-foreign-failed-migrations.js && ${local.migrate_command}"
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
            self.assertTrue(any(is_migrate_call(c) and "--image=" in c for c in calls), path)
            self.assertTrue(any(is_migrate_call(c) and "--wait" in c for c in calls), path)
            self.assertEqual(workflow_overrides(text), [], path)

    def test_pull_request_runs_use_the_pr_database(self):
        self.assertEqual(problems_in_staging_workflow(read(STAGING_YML)), [])

    def test_post_merge_deploy_uses_the_shared_database(self):
        self.assertEqual(problems_in_deploy_workflow(read(DEPLOY_YML)), [])

    def test_pr_database_and_job_are_wired_in_terraform(self):
        self.assertEqual(problems_in_pr_terraform(read(CLOUD_RUN_TF), read(MAIN_TF)), [])

    def test_pr_job_seeds_the_test_account_last_and_never_fails_on_it(self):
        # #3215: the seed runs once the reset and migrations are done, and a failure only warns.
        block = resource_block(read(CLOUD_RUN_TF), name="migrate_pr")
        seed = "{ SEED_USER_ID=${var.pr_seed_user_id} node dist/seed/seed-pr-database.job.js || echo "
        self.assertIn(seed, block)
        self.assertLess(block.index("npx prisma migrate status"), block.index(seed))
        # nest build compiles src/ (rootDir) to dist/, so this is the file the image runs.
        job = os.path.join(ROOT, "apps", "api", "src", "seed", "seed-pr-database.job.ts")
        self.assertTrue(os.path.isfile(job), job)
        self.assertEqual(resource_block(read(CLOUD_RUN_TF)).count("seed-pr-database"), 0)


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


class PrDatabaseCalibration(unittest.TestCase):
    """Each way of sending a pull_request run to the shared database fails the checks above (#1540).

    Each case breaks the real file, so it also fails if the replacement stops matching.
    """

    def broken(self, path, old, new, count=1):
        text = read(path)
        self.assertIn(old, text, f"calibration replacement no longer matches {path}")
        return text.replace(old, new, count)

    def test_event_choice_flipped(self):
        bad = self.broken(STAGING_YML, "STAGING_MIGRATE_JOB: ${{ github.event_name == 'pull_request'", "STAGING_MIGRATE_JOB: ${{ github.event_name != 'pull_request'")
        self.assertTrue(problems_in_staging_workflow(bad))

    def test_job_names_swapped(self):
        bad = self.broken(STAGING_YML, f"'{PR_JOB}' || '{SHARED_JOB}'", f"'{SHARED_JOB}' || '{PR_JOB}'")
        self.assertTrue(problems_in_staging_workflow(bad))

    def test_secret_choice_points_pull_requests_at_the_shared_database(self):
        bad = self.broken(STAGING_YML, f"'{PR_SECRET}' || '{SHARED_SECRET}'", f"'{SHARED_SECRET}' || '{SHARED_SECRET}'")
        self.assertTrue(problems_in_staging_workflow(bad))

    def test_job_level_env_shadows_the_choice(self):
        bad = self.broken(STAGING_YML, "    environment: staging\n", f"    environment: staging\n    env:\n      STAGING_MIGRATE_JOB: {SHARED_JOB}\n")
        self.assertTrue(problems_in_staging_workflow(bad))

    def test_migrate_step_names_the_shared_job(self):
        bad = self.broken(STAGING_YML, 'gcloud run jobs execute "$STAGING_MIGRATE_JOB"', f"gcloud run jobs execute {SHARED_JOB}")
        self.assertTrue(problems_in_staging_workflow(bad))

    def test_api_deploy_keeps_the_live_database(self):
        bad = self.broken(STAGING_YML, "            DATABASE_URL=${{ env.STAGING_DATABASE_URL_SECRET }}\n", "")
        self.assertTrue(problems_in_staging_workflow(bad))

    def test_gke_sync_reads_the_shared_secret(self):
        bad = self.broken(STAGING_YML, '--secret="$STAGING_DATABASE_URL_SECRET"', f'--secret="{SHARED_SECRET}"')
        self.assertTrue(problems_in_staging_workflow(bad))

    def test_post_merge_deploy_runs_the_pr_job(self):
        bad = self.broken(DEPLOY_YML, f"gcloud run jobs execute {SHARED_JOB} ", f"gcloud run jobs execute {PR_JOB} ")
        self.assertTrue(problems_in_deploy_workflow(bad))

    def test_post_merge_deploy_keeps_the_live_database(self):
        bad = self.broken(DEPLOY_YML, f"            DATABASE_URL={SHARED_SECRET}\n", "")
        self.assertTrue(problems_in_deploy_workflow(bad))

    def test_pr_job_reads_the_shared_migrator_secret(self):
        bad = self.broken(CLOUD_RUN_TF, "google_secret_manager_secret.pr_migrator_database_url[0].secret_id", "google_secret_manager_secret.migrator_database_url.secret_id")
        self.assertTrue(problems_in_pr_terraform(bad, read(MAIN_TF)))

    def test_pr_job_without_the_database_check(self):
        bad = self.broken(CLOUD_RUN_TF, 'case \\"$DB\\" in ${local.pr_db_name}) ;; *)', "case x in *) ;; *)")
        self.assertTrue(problems_in_pr_terraform(bad, read(MAIN_TF)))

    def test_migrate_step_doesnt_wait_out_a_running_execution(self):
        bad = self.broken(STAGING_YML, f'{LOOKUP} --job="$STAGING_MIGRATE_JOB"', "true")
        self.assertTrue(problems_in_staging_workflow(bad))

    def test_lookup_piped_straight_into_awk(self):
        bad = self.broken(STAGING_YML, f"if ! EXECUTIONS=$({LOOKUP}", f"if ! true; then :; fi; RUNNING=$({LOOKUP}")
        self.assertTrue(problems_in_staging_workflow(bad))

    def test_pr_job_drifts_from_the_shared_job(self):
        text = read(CLOUD_RUN_TF)
        start = text.index('resource "google_cloud_run_v2_job" "migrate_pr"')
        bad = text[:start] + text[start:].replace('memory = "512Mi"', 'memory = "1Gi"', 1)
        self.assertNotEqual(bad, text)
        self.assertTrue(problems_in_pr_terraform(bad, read(MAIN_TF)))

    def test_pr_job_checks_the_whole_url(self):
        bad = self.broken(CLOUD_RUN_TF, "DB=$${DATABASE_URL##*/}; DB=$${DB%%\\\\?*};", "DB=$DATABASE_URL;")
        self.assertTrue(problems_in_pr_terraform(bad, read(MAIN_TF)))

    def test_flags_first_call_to_the_shared_job(self):
        bad = self.broken(STAGING_YML, 'gcloud run jobs execute "$STAGING_MIGRATE_JOB"', f"gcloud run jobs execute --region=x {SHARED_JOB}")
        self.assertTrue(problems_in_staging_workflow(bad))

    def test_unquoted_shared_job_elsewhere(self):
        bad = self.broken(STAGING_YML, "      - name: Set up GKE credentials\n", f"      - name: Extra\n        run: gcloud run jobs describe {SHARED_JOB}\n      - name: Set up GKE credentials\n")
        self.assertTrue(problems_in_staging_workflow(bad))

    def test_choice_overridden_through_github_env(self):
        bad = self.broken(STAGING_YML, "      - name: Set up GKE credentials\n", f'      - name: Extra\n        run: echo "STAGING_MIGRATE_JOB={SHARED_JOB}" >> "$GITHUB_ENV"\n      - name: Set up GKE credentials\n')
        self.assertTrue(problems_in_staging_workflow(bad))

    def test_database_url_moved_to_the_web_deploy(self):
        text = read(STAGING_YML)
        line = "            DATABASE_URL=${{ env.STAGING_DATABASE_URL_SECRET }}\n"
        self.assertIn(line, text)
        bad = text.replace(line, "").replace("          service: lifting-logbook-stg-web\n", "          service: lifting-logbook-stg-web\n" + line, 1)
        self.assertNotEqual(bad, text)
        self.assertTrue(problems_in_staging_workflow(bad))

    def test_post_merge_deploy_uses_the_pr_secret(self):
        bad = self.broken(DEPLOY_YML, '--secret="lifting-logbook-stg-database-url"', f'--secret="{PR_SECRET}"')
        self.assertTrue(problems_in_deploy_workflow(bad))

    def test_pr_runtime_secret_points_at_the_shared_database(self):
        text = read(MAIN_TF)
        start = text.index('resource "google_secret_manager_secret_version" "pr_database_url"')
        bad = text[:start] + text[start:].replace("${google_sql_database.pr[0].name}", "${var.db_name}", 1)
        self.assertNotEqual(bad, text)
        self.assertTrue(problems_in_pr_terraform(read(CLOUD_RUN_TF), bad))

    def test_pr_job_in_production_too(self):
        text = read(CLOUD_RUN_TF)
        start = text.index('resource "google_cloud_run_v2_job" "migrate_pr"')
        bad = text[:start] + text[start:].replace('count    = var.environment == "staging" ? 1 : 0', "count    = 1", 1)
        self.assertNotEqual(bad, text)
        self.assertTrue(problems_in_pr_terraform(bad, read(MAIN_TF)))

    def test_pr_migrator_secret_points_at_the_shared_database(self):
        text = read(MAIN_TF)
        start = text.index('resource "google_secret_manager_secret_version" "pr_migrator_database_url"')
        bad = text[:start] + text[start:].replace("${google_sql_database.pr[0].name}", "${var.db_name}", 1)
        self.assertNotEqual(bad, text)
        self.assertTrue(problems_in_pr_terraform(read(CLOUD_RUN_TF), bad))

    def test_pr_database_named_like_the_shared_one(self):
        bad = self.broken(MAIN_TF, 'pr_db_name = "${var.db_name}_pr"', 'pr_db_name = var.db_name')
        self.assertTrue(problems_in_pr_terraform(read(CLOUD_RUN_TF), bad))


if __name__ == "__main__":
    unittest.main()
