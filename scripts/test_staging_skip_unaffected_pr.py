#!/usr/bin/env python3
"""staging.yml leaves staging alone for a PR that changes only the Android app or docs (#3215).

Every pull_request staging run resets the PR database and points staging at it (#1540), which
emptied the mobile test account in the middle of emulator tests. A PR whose files are all under
apps/mobile/, docs/, sessions/, .claude/ or root *.md changes nothing staging runs, so its run
skips the deploy. This reads .github/workflows/staging.yml and checks:

1. Preflight has a paths filter, `staging-filter`, with `predicate-quantifier: every` (the default
   `some` would count nearly every file as staging-affecting) and only negated patterns, including
   apps/mobile/**; it can't fail the job.
2. Its decision step sets deploy_staging=false only for a pull_request run whose filter succeeded
   and said "false", and true otherwise, including a failed filter and every merge_group run.
3. build-images and staging-integration-tests skip only on the literal 'false', so an unset output
   deploys and tests; every other deploy job needs build-images, so it is skipped with it.
4. The PR comment says why staging was skipped.

Run locally:  ``python scripts/test_staging_skip_unaffected_pr.py -v``   (needs PyYAML, bash)
CI:           ``.github/workflows/ci.yml`` -> ``lint-and-test`` job.
"""
import os
import shutil
import subprocess
import tempfile
import unittest

from test_staging_terraform_under_lock import load

SKIP = "needs.preflight.outputs.deploy_staging != 'false'"
BASH = shutil.which("bash")


def jobs():
    return load("staging.yml")["jobs"]


def step(job, step_id):
    return next(s for s in job["steps"] if s.get("id") == step_id)


def decide(event, outcome, affecting):
    """Run the deploy step's script with these inputs; return what it wrote to GITHUB_OUTPUT."""
    script = step(jobs()["preflight"], "deploy")["run"]
    # A relative GITHUB_OUTPUT in the script's working directory, which any bash can open, where a
    # Windows absolute path may not be.
    with tempfile.TemporaryDirectory() as tmp:
        env = dict(os.environ, EVENT=event, FILTER_OUTCOME=outcome, AFFECTING=affecting, GITHUB_OUTPUT="github_output")
        # The resolved path: on Windows a bare "bash" can start WSL's, which drops this environment.
        subprocess.run([BASH, "-c", script], env=env, cwd=tmp, check=True, capture_output=True, encoding="utf-8")
        with open(os.path.join(tmp, "github_output"), encoding="utf-8") as f:
            return f.read().strip()


class StagingFilterTest(unittest.TestCase):
    def setUp(self):
        self.preflight = jobs()["preflight"]
        self.filter = step(self.preflight, "staging-filter")

    def test_filter_uses_every_with_only_negated_patterns(self):
        self.assertTrue(str(self.filter["uses"]).startswith("dorny/paths-filter@"))
        self.assertEqual(self.filter["with"]["predicate-quantifier"], "every")
        patterns = [line.strip()[2:].strip("'") for line in self.filter["with"]["filters"].splitlines() if line.strip().startswith("- ")]
        self.assertIn("!apps/mobile/**", patterns)
        for pattern in patterns:
            self.assertTrue(pattern.startswith("!"), pattern)

    def test_filter_cannot_fail_the_job(self):
        self.assertIs(self.filter.get("continue-on-error"), True)
        self.assertLess(self.filter["timeout-minutes"], self.preflight["timeout-minutes"])

    def test_output_is_exported(self):
        self.assertEqual(self.preflight["outputs"]["deploy_staging"], "${{ steps.deploy.outputs.deploy_staging }}")


@unittest.skipUnless(BASH, "needs bash")
class DeployDecisionTest(unittest.TestCase):
    def test_unaffected_pull_request_skips(self):
        self.assertEqual(decide("pull_request", "success", "false"), "deploy_staging=false")

    def test_affected_pull_request_deploys(self):
        self.assertEqual(decide("pull_request", "success", "true"), "deploy_staging=true")

    def test_failed_filter_deploys(self):
        self.assertEqual(decide("pull_request", "failure", ""), "deploy_staging=true")
        self.assertEqual(decide("pull_request", "success", ""), "deploy_staging=true")

    def test_merge_group_always_deploys(self):
        self.assertEqual(decide("merge_group", "success", "false"), "deploy_staging=true")


class JobGatingTest(unittest.TestCase):
    def setUp(self):
        self.jobs = jobs()

    def test_build_and_tests_skip_only_on_literal_false(self):
        for name in ("build-images", "staging-integration-tests"):
            self.assertIn(SKIP, self.jobs[name]["if"], name)

    def test_no_job_requires_true(self):
        for name, job in self.jobs.items():
            self.assertNotIn("deploy_staging == 'true'", str(job.get("if", "")), name)

    def test_deploy_jobs_need_build_images(self):
        for name in ("lock-staging", "deploy-api", "deploy-web"):
            self.assertIn("build-images", self.jobs[name]["needs"], name)
            self.assertNotIn("always()", str(self.jobs[name]["if"]), name)
        self.assertIn("lock-staging", self.jobs["terraform-staging"]["needs"])

    def test_comment_explains_the_skip(self):
        script = self.jobs["report-status"]["steps"][0]["with"]["script"]
        self.assertIn("needs.preflight.outputs.deploy_staging", script)
        self.assertIn("Staging skipped", script)


if __name__ == "__main__":
    unittest.main()
