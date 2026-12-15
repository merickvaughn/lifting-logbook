#!/usr/bin/env python3
"""Did a migrate job fail only because it couldn't reach the database (Prisma P1001)? (#2382)

staging.yml and deploy.yml (staging and production, #2418) run this after
`gcloud run jobs execute --wait` fails, and start the job again only when this exits 0. On 2026-12-14 one execution timed out connecting to a healthy staging database
and failed a PR's required check; the next execution was fine.

Exits 0 and prints the execution's name when all of these hold, and 1 otherwise, with the reason on
stderr. Anything it can't read is a 1, so an unknown failure is never retried.

1. Exactly one execution is new since the names in --known, so it is the one this step started.
2. That execution has finished and failed, so a retry can't overlap it.
3. Its log is complete: the container's exit line is there and two reads in a row agree. Log lines
   arrive out of order, so the exit line alone can come before the error.
4. The failure in the log is P1001 and nothing else.

Two things make (4) more than a search for "P1001":
- The shared job's first step is a Node script, and Prisma Client prints P1001's message without
  its code. So the message is what's matched.
- The PR job carries on when its first step (ending other sessions) fails. A P1001 there can come
  before a real migration failure, so everything up to that step's own warning is ignored. If the
  warning hasn't arrived, that step's wording gives it away: the code alone on its line.

Usage:
  python3 scripts/staging-migrate-unreachable.py --job <job> --region <region> --project <project>
                                                 --known "<execution names that existed before>"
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


def failed_execution(scope, job, known, sleep):
    """(name, None) for the one new execution once it has failed, else (None, why not)."""
    why = None
    for attempt in range(TRIES):
        if attempt:
            sleep(POLL_SEC)
        executions = gcloud_json("run", "jobs", "executions", "list", f"--job={job}", *scope, "--limit=10")
        if executions is None:
            why = f"the executions of {job} couldn't be listed"
            continue
        new = [e for e in executions if e["metadata"]["name"] not in known]
        if len(new) != 1:
            return None, f"{len(new)} executions of {job} are new, not 1"
        name, status = new[0]["metadata"]["name"], new[0].get("status", {})
        if not status.get("completionTime"):
            why = f"{name} is still running"
            continue
        if not status.get("failedCount"):
            return None, f"{name} finished without a failed task"
        return name, None
    return None, why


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
        lines = [line for e in entries for line in (e.get("textPayload") or "").splitlines()]
        if lines == previous and any(EXITED in line for line in lines):
            return lines
        previous = lines
    return None


def main(argv=None, sleep=time.sleep):
    parser = argparse.ArgumentParser()
    parser.add_argument("--job", required=True)
    parser.add_argument("--region", required=True)
    parser.add_argument("--project", required=True)
    parser.add_argument("--known", required=True, help="names of the job's executions before this one")
    args = parser.parse_args(argv)

    scope = [f"--region={args.region}", f"--project={args.project}"]
    name, why = failed_execution(scope, args.job, set(args.known.split()), sleep)
    if name is None:
        print(f"Not retrying: {why}.", file=sys.stderr)
        return 1
    lines = complete_log(args.project, name, sleep)
    if lines is None:
        print(f"Not retrying: the log of {name} couldn't be read in full.", file=sys.stderr)
        return 1
    unreachable, why = only_unreachable(lines)
    print(f"{name} failed: {why}.", file=sys.stderr)
    if not unreachable:
        return 1
    print(name)
    return 0


if __name__ == "__main__":
    sys.exit(main())
