#!/usr/bin/env node
/**
 * spec: quality-16
 *
 * Fails when apps/web removes a focus outline without saying what shows focus instead (#2280).
 *
 * apps/web/app/globals.css gives every field one keyboard focus ring (WCAG 2.2 SC 2.4.7, #2231),
 * and the browser gives buttons and links theirs. `outline: none` in a stylesheet takes it away,
 * and nothing looks broken until someone uses the keyboard. Before PR #2279, 17 rules did so.
 *
 * Every removal counts, on any selector, with or without `:focus`: `.button { outline: none }`
 * removes a button's ring too, and which class sits on which element isn't known here. A removal
 * that is right says why in a comment on its own line:
 *
 *     outline: none; /* focus shown by: the box around the field *\/
 *
 * What it reads, from the files git tracks under apps/web: `outline`, `outline-style` and
 * `outline-width` in `.css` files, and `outline`, `outlineStyle` and `outlineWidth` in `.ts`/`.tsx`
 * style objects. It doesn't see a ring hidden in another way, such as by `outline-color` or overflow.
 *
 * It refuses to pass vacuously: it fails if it finds no outline declaration at all.
 *
 * Usage: node scripts/check-focus-outline.mjs
 */

import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WEB_ROOT, readWebFiles, stripBlockComments } from './check-css-custom-properties.mjs';

const ALLOW = /focus shown by:\s*(?!\*\/)\S/;
const CSS_OUTLINE = /(?<![\w-])outline(?:-style|-width)?\s*:\s*([^;}]*)/g;
const STYLE_OUTLINE = /(?<![\w-])outline(?:Style|Width)?\s*:\s*([^,}\n]*)/g;
/** `none`, a zero width, or `transparent`, as one of the value's words. */
const REMOVES = /(?:^|[\s'"])(?:none|transparent|0(?:px|rem|em)?)(?=$|[\s'"!])/;

/** The selector of the rule a CSS index sits in; none for a style object. */
function selectorAt(source, index) {
  const open = source.lastIndexOf('{', index);
  const start = Math.max(source.lastIndexOf('{', open - 1), source.lastIndexOf('}', open), source.lastIndexOf(';', open));
  return source.slice(start + 1, open).trim().replace(/\s+/g, ' ');
}

/** Every outline declaration in a file: its line, selector and value, whether it removes the ring, and whether it says why. */
export function extractOutlines(path, text) {
  const source = stripBlockComments(text);
  const lines = text.split('\n');
  const css = path.endsWith('.css');
  return [...source.matchAll(css ? CSS_OUTLINE : STYLE_OUTLINE)].map((m) => {
    const line = source.slice(0, m.index).split('\n').length;
    const value = m[1].trim();
    const selector = css ? selectorAt(source, m.index) : 'style';
    return { path, line, selector, value, removes: REMOVES.test(value), allowed: ALLOW.test(lines[line - 1]) };
  });
}

/** Checks files, each `{ path, text }`: every outline found, and the removals with no reason. */
export function checkFiles(files) {
  const outlines = files.flatMap(({ path, text }) => extractOutlines(path, text));
  return { outlines, unexplained: outlines.filter((o) => o.removes && !o.allowed) };
}

function main() {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const { outlines, unexplained } = checkFiles(readWebFiles(repoRoot));
  if (outlines.length === 0) {
    console.error(`FAIL: no outline declaration was found in ${WEB_ROOT}, so a pass would mean nothing.`);
    process.exit(1);
  }
  if (unexplained.length > 0) {
    console.error(
      [
        `FAIL: ${unexplained.length} rule(s) in ${WEB_ROOT} remove the keyboard focus outline:\n`,
        ...unexplained.map(({ path, line, selector, value }) => `  ${path}:${line}  ${selector} { outline: ${value} }`),
        "\nDelete the declaration, and the app's own focus ring comes back.",
        'If something else already shows focus, keep it and say what, on the same line. The check then passes:',
        '  outline: none; /* focus shown by: the box around the field */',
        'See #2280.',
      ].join('\n'),
    );
    process.exit(1);
  }
  const explained = outlines.filter((o) => o.removes).length;
  console.log(`OK: none of ${outlines.length} outline declarations in ${WEB_ROOT} removes the focus ring unexplained (${explained} explained).`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
