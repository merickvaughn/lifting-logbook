import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { classify, decide, isFastLanePath } from './merge-queue-lane.mjs';

// --- Paths ---

test('Android app source, tests and assets take the fast lane', () => {
  for (const path of [
    'apps/mobile/src/screens/Workout.tsx',
    'apps/mobile/src/screens/__tests__/Workout.test.tsx',
    'apps/mobile/app.json',
    'apps/mobile/README.md',
  ]) {
    assert.equal(isFastLanePath(path), true, path);
  }
});

test('design tokens take the fast lane: apps/web and apps/api do not import them', () => {
  assert.equal(isFastLanePath('packages/design-tokens/src/tokens.ts'), true);
});

test('the install inputs every image reads run everything', () => {
  for (const path of ['apps/mobile/package.json', 'apps/mobile/patches/react-native+0.79.0.patch', 'packages/design-tokens/package.json']) {
    assert.equal(isFastLanePath(path), false, path);
  }
});

test('docs, journal text, .claude and root Markdown are neutral', () => {
  for (const path of ['docs/spec/requirements.md', 'sessions/x.md', '.claude/hook-config.json', 'ROADMAP.md', 'README.md']) {
    assert.equal(isFastLanePath(path), true, path);
  }
});

test('view-models, web, api, shared packages, root config and workflows run everything', () => {
  for (const path of [
    'packages/view-models/src/history.ts',
    'apps/web/app/page.tsx',
    'apps/web/README.md',
    'apps/api/src/main.ts',
    'apps/api/prisma/schema.prisma',
    'packages/core/src/index.ts',
    'packages/types/src/api.ts',
    'packages/api-client/src/index.ts',
    'package.json',
    'package-lock.json',
    'turbo.json',
    '.github/workflows/ci.yml',
    'scripts/merge-queue-lane.mjs',
    'infra/terraform/main.tf',
    'apps/mobile-other/x.ts',
  ]) {
    assert.equal(isFastLanePath(path), false, path);
  }
});

// --- Diffs ---

test('a mobile-only diff takes the fast lane', () => {
  const result = classify(['apps/mobile/src/a.tsx', 'apps/mobile/src/b.ts', 'docs/spec/x.md']);
  assert.equal(result.fastLane, true);
  assert.deepEqual(result.blocking, []);
});

test('a mixed mobile and web diff runs everything and names the web file', () => {
  const result = classify(['apps/mobile/src/a.tsx', 'apps/web/app/page.tsx']);
  assert.equal(result.fastLane, false);
  assert.deepEqual(result.blocking, ['apps/web/app/page.tsx']);
});

test('a web-only diff runs everything', () => {
  assert.equal(classify(['apps/web/app/page.tsx']).fastLane, false);
});

test('a mobile diff that touches view-models runs everything', () => {
  assert.equal(classify(['apps/mobile/src/a.tsx', 'packages/view-models/src/a.ts']).fastLane, false);
});

test('an empty diff runs everything and reports a fault', () => {
  assert.equal(classify([]).fastLane, false);
  assert.equal(classify([]).fault, true);
  assert.equal(classify(['']).fastLane, false);
});

// --- The pull-request staging skip (staging.yml, #3215) must never skip more than this lane ---

function stagingFilterPatterns(filterName) {
  const here = dirname(fileURLToPath(import.meta.url));
  const lines = readFileSync(join(here, '..', '.github', 'workflows', 'staging.yml'), 'utf8').split(/\r?\n/);
  const start = lines.findIndex((l) => l.trim() === `${filterName}:`);
  assert.ok(start >= 0, `${filterName} not found in staging.yml`);
  const patterns = [];
  for (const line of lines.slice(start + 1)) {
    const m = line.match(/^\s*- '([^']+)'\s*$/);
    if (!m) break;
    patterns.push(m[1]);
  }
  assert.ok(patterns.length > 0, `${filterName} lists no patterns`);
  return patterns;
}

/** A concrete path a glob matches: ** becomes a nested file, * a file name. */
const sample = (glob) => glob.replace('**', 'x/y.ts').replace('*', 'NOTES');

test('every path the PR-time staging skip leaves out is also a fast-lane path', () => {
  for (const pattern of stagingFilterPatterns('staging_affecting')) {
    assert.ok(pattern.startsWith('!'), pattern);
    const path = sample(pattern.slice(1));
    assert.equal(isFastLanePath(path), true, `${pattern} (as ${path}) skips staging on a PR but not in the merge queue`);
  }
});

test('every mobile install input the PR-time skip deploys for also runs everything here', () => {
  for (const pattern of stagingFilterPatterns('mobile_install')) {
    const path = sample(pattern);
    assert.equal(isFastLanePath(path), false, `${pattern} (as ${path})`);
  }
});

// --- Runs ---

test('a pull_request or push run never takes the fast lane', () => {
  for (const EVENT of ['pull_request', 'push', undefined]) {
    assert.equal(decide({ EVENT, BASE_SHA: 'a', HEAD_SHA: 'b', BASE_REF: 'refs/heads/main' }).fastLane, false, String(EVENT));
  }
});

test('a merge_group run with an empty SHA runs everything', () => {
  assert.equal(decide({ EVENT: 'merge_group', BASE_SHA: '', HEAD_SHA: 'b', BASE_REF: 'refs/heads/main' }).fastLane, false);
});

