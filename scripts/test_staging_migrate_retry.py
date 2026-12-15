#!/usr/bin/env python3
"""staging.yml retries a migrate execution only when it couldn't reach the database (#2382).

Two layers:

- `Decision` runs scripts/staging-migrate-unreachable.py's functions on real log text: the
  2026-12-14 P1001 execution, the same failure in the merge queue's job (Prisma Client words it
  without the code), and the P3018 and P3009 failures of 2026-11-28, which must never be retried.
- `StagingStep` runs the migrate step's own script, read from staging.yml, in bash. `gcloud` and
  `sleep` are shell functions, and `python3` runs the real script with its gcloud calls answered
  from the same fake Cloud Run. Each scenario lists what each execution's log says.

Run locally:  ``python scripts/test_staging_migrate_retry.py -v``   (needs PyYAML and bash)
CI:           ``.github/workflows/ci.yml`` -> ``lint-and-test`` job.
"""
import contextlib
import importlib.util
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
STAGING_YML = os.path.join(HERE, "..", ".github", "workflows", "staging.yml")
spec = importlib.util.spec_from_file_location("unreachable", os.path.join(HERE, "staging-migrate-unreachable.py"))
check = importlib.util.module_from_spec(spec)
spec.loader.exec_module(check)

JOB = "lifting-logbook-stg-migrate-pr"
EXIT = "Container called exit(1)."
SERVER = "`10.202.32.3:5432`"
TOLERATED_P1001 = [
    "[staging-migrate] Resetting and migrating database lifting_logbook_pr (#1540)",
    "Error: P1001",
    f"Can't reach database server at {SERVER}",
    f"Please make sure your database server is running at {SERVER}.",
    "npm notice New major version of npm available! 10.2.4 -> 12.2.3",
    "[staging-migrate] Could not end other sessions on lifting_logbook_pr; resetting anyway",
]
PRISMA_START = [
    "Prisma schema loaded from prisma/schema.prisma",
    f'Datasource "db": PostgreSQL database "lifting_logbook_pr", schema "public" at "10.202.32.3:5432"',
]
P1001 = [
    f"Error: P1001: Can't reach database server at {SERVER}",
    f"Please make sure your database server is running at {SERVER}.",
]
P3018 = [
    "Applying migration `20261128000001_custom_program_spec_modifications`",
    "Error: P3018",
    "A migration failed to apply. New migrations cannot be applied before the error is recovered from.",
    "Database error code: 42701",
    'ERROR: column "modifications" of relation "custom_program_spec" already exists',
]
P3009 = [
    "62 migrations found in prisma/migrations",
    "Error: P3009",
    "migrate found failed migrations in the target database, new migrations will not be applied.",
]

# Execution lifting-logbook-stg-migrate-pr-jwxpr: both of the PR job's steps timed out.
PR_UNREACHABLE = [*TOLERATED_P1001, *PRISMA_START, *P1001, EXIT]
# The shared job's Node pre-step, as Prisma Client 5.22 prints it against a closed port.
SHARED_UNREACHABLE = [
    "[staging-migrate] Migrating database lifting_logbook",
    "[staging-migrate] Checking for other branches' failed migrations failed: PrismaClientInitializationError: ",
    "Invalid `prisma.$queryRaw()` invocation:",
    f"Can't reach database server at {SERVER}",
    f"Please make sure your database server is running at {SERVER}.",
    "    at $n.handleRequestError (/app/node_modules/@prisma/client/runtime/library.js:121:7615)",
    "  clientVersion: '5.22.0',",
    "  errorCode: undefined",
    EXIT,
]


def decide(lines):
    return check.only_unreachable(lines)[0]


class Decision(unittest.TestCase):
    def test_unreachable_database_is_retried(self):
        self.assertTrue(decide(PR_UNREACHABLE))
        self.assertTrue(decide([*PRISMA_START, *P1001, EXIT]))

    def test_merge_queue_wording_without_the_code_is_retried(self):
        self.assertNotIn("P1001", "\n".join(SHARED_UNREACHABLE))
        self.assertTrue(decide(SHARED_UNREACHABLE))

    def test_migration_failures_are_not_retried(self):
        for failure in (P3018, P3009, ["sh: syntax error: unterminated quoted string"], []):
            self.assertFalse(decide([*PRISMA_START, *failure, EXIT]), failure)

    def test_real_failure_after_a_tolerated_p1001_is_not_retried(self):
        self.assertFalse(decide([*TOLERATED_P1001, *PRISMA_START, *P3018, EXIT]))
        # Nothing recognizable after it, so the P1001 that was carried past must not count.
        self.assertFalse(decide([*TOLERATED_P1001, *PRISMA_START, "Killed", EXIT]))

    def test_tolerated_p1001_whose_warning_is_late_is_not_retried(self):
        self.assertFalse(decide([*TOLERATED_P1001[:-1], EXIT]))
        self.assertFalse(decide([*TOLERATED_P1001[:-1], *PRISMA_START, EXIT]))

    def test_p1001_beside_another_error_is_not_retried(self):
        self.assertFalse(decide([*P1001, *P3018, EXIT]))
        self.assertFalse(decide([*P1001, "Error: spawn ENOMEM", EXIT]))


