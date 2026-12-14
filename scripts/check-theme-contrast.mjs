#!/usr/bin/env node
/**
 * Fails when a theme's text token is below the WCAG 2.2 contrast minimum (SC 1.4.3,
 * https://www.w3.org/TR/WCAG22/#contrast-minimum) of 4.5:1 on a background token it is
 * painted on (#1318), or a mark token is below 3:1 on the page (SC 1.4.11, #1946). Every
 * theme block in apps/web/app/globals.css is checked; check-design-tokens.mjs keeps
 * packages/design-tokens equal to it.
 *
 * It reads hex values only, and fails on a missing or non-hex token rather than skipping
 * the pair. It checks the mark tokens' values, not that each mark in a stylesheet uses them,
 * and it does not cover gradients, opacity or hard-coded colors.
 *
 * Usage: node scripts/check-theme-contrast.mjs [path/to/globals.css]
 */

import { readFileSync } from 'fs';
import { fileURLToPath, pathToFileURL } from 'url';

export const MINIMUM = 4.5;

const PAGE = ['bg', 'surface'];

/** [text token, background tokens], without the `--color-` prefix. */
export const PAIRS = [
  ['text', [...PAGE, 'surface-alt']],
  ['text-heading', [...PAGE, 'surface-alt']],
  ['text-muted', [...PAGE, 'surface-alt']],
  ['accent-text', [...PAGE, 'accent-soft']],
  ['success-text', [...PAGE, 'success-bg', 'completed-bg']],
  ['error', PAGE],
  ['error-text', [...PAGE, 'error-bg', 'missed-bg']],
  ['warn-text', [...PAGE, 'warn-bg']],
  ['info-text', [...PAGE, 'info-bg']],
  ['upcoming-text', [...PAGE, 'upcoming-bg']],
  ['ai', PAGE],
  ['phase-training', ['phase-training-bg']],
  ['phase-test', ['phase-test-bg']],
  ['on-accent', ['accent', 'accent-hover']],
  ['on-success', ['success']],
];

/**
 * Non-text marks (focus rings, selected edges, progress fills, dots, strokes) need 3:1 against
 * the page they sit on (SC 1.4.11, https://www.w3.org/TR/WCAG22/#non-text-contrast; #1946).
 */
export const MARK_MINIMUM = 3;

/** [mark token, background tokens], without the `--color-` prefix. */
export const MARK_PAIRS = [
  // surface-alt: the + Workout Lift list's arrow-key bar sits on that fill (#2196).
  ['accent-mark', [...PAGE, 'surface-alt']],
  ['success-mark', PAGE],
  // A field's edge is how you find it on the page, and fields sit on all three (#2231).
  ['border-field', [...PAGE, 'surface-alt']],
];

function luminance(hex) {
  const long = hex.length === 4 ? [...hex.slice(1)].map((c) => c + c).join('') : hex.slice(1);
  const [r, g, b] = [0, 2, 4].map((i) => {
    const v = parseInt(long.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Each `[data-theme="…"]` block's `--color-*` declarations. */
export function parseThemes(css) {
  const themes = {};
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const [, name, body] of source.matchAll(/\[data-theme="([^"]+)"\]\s*\{([^}]*)\}/g)) {
    themes[name] = Object.fromEntries(
      [...body.matchAll(/--color-([\w-]+)\s*:\s*([^;]+);/g)].map(([, k, v]) => [k, v.trim()]),
    );
  }
  return themes;
}

export function findFailures(css) {
  const themes = parseThemes(css);
  if (Object.keys(themes).length === 0) return ['no [data-theme="…"] block found'];
  const failures = [];
  for (const [theme, tokens] of Object.entries(themes)) {
    const checks = [
      ...PAIRS.map((pair) => [...pair, MINIMUM]),
      ...MARK_PAIRS.map((pair) => [...pair, MARK_MINIMUM]),
    ];
    for (const [text, backgrounds, minimum] of checks) {
      for (const bg of backgrounds) {
        const values = [tokens[text], tokens[bg]];
        if (!values.every((v) => /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v ?? ''))) {
          failures.push(`${theme}: --color-${text} on --color-${bg}: missing or not a hex color`);
          continue;
        }
        const ratio = contrast(...values);
        if (ratio < minimum) {
          failures.push(
            `${theme}: --color-${text} ${values[0]} on --color-${bg} ${values[1]} is ${ratio.toFixed(2)}:1, below ${minimum}:1`,
          );
        }
      }
    }
  }
  return failures;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const path =
    process.argv[2] ?? fileURLToPath(new URL('../apps/web/app/globals.css', import.meta.url));
  const failures = findFailures(readFileSync(path, 'utf8'));
  if (failures.length > 0) {
    console.error(`Theme contrast below ${MINIMUM}:1 for text or ${MARK_MINIMUM}:1 for marks:\n  ${failures.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`Theme contrast OK (text ${MINIMUM}:1, marks ${MARK_MINIMUM}:1).`);
}
