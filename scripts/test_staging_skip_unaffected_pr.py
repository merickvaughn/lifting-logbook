#!/usr/bin/env python3
"""staging.yml leaves staging alone for a PR that changes only the Android app or docs (#3215).

Every pull_request staging run resets the PR database and points staging at it (#1540), which
emptied the mobile test account in the middle of emulator tests. A PR whose files are all under
apps/mobile/ (but not its package.json or patches/, which the images' `npm ci` reads), docs/,
sessions/, .claude/ or root *.md changes nothing staging runs, so its run skips the deploy. This
reads .github/workflows/staging.yml and checks:

1. Preflight's `staging-filter` uses `predicate-quantifier: every` (the default `some` would count
   nearly every file as staging-affecting) with exactly the five negated patterns ADR-027 records,
   and `mobile-install-filter` lists the mobile install inputs. Neither can fail the job.
2. Its decision step sets deploy_staging=false only for a pull_request run whose two filters
   succeeded, said "false", and listed under 3000 files (the PR files API's cap), or for a
   merge_group run whose lane step (scripts/merge-queue-lane.mjs, #3548) wrote the literal "true",
   and true otherwise, including a failed filter or lane step.
3. build-images and staging-integration-tests skip only on the literal 'false', so an unset output
   deploys and tests. Every other job but Preflight, unlock and the PR comment needs build-images
   or a job that does, with no always(), so it is skipped with it.
4. The PR comment says why staging was skipped, and says when the test account wasn't seeded.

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
# The paths ADR-027's 2026-12-28 addendum lets skip staging; widening them changes that decision.
SKIPPED_PATHS = ["!apps/mobile/**", "!docs/**", "!sessions/**", "!.claude/**", "!*.md"]
MOBILE_INSTALL = ["apps/mobile/package.json", "apps/mobile/patches/**"]
# Jobs that may run when build-images is skipped: they deploy nothing.
NOT_DEPLOYING = {"preflight", "build-images", "staging-integration-tests", "unlock-staging", "report-status"}


def jobs():
    return load("staging.yml")["jobs"]


def step(job, step_id):
    return next(s for s in job["steps"] if s.get("id") == step_id)


def patterns(filter_step):
    lines = filter_step["with"]["filters"].splitlines()
    return [line.strip()[2:].strip("'") for line in lines if line.strip().startswith("- ")]


UNAFFECTED = dict(
    EVENT="pull_request", FILTER_OUTCOME="success", AFFECTING="false",
    INSTALL_OUTCOME="success", MOBILE_INSTALL="false", CHANGED_FILES="12", FAST_LANE="",
)


def decide(**overrides):
    """Run the deploy step's script with these inputs; return what it wrote to GITHUB_OUTPUT."""
    script = step(jobs()["preflight"], "deploy")["run"]
    # A relative GITHUB_OUTPUT in the script's working directory, which any bash can open, where a
    # Windows absolute path may not be.
    with tempfile.TemporaryDirectory() as tmp:
        env = {**os.environ, **UNAFFECTED, **overrides, "GITHUB_OUTPUT": "github_output"}
        # The resolved path: on Windows a bare "bash" can start WSL's, which drops this environment.
        subprocess.run([BASH, "-c", script], env=env, cwd=tmp, check=True, capture_output=True, encoding="utf-8")
        with open(os.path.join(tmp, "github_output"), encoding="utf-8") as f:
            return f.read().strip()


class StagingFilterTest(unittest.TestCase):
    def setUp(self):
        self.preflight = jobs()["preflight"]
        self.filter = step(self.preflight, "staging-filter")
        self.install = step(self.preflight, "mobile-install-filter")

    def test_filter_uses_every_with_exactly_the_recorded_paths(self):
        self.assertTrue(str(self.filter["uses"]).startswith("dorny/paths-filter@"))
        self.assertEqual(self.filter["with"]["predicate-quantifier"], "every")
        self.assertEqual(patterns(self.filter), SKIPPED_PATHS)

    def test_mobile_install_inputs_count_as_affecting(self):
        self.assertTrue(str(self.install["uses"]).startswith("dorny/paths-filter@"))
        self.assertNotEqual(self.install["with"].get("predicate-quantifier"), "every")
        self.assertEqual(patterns(self.install), MOBILE_INSTALL)

    def test_filters_cannot_fail_the_job(self):
        for filter_step in (self.filter, self.install):
            self.assertIs(filter_step.get("continue-on-error"), True)
            self.assertLess(filter_step["timeout-minutes"], self.preflight["timeout-minutes"])

    def test_output_is_exported(self):
        self.assertEqual(self.preflight["outputs"]["deploy_staging"], "${{ steps.deploy.outputs.deploy_staging }}")