class FakeCloudRun:
    """Answers the script's gcloud calls from a state file: {name: {"log": [...], ...}}."""

    def __init__(self, executions):
        self.executions = executions
        self.reads = 0

    def __call__(self, *args):
        if args[:4] == ("run", "jobs", "executions", "list"):
            found = []
            for name, e in self.executions.items():
                status = {} if e.get("running") else {"completionTime": "2026-12-14T23:32:43Z"}
                if not e.get("running") and e["log"] is not None:
                    status["failedCount"] = 1
                found.append({"metadata": {"name": name}, "status": status})
            return found[::-1]
        if args[:2] == ("logging", "read"):
            self.reads += 1
            name = re.search(r'execution_name"="([^"]+)"', args[2]).group(1)
            log = self.executions[name]["log"]
            if log == "unreadable":
                return None
            # A log that arrives in stages: each read returns the next one, then the last again.
            if log and isinstance(log[0], list):
                log = log[min(self.reads, len(log)) - 1]
            return [{"textPayload": line} for line in log] + [{"protoPayload": {}}]
        raise AssertionError(f"unexpected gcloud call {args}")


def run_main(executions, known="old-1"):
    """(exit code, stdout, stderr) of the script against these executions."""
    out, err = io.StringIO(), io.StringIO()
    real, check.gcloud_json = check.gcloud_json, FakeCloudRun(executions)
    try:
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = check.main(
                ["--job", JOB, "--region=r", "--project=p", "--known", known], sleep=lambda _: None
            )
    finally:
        check.gcloud_json = real
    return code, out.getvalue(), err.getvalue()


class Script(unittest.TestCase):
    OLD = {"old-1": {"log": PR_UNREACHABLE}}

    def test_prints_only_the_failed_executions_name(self):
        code, out, err = run_main({**self.OLD, "new-1": {"log": PR_UNREACHABLE}})
        self.assertEqual((code, out), (0, "new-1\n"))
        self.assertIn("P1001", err)

    def assert_not_retried(self, executions, reason):
        code, out, err = run_main(executions)
        self.assertEqual((code, out), (1, ""), err)
        self.assertIn(reason, err)

    def test_an_earlier_executions_p1001_is_not_this_ones(self):
        self.assert_not_retried(self.OLD, "0 executions")

    def test_two_new_executions_are_not_guessed_between(self):
        new = {"log": PR_UNREACHABLE}
        self.assert_not_retried({**self.OLD, "new-1": new, "new-2": new}, "2 executions")

    def test_a_running_execution_is_not_overlapped(self):
        self.assert_not_retried({**self.OLD, "new-1": {"log": PR_UNREACHABLE, "running": True}}, "still running")

    def test_an_execution_that_did_not_fail_is_not_retried(self):
        self.assert_not_retried({**self.OLD, "new-1": {"log": None}}, "without a failed task")

    def test_an_unreadable_log_is_not_p1001(self):
        self.assert_not_retried({**self.OLD, "new-1": {"log": "unreadable"}}, "couldn't be read in full")

    def test_a_log_without_the_exit_line_is_incomplete(self):
        self.assert_not_retried({**self.OLD, "new-1": {"log": PR_UNREACHABLE[:-1]}}, "couldn't be read in full")

    def test_waits_for_a_late_error_line(self):
        # The exit line arrives before the migration's error: only the P1001 shows at first.
        early = [*P1001, EXIT]
        late = [*P1001, *P3018, EXIT]
        self.assert_not_retried({**self.OLD, "new-1": {"log": [early, late]}}, "another error")

    def test_a_failing_gcloud_reads_as_none(self):
        with contextlib.redirect_stderr(io.StringIO()):
            real, check.subprocess.run = check.subprocess.run, self.raise_failed
            try:
                self.assertIsNone(check.gcloud_json("logging", "read"))
            finally:
                check.subprocess.run = real

    @staticmethod
    def raise_failed(*_, **__):
        raise subprocess.CalledProcessError(1, "gcloud")


