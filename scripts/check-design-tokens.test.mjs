import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import {
  compareTokens,
  cssName,
  loadTokensModule,
  normalizeValue,
  parseCssTokens,
} from './check-design-tokens.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const realCss = readFileSync(resolve(repoRoot, 'apps/web/app/globals.css'), 'utf8');
const realTokens = await loadTokensModule(
  resolve(repoRoot, 'packages/design-tokens/src/tokens.ts'),
  repoRoot,
);

/** A copy of the real module whose `themes.<theme>.<key>` is `value`. */
function withThemeValue(theme, key, value) {
  return {
    ...realTokens,
    themes: { ...realTokens.themes, [theme]: { ...realTokens.themes[theme], [key]: value } },
  };
}

const SMALL = {
  sharedTokens: { colorAi: '#7c3aed', space10: '2.5rem' },
  themes: { navy: { colorBg: '#fafaf8' }, iron: { colorBg: '#ffffff' } },
  THEME_NAMES: ['navy', 'iron'],
  DEFAULT_THEME: 'navy',
};
const SMALL_CSS = `
:root { /* shared */ --color-ai: #7c3aed; --space-10: 2.5rem; }
:root,
[data-theme="navy"] { --color-bg: #fafaf8; }
[data-theme="iron"] { --color-bg: #ffffff }
html { font-family: var(--font-sans); }
`;

test('cssName maps camelCase keys to custom property names', () => {
  assert.equal(cssName('colorTextInverted'), '--color-text-inverted');
  assert.equal(cssName('space10'), '--space-10');
  assert.equal(cssName('fontSize2xl'), '--font-size-2xl');
  assert.equal(cssName('colorAi'), '--color-ai');
});

test('normalizeValue collapses a value wrapped across lines', () => {
  assert.equal(normalizeValue('a,\n    b'), 'a, b');
});

test('the real globals.css matches the real tokens.ts', () => {
  const parsed = parseCssTokens(realCss);
  assert.deepEqual(compareTokens(realTokens, parsed), []);
  assert.equal(parsed.defaultTheme, 'navy');
  assert.ok(Object.keys(parsed.shared).length > 0);
  assert.deepEqual(Object.keys(parsed.themes).sort(), ['iron', 'iron-dark', 'navy', 'navy-dark']);
});

test('one changed value in tokens.ts fails against the real globals.css', () => {
  const diffs = compareTokens(withThemeValue('iron', 'colorRest', '#0284c8'), parseCssTokens(realCss));
  assert.equal(diffs.length, 1);
  assert.match(diffs[0], /--color-rest is #0284c8 in tokens\.ts but #0284c7/);
});

test('one changed value in globals.css fails against the real tokens.ts', () => {
  const css = realCss.replace('--color-on-fill: #fff;', '--color-on-fill: #ffe;');
  assert.notEqual(css, realCss);
  const diffs = compareTokens(realTokens, parseCssTokens(css));
  assert.equal(diffs.length, 1);
  assert.match(diffs[0], /^:root: --color-on-fill/);
});

test('a small matching pair passes', () => {
  assert.deepEqual(compareTokens(SMALL, parseCssTokens(SMALL_CSS)), []);
});

test('a token only in the CSS, or only in the TypeScript, fails', () => {
  const extraCss = SMALL_CSS.replace('--color-bg: #ffffff', '--color-bg: #ffffff; --color-new: #000');
  assert.match(compareTokens(SMALL, parseCssTokens(extraCss))[0], /--color-new is in globals\.css .* but not in tokens\.ts/);

  const extraTs = { ...SMALL, sharedTokens: { ...SMALL.sharedTokens, radiusSm: '4px' } };
  assert.match(compareTokens(extraTs, parseCssTokens(SMALL_CSS))[0], /--radius-sm is in tokens\.ts/);
});

test('a theme missing from either side fails', () => {
  const noIron = SMALL_CSS.replace(/\[data-theme="iron"\][^}]*\}/, '');
  assert.match(compareTokens(SMALL, parseCssTokens(noIron)).join('\n'), /theme iron is in tokens\.ts/);

  const navyOnly = { ...SMALL, THEME_NAMES: ['navy'] };
  assert.match(compareTokens(navyOnly, parseCssTokens(SMALL_CSS)).join('\n'), /theme iron is in globals\.css/);
});

test('a different default theme fails', () => {
  assert.match(
    compareTokens({ ...SMALL, DEFAULT_THEME: 'iron' }, parseCssTokens(SMALL_CSS)).join('\n'),
    /applies navy to :root/,
  );
});

test('a duplicate declaration, or a token outside the token blocks, fails', () => {
  const dup = SMALL_CSS.replace('--color-bg: #fafaf8;', '--color-bg: #fafaf8; --color-bg: #fafaf8;');
  assert.match(compareTokens(SMALL, parseCssTokens(dup)).join('\n'), /declared twice/);

  const stray = `${SMALL_CSS}\n.card { --card-pad: 4px; }`;
  assert.match(compareTokens(SMALL, parseCssTokens(stray)).join('\n'), /--card-pad is declared in "\.card"/);
});
