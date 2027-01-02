'use strict';
/**
 * Child process for src/localDateTime.timezone.test.ts (#3302): run with TZ set at launch, it
 * formats argv[2] with localDateTime. localDateTime.ts has no imports, so it is transpiled alone
 * here. Kept out of src/, which ESLint checks as TypeScript modules; not named `*.test.*`, so Jest
 * never runs it on its own.
 */
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const file = path.join(__dirname, '..', '..', 'src', 'localDateTime.ts');
const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  fileName: file,
});
const mod = { exports: {} };
new Function('module', 'exports', 'require', outputText)(mod, mod.exports, require);

process.stdout.write(
  JSON.stringify({ offset: new Date(process.argv[2]).getTimezoneOffset(), formatted: mod.exports.localDateTime(process.argv[2]) }),
);
