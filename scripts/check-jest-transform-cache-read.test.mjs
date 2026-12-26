// patches/@jest+transform+30.2.0.patch must keep Jest treating a Windows EPERM on a transform
// cache read as a cache miss (#3077). Without it, a read that hits another worker's rename of
// the same cache file fails the whole test suite with "jest: failed to read cache file". The
// patch backports jestjs/jest#16535; delete this test with the patch once Jest includes it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { createRequire } from 'module';
import { tmpdir } from 'os';
import { join, resolve, sep } from 'path';

const require = createRequire(import.meta.url);
// The graceful-fs instance @jest/transform reads its cache through. Its build copies this
// module's functions the first time it uses them, so the stub has to be in place before then.
const fs = require(require.resolve('graceful-fs', { paths: [require.resolve('@jest/transform')] }));
const readFileSync = fs.readFileSync;
let failCacheReads = null; // { dir, code } while a test simulates a failing cache read
fs.readFileSync = function (path, ...rest) {
  // Jest builds cache paths with forward slashes, even on Windows.
  if (failCacheReads && resolve(String(path)).startsWith(failCacheReads.dir + sep)) {
    const { code } = failCacheReads;
    throw Object.assign(new Error(`${code}: operation not permitted, open '${path}'`), { code });
  }
  return readFileSync.call(this, path, ...rest);
};
const { normalize } = require('jest-config');
const { createScriptTransformer } = require('@jest/transform');

const TRANSFORM_OPTIONS = {
  instrument: false,
  supportsDynamicImport: false,
  supportsExportNamespaceFrom: false,
  supportsStaticESM: false,
  supportsTopLevelAwait: false,
};

/**
 * Transforms one file into a fresh cache, then transforms it again through a new transformer
 * while every read of a cache file throws `code` on win32. Returns the second result and how many
 * times the transformer itself ran.
 */
async function transformTwiceWithFailingCacheRead(code) {
  const dir = mkdtempSync(join(tmpdir(), 'jest-cache-read-3077-'));
  const cacheDirectory = join(dir, 'cache');
  const source = join(dir, 'source.js');
  const transformer = join(dir, 'transformer.js');
  const runs = join(dir, 'runs.log');
  writeFileSync(source, 'module.exports = 1;\n');
  writeFileSync(
    transformer,
    `const fs = require('fs');
module.exports = {
  getCacheKey: () => 'fixed-key',
  process(src) {
    fs.appendFileSync(${JSON.stringify(runs)}, 'x');
    return { code: src + '// transformed\\n' };
  },
};
`,
  );
  const { options } = await normalize(
    { rootDir: dir, cacheDirectory, transform: { '\\.js$': transformer } },
    {},
  );
  const runCount = () => (fs.existsSync(runs) ? fs.readFileSync(runs, 'utf8').length : 0);

  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  try {
    const first = await createScriptTransformer(options);
    first.transformSource(source, fs.readFileSync(source, 'utf8'), TRANSFORM_OPTIONS);
    assert.equal(runCount(), 1, 'the first transform did not run the transformer');

    const second = await createScriptTransformer(options);
    Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
    failCacheReads = { dir: resolve(cacheDirectory), code };
    const result = second.transformSource(source, readFileSync(source, 'utf8'), TRANSFORM_OPTIONS);
    return { result, runs: runCount() };
  } finally {
    failCacheReads = null;
    Object.defineProperty(process, 'platform', platform);
    rmSync(dir, { recursive: true, force: true });
  }
}

test('a Windows EPERM on a cache read transforms the file again instead of failing', async () => {
  const { result, runs } = await transformTwiceWithFailingCacheRead('EPERM');
  assert.match(result.code, /\/\/ transformed/);
  assert.equal(runs, 2, 'the cache read failed, so the transformer should have run again');
});

// Control: proves the simulated failure reaches Jest's cache read, so the EPERM test above
// would fail if the patch stopped applying. Any other read error still fails the suite.
test('any other cache read error still fails', async () => {
  await assert.rejects(transformTwiceWithFailingCacheRead('EACCES'), /failed to read cache file/);
});
