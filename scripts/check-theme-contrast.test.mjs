import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';

import { AREA_PREFIX, AREA_TINT, contrast, findFailures, PAIRS, parseColor, parseThemes } from './check-theme-contrast.mjs';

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

// Read back from Chromium's canvas. The first three have a channel outside sRGB, which it clips.
test('oklch() converts to the color Chromium paints', () => {
  for (const [value, rgb] of [
    ['oklch(0.45 0.13 245)', [0, 89, 152]],
    ['oklch(0.45 0.13 200)', [0, 104, 113]],
    ['oklch(0.45 0.13 70)', [129, 68, 0]],
    ['oklch(0.45 0.13 300)', [97, 64, 146]],
    ['oklch(0.76 0.12 25)', [244, 146, 138]],
  ]) {
    assert.deepEqual(parseColor(value).map((v) => Math.round(v * 255)), rgb, value);
  }
});

test('every focus area color is checked in every theme', () => {
  for (const [theme, tokens] of Object.entries(parseThemes(css))) {
    const areas = Object.keys(tokens).filter((name) => name.startsWith(AREA_PREFIX));
    assert.equal(areas.length, 12, theme);
    for (const area of areas) {
      // The page's own color, so the pair is 1:1 whatever else passes.
      const line = `--color-${area}: ${tokens[area]}`;
      const bad = css.replaceAll(line, `--color-${area}: ${tokens.bg}`);
      assert.notEqual(bad, css);
      assert.ok(findFailures(bad).some((f) => f.startsWith(`${theme}: --color-${area} `)), `${theme} ${area}`);
    }
  }
});

test('fails on the light-theme area tags #2325 reported', () => {
  const failures = findFailures(css.replaceAll('oklch(0.45 0.13', 'oklch(0.5 0.13'));
  for (const [theme, area, background, ratio] of [
    ['iron', 'chest', 'surface', '4.01'],
    ['iron', 'biceps', 'surface', '4.27'],
    ['iron', 'core', 'surface', '4.43'],
    ['iron', 'shoulders', 'surface', '4.45'],
  ]) {
    assert.ok(
      failures.some(
        (f) =>
          f.startsWith(`${theme}: --color-area-${area} `) &&
          f.includes(`on its 14% tint over --color-${background} `) &&
          f.endsWith(`is ${ratio}:1, below 4.5:1`),
      ),
      `${theme} ${area}`,
    );
  }
});

test('fails when a filled bar is too pale for its inverted label', () => {
  const pale = css.replace('--color-area-back: oklch(0.45 0.13 300)', '--color-area-back: oklch(0.65 0.13 300)');
  assert.notEqual(pale, css);
  assert.ok(findFailures(pale).some((f) => f.startsWith('navy: --color-text-inverted #fff on --color-area-back')));
});

test('fails on a theme with no area color, or one it cannot read', () => {
  assert.ok(findFailures(css.replace(/--color-area-/g, '--color-zone-')).some((f) => f === 'navy: no --color-area-* token found'));
  const named = css.replace('--color-area-chest: oklch(0.45 0.13 200)', '--color-area-chest: teal');
  assert.notEqual(named, css);
  assert.ok(findFailures(named).some((f) => f.startsWith('navy: --color-area-chest on --color-bg: missing, or not')));
});

test("the tint checked is the one the workout page's area tag uses", () => {
  const detail = readFileSync(
    new URL(
      '../apps/web/app/(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/detail/detail.module.css',
      import.meta.url,
    ),
    'utf8',
  );
  const tint = /\.areaTag \{[^}]*color-mix\(in oklch, var\(--area-color\) (\d+)%, transparent\)/.exec(detail)?.[1];
  assert.equal(Number(tint) / 100, AREA_TINT);
  // Its grey form, a superset's name, is too pale on that tint, so the words take the text color.
  assert.match(detail, /\.groupTag \{[^}]*[^-]color: var\(--color-text\);/);
});

test('fails on a missing token, a non-hex value and a stylesheet with no theme', () => {
  assert.ok(findFailures('[data-theme="x"] { --color-text: red; }').length > 0);
  assert.equal(findFailures('body {}').length, 1);
});

// The program purpose badges set their own colors, so the token pairs don't cover them.
test('white purpose-badge text reaches 4.5:1 on every badge color', () => {
  for (const path of [
    '../packages/view-models/src/programBrowse.ts',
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
