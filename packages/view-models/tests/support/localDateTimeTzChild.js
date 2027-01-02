'use strict';
/**
 * Child process for src/localDateTime.timezone.test.ts (#3302): run with TZ set at launch, it
 * formats argv[2] with localDateTime. A mid-process TZ change is ignored inside a Jest worker on
 * this repo's Windows setup, so the test spawns a fresh node. Kept out of src/, which ESLint checks
 * as TypeScript modules; not named `*.test.*`, so Jest never runs it on its own.
 *
 * The require hook below transpiles each .ts file as it is loaded (no type-checking), as
 * packages/core/tests/support/registerTsRequire.js does, so localDateTime.ts may import freely.
 */
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

require.extensions['.ts'] = function transpileAndCompile(mod, filename) {
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    fileName: filename,
  });
  mod._compile(outputText, filename);
};

const { localDateTime } = require(path.join(__dirname, '..', '..', 'src', 'localDateTime.ts'));

process.stdout.write(
  JSON.stringify({ offset: new Date(process.argv[2]).getTimezoneOffset(), formatted: localDateTime(process.argv[2]) }),
);
