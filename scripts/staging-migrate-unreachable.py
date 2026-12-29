#!/usr/bin/env python3
"""Did a migrate job fail only because it couldn't reach the database (Prisma P1001, #2382), or
because Cloud Run never started its container (#2428)?

staging.yml and deploy.yml (staging and production, #2418) run this after
`gcloud run jobs execute --wait` fails, and start the job again only when this exits 0. On 2026-12-14 one execution timed out connecting to a healthy staging database
and failed a PR's required check; the next execution was fine.

With --known, exits 0 and prints "<execution>: <why it's safe to retry>" when (1) holds, and either
(2) or all of (3) to (5). Otherwise it exits 1 with the reason on stderr. Anything it can't read is
a 1, so an unknown failure is never retried.

1. Exactly one execution is new since the names in --known, so it is the one this step started.
2. Cloud Run gave up on it before its container started (`never_started`), so no migration ran.
3. That execution has finished and failed, so a retry can't overlap it.
4. Its log is complete: the container's exit line is there and two reads in a row agree. Log lines
   arrive out of order, so the exit line alone can come before the error.
5. The failure in the log is P1001 and nothing else.

Two things make (5) more than a search for "P1001":
- The shared job's first step is a Node script, and Prisma Client prints P1001's message without
  its code. So the message is what's matched.
- The PR job carries on when its first step (ending other sessions) fails. A P1001 there can come
  before a real migration failure, so everything up to that step's own warning is ignored. If the
  warning hasn't arrived, that step's wording gives it away: the code alone on its line.

With --seeded, which staging.yml runs after a pull_request run's migration succeeded, it exits 0
when the job's newest succeeded execution logged that it seeded the mobile test account, and 1 with
the reason otherwise; the workflow turns a 1 into a warning, since a failed seed only warns (#3215).

With --list, which staging.yml runs before it migrates, it prints the job's last 10 executions, one
"<execution> running" or "<execution> finished" per line, and exits 1 if they can't be listed.

Usage:
  python3 scripts/staging-migrate-unreachable.py --job <job> --region <region> --project <project>
                                                 (--known "<execution names that existed before>" | --list | --seeded)
"""
import argparse
import json
import re
import subprocess
import sys
import time

# P1001's message: https://www.prisma.io/docs/orm/reference/error-reference#p1001
UNREACHABLE = "Can't reach database server at"
# Printed by the PR job (infra/terraform/cloud-run.tf) when it carries on past its first step.
TOLERATED = "[staging-migrate] Could not end other sessions on"
EXITED = "Container called exit("
# Logged by apps/api/src/seed/seed-pr-database.job.ts when it seeded the test account (#3215).
SEEDED = "[staging-seed] Seeded the test account in"
# Status fields an execution only has once Cloud Run has started, or been told to cancel, its task.
TASK_SIGNS = ("startTime", "runningCount", "succeededCount", "failedCount", "cancelledCount")
LOG_LIMIT = 1000
# 90s of waits covers Cloud Logging's usual delay. With every call timing out, each of the two polls
# below gives up after about 5 minutes, and the step then fails.
TRIES = 7
POLL_SEC = 15
CALL_TIMEOUT_SEC = 30


def gcloud_json(*args):
    """The parsed JSON a gcloud command prints, or None if it failed."""
    try:
        out = subprocess.run(
            ["gcloud", *args, "--format=json"], stdout=subprocess.PIPE, check=True, timeout=CALL_TIMEOUT_SEC
        ).stdout
        return json.loads(out.decode("utf-8"))
    except (OSError, subprocess.SubprocessError, ValueError) as err:
        print(f"gcloud {' '.join(args[:4])} failed: {err}", file=sys.stderr)
        return None


def only_unreachable(lines):
    """(True, why) if the log's failure is P1001 alone, else (False, why not)."""
    for i in reversed(range(len(lines))):
        if TOLERATED in lines[i]:
            lines = lines[i + 1 :]
            break
    if any(line.strip() == "Error: P1001" for line in lines):
        return False, "its log shows P1001 only in a step the job carries on past"
    for line in lines:
        other_code = set(re.findall(r"\bP\d{4}\b", line)) - {"P1001"}
        other_error = re.match(r"\s*(Error|ERROR)\b", line) and not ("P1001" in line or UNREACHABLE in line)
        if other_code or other_error:
            return False, f"its log has another error: {line.strip()[:200]}"
    if not any(UNREACHABLE in line for line in lines):
        return False, "its log doesn't show P1001 (can't reach database server)"
    return True, "P1001, can't reach database server"


def list_executions(scope, job):
    """[(name, status)] of the job's last 10 executions, newest first, or None if the call failed."""
    executions = gcloud_json("run", "jobs", "executions", "list", f"--job={job}", *scope, "--limit=10")
    return executions and [(e["metadata"]["name"], e.get("status", {})) for e in executions]