test('MERGE_QUEUE_FAST_LANE set to anything but "on" runs everything before looking at the diff', () => {
  for (const value of ['off', 'OFF', ' Off ', 'false', '0', 'disabled']) {
    const result = decide({ EVENT: 'merge_group', BASE_SHA: 'a', HEAD_SHA: 'b', BASE_REF: 'refs/heads/main', MERGE_QUEUE_FAST_LANE: value });
    assert.equal(result.fastLane, false, value);
    assert.match(result.reason, /MERGE_QUEUE_FAST_LANE/, value);
  }
});

test('MERGE_QUEUE_FAST_LANE unset, empty or "on" leaves the lane to the diff', () => {
  for (const value of [undefined, '', 'on', 'ON']) {
    const result = decide({ EVENT: 'merge_group', BASE_SHA: '', HEAD_SHA: 'b', BASE_REF: 'refs/heads/main', MERGE_QUEUE_FAST_LANE: value });
    assert.match(result.reason, /base_sha/, String(value));
  }
});

// --- A real repository: the queue's merge-group commits on top of main ---

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function commit(cwd, files, message) {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(cwd, dirname(path)), { recursive: true });
    writeFileSync(join(cwd, path), content);
  }
  git(cwd, 'add', '-A');
  git(cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', message);
  return git(cwd, 'rev-parse', 'HEAD');
}

/**
 * An "origin" whose main is at `base`, with merge-group commits stacked on it the way the queue
 * builds them, and a runner checkout holding only the entry's head commit at depth 1, as
 * actions/checkout leaves it.
 */
function queue(t, prs) {
  const root = mkdtempSync(join(tmpdir(), 'merge-queue-lane-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const origin = join(root, 'origin');
  mkdirSync(origin);
  git(origin, 'init', '-q', '-b', 'main');
  git(origin, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
  const base = commit(origin, { 'README.md': 'base\n', 'apps/web/page.tsx': 'v1\n', 'apps/mobile/a.tsx': 'v1\n' }, 'base');
  git(origin, 'checkout', '-q', '-b', 'gh-readonly-queue/main/pr-2');
  const groups = prs.map((files, i) => commit(origin, files, `pr ${i + 1}`));
  git(origin, 'checkout', '-q', 'main');

  const runner = join(root, 'runner');
  mkdirSync(runner);
  git(runner, 'init', '-q');
  git(runner, 'remote', 'add', 'origin', pathToFileURL(origin).href);
  const head = groups[groups.length - 1];
  git(runner, 'fetch', '-q', '--no-tags', '--depth=1', 'origin', head);
  git(runner, 'checkout', '-q', head);
  return { runner, base, groups, head };
}

const entry = (q, BASE_SHA) => decide({ EVENT: 'merge_group', BASE_SHA, HEAD_SHA: q.head, BASE_REF: 'refs/heads/main' }, q.runner);

test('a mobile-only entry takes the fast lane', (t) => {
  const q = queue(t, [{ 'apps/mobile/a.tsx': 'v2\n' }]);
  const result = entry(q, q.base);
  assert.equal(result.fastLane, true, result.reason);
  assert.deepEqual(result.files, ['apps/mobile/a.tsx']);
});

test('a web-only entry runs everything', (t) => {
  const q = queue(t, [{ 'apps/web/page.tsx': 'v2\n' }]);
  assert.equal(entry(q, q.base).fastLane, false);
});

test('a group of a web PR then a mobile PR runs everything', (t) => {
  const q = queue(t, [{ 'apps/web/page.tsx': 'v2\n' }, { 'apps/mobile/a.tsx': 'v2\n' }]);
  const result = entry(q, q.base);
  assert.equal(result.fastLane, false);
  assert.deepEqual(result.blocking, ['apps/web/page.tsx']);
});

test('the same group still runs everything when base_sha is the web PR commit, not main', (t) => {
  // base_sha..head alone would show only the mobile file; the diff against main's tip adds the web one.
  const q = queue(t, [{ 'apps/web/page.tsx': 'v2\n' }, { 'apps/mobile/a.tsx': 'v2\n' }]);
  const result = entry(q, q.groups[0]);
  assert.equal(result.fastLane, false, result.reason);
  assert.deepEqual(result.blocking, ['apps/web/page.tsx']);
});

test('a group of two mobile PRs takes the fast lane', (t) => {
  const q = queue(t, [{ 'apps/mobile/a.tsx': 'v2\n' }, { 'apps/mobile/b.tsx': 'v1\n', 'docs/x.md': 'x\n' }]);
  const result = entry(q, q.base);
  assert.equal(result.fastLane, true, result.reason);
  assert.deepEqual(result.files, ['apps/mobile/a.tsx', 'apps/mobile/b.tsx', 'docs/x.md']);
});

test('an unreachable base runs everything', (t) => {
  const q = queue(t, [{ 'apps/mobile/a.tsx': 'v2\n' }]);
  const result = entry(q, '0123456789abcdef0123456789abcdef01234567');
  assert.equal(result.fastLane, false);
  assert.equal(result.fault, true);
  assert.match(result.reason, /diff failed/);
});
