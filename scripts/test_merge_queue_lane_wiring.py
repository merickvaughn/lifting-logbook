#!/usr/bin/env python3
"""ci.yml skips Playwright E2E and DB Integration Tests only for a mobile-only merge-queue entry (#3548).

scripts/merge-queue-lane.mjs decides the lane; merge-queue-lane.test.mjs tests the decision. This
reads .github/workflows/ci.yml and checks the wiring around it:

1. The merge-queue-lane job runs on merge_group only (job-level if, so other runs don't wait for a
   runner), passes the event's SHAs through env, and the classifier step can't fail the job.
2. db-integration and e2e skip only on the literal 'true' from that job, so a failed, skipped or
   empty lane runs them; e2e still runs only after Lint & Test succeeds.
3. Lint & Test, the Observability smoke test and every other job never read the lane.
4. The required check names are unchanged.

Run locally:  ``python scripts/test_merge_queue_lane_wiring.py -v``   (needs PyYAML)
CI:           ``.github/workflows/ci.yml`` -> ``lint-and-test`` job.
"""
import os
import unittest

import yaml

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NOT_TRUE = "needs.merge-queue-lane.outputs.fast_lane != 'true'"
SKIPPABLE = {"db-integration", "e2e"}


def jobs():
    with open(os.path.join(ROOT, ".github", "workflows", "ci.yml"), encoding="utf-8") as f:
        return yaml.safe_load(f)["jobs"]


def needs(job):
    value = job.get("needs", [])
    return [value] if isinstance(value, str) else value


class LaneJobTest(unittest.TestCase):
    def setUp(self):
        self.job = jobs()["merge-queue-lane"]
        self.lane = next(s for s in self.job["steps"] if s.get("id") == "lane")

    def test_runs_the_classifier_on_merge_group_only(self):
        self.assertEqual(self.job["if"], "github.event_name == 'merge_group'")
        self.assertEqual(self.lane["run"].strip(), "node scripts/merge-queue-lane.mjs")
        for key in ("base_sha", "head_sha", "base_ref"):
            self.assertEqual(self.lane["env"][key.upper()], "${{ github.event.merge_group.%s }}" % key)
        self.assertEqual(self.lane["env"]["MERGE_QUEUE_FAST_LANE"], "${{ vars.MERGE_QUEUE_FAST_LANE }}")

    def test_classifier_cannot_fail_the_job(self):
        self.assertIs(self.lane.get("continue-on-error"), True)
        self.assertLess(self.lane["timeout-minutes"], self.job["timeout-minutes"])

    def test_exports_the_decision(self):
        self.assertEqual(self.job["outputs"]["fast_lane"], "${{ steps.lane.outputs.fast_lane }}")


class SkippedJobsTest(unittest.TestCase):
    def setUp(self):
        self.jobs = jobs()

    def test_skip_only_on_the_literal_true_and_survive_a_failed_lane(self):
        for name in SKIPPABLE:
            job = self.jobs[name]
            self.assertIn("merge-queue-lane", needs(job), name)
            condition = job["if"]
            self.assertIn(NOT_TRUE, condition, name)
            # Without !cancelled() a failed lane job would skip these jobs, which reports success.
            self.assertIn("!cancelled()", condition, name)
            self.assertNotIn("fast_lane == 'true'", condition, name)

    def test_e2e_still_waits_for_lint_and_test_to_succeed(self):
        e2e = self.jobs["e2e"]
        self.assertIn("lint-and-test", needs(e2e))
        self.assertIn("needs.lint-and-test.result == 'success'", e2e["if"])

    def test_no_other_job_reads_the_lane(self):
        for name, job in self.jobs.items():
            if name in SKIPPABLE or name == "merge-queue-lane":
                continue
            self.assertNotIn("merge-queue-lane", needs(job), name)
            self.assertNotIn("fast_lane", str(job.get("if", "")), name)

    def test_required_check_names_are_unchanged(self):
        names = {job["name"] for job in self.jobs.values()}
        for required in ("Lint & Test", "DB Integration Tests", "Observability Stack Smoke Test", "Playwright E2E"):
            self.assertIn(required, names)


if __name__ == "__main__":
    unittest.main()
