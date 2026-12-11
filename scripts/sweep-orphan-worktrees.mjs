#!/usr/bin/env node
/**
 * Sweeps orphaned directories out of .claude/worktrees/ (#728).
 *
 * On Windows `git worktree remove` deregisters a worktree but often fails to delete its
 * directory (MAX_PATH on deep node_modules, "Directory not empty", a live handle on the
 * cwd). git then reports a clean registry while dead trees, each with a full node_modules,
 * pile up on disk. This finds them and deletes the ones that are safe to delete.
 *
 *   orphans = (directories under the worktrees dir) - (git-registered worktrees)
 *
 * A registered worktree, or a directory that contains one, is never touched. An orphan is
 * deleted only when it holds no unsaved work: a file that is absent from origin/main,
 * is not generated, was not deleted or renamed away in origin/main's history, and does not
 * also appear in another orphan (the same path in two or more orphans is a stale checkout
 * of an older main, not someone's work). Only files are compared, not their contents, so a
 * locally edited file that main also has is not detected.
 *
 * Dry run unless --delete is passed. Every skip is logged with its reason; nothing is
 * dropped silently. A directory a live process holds is retried, then left for the next
 * sweep. Deleting uses robocopy /MIR from an empty directory on Windows (git, rm and
 * PowerShell choke on long paths), then removes the empty shell.
 *
 * Usage: node scripts/sweep-orphan-worktrees.mjs [worktreesDir] [--repo DIR] [--base REF]
 *                                                [--delete] [--retries N]
 *   worktreesDir defaults to <repo>/.claude/worktrees; --repo defaults to the current
 *   directory; --base defaults to origin/main. See docs/runbooks/windows-local-dev.md.
 */

import { execFileSync, spawnSync } from 'child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, rmdirSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { fileURLToPath } from 'url';

/** Directories whose contents are installed or generated, never someone's work. */
const GENERATED_DIRS = new Set(['node_modules', '.git', '.next', '.turbo', 'dist', 'build', 'coverage', '.expo', 'test-results', 'playwright-report']);
const GENERATED_FILE = /(\.tsbuildinfo|\.log)$/;

// --- Pure helpers (exported for unit testing — see sweep-orphan-worktrees.test.mjs) ---

/** One comparable form of a path: absolute, forward slashes, no trailing slash, lower case. */
export function normalizePath(p) {
  return resolve(p).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

/** Worktree paths from `git worktree list --porcelain`. */
export function parseWorktreeList(porcelain) {
  return porcelain
    .split(/\r?\n/)
    .filter((l) => l.startsWith('worktree '))
    .map((l) => l.slice('worktree '.length));
}

/**
 * Directory names that are on disk but not registered. A directory that is, or contains,
 * a registered worktree is not an orphan.
 */
export function findOrphans(dirNames, worktreesDir, registeredPaths) {
  const registered = registeredPaths.map(normalizePath);
  return dirNames.filter((name) => {
    const dir = normalizePath(join(worktreesDir, name));
    return !registered.some((r) => r === dir || r.startsWith(`${dir}/`));
  });
}

export function isGenerated(relPath) {
  const parts = relPath.split('/');
  // A linked worktree has a `.git` file (a pointer to the repository), not a directory.
  return parts.slice(0, -1).some((p) => GENERATED_DIRS.has(p)) || parts.at(-1) === '.git' || GENERATED_FILE.test(relPath);
}

/**
 * Paths that `git log --name-status -M` shows deleted (D) or renamed away (R, its old path).
 * @param {string} nameStatus
 */
export function parseRemovedPaths(nameStatus) {
  const removed = new Set();
  for (const line of nameStatus.split(/\r?\n/)) {
    const [status, oldPath] = line.split('\t');
    if (status === 'D' || (status?.startsWith('R') && oldPath)) removed.add(oldPath);
  }
  return removed;
}

/**
 * The files that make an orphan unsafe to delete, per orphan.
 * @param {Map<string, string[]>} filesByOrphan repo-relative paths, forward slashes
 * @param {Set<string>} mainTree every path in the base ref
 * @param {Set<string>} removedInMain paths main deleted or renamed away
 * @returns {Map<string, string[]>}
 */
export function unsavedFiles(filesByOrphan, mainTree, removedInMain) {
  const candidates = new Map();
  const orphansHolding = new Map();
  for (const [orphan, files] of filesByOrphan) {
    const c = files.filter((f) => !isGenerated(f) && !mainTree.has(f) && !removedInMain.has(f));
    candidates.set(orphan, c);
    for (const f of c) orphansHolding.set(f, (orphansHolding.get(f) ?? 0) + 1);
  }
  const result = new Map();
  for (const [orphan, c] of candidates) {
    result.set(orphan, c.filter((f) => orphansHolding.get(f) < 2));
  }
  return result;
}

const HELD_CODES = new Set(['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY']);

// --- Side-effecting pieces ---

const git = (repo, args) =>
  execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 1 << 28 });