@unittest.skipUnless(BASH, "needs bash")
class DeployDecisionTest(unittest.TestCase):
    def test_unaffected_pull_request_skips(self):
        self.assertEqual(decide(), "deploy_staging=false")

    def test_affected_pull_request_deploys(self):
        self.assertEqual(decide(AFFECTING="true"), "deploy_staging=true")

    def test_mobile_install_change_deploys(self):
        self.assertEqual(decide(MOBILE_INSTALL="true"), "deploy_staging=true")

    def test_failed_or_empty_filter_deploys(self):
        for overrides in (
            dict(FILTER_OUTCOME="failure", AFFECTING=""),
            dict(AFFECTING=""),
            dict(INSTALL_OUTCOME="failure", MOBILE_INSTALL=""),
            dict(MOBILE_INSTALL=""),
        ):
            self.assertEqual(decide(**overrides), "deploy_staging=true", overrides)

    def test_a_pr_past_the_files_api_cap_deploys(self):
        self.assertEqual(decide(CHANGED_FILES="3000"), "deploy_staging=true")
        self.assertEqual(decide(CHANGED_FILES="2999"), "deploy_staging=false")

    def test_merge_group_deploys_unless_the_lane_says_true(self):
        # A merge_group run never reads the pull_request filters; only the classifier's literal
        # 'true' skips it (#3548), and a failed or empty classifier deploys.
        group = dict(EVENT="merge_group", CHANGED_FILES="0")
        self.assertEqual(decide(**group, FAST_LANE=""), "deploy_staging=true")
        self.assertEqual(decide(**group, FAST_LANE="false"), "deploy_staging=true")
        self.assertEqual(decide(**group, FAST_LANE="True"), "deploy_staging=true")
        self.assertEqual(decide(**group, FAST_LANE="true"), "deploy_staging=false")

    def test_the_lane_never_skips_a_pull_request(self):
        self.assertEqual(decide(AFFECTING="true", FAST_LANE="true"), "deploy_staging=true")


class MergeQueueLaneStepTest(unittest.TestCase):
    """Preflight runs scripts/merge-queue-lane.mjs on merge_group only, and it can't fail the job."""

    def setUp(self):
        self.preflight = jobs()["preflight"]
        self.lane = step(self.preflight, "lane")

    def test_runs_the_classifier_on_merge_group_only(self):
        self.assertEqual(self.lane["if"], "github.event_name == 'merge_group'")
        self.assertEqual(self.lane["run"].strip(), "node scripts/merge-queue-lane.mjs")
        env = self.lane["env"]
        for key in ("base_sha", "head_sha", "base_ref"):
            self.assertEqual(env[key.upper()], "${{ github.event.merge_group.%s }}" % key)
        self.assertEqual(env["MERGE_QUEUE_FAST_LANE"], "${{ vars.MERGE_QUEUE_FAST_LANE }}")

    def test_runs_after_the_checkout_and_cannot_fail_the_job(self):
        ids = [s.get("id") or s.get("name") for s in self.preflight["steps"]]
        self.assertLess(ids.index("Retry checkout"), ids.index("lane"))
        self.assertLess(ids.index("lane"), ids.index("deploy"))
        self.assertIs(self.lane.get("continue-on-error"), True)
        self.assertLess(self.lane["timeout-minutes"], self.preflight["timeout-minutes"])

    def test_decision_reads_the_lane_output(self):
        self.assertEqual(step(self.preflight, "deploy")["env"]["FAST_LANE"], "${{ steps.lane.outputs.fast_lane }}")


class JobGatingTest(unittest.TestCase):
    def setUp(self):
        self.jobs = jobs()

    def test_build_and_tests_skip_only_on_literal_false(self):
        for name in ("build-images", "staging-integration-tests"):
            self.assertIn(SKIP, self.jobs[name]["if"], name)

    def test_no_job_requires_true(self):
        for name, job in self.jobs.items():
            self.assertNotIn("deploy_staging == 'true'", str(job.get("if", "")), name)

    def test_every_deploying_job_is_skipped_with_build_images(self):
        def needs(name):
            value = self.jobs[name].get("needs", [])
            return [value] if isinstance(value, str) else value

        def depends_on_build(name, seen=()):
            return any(n == "build-images" or (n not in seen and depends_on_build(n, (*seen, n))) for n in needs(name))

        for name, job in self.jobs.items():
            if name in NOT_DEPLOYING:
                continue
            self.assertTrue(depends_on_build(name), f"{name} doesn't need build-images, so a skipped run would run it")
            self.assertNotIn("always()", str(job.get("if", "")), f"{name} runs even when build-images is skipped")

    def test_comment_explains_the_skip_and_a_missing_seed(self):
        script = self.jobs["report-status"]["steps"][0]["with"]["script"]
        self.assertIn("needs.preflight.outputs.deploy_staging", script)
        self.assertIn("Staging skipped", script)
        self.assertIn("needs.deploy-api.outputs.test_account_seeded", script)

    def test_seed_check_never_fails_the_deploy(self):
        deploy = self.jobs["deploy-api"]
        check = step(deploy, "seed-check")
        self.assertIs(check.get("continue-on-error"), True)
        self.assertIn("github.event_name == 'pull_request'", check["if"])
        self.assertIn("--seeded", check["run"])
        self.assertEqual(deploy["outputs"]["test_account_seeded"], "${{ steps.seed-check.outputs.seeded }}")


if __name__ == "__main__":
    unittest.main()