def never_started(status):
    """Cloud Run gave up on the execution before its container started, so it can't run any more.

    Such an execution has no completionTime and never gets one, so that can't be what decides. Both
    conditions are "Unknown" while Cloud Run is still trying, and any sign of a task means this isn't
    proven. https://cloud.google.com/run/docs/reference/rest/v1/namespaces.executions#ExecutionStatus
    """
    conditions = {c["type"]: c["status"] for c in status.get("conditions", [])}
    if any(status.get(sign) for sign in TASK_SIGNS):
        return False
    return conditions.get("Completed") == conditions.get("Started") == "False"


def failed_execution(scope, job, known, sleep):
    """(name, status, None) for the one new execution once it has failed, else (None, None, why not)."""
    why = None
    for attempt in range(TRIES):
        if attempt:
            sleep(POLL_SEC)
        executions = list_executions(scope, job)
        if executions is None:
            why = f"the executions of {job} couldn't be listed"
            continue
        new = [(name, status) for name, status in executions if name not in known]
        if len(new) != 1:
            return None, None, f"{len(new)} executions of {job} are new, not 1"
        [(name, status)] = new
        if never_started(status):
            return name, status, None
        if not status.get("completionTime"):
            why = f"{name} is still running"
            continue
        if not status.get("failedCount"):
            return None, None, f"{name} finished without a failed task"
        return name, status, None
    return None, None, why


def complete_log(project, name, sleep):
    """The execution's log lines, oldest first, or None if a complete log couldn't be read."""
    query = f'resource.type="cloud_run_job" AND labels."run.googleapis.com/execution_name"="{name}"'
    previous = None
    for attempt in range(TRIES):
        if attempt:
            sleep(POLL_SEC)
        entries = gcloud_json(
            "logging", "read", query, f"--project={project}", "--order=asc", f"--limit={LOG_LIMIT}"
        )
        if entries is None:
            continue
        # A JSON line on stdout, like the seed job's, arrives as jsonPayload rather than text.
        lines = [
            line
            for e in entries
            for line in (e.get("textPayload") or (e.get("jsonPayload") or {}).get("message") or "").splitlines()
        ]
        if lines == previous and any(EXITED in line for line in lines):
            return lines
        previous = lines
    return None


def seeded(scope, project, job, sleep):
    """(True, line) if the job's newest succeeded execution seeded the test account, else (False, why).

    The PR job seeds the mobile test account after its reset, and a failed seed only warns (#3215).
    The staging lock serializes runs, so the newest succeeded execution is the one this run started.
    """
    executions = list_executions(scope, job)
    if executions is None:
        return False, f"the executions of {job} couldn't be listed"
    done = [name for name, status in executions if status.get("completionTime") and status.get("succeededCount")]
    if not done:
        return False, f"no succeeded execution of {job} was found"
    lines = complete_log(project, done[0], sleep)
    if lines is None:
        return False, f"the log of {done[0]} couldn't be read in full"
    if any(SEEDED in line for line in lines):
        return True, f"{done[0]}: seeded the test account"
    said = [line.strip() for line in lines if "[staging-seed]" in line]
    return False, f"{done[0]}: {said[-1] if said else 'its log has no [staging-seed] line'}"


def main(argv=None, sleep=time.sleep):
    parser = argparse.ArgumentParser()
    parser.add_argument("--job", required=True)
    parser.add_argument("--region", required=True)
    parser.add_argument("--project", required=True)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--known", help="names of the job's executions before this one")
    mode.add_argument("--list", action="store_true", help="print the job's executions and which may still run")
    mode.add_argument("--seeded", action="store_true", help="did the newest succeeded execution seed the test account")
    args = parser.parse_args(argv)

    scope = [f"--region={args.region}", f"--project={args.project}"]
    if args.seeded:
        ok, why = seeded(scope, args.project, args.job, sleep)
        print(why, file=sys.stdout if ok else sys.stderr)
        return 0 if ok else 1
    if args.list:
        executions = list_executions(scope, args.job)
        if executions is None:
            return 1
        for name, status in executions:
            print(name, "finished" if status.get("completionTime") or never_started(status) else "running")
        return 0
    name, status, why = failed_execution(scope, args.job, set(args.known.split()), sleep)
    if name is None:
        print(f"Not retrying: {why}.", file=sys.stderr)
        return 1
    if never_started(status):
        [message] = [c.get("message", "no reason given") for c in status["conditions"] if c["type"] == "Started"]
        print(f"{name}: Cloud Run never started its container ({message})")
        return 0
    lines = complete_log(args.project, name, sleep)
    if lines is None:
        print(f"Not retrying: the log of {name} couldn't be read in full.", file=sys.stderr)
        return 1
    unreachable, why = only_unreachable(lines)
    print(f"{name} failed: {why}.", file=sys.stderr)
    if not unreachable:
        return 1
    print(f"{name}: it couldn't reach the database (P1001)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