/** Files under dir as repo-relative paths, not descending into generated directories. */
export function listFiles(dir, rel = '') {
  const out = [];
  for (const d of readdirSync(join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${d.name}` : d.name;
    if (d.isDirectory()) {
      if (!GENERATED_DIRS.has(d.name)) out.push(...listFiles(dir, r));
    } else {
      out.push(r);
    }
  }
  return out;
}

/** Deletes a tree. On Windows, mirrors an empty directory over it first (long paths). */
export function removeTree(dir) {
  if (process.platform === 'win32') {
    const empty = mkdtempSync(join(tmpdir(), 'empty-'));
    try {
      const r = spawnSync('robocopy', [empty, dir, '/MIR', '/NFL', '/NDL', '/NJH', '/NJS', '/NP', '/R:1', '/W:1']);
      // robocopy exits 0-7 on success, 8 and above when something failed.
      if (r.status === null || r.status >= 8) {
        const e = new Error(`robocopy exited ${r.status}`);
        e.code = 'EBUSY';
        throw e;
      }
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
    rmdirSync(dir);
  } else {
    rmSync(dir, { recursive: true });
  }
}

const sleepMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * @returns {{deleted: string[], skipped: {name: string, reason: string}[]}}
 */
export function sweep(
  { repo, worktreesDir, base = 'origin/main', doDelete = false, retries = 3, retryDelayMs = 2000 },
  { log = console.log, remove = removeTree, sleep = sleepMs } = {},
) {
  if (!existsSync(worktreesDir)) throw new Error(`worktrees directory ${worktreesDir} does not exist`);
  const registered = parseWorktreeList(git(repo, ['worktree', 'list', '--porcelain']));
  const names = readdirSync(worktreesDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  const orphans = findOrphans(names, worktreesDir, registered);
  log(`sweep-orphan-worktrees: ${names.length} directories, ${registered.length} registered, ${orphans.length} orphans`);
  const result = { deleted: [], skipped: [] };
  if (orphans.length === 0) return result;

  const mainTree = new Set(git(repo, ['ls-tree', '-r', '--name-only', base]).split(/\r?\n/).filter(Boolean));
  const removedInMain = parseRemovedPaths(git(repo, ['log', base, '-M', '--diff-filter=DR', '--name-status', '--format=']));

  const filesByOrphan = new Map();
  for (const name of orphans) {
    try {
      filesByOrphan.set(name, listFiles(join(worktreesDir, name)));
    } catch (err) {
      result.skipped.push({ name, reason: `could not read: ${err.message}` });
    }
  }
  const unsaved = unsavedFiles(filesByOrphan, mainTree, removedInMain);

  for (const name of filesByOrphan.keys()) {
    const files = unsaved.get(name);
    if (files.length > 0) {
      const shown = files.slice(0, 5).join(', ') + (files.length > 5 ? `, … (${files.length} files)` : '');
      result.skipped.push({ name, reason: `possible unsaved work, not in ${base}: ${shown}` });
      continue;
    }
    if (!doDelete) {
      log(`WOULD DELETE ${name}`);
      continue;
    }
    const dir = join(worktreesDir, name);
    let lastErr;
    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        remove(dir);
        lastErr = undefined;
        break;
      } catch (err) {
        lastErr = err;
        if (!HELD_CODES.has(err.code)) break;
        if (attempt < retries) sleep(retryDelayMs);
      }
    }
    if (lastErr) {
      const held = HELD_CODES.has(lastErr.code);
      result.skipped.push({ name, reason: `${held ? 'held by a live process, retry next sweep' : 'delete failed'}: ${lastErr.message}` });
    } else {
      log(`DELETED ${name}`);
      result.deleted.push(name);
    }
  }
  for (const s of result.skipped) log(`SKIPPED ${s.name}: ${s.reason}`);
  log(`sweep-orphan-worktrees: deleted ${result.deleted.length}, skipped ${result.skipped.length}${doDelete ? '' : ' (dry run; pass --delete)'}`);
  return result;
}

export function parseArgs(argv) {
  const o = { repo: process.cwd(), base: 'origin/main', doDelete: false, retries: 3 };
  let dir;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--repo') o.repo = resolve(argv[++i] ?? '');
    else if (argv[i] === '--base') o.base = argv[++i];
    else if (argv[i] === '--delete') o.doDelete = true;
    else if (argv[i] === '--retries') {
      o.retries = Number(argv[++i]);
      if (!(o.retries >= 1)) throw new Error('--retries needs a number of at least 1');
    } else dir = argv[i];
  }
  o.worktreesDir = resolve(dir ?? join(o.repo, '.claude', 'worktrees'));
  return o;
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    sweep(parseArgs(process.argv.slice(2)));
  } catch (err) {
    console.error(`sweep-orphan-worktrees: ${err.message}`);
    process.exit(1);
  }
}
