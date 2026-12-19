import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { readWebFiles } from './check-css-custom-properties.mjs';
import { checkFiles, extractOutlines } from './check-focus-outline.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const IMPORT_CSS = 'apps/web/app/(authed)/import/import.module.css';
const unexplained = (path, text) => checkFiles([{ path, text }]).unexplained.map((o) => o.line);

test('apps/web as it is: outlines are found, and every removal says what shows focus', () => {
  const { outlines, unexplained: found } = checkFiles(readWebFiles(REPO));
  assert.deepEqual(found, []);
  assert.ok(outlines.length > 10);
  assert.ok(outlines.some((o) => o.removes && o.allowed));
});

test('known bad: outline: none put back on .maxEditMap:focus is named', () => {
  const text = readFileSync(resolve(REPO, IMPORT_CSS), 'utf8');
  assert.deepEqual(unexplained(IMPORT_CSS, text), []);
  const bad = `${text}\n.maxEditMap:focus { outline: none; }\n`;
  const [found] = checkFiles([{ path: IMPORT_CSS, text: bad }]).unexplained;
  assert.deepEqual([found.path, found.selector, found.value], [IMPORT_CSS, '.maxEditMap:focus', 'none']);
});

test('every way to remove it in CSS is flagged, with or without :focus', () => {
  for (const value of ['outline: none', 'outline:0', 'outline: 0 !important', 'outline: 0px solid red', 'outline: 2px solid transparent', 'outline-style: none', 'outline-width: 0']) {
    assert.deepEqual(unexplained('a.css', `.a {\n  ${value};\n}`), [2], value);
  }
  assert.deepEqual(unexplained('a.css', '.a{outline:none}'), [1]);
});

test('a ring, its offset and other properties are not flagged', () => {
  const css = '.a { outline: 2px solid var(--color-accent-mark); outline-offset: 0; border: none; --outline: none; }\n/* never outline: none here */';
  assert.deepEqual(unexplained('a.css', css), []);
  assert.equal(extractOutlines('a.css', css).length, 1);
});

test('a React style object is read too', () => {
  assert.deepEqual(unexplained('a.tsx', "<input style={{ outline: 'none', color: 'red' }} />"), [1]);
  assert.deepEqual(unexplained('a.tsx', '<input style={{ outlineWidth: 0 }} />'), [1]);
  assert.deepEqual(unexplained('a.tsx', "<div style={{ outline: '2px solid red', margin: 0 }} />"), []);
});

test('a reason on the same line allows it; an empty one, or one elsewhere, does not', () => {
  assert.deepEqual(unexplained('a.css', '.a { outline: none; /* focus shown by: the box */ }'), []);
  assert.deepEqual(unexplained('a.css', '.a { outline: none; /* focus shown by: */ }'), [1]);
  assert.deepEqual(unexplained('a.css', '.a {\n  /* focus shown by: the box */\n  outline: none;\n}'), [3]);
});
