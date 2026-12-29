#!/usr/bin/env python3
"""staging.yml's Preflight checkout is small, bounded and retried (#3193).

Preflight checks the repo out on merge_group runs only so dorny/paths-filter can diff the queue
entry against `merge_group.base_sha`. On 2026-12-28 that checkout, then a full-history fetch of
every branch and tag (fetch-depth: 0), hung silently until the job's 10-minute limit, and the
cancelled run dropped a PR from the merge queue.

This reads .github/workflows/staging.yml and checks:

1. No Preflight checkout asks for full history (`fetch-depth: 0`); paths-filter fetches the base
   commit itself at depth 1, so one commit is enough.
2. The first checkout has a step timeout shorter than the job's and `continue-on-error`, so a
   stall ends early without failing the job.
3. A second checkout runs only when the first did not succeed, has its own step timeout, and both
   attempts together fit inside the job's timeout.
4. The paths-filter step comes after both checkouts, and it too has a step timeout and
   `continue-on-error`: it fetches the base commit itself, and an empty `image_affecting` output
   means build-images rebuilds, the safe fallback.
5. The paths-filter step uses `predicate-quantifier: every`: with the default `some`, a file counts
   when it matches any negated pattern, so nearly every diff was image-affecting and the PR's
   floating `pr-<N>` image was never reused (#3221).
6. build-images' `Resolve image tag` script, run against a fake `gh`, reuses `pr-<N>` only after a
   successful run from the last 25 days whose two build-and-push steps both succeeded. A run that
   skipped the job, as a mobile- or docs-only run has since #3215, or that reused an image, pushed
   nothing, so it doesn't count; the age bound keeps the image inside Artifact Registry's 30-day
   cleanup policy (#3221).

Run locally:  ``python scripts/test_staging_preflight_checkout.py -v``   (needs PyYAML, bash)
CI:           ``.github/workflows/ci.yml`` -> ``lint-and-test`` job.
"""
import os
import shutil
import subprocess
import tempfile
import unittest

from test_staging_terraform_under_lock import load

BASH = shutil.which("bash")


def is_checkout(step):
    return str(step.get("uses", "")).startswith("actions/checkout@")


def preflight():
    return load("staging.yml")["jobs"]["preflight"]


class PreflightCheckoutTest(unittest.TestCase):
    def setUp(self):
        self.job = preflight()
        self.steps = self.job["steps"]
        self.checkouts = [(i, s) for i, s in enumerate(self.steps) if is_checkout(s)]

    def test_two_checkouts_first_then_retry(self):
        self.assertEqual(len(self.checkouts), 2, "Preflight should have a checkout and one retry")

    def test_no_full_history_fetch(self):
        for _, step in self.checkouts:
            depth = (step.get("with") or {}).get("fetch-depth")
            self.assertNotEqual(str(depth), "0", "Preflight checkout must not fetch full history")

    def test_first_checkout_is_bounded_and_non_fatal(self):
        _, first = self.checkouts[0]
        self.assertEqual(first.get("id"), "checkout")
        self.assertIs(first.get("continue-on-error"), True)
        self.assertLess(first["timeout-minutes"], self.job["timeout-minutes"])

    def test_retry_runs_only_after_first_fails(self):
        _, retry = self.checkouts[1]
        condition = str(retry.get("if", ""))
        self.assertIn("steps.checkout.outcome != 'success'", condition)
        self.assertIn("github.event_name == 'merge_group'", condition)
        self.assertNotIn("continue-on-error", retry)
        self.assertIn("timeout-minutes", retry)

    def test_attempts_fit_inside_job_timeout(self):
        total = sum(step["timeout-minutes"] for _, step in self.checkouts)
        self.assertLess(total, self.job["timeout-minutes"])

    def test_filter_runs_after_both_checkouts(self):
        filter_index = next(i for i, s in enumerate(self.steps) if s.get("id") == "filter")
        self.assertGreater(filter_index, self.checkouts[-1][0])

    def test_filter_fetch_is_bounded_and_falls_back_to_rebuild(self):
        # paths-filter fetches the base commit itself; a stall there must not use the job's
        # budget. An empty image_affecting output means build-images rebuilds.
        step = next(s for s in self.steps if s.get("id") == "filter")
        self.assertIs(step.get("continue-on-error"), True)
        self.assertLess(step["timeout-minutes"], self.job["timeout-minutes"])
        build = load("staging.yml")["jobs"]["build-images"]
        reads = [s for s in build["steps"]
                 if "image_affecting" in s.get("run", "") + str((s.get("env") or {}).values())]
        self.assertEqual([s.get("id") for s in reads], ["image-tag"],
                         "only Resolve image tag should read preflight's image_affecting")
        self.assertEqual(reads[0]["env"]["IMAGE_AFFECTING"], "${{ needs.preflight.outputs.image_affecting }}")
        self.assertIn('"$IMAGE_AFFECTING" == "false"', reads[0]["run"])

    def test_filter_counts_a_file_only_outside_every_skip_path(self):
        # The patterns are all negations, so only `every` makes a docs- or test-only diff false.
        step = next(s for s in self.steps if s.get("id") == "filter")
        self.assertEqual(step["with"].get("predicate-quantifier"), "every")
        self.assertIn("image_affecting:", step["with"]["filters"])


