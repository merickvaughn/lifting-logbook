#!/usr/bin/env node
// Pulls the two images the API test setup starts through Testcontainers, so a brief Docker Hub
// failure doesn't fail the run (#2571): the pinned Postgres image from jest.global-setup.js and
// Testcontainers' Ryuk cleanup image. Testcontainers pulls only an image that isn't already
// local, and on 2026-12-20 its Ryuk pull came back empty and failed CI's Lint & Test job.
//
// Each image is pulled first from Google's Docker Hub cache, mirror.gcr.io, the same cache image
// builds read through (#2441), and tagged with its Docker Hub name. When the cache doesn't serve
// it, Docker Hub is tried up to three times. An image counts as pulled only once
// `docker image inspect` finds it under the name Testcontainers looks up.
//
// A failure is a warning, not an error: Testcontainers still tries the pull itself, and if that
// fails too, jest.global-setup.js says which image it couldn't get.
//
// Run: `node apps/api/scripts/pull-testcontainers-images.js` (CI runs it before the tests).

'use strict';

const { execFileSync } = require('child_process');

const MIRROR = 'mirror.gcr.io';
const DOCKER_HUB_ATTEMPTS = 3;
const DOCKER_HUB_RETRY_DELAY_MS = 10_000;

function testcontainersImages() {
  const { POSTGRES_IMAGE } = require('../jest.global-setup');
  // The Ryuk image is named inside Testcontainers, so read it from there; a hard-coded copy would
  // go stale when Testcontainers is upgraded.
  const { getReaperImage } = require('testcontainers/build/reaper/reaper');
  return [POSTGRES_IMAGE, getReaperImage()];
}

// The image's name in mirror.gcr.io, or null for an image that isn't on Docker Hub. The cache keeps
// Docker Hub's official images under library/.
function mirrorName(image) {
  const slash = image.indexOf('/');
  const first = slash === -1 ? '' : image.slice(0, slash);
  if (first === 'docker.io') return mirrorName(image.slice(slash + 1));
  if (first.includes('.') || first.includes(':') || first === 'localhost') return null;
  return `${MIRROR}/${slash === -1 ? `library/${image}` : image}`;
}

// The name to tag a mirror copy with. Docker can't tag with a digest, so a pinned image is tagged
// without it; the inspect afterwards checks Docker still finds it by its pinned name.
function tagName(image) {
  return image.split('@')[0];
}

function dockerCli(args) {
  execFileSync('docker', args, { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });
}

function tryDocker(docker, args) {
  try {
    docker(args);
    return true;
  } catch {
    return false;
  }
}

// Returns where the image came from ('local', 'mirror' or 'docker-hub'), or null if it couldn't be
// pulled. `docker` runs one docker command and throws when it fails.
async function pullImage(image, options = {}) {
  const docker = options.docker ?? dockerCli;
  const sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const attempts = options.attempts ?? DOCKER_HUB_ATTEMPTS;
  const delayMs = options.delayMs ?? DOCKER_HUB_RETRY_DELAY_MS;
  const log = options.log ?? console.log;
  const present = () => tryDocker(docker, ['image', 'inspect', image]);

  if (present()) return 'local';

  // Tagging a pinned image's mirror copy would move a tag already on this machine (a developer's
  // own postgres:16-alpine) to the pinned version, so such an image goes to Docker Hub instead.
  const tag = tagName(image);
  const wouldMoveTag = tag !== image && tryDocker(docker, ['image', 'inspect', tag]);
  const mirror = wouldMoveTag ? null : mirrorName(image);
  if (mirror) {
    if (
      tryDocker(docker, ['pull', '--quiet', mirror]) &&
      tryDocker(docker, ['tag', mirror, tag]) &&
      present()
    ) {
      return 'mirror';
    }
    log(`${MIRROR} didn't serve ${image}; pulling it from Docker Hub.`);
  }

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    if (tryDocker(docker, ['pull', '--quiet', image]) && present()) return 'docker-hub';
    if (attempt < attempts) {
      log(`Pulling ${image} failed; trying again in ${delayMs / 1000}s (attempt ${attempt + 1} of ${attempts}).`);
      await sleep(delayMs);
    }
  }
  return null;
}

async function main() {
  for (const image of testcontainersImages()) {
    const source = await pullImage(image);
    if (source) {
      console.log(`${image}: ${source === 'local' ? 'already present' : `pulled from ${source}`}.`);
    } else {
      // A GitHub Actions annotation; elsewhere it is an ordinary line of output.
      console.log(
        `::warning::Couldn't pull ${image} from ${MIRROR} or Docker Hub. Testcontainers will try once more when the tests start.`,
      );
    }
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.log(`::warning::Pulling the Testcontainers images failed: ${err && err.message ? err.message : err}`);
  });
}

module.exports = { pullImage, mirrorName, tagName, testcontainersImages };
