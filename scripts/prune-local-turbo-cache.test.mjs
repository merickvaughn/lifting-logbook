import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  groupEntries,
  entriesToRemove,
  pruneLocalTurboCache,
  parseArgs,
} from './prune-local-turbo-cache.mjs';

// The three files turbo 2.9 writes per cached task.
const namesFor = (hash) => [`${hash}.tar.zst`, `${hash}-meta.json`, `${hash}-manifest.json`];

test('groupEntries sums each hash and takes its newest mtime', () => {
  const [e] = groupEntries([
    { name: 'aa.tar.zst', size: 10, mtimeMs: 1 },
    { name: 'aa-meta.json', size: 2, mtimeMs: 3 },
    { name: 'aa-manifest.json', size: 1, mtimeMs: 2 },
  ]);
  assert.deepEqual(e, { hash: 'aa', names: ['aa.tar.zst', 'aa-meta.json', 'aa-manifest.json'], size: 13, mtimeMs: 3 });
});

test('entriesToRemove keeps the newest entries that fit and removes the older ones', () => {
  const entries = [
    { hash: 'old', size: 5, mtimeMs: 1 },
    { hash: 'mid', size: 5, mtimeMs: 2 },
    { hash: 'new', size: 5, mtimeMs: 3 },
  ];
  assert.deepEqual(entriesToRemove(entries, 10).map((e) => e.hash), ['old']);
  assert.deepEqual(entriesToRemove(entries, 15), []);
  assert.deepEqual(entriesToRemove(entries, 4).map((e) => e.hash), ['new', 'mid', 'old']);
});

test('entriesToRemove removes everything older than the first entry over the cap', () => {
  const entries = [
    { hash: 'small-old', size: 1, mtimeMs: 1 },
    { hash: 'big-mid', size: 10, mtimeMs: 2 },
    { hash: 'new', size: 5, mtimeMs: 3 },
  ];
  assert.deepEqual(entriesToRemove(entries, 8).map((e) => e.hash), ['big-mid', 'small-old']);
});

test('pruneLocalTurboCache deletes whole old entries and keeps new ones', () => {
  const dir = mkdtempSync(join(tmpdir(), 'prune-local-turbo-cache-'));
  try {
    const write = (hash, seconds) => {
      for (const name of namesFor(hash)) {
        writeFileSync(join(dir, name), 'x'.repeat(100));
        utimesSync(join(dir, name), seconds, seconds);
      }
    };
    write('0ld', 1000);
    write('2ew', 2000);
    const r = pruneLocalTurboCache(dir, 300);
    assert.equal(r.entries, 2);
    assert.equal(r.removed, 1);
    assert.equal(r.keptBytes, 300);
    assert.deepEqual(readdirSync(dir).sort(), namesFor('2ew').sort());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('pruneLocalTurboCache fails on a missing directory', () => {
  assert.throws(() => pruneLocalTurboCache(join(tmpdir(), 'no-such-turbo-cache-1968'), 1), /does not exist/);
});

test('parseArgs takes TURBO_CACHE_DIR and a 10 GB cap by default', () => {
  assert.deepEqual(parseArgs([], { TURBO_CACHE_DIR: 'C:/c' }), { cacheDir: 'C:/c', maxBytes: 10 * 1024 ** 3 });
  assert.deepEqual(parseArgs(['D:/d', '--max-gb', '2'], {}), { cacheDir: 'D:/d', maxBytes: 2 * 1024 ** 3 });
});

test('parseArgs refuses to run with no cache directory or a bad cap', () => {
  assert.throws(() => parseArgs([], {}), /no cache directory/);
  assert.throws(() => parseArgs(['C:/c', '--max-gb', 'x'], {}), /positive number/);
});
