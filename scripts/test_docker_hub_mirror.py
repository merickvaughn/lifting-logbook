#!/usr/bin/env python3
"""Image builds keep working while Docker Hub is down (#2441).

On 2026-12-15 a Docker Hub timeout failed a deploy, retries included. Every workflow that builds an
image must set Buildx up through .github/actions/setup-buildx, which reads Docker Hub images from
mirror.gcr.io first, and the Dockerfiles must not fetch their syntax image from Docker Hub.

Run locally:  ``python scripts/test_docker_hub_mirror.py -v``   (needs PyYAML)
CI:           ``.github/workflows/ci.yml`` -> ``lint-and-test`` job.
"""
import glob
import os
import unittest

import yaml

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
ACTION = "./.github/actions/setup-buildx"


def read(path):
    with open(os.path.join(ROOT, path), encoding="utf-8") as f:
        return f.read()


def unmirrored_jobs(workflow):
    """Names of the jobs that build an image without the mirrored setup, or bypass it."""
    bad = []
    for name, job in workflow["jobs"].items():
        steps = job.get("steps", [])
        uses = [s.get("uses", "") for s in steps]
        builds = any("docker/build-push-action" in str(s) for s in steps)
        if any(u.startswith("docker/setup-buildx-action") for u in uses) or (builds and ACTION not in uses):
            bad.append(name)
    return bad


class DockerHubMirror(unittest.TestCase):
    def test_every_image_build_uses_the_mirrored_setup(self):
        built = 0
        for path in glob.glob(os.path.join(ROOT, ".github", "workflows", "*.yml")):
            text = read(path)
            built += "docker/build-push-action" in text
            self.assertEqual(unmirrored_jobs(yaml.safe_load(text)), [], os.path.basename(path))
        self.assertGreaterEqual(built, 3, "expected deploy, staging and docker-nocache-build to build images")

    def test_a_job_without_the_mirrored_setup_is_caught(self):
        build = {"uses": "docker/build-push-action@v6"}
        wrapped = {"uses": "Wandalen/wretry.action@x", "with": {"action": "docker/build-push-action@v6"}}
        plain = {"uses": "docker/setup-buildx-action@v3"}
        jobs = {
            "plain": {"steps": [plain, build]},
            "none": {"steps": [wrapped]},
            "good": {"steps": [{"uses": ACTION}, wrapped]},
        }
        self.assertEqual(unmirrored_jobs({"jobs": jobs}), ["plain", "none"])

    def test_the_setup_mirrors_docker_hub(self):
        steps = yaml.safe_load(read(".github/actions/setup-buildx/action.yml"))["runs"]["steps"]
        setup = next(s for s in steps if s.get("uses", "").startswith("docker/setup-buildx-action"))
        config = setup["with"]["buildkitd-config-inline"]
        self.assertIn('[registry."docker.io"]', config)
        self.assertIn('mirrors = ["mirror.gcr.io"]', config)

    def test_the_dockerfiles_fetch_no_syntax_image(self):
        for path in ("apps/api/Dockerfile", "apps/web/Dockerfile"):
            self.assertNotIn("syntax=", read(path).splitlines()[0], path)


if __name__ == "__main__":
    unittest.main()
