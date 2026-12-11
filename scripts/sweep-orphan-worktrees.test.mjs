import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  findOrphans,
  isGenerated,
  parseArgs,
  parseRemovedPaths,
  parseWorktreeList,
  removeTree,
  sweep,
  unsavedFiles,
} from './sweep-orphan-worktrees.mjs';

test('parseWorktreeList reads each worktree path', () => {
  const out = 'worktree /r\nHEAD abc\nbranch refs/heads/main\n\nworktree /r/.claude/worktrees/a\nHEAD def\n';
  assert.deepEqual(parseWorktreeList(out), ['/r', '/r/.claude/worktrees/a']);
});

test('findOrphans never returns a registered worktree or a directory holding one', () => {
  const reg = ['/r', '/r/wt/a', 'C:\\x\\wt\\B', '/r/wt/group/inner'];
  assert.deepEqual(findOrphans(['a', 'b', 'c', 'group'], '/r/wt', reg), ['b', 'c']);
  assert.deepEqual(findOrphans(['b'], 'C:/x/wt', reg.slice(2, 3)), []);
});

test('isGenerated flags installed and generated files only', () => {
  assert.ok(isGenerated('apps/web/node_modules/x/index.js'));
  assert.ok(isGenerated('packages/core/tsconfig.tsbuildinfo'));
  assert.ok(isGenerated('.git'), 'a linked worktree has a .git pointer file');
  assert.ok(!isGenerated('apps/web/app/page.tsx'));
});

test('parseRemovedPaths takes deleted paths and the old side of renames', () => {
  const s = 'D\ta.ts\nR100\told.ts\tnew.ts\nM\tkept.ts\n\n';
  assert.deepEqual([...parseRemovedPaths(s)].sort(), ['a.ts', 'old.ts']);
});

test('unsavedFiles discounts files in main, removed in main, generated, and shared by two orphans', () => {
  const files = new Map([
    ['o1', ['in-main.ts', 'gone.ts', 'stale.ts', 'mine.ts', 'node_modules/p/i.js']],
    ['o2', ['stale.ts']],
  ]);
  const r = unsavedFiles(files, new Set(['in-main.ts']), new Set(['gone.ts']));
  assert.deepEqual(r.get('o1'), ['mine.ts']);
  assert.deepEqual(r.get('o2'), []);
});

test('parseArgs defaults and flags', () => {
  const o = parseArgs(['--repo', '/r', '--delete', '--retries', '2']);
  assert.equal(o.doDelete, true);
  assert.equal(o.retries, 2);
  assert.match(o.worktreesDir.replace(/\\/g, '/'), /\/r\/\.claude\/worktrees$/);
  assert.throws(() => parseArgs(['--retries', '0']));
});

// A real repository: one registered worktree, three orphans.
function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'sweep-')));
  const g = (...a) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  g('init', '-q', '-b', 'main');
  g('config', 'user.email', 't@example.com');
  g('config', 'user.name', 't');
  writeFileSync(join(root, 'tracked.txt'), 'x');
  g('add', '.');
  g('commit', '-q', '-m', 'init');
  g('update-ref', 'refs/remotes/origin/main', 'HEAD');
  const wt = join(root, '.claude', 'worktrees');
  g('worktree', 'add', '-q', '-b', 'live', join(wt, 'live'));
  for (const [name, file] of [['stale', 'tracked.txt'], ['work', 'notes.md'], ['held', 'tracked.txt']]) {
    mkdirSync(join(wt, name, 'node_modules', 'p'), { recursive: true });
    writeFileSync(join(wt, name, 'node_modules', 'p', 'i.js'), 'x');
    writeFileSync(join(wt, name, file), 'x');
    writeFileSync(join(wt, name, '.git'), 'gitdir: /gone');
  }
  return { root, wt };
}

test('sweep deletes only safe orphans, keeps unsaved work, and a registered worktree', () => {
  const { root, wt } = fixture();
  try {
    const logs = [];
    const dry = sweep({ repo: root, worktreesDir: wt }, { log: (l) => logs.push(l) });
    assert.deepEqual(dry.deleted, []);
    assert.ok(existsSync(join(wt, 'stale')), 'a dry run deletes nothing');
    assert.ok(logs.some((l) => l.includes('WOULD DELETE stale')));

    const attempts = [];
    const remove = (dir) => {
      attempts.push(dir);
      if (dir.endsWith('held')) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
      rmSync(dir, { recursive: true });
    };
    const r = sweep(
      { repo: root, worktreesDir: wt, doDelete: true, retries: 2 },
      { log: (l) => logs.push(l), remove, sleep: () => {} },
    );
    assert.deepEqual(r.deleted, ['stale']);
    assert.equal(attempts.filter((a) => a.endsWith('held')).length, 2, 'a held directory is retried');
    assert.ok(existsSync(join(wt, 'live')), 'a registered worktree is never removed');
    assert.ok(existsSync(join(wt, 'work', 'notes.md')), 'unsaved work is kept');
    assert.ok(existsSync(join(wt, 'held')));
    const skipped = Object.fromEntries(r.skipped.map((s) => [s.name, s.reason]));
    assert.match(skipped.work, /unsaved work.*notes\.md/);
    assert.match(skipped.held, /held by a live process/);
    assert.ok(logs.some((l) => l.startsWith('SKIPPED work')), 'skips are logged');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('removeTree deletes a nested tree (robocopy /MIR on Windows, rm -r elsewhere)', () => {
  const root = mkdtempSync(join(tmpdir(), 'sweep-rm-'));
  try {
    const dir = join(root, 'orphan');
    mkdirSync(join(dir, 'node_modules', 'p', 'deep'), { recursive: true });
    writeFileSync(join(dir, 'node_modules', 'p', 'deep', 'i.js'), 'x');
    writeFileSync(join(dir, 'a.txt'), 'x');
    removeTree(dir);
    assert.ok(!existsSync(dir));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('sweep fails on a missing worktrees directory', () => {
  assert.throws(() => sweep({ repo: '.', worktreesDir: join(tmpdir(), 'nope-sweep') }), /does not exist/);
});