# A stand-in for the gh CLI. `gh run list` prints FAKE_RUNS, one id per line, as its --jq would;
# `gh api .../runs/<id>/jobs` prints FAKE_BUILD_<id>, the two build steps' conclusions joined by ",".
# FAKE_FAIL makes every call fail. Each call's arguments go to gh.log.
FAKE_GH = """#!/usr/bin/env bash
echo "$*" >> gh.log
[[ -n "$FAKE_FAIL" ]] && exit 1
case "$1" in
  run) for id in $FAKE_RUNS; do echo "$id"; done ;;
  api) id=$(echo "$2" | sed -E 's#.*/runs/([0-9]+)/jobs.*#\\1#'); var="FAKE_BUILD_$id"; echo "${!var}" ;;
esac
"""

PULL_REQUEST = dict(
    EVENT="pull_request", IMAGE_AFFECTING="false", HEAD_REF="claude/some-branch",
    HEAD_SHA="abc123", PR_NUMBER="42", REPO="owner/repo", MERGE_GROUP_SHA="",
)


def resolve(**env):
    """Run build-images' Resolve image tag script as Actions does; return (outputs, gh calls)."""
    build = load("staging.yml")["jobs"]["build-images"]
    script = next(s for s in build["steps"] if s.get("id") == "image-tag")["run"]
    with tempfile.TemporaryDirectory() as tmp:
        os.mkdir(os.path.join(tmp, "bin"))
        with open(os.path.join(tmp, "bin", "gh"), "w", encoding="utf-8", newline="\n") as f:
            f.write(FAKE_GH)
        merged = {**os.environ, **PULL_REQUEST, **env, "GITHUB_OUTPUT": "github_output"}
        # Relative paths, which any bash can open; the resolved bash, since a bare "bash" on
        # Windows can start WSL's, which drops this environment.
        wrapped = 'chmod +x bin/gh; PATH="$PWD/bin:$PATH"; touch gh.log\n' + script
        subprocess.run([BASH, "--noprofile", "--norc", "-eo", "pipefail", "-c", wrapped],
                       env=merged, cwd=tmp, check=True, capture_output=True, encoding="utf-8")
        with open(os.path.join(tmp, "github_output"), encoding="utf-8") as f:
            outputs = dict(line.split("=", 1) for line in f.read().split())
        with open(os.path.join(tmp, "gh.log"), encoding="utf-8") as f:
            # One entry per call; a multi-line --jq filter continues on the lines after it.
            return outputs, [line for line in f.read().splitlines() if line.startswith(("run ", "api "))]


@unittest.skipUnless(BASH, "needs bash")
class ResolveImageTagTest(unittest.TestCase):
    REBUILD = {"image_tag": "abc123", "skip_build": "false"}
    REUSE = {"image_tag": "pr-42", "skip_build": "true"}

    def test_reuses_after_a_run_that_built(self):
        outputs, calls = resolve(FAKE_RUNS="7", FAKE_BUILD_7="success,success")
        self.assertEqual(outputs, self.REUSE)
        self.assertIn("--branch claude/some-branch", calls[0])
        self.assertIn("--status success", calls[0])
        # Only runs from the last 25 days, inside Artifact Registry's 30-day cleanup.
        self.assertRegex(calls[0], r'select\(\.createdAt >= "\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ"\)')

    def test_skips_a_run_whose_build_job_was_skipped(self):
        # The #3221 hazard: a docs-only first push succeeds without pushing pr-<N>.
        outputs, _ = resolve(FAKE_RUNS="9", FAKE_BUILD_9="")
        self.assertEqual(outputs, self.REBUILD)

    def test_skips_a_run_that_reused(self):
        # It pushed nothing, and the image it reused may be past the cleanup policy's age.
        outputs, _ = resolve(FAKE_RUNS="9", FAKE_BUILD_9="skipped,skipped")
        self.assertEqual(outputs, self.REBUILD)

    def test_skips_a_run_that_built_only_one_image(self):
        outputs, _ = resolve(FAKE_RUNS="9", FAKE_BUILD_9="success,skipped")
        self.assertEqual(outputs, self.REBUILD)

    def test_looks_past_runs_that_pushed_nothing_to_one_that_built(self):
        outputs, calls = resolve(FAKE_RUNS="9 8 7", FAKE_BUILD_9="", FAKE_BUILD_8="skipped,skipped",
                                 FAKE_BUILD_7="success,success")
        self.assertEqual(outputs, self.REUSE)
        self.assertEqual(len(calls), 4)

    def test_cold_start_rebuilds(self):
        outputs, _ = resolve(FAKE_RUNS="")
        self.assertEqual(outputs, self.REBUILD)

    def test_gh_failure_rebuilds(self):
        outputs, _ = resolve(FAKE_RUNS="7", FAKE_BUILD_7="success,success", FAKE_FAIL="1")
        self.assertEqual(outputs, self.REBUILD)

    def test_image_affecting_or_unset_rebuilds_without_asking(self):
        for value in ("true", ""):
            outputs, calls = resolve(IMAGE_AFFECTING=value, FAKE_RUNS="7", FAKE_BUILD_7="success,success")
            self.assertEqual(outputs, self.REBUILD)
            self.assertEqual(calls, [])

    def test_merge_group_builds_its_head_sha(self):
        outputs, calls = resolve(EVENT="merge_group", MERGE_GROUP_SHA="def456", FAKE_RUNS="7", FAKE_BUILD_7="success,success")
        self.assertEqual(outputs, {"image_tag": "def456", "skip_build": "false"})
        self.assertEqual(calls, [])


if __name__ == "__main__":
    unittest.main()
