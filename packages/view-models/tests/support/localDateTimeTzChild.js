'use strict';
/**
 * Child process for src/localDateTime.timezone.test.ts (#3302): run with TZ set at launch, it
 * formats argv[2] with localDateTime. A mid-process TZ change is ignored inside a Jest worker on
 * this repo's Windows setup, so the test spawns a fresh node. Kept out of src/, which ESLint checks
 * as TypeScript modules; not named `*.test.*`, so Jest never runs it on its own.
 *
 * It registers the repo's shared transpile-on-require hook, as CLAUDE.md asks of a new child
 * script, so localDateTime.ts may import freely.
 */
const path = require('path');

require(path.join(__dirname, '..', '..', '..', 'core', 'tests', 'support', 'registerTsRequire.js'));

const { localDateTime } = require(path.join(__dirname, '..', '..', 'src', 'localDateTime.ts'));

process.stdout.write(
  JSON.stringify({ offset: new Date(process.argv[2]).getTimezoneOffset(), formatted: localDateTime(process.argv[2]) }),
);
