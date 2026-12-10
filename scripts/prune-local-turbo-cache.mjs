#!/usr/bin/env node
/**
 * Keeps the machine-wide turbo cache that every local worktree shares under a size cap.
 *
 * Local worktrees share one turbo cache through the TURBO_CACHE_DIR user environment
 * variable, so a build one worktree ran replays in the next. turbo never evicts local
 * cache entries, so without this the directory grows without bound. This deletes whole
 * cache entries, oldest first, until what is left fits under the cap. Age is when turbo
 * wrote the entry (file mtime); a cache hit doesn't update it. See #1968 and
 * docs/runbooks/windows-local-dev.md.
 *
 * Not for CI: CI keeps its cache in .turbo and prunes it with prune-turbo-cache.mjs.
 *
 * Usage: node scripts/prune-local-turbo-cache.mjs [cacheDir] [--max-gb N]
 *   cacheDir defaults to $TURBO_CACHE_DIR; --max-gb defaults to 10.
 */

import { existsSync, readdirSync, rmSync, statSync } from 'fs';
import { join, resolve } from 'path';
import { fileURLToPath } from 'url';

export const DEFAULT_MAX_GB = 10;

// --- Pure helpers (exported for unit testing — see prune-local-turbo-cache.test.mjs) ---

/**
 * The hash a cache file belongs to. turbo 2.9 writes `<hash>.tar.zst`,
 * `<hash>-meta.json` and `<hash>-manifest.json` per cached task.
 *
 * Same as prune-turbo-cache.mjs's copy, kept here on purpose: the scheduled task runs this
 * file alone, read out of git, so it can't import a sibling. Change both together.
 */
export function hashOfCacheFile(name) {
  return name.split(/[.-]/)[0];
}

/**
 * Groups cache files into entries, one per hash. An entry's size is the sum of its
 * files and its time is its newest file's mtime.
 * @param {{name: string, size: number, mtimeMs: number}[]} files
 */
export function groupEntries(files) {
  const byHash = new Map();
  for (const f of files) {
    const hash = hashOfCacheFile(f.name);
    const e = byHash.get(hash) ?? { hash, names: [], size: 0, mtimeMs: 0 };
    e.names.push(f.name);
    e.size += f.size;
    e.mtimeMs = Math.max(e.mtimeMs, f.mtimeMs);
    byHash.set(hash, e);
  }
  return [...byHash.values()];
}

/**
 * Keeps the newest entries while their total fits in maxBytes. The first entry that
 * doesn't fit, and every entry older than it, is returned for removal.
 */
export function entriesToRemove(entries, maxBytes) {
  const newestFirst = [...entries].sort((a, b) => b.mtimeMs - a.mtimeMs);
  let total = 0;
  const firstOver = newestFirst.findIndex((e) => (total += e.size) > maxBytes);
  return firstOver === -1 ? [] : newestFirst.slice(firstOver);
}

// --- Side-effecting entry point ---

export function pruneLocalTurboCache(cacheDir, maxBytes) {
  if (!existsSync(cacheDir)) throw new Error(`cache directory ${cacheDir} does not exist`);
  const files = readdirSync(cacheDir, { withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => {
      const s = statSync(join(cacheDir, d.name));
      return { name: d.name, size: s.size, mtimeMs: s.mtimeMs };
    });
  const entries = groupEntries(files);
  const remove = entriesToRemove(entries, maxBytes);
  for (const e of remove) {
    for (const name of e.names) rmSync(join(cacheDir, name), { force: true });
  }
  const totalBytes = entries.reduce((n, e) => n + e.size, 0);
  const removedBytes = remove.reduce((n, e) => n + e.size, 0);
  return {
    entries: entries.length,
    removed: remove.length,
    keptBytes: totalBytes - removedBytes,
    removedBytes,
  };
}

/** Parses `[cacheDir] [--max-gb N]`; cacheDir falls back to env.TURBO_CACHE_DIR. */
export function parseArgs(argv, env) {
  let cacheDir;
  let maxGb = DEFAULT_MAX_GB;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--max-gb') {
      maxGb = Number(argv[++i]);
      if (!(maxGb > 0)) throw new Error('--max-gb needs a positive number');
    } else {
      cacheDir = argv[i];
    }
  }
  cacheDir ??= env.TURBO_CACHE_DIR;
  if (!cacheDir) throw new Error('no cache directory: pass one or set TURBO_CACHE_DIR');
  return { cacheDir, maxBytes: maxGb * 1024 ** 3 };
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    const { cacheDir, maxBytes } = parseArgs(process.argv.slice(2), process.env);
    const r = pruneLocalTurboCache(cacheDir, maxBytes);
    const gb = (b) => (b / 1024 ** 3).toFixed(2);
    console.log(
      `prune-local-turbo-cache: ${cacheDir}: removed ${r.removed} of ${r.entries} entries ` +
        `(${gb(r.removedBytes)} GB); ${gb(r.keptBytes)} GB kept`,
    );
  } catch (err) {
    console.error(`prune-local-turbo-cache: ${err.message}`);
    process.exit(1);
  }
}
