// A workspace library's tsc build info must live inside its dist (#2356). Turbo caches and
// replays only `dist/**`, so build info left at the package root can describe a newer build
// than the dist beside it: tsc then decides the stale declarations are current, skips writing
// them, and turbo caches that output under the new source hash for every worktree. Docker
// copies a checkout without its dist the same way (#2447).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { createRequire } from 'module';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';
import { dirname, join, relative, resolve } from 'path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const ts = require('typescript');
const tsc = require.resolve('typescript/bin/tsc');

// The libraries other workspaces load from dist (CLAUDE.md, Worktree Setup).
const LIBRARIES = ['core', 'types', 'api-client', 'view-models', 'design-tokens'];

const options = (tsconfigPath) => {
  const { config, error } = ts.readConfigFile(tsconfigPath, ts.sys.readFile);
  assert.ok(!error, `${tsconfigPath}: ${error && error.messageText}`);
  return ts.parseJsonConfigFileContent(config, ts.sys, dirname(tsconfigPath)).options;
};

for (const lib of LIBRARIES) {
  test(`packages/${lib} keeps its build info inside its outDir`, () => {
    const { tsBuildInfoFile, outDir, composite } = options(resolve(root, 'packages', lib, 'tsconfig.json'));
    assert.ok(composite, 'not composite: this check no longer applies; update LIBRARIES');
    assert.ok(tsBuildInfoFile, 'tsBuildInfoFile is not set, so tsc writes it at the package root');
    const inside = relative(outDir, tsBuildInfoFile);
    assert.ok(!inside.startsWith('..'), `${tsBuildInfoFile} is outside ${outDir}`);
  });
}

/**
 * Builds a copy of packages/types twice, replays the first build's dist over the second (what a
 * turbo cache hit restores), and builds again: returns the declaration file that results.
 * `buildInfoAtRoot` puts the build info where tsc puts it by default, outside dist.
 */
function declarationsAfterReplay(buildInfoAtRoot) {
  const work = mkdtempSync(join(tmpdir(), 'build-info-'));
  try {
    cpSync(resolve(root, 'tsconfig.base.json'), join(work, 'tsconfig.base.json'));
    const pkg = join(work, 'packages', 'types');
    mkdirSync(join(pkg, 'src'), { recursive: true });
    const config = ts.readConfigFile(resolve(root, 'packages/types/tsconfig.json'), ts.sys.readFile).config;
    if (buildInfoAtRoot) config.compilerOptions.tsBuildInfoFile = 'tsconfig.tsbuildinfo';
    writeFileSync(join(pkg, 'tsconfig.json'), JSON.stringify(config));
    const build = () => execFileSync(process.execPath, [tsc, '--project', join(pkg, 'tsconfig.json')], { stdio: 'pipe' });

    writeFileSync(join(pkg, 'src', 'index.ts'), "export type Area = 'quads';\n");
    build();
    cpSync(join(pkg, 'dist'), join(work, 'replayed-dist'), { recursive: true });

    writeFileSync(join(pkg, 'src', 'index.ts'), "export type Area = 'quads' | 'hamstrings';\n");
    build();
    rmSync(join(pkg, 'dist'), { recursive: true });
    cpSync(join(work, 'replayed-dist'), join(pkg, 'dist'), { recursive: true });

    build();
    return readFileSync(join(pkg, 'dist', 'index.d.ts'), 'utf8');
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

test('with the build info at the package root, a replayed dist keeps stale declarations', () => {
  // The failure the setting prevents, so the next test is shown able to fail.
  assert.doesNotMatch(declarationsAfterReplay(true), /hamstrings/);
});

test("with packages/types's own tsconfig, a build after a replayed dist writes current declarations", () => {
  assert.match(declarationsAfterReplay(false), /'quads' \| 'hamstrings'/);
});
