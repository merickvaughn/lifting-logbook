#!/usr/bin/env node
/**
 * Decides whether a merge-queue entry takes the mobile-only fast lane (#3548, ADR-030 amendment
 * 2027-01-01). A fast-lane entry skips Playwright E2E, DB Integration Tests and the Staging
 * deploy and integration tests, none of which can see a change confined to the Android app.
 * Lint & Test still runs every workspace's lint, typecheck and tests.
 *
 * The entry's change is every file that differs between its merge-group commit and either the
 * event's base_sha or the current tip of the base branch. GitHub's docs say a merge group holds
 * the base branch plus every pull request ahead of it in the queue plus this one, but don't define
 * base_sha, so the union covers every pull request not yet on main whichever commit base_sha is.
 *
 * Fails safe: anything other than a merge_group run, an empty diff, or any git error writes
 * fast_lane=false, and the workflows skip only on the literal 'true'.
 *
 * Usage (GitHub Actions): EVENT, BASE_SHA, HEAD_SHA and BASE_REF in the environment; writes
 * fast_lane=true|false to $GITHUB_OUTPUT. The repository variable MERGE_QUEUE_FAST_LANE set to
 * anything but "on" (conventionally "off") turns the fast lane off for every entry without a pull
 * request.
 */

import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Neutral paths: nothing the skipped jobs build, deploy or test reads them. */
const NEUTRAL_PREFIXES = ['docs/', 'sessions/', '.claude/'];

/** Workspaces only the Android app uses. apps/web and apps/api import neither. */
const MOBILE_PREFIXES = ['apps/mobile/', 'packages/design-tokens/'];

/**
 * Files inside those workspaces that a staging image still reads: apps/api/Dockerfile copies the
 * whole repository and runs `npm ci` over every workspace, which reads each package.json and runs
 * apps/mobile's postinstall over its patches. (apps/web/Dockerfile prunes to web's own workspaces.)
 */
const INSTALL_INPUTS = ['apps/mobile/package.json', 'apps/mobile/patches/', 'packages/design-tokens/package.json'];

/** True when a changed file can't affect anything a fast-lane entry skips. */
export function isFastLanePath(path) {
  if (INSTALL_INPUTS.some((p) => (p.endsWith('/') ? path.startsWith(p) : path === p))) return false;
  if (MOBILE_PREFIXES.some((p) => path.startsWith(p))) return true;
  if (NEUTRAL_PREFIXES.some((p) => path.startsWith(p))) return true;
  // Root-level Markdown only; a README inside a workspace is left to the full run.
  return !path.includes('/') && path.endsWith('.md');
}

/**
 * Classifies a set of changed files. An empty set runs everything: a merge-queue entry always
 * changes something, so an empty diff means the diff went wrong.
 */
export function classify(paths) {
  const files = [...new Set(paths.filter(Boolean))].sort();
  if (files.length === 0) return { fastLane: false, fault: true, files, blocking: [], reason: 'no changed files found' };
  const blocking = files.filter((p) => !isFastLanePath(p));
  if (blocking.length > 0) {
    return { fastLane: false, files, blocking, reason: `${blocking.length} of ${files.length} changed files are outside the mobile-only set` };
  }
  return { fastLane: true, files, blocking, reason: `all ${files.length} changed files are mobile-only or docs` };
}

function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

/** Files that differ between head and either base; each base must be present in the repo. */
export function changedFiles({ head, bases, cwd }) {
  const files = new Set();
  for (const base of bases) {
    for (const line of git(['diff', '--name-only', '--no-renames', base, head], cwd).split('\n')) {
      if (line.trim()) files.add(line.trim());
    }
  }
  return [...files];
}

/** Runs the classification for one workflow run and returns what to write to GITHUB_OUTPUT. */
export function decide(env, cwd = process.cwd()) {
  const { EVENT, BASE_SHA, HEAD_SHA, BASE_REF, MERGE_QUEUE_FAST_LANE } = env;
  // Any value but "on" turns the lane off, so a misspelled "OFF" or "false" fails safe.
  const switchValue = String(MERGE_QUEUE_FAST_LANE ?? '').trim();
  if (switchValue && switchValue.toLowerCase() !== 'on') {
    return { fastLane: false, reason: `the MERGE_QUEUE_FAST_LANE repository variable is "${switchValue}", which turns the fast lane off`, blocking: [] };
  }
  if (EVENT !== 'merge_group') return { fastLane: false, reason: `${EVENT || 'unknown'} run: only merge-queue entries take the fast lane`, blocking: [] };
  if (!BASE_SHA || !HEAD_SHA || !BASE_REF) return { fastLane: false, fault: true, reason: 'base_sha, head_sha or base_ref is empty', blocking: [] };
  const branch = BASE_REF.replace(/^refs\/heads\//, '');
  const tracking = `refs/remotes/origin/${branch}`;
  try {
    // Depth 1 is enough: git diff compares the two trees and needs no history.
    git(['fetch', '--no-tags', '--depth=1', 'origin', BASE_SHA, `+refs/heads/${branch}:${tracking}`], cwd);
    return classify(changedFiles({ head: HEAD_SHA, bases: [BASE_SHA, tracking], cwd }));
  } catch (err) {
    return { fastLane: false, fault: true, reason: `diff failed (${String(err.message).split('\n')[0]})`, blocking: [] };
  }
}

function main() {
  const result = decide(process.env);
  const lane = result.fastLane ? 'true' : 'false';
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `fast_lane=${lane}\n`);
  console.log(`fast_lane=${lane}: ${result.reason}`);
  for (const path of result.blocking.slice(0, 20)) console.log(`  runs everything because of: ${path}`);
  // A fault runs everything, so the job stays green; the warning is what shows the lane is broken.
  if (result.fault) console.log(`::warning title=Merge queue lane broken::${result.reason}; this entry runs everything (#3548).`);
  if (result.fastLane) {
    console.log(`::notice title=Merge queue fast lane::${result.reason}, so Playwright E2E, DB Integration Tests and the Staging deploy are skipped (#3548).`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main();
