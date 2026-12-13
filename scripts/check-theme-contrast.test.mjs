import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';

import { contrast, findFailures, PAIRS, parseThemes } from './check-theme-contrast.mjs';

const css = readFileSync(new URL('../apps/web/app/globals.css', import.meta.url), 'utf8');

test('contrast gives the WCAG ratio', () => {
  assert.equal(contrast('#000', '#fff').toFixed(1), '21.0');
  assert.equal(contrast('#fff', '#3498db').toFixed(2), '3.15');
});

test('every theme block is read, and passes', () => {
  assert.deepEqual(Object.keys(parseThemes(css)), ['navy', 'iron', 'navy-dark', 'iron-dark']);
  assert.ok(PAIRS.length > 0);
  assert.deepEqual(findFailures(css), []);
});

test("fails on the values #1318 reported", () => {
  const old = css.replace('--color-text-muted: #5f6b6d', '--color-text-muted: #7f8c8d');
  assert.notEqual(old, css);
  assert.ok(findFailures(old).some((f) => f.startsWith('navy: --color-text-muted #7f8c8d')));
});

test("holds marks to 3:1, and fails on iron's bright green that #1946 reported", () => {
  const old = css.replace('--color-accent-mark: #15803d', '--color-accent-mark: #22c55e');
  assert.notEqual(old, css);
  assert.ok(
    findFailures(old).some((f) => f.startsWith('iron: --color-accent-mark #22c55e on --color-bg') && f.endsWith('below 3:1')),
  );
});

test('holds field edges to 3:1, and fails on the soft edge #2231 reported', () => {
  const old = css.replace('--color-border-field: #858585', '--color-border-field: #dddddd');
  assert.notEqual(old, css);
  assert.ok(
    findFailures(old).some((f) => f.startsWith('iron: --color-border-field #dddddd on --color-surface-alt') && f.endsWith('below 3:1')),
  );
});

test('holds the accent mark to 3:1 on the surface-alt fill under the Lift list bar (#2196)', () => {
  const dim = css.replace('--color-surface-alt: #eeeeee', '--color-surface-alt: #2e7d4a');
  assert.notEqual(dim, css);
  assert.ok(
    findFailures(dim).some((f) => f.startsWith('iron: --color-accent-mark #15803d on --color-surface-alt') && f.endsWith('below 3:1')),
  );
});

test('fails on a missing token, a non-hex value and a stylesheet with no theme', () => {
  assert.ok(findFailures('[data-theme="x"] { --color-text: red; }').length > 0);
  assert.equal(findFailures('body {}').length, 1);
});

// The program purpose badges set their own colors, so the token pairs don't cover them.
test('white purpose-badge text reaches 4.5:1 on every badge color', () => {
  for (const path of [
    '../apps/web/app/(authed)/programs/BrowseTab.tsx',
    '../apps/web/app/(authed)/onboarding/steps/StepProgram.tsx',
  ]) {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8');
    const block = /PURPOSE_COLORS[^{]*\{([^}]*)\}/.exec(source)?.[1] ?? '';
    const colors = block.match(/#[0-9a-f]{6}/gi) ?? [];
    assert.ok(colors.length > 0, `${path}: no badge colors found`);
    for (const color of colors) {
      assert.ok(contrast('#fff', color) >= 4.5, `${path}: ${color}`);
    }
  }
});
