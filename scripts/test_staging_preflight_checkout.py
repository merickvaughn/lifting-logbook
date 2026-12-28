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

Run locally:  ``python scripts/test_staging_preflight_checkout.py -v``   (needs PyYAML)
CI:           ``.github/workflows/ci.yml`` -> ``lint-and-test`` job.
"""
import unittest

from test_staging_terraform_under_lock import load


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
        reads = [s.get("run", "") for s in build["steps"] if "image_affecting" in s.get("run", "")]
        self.assertTrue(reads, "build-images should read preflight's image_affecting")
        for run in reads:
            self.assertIn('image_affecting }}" == "false"', run)


if __name__ == "__main__":
    unittest.main()
