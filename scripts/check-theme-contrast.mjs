#!/usr/bin/env node
/**
 * spec: quality-14, quality-15
 *
 * Fails when a theme's text token is below the WCAG 2.2 contrast minimum (SC 1.4.3,
 * https://www.w3.org/TR/WCAG22/#contrast-minimum) of 4.5:1 on a background token it is
 * painted on (#1318), or a mark token is below 3:1 on the page (SC 1.4.11, #1946). The focus
 * area colors (`--color-area-*`) are checked both ways (#2325). Every theme block in
 * apps/web/app/globals.css is checked; check-design-tokens.mjs keeps packages/design-tokens
 * equal to it.
 *
 * It reads hex and `oklch(L C H)` values, and fails on a token that is missing or written any
 * other way rather than skipping the pair. It checks the mark tokens' values, not that each mark in a stylesheet uses them,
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

/**
 * Every focus area color is checked as a mark on the page (a calendar bar, a dot), as a queued
 * bar's label on its stripes, under a filled bar's label, and as the workout's area tag: the
 * color on a tint of itself (#2325). The tag rests on any of the page's three backgrounds.
 */
export const AREA_PREFIX = 'area-';
const AREA_BACKGROUNDS = [...PAGE, 'surface-alt'];
/** `.areaTag` in the workout page's detail.module.css mixes its color to this strength. */
export const AREA_TINT = 0.14;

/** A hex or `oklch(L C H)` color as sRGB channels from 0 to 1, or null for anything else. */
export function parseColor(value = '') {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value)?.[1];
  if (hex) {
    const long = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
    return [0, 2, 4].map((i) => parseInt(long.slice(i, i + 2), 16) / 255);
  }
  const oklch = /^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\)$/i.exec(value);
  return oklch ? oklchToRgb(...oklch.slice(1).map(Number)) : null;
}

/**
 * The conversion in CSS Color 4 (https://www.w3.org/TR/css-color-4/#color-conversion-code), with
 * a channel outside sRGB clipped, as Chromium paints it.
 */
function oklchToRgb(lightness, chroma, hue) {
  const a = chroma * Math.cos((hue * Math.PI) / 180);
  const b = chroma * Math.sin((hue * Math.PI) / 180);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((v) => {
    const linear = Math.min(1, Math.max(0, v));
    return linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055;
  });
}

function luminance(rgb) {
  const [r, g, b] = rgb.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const ratioOf = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

export const contrast = (a, b) => ratioOf(parseColor(a), parseColor(b));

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
    const areas = Object.keys(tokens).filter((name) => name.startsWith(AREA_PREFIX));
    if (areas.length === 0) failures.push(`${theme}: no --color-${AREA_PREFIX}* token found`);
    // [foreground, backgrounds, minimum, strength of the foreground's tint over the background]
    const checks = [
      ...PAIRS.map((pair) => [...pair, MINIMUM, 0]),
      ...MARK_PAIRS.map((pair) => [...pair, MARK_MINIMUM, 0]),
      // 4.5:1 on the plain background covers the 3:1 a dot or bar needs there too.
      ...areas.map((area) => [area, AREA_BACKGROUNDS, MINIMUM, 0]),
      ...areas.map((area) => ['text-inverted', [area], MINIMUM, 0]),
      ...areas.map((area) => [area, AREA_BACKGROUNDS, MINIMUM, AREA_TINT]),
    ];
    for (const [text, backgrounds, minimum, tint] of checks) {
      for (const bg of backgrounds) {
        const on = `${tint ? `its ${Math.round(tint * 100)}% tint over ` : ''}--color-${bg}`;
        const [fore, back] = [parseColor(tokens[text]), parseColor(tokens[bg])];
        if (!fore || !back) {
          failures.push(`${theme}: --color-${text} on ${on}: missing, or not a hex or oklch() color`);
          continue;
        }
        const ratio = ratioOf(fore, back.map((v, i) => fore[i] * tint + v * (1 - tint)));
        if (ratio < minimum) {
          failures.push(
            `${theme}: --color-${text} ${tokens[text]} on ${on} ${tokens[bg]} is ${ratio.toFixed(2)}:1, below ${minimum}:1`,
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