# `gcloud` and `sleep` for the step. STATE holds the executions started so far; `execute` starts the
# next one in the scenario and fails unless its log is null.
PRELUDE = r"""
sleep() { echo "slept $1"; }
python3() { if [ "$1" = scripts/staging-migrate-unreachable.py ]; then shift; "$PY" "$TEST_FILE" --script "$@"; else return 127; fi; }
gcloud() {
  case "$*" in
    "run jobs executions list "*) printf 'old-1\t2026-12-14T22:55:07Z\n' ;;
    "run jobs update "*) : ;;
    "run jobs execute "*" --wait") "$PY" "$TEST_FILE" --execute ;;
    *) echo "unexpected gcloud $*" >&2; return 2 ;;
  esac
}
"""


def step_script():
    import yaml

    with open(STAGING_YML, encoding="utf-8") as f:
        steps = yaml.safe_load(f)["jobs"]["deploy-api"]["steps"]
    script = next(s for s in steps if s.get("id") == "migrate")["run"]
    return re.sub(r"\$\{\{.*?\}\}", "x", script)


def run_step(logs, seconds=0):
    """(exit code, output, executions started) of the migrate step when execution i+1 logs logs[i].

    `seconds` is how long the step has already run when it starts.
    """
    with tempfile.TemporaryDirectory() as tmp:
        state = os.path.join(tmp, "state.json")
        with open(state, "w", encoding="utf-8") as f:
            json.dump({"logs": logs, "started": 0}, f)
        script = os.path.join(tmp, "step.sh")
        with open(script, "w", encoding="utf-8", newline="\n") as f:
            f.write(f"SECONDS={seconds}\n" + PRELUDE + step_script())
        env = {**os.environ, "STATE": state, "PY": sys.executable.replace("\\", "/"),
               "TEST_FILE": os.path.abspath(__file__).replace("\\", "/"), "STAGING_MIGRATE_JOB": JOB}
        # GitHub runs a step with no `shell:` as `bash -e`.
        done = subprocess.run(
            [shutil.which("bash"), "-e", script], env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=120
        )
        with open(state, encoding="utf-8") as f:
            return done.returncode, done.stdout.decode("utf-8"), json.load(f)["started"]


class StagingStep(unittest.TestCase):
    def test_success_starts_one_execution(self):
        code, out, started = run_step([None])
        self.assertEqual((code, started), (0, 1), out)
        self.assertNotIn("Retrying", out)

    def test_p1001_is_retried_and_says_so(self):
        code, out, started = run_step([PR_UNREACHABLE, None])
        self.assertEqual((code, started), (0, 2), out)
        self.assertRegex(out, r"::warning title=Retrying the staging migration::new-1 .*P1001.*Attempt 1 of 3")
        self.assertIn("slept 30", out)

    def test_gives_up_after_three_and_blames_the_connection(self):
        code, out, started = run_step([PR_UNREACHABLE] * 4)
        self.assertEqual((code, started), (1, 3), out)
        self.assertEqual(out.count("::warning title=Retrying"), 2)
        self.assertIn("::error title=Staging database unreachable::", out)

    def test_no_retry_once_the_step_has_run_15_minutes(self):
        code, out, started = run_step([PR_UNREACHABLE, None], seconds=901)
        self.assertEqual((code, started), (1, 1), out)
        self.assertIn("::error title=Staging database unreachable::", out)

    def test_migration_failure_fails_at_once(self):
        for log in ([*PRISMA_START, *P3018, EXIT], [*TOLERATED_P1001, *P3018, EXIT], "unreadable"):
            code, out, started = run_step([log, None])
            self.assertEqual((code, started), (1, 1), out)
            self.assertIn("::error title=Staging migration failed::", out)
            self.assertNotIn("Retrying", out)

    def test_migration_failure_on_the_retry_fails_at_once(self):
        code, out, started = run_step([PR_UNREACHABLE, [*PRISMA_START, *P3018, EXIT], None])
        self.assertEqual((code, started), (1, 2), out)
        self.assertIn("::error title=Staging migration failed::", out)


def fake_command(argv):
    """Runs when the step's shell functions call back into this file."""
    path = os.environ["STATE"]
    with open(path, encoding="utf-8") as f:
        state = json.load(f)
    if argv[0] == "--execute":
        log = state["logs"][state["started"]]
        state["started"] += 1
        with open(path, "w", encoding="utf-8") as f:
            json.dump(state, f)
        return 0 if log is None else 1
    executions = {"old-1": {"log": PR_UNREACHABLE}}
    for i in range(state["started"]):
        executions[f"new-{i + 1}"] = {"log": state["logs"][i]}
    check.gcloud_json = FakeCloudRun(executions)
    return check.main(argv[1:], sleep=lambda _: None)


if __name__ == "__main__":
    if sys.argv[1:2] in (["--execute"], ["--script"]):
        sys.exit(fake_command(sys.argv[1:]))
    unittest.main()
