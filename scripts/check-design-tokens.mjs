#!/usr/bin/env node
/**
 * Fails when apps/web/app/globals.css's token declarations differ from the TypeScript
 * source in packages/design-tokens/src/tokens.ts.
 *
 * The tokens have one source (ADR-050 §5, #1635): mobile reads the TypeScript objects, and
 * web reads globals.css. This check is what makes the CSS a faithful copy, so the guards
 * that read globals.css (check-timer-phase-colors, check-macrocycle-status-colors,
 * check-css-custom-properties) cover mobile's values too.
 *
 * It compares, in both directions:
 *
 *   `:root { … }`                          ↔ sharedTokens
 *   `:root, [data-theme="navy"] { … }`     ↔ themes.navy (the block holding :root must be
 *                                             DEFAULT_THEME's)
 *   `[data-theme="<name>"] { … }`          ↔ themes[<name>], for every name in THEME_NAMES
 *
 * A token in one and not the other, a different value (whitespace collapsed), a theme in
 * one and not the other, a token declared twice in one block, or a custom property declared
 * in any other rule each fail. TypeScript keys map to CSS names by camelCase → kebab-case
 * (`fontSize2xl` → `--font-size-2xl`).
 *
 * tokens.ts is transpiled here with the root `typescript` package, so the check needs no
 * build. It must therefore stay free of imports.
 *
 * Usage: node scripts/check-design-tokens.mjs
 */

import { readFileSync } from 'fs';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';

// --- Pure helpers (exported for unit testing — see check-design-tokens.test.mjs) ---

/** `colorTextInverted` → `--color-text-inverted`; `space10` → `--space-10`. */
export function cssName(key) {
  return (
    '--' +
    key
      .replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)
      .replace(/([a-z])(\d)/g, '$1-$2')
  );
}

/** Collapses runs of whitespace, so a value wrapped across lines compares equal. */
export function normalizeValue(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

/**
 * Reads the token blocks out of globals.css.
 *
 * Returns `{ shared, themes, defaultTheme, problems }`: `shared` and each `themes[name]` map
 * a CSS custom property name to its normalized value, `defaultTheme` is the theme whose
 * selector also lists `:root`, and `problems` lists anything this cannot compare.
 */
export function parseCssTokens(css) {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const shared = {};
  const themes = {};
  let defaultTheme = null;
  const problems = [];

  const rule = /([^{}]+)\{([^{}]*)\}/g;
  let match;
  while ((match = rule.exec(stripped)) !== null) {
    const selectors = match[1].split(',').map((s) => s.replace(/\s+/g, ' ').trim());
    const body = match[2];
    const declarations = [...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);?/g)];

    const themeNames = selectors
      .map((s) => s.match(/^\[data-theme="([\w-]+)"\]$/))
      .filter(Boolean)
      .map((m) => m[1]);
    const hasRoot = selectors.includes(':root');
    const onlyTokenSelectors = selectors.every(
      (s) => s === ':root' || /^\[data-theme="[\w-]+"\]$/.test(s),
    );

    let target = null;
    let label = null;
    if (onlyTokenSelectors && themeNames.length === 1) {
      const [name] = themeNames;
      if (themes[name]) {
        problems.push(`[data-theme="${name}"] has more than one block; keep its tokens in one`);
      }
      themes[name] ??= {};
      target = themes[name];
      label = `[data-theme="${name}"]`;
      if (hasRoot) defaultTheme = name;
    } else if (onlyTokenSelectors && hasRoot && themeNames.length === 0) {
      target = shared;
      label = ':root';
    }

    if (target === null) {
      for (const [, name] of declarations) {
        problems.push(
          `${name} is declared in "${selectors.join(', ')}", outside the token blocks, ` +
            'so the TypeScript source cannot hold it',
        );
      }
      continue;
    }

    for (const [, name, value] of declarations) {
      if (name in target) {
        problems.push(`${name} is declared twice in ${label}`);
      }
      target[name] = normalizeValue(value);
    }
  }

  return { shared, themes, defaultTheme, problems };
}

/** Converts a TypeScript token object to a CSS-name → normalized-value map. */
export function toCssMap(tokens) {
  const map = {};
  for (const [key, value] of Object.entries(tokens)) map[cssName(key)] = normalizeValue(value);
  return map;
}

/** Lists how `css` differs from `expected` (the TypeScript side), labelled by block. */
export function diffBlock(label, expected, css) {
  const diffs = [];
  for (const [name, value] of Object.entries(expected)) {
    if (!(name in css)) diffs.push(`${label}: ${name} is in tokens.ts (${value}) but not in globals.css`);
    else if (css[name] !== value) {
      diffs.push(`${label}: ${name} is ${value} in tokens.ts but ${css[name]} in globals.css`);
    }
  }
  for (const name of Object.keys(css)) {
    if (!(name in expected)) diffs.push(`${label}: ${name} is in globals.css (${css[name]}) but not in tokens.ts`);
  }
  return diffs;
}

/**
 * Compares the parsed CSS with the TypeScript module's exports and returns every
 * difference; an empty array means they agree.
 */
export function compareTokens(tokensModule, parsed) {
  const { sharedTokens, themes, THEME_NAMES, DEFAULT_THEME } = tokensModule;
  const diffs = [...parsed.problems];

  diffs.push(...diffBlock(':root', toCssMap(sharedTokens), parsed.shared));

  const cssThemes = Object.keys(parsed.themes);
  for (const name of THEME_NAMES) {
    if (!cssThemes.includes(name)) {
      diffs.push(`theme ${name} is in tokens.ts but globals.css has no [data-theme="${name}"] block`);
      continue;
    }
    diffs.push(...diffBlock(`[data-theme="${name}"]`, toCssMap(themes[name]), parsed.themes[name]));
  }
  for (const name of cssThemes) {
    if (!THEME_NAMES.includes(name)) {
      diffs.push(`theme ${name} is in globals.css but not in tokens.ts's THEME_NAMES`);
    }
  }
  if (parsed.defaultTheme !== DEFAULT_THEME) {
    diffs.push(
      `globals.css applies ${parsed.defaultTheme ?? 'no theme'} to :root, ` +
        `but tokens.ts's DEFAULT_THEME is ${DEFAULT_THEME}`,
    );
  }
  return diffs;
}

/** Transpiles tokens.ts with the root `typescript` package and imports the result. */
export async function loadTokensModule(tokensPath, repoRoot) {
  const ts = createRequire(resolve(repoRoot, 'package.json'))('typescript');
  const { outputText } = ts.transpileModule(readFileSync(tokensPath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  });
  const url = `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`;
  return import(url);
}

async function main() {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const cssPath = resolve(repoRoot, 'apps/web/app/globals.css');
  const tokensPath = resolve(repoRoot, 'packages/design-tokens/src/tokens.ts');

  const tokens = await loadTokensModule(tokensPath, repoRoot);
  const parsed = parseCssTokens(readFileSync(cssPath, 'utf8'));

  // A parse that found nothing would compare empty maps and pass vacuously.
  const counts = [Object.keys(parsed.shared).length, ...Object.values(parsed.themes).map((t) => Object.keys(t).length)];
  if (Object.keys(parsed.themes).length === 0 || counts.some((n) => n === 0)) {
    console.error(
      'FAIL: read no tokens from one of globals.css\'s token blocks. That would be a vacuous\n' +
        '      pass; the selector shape probably changed.',
    );
    process.exit(1);
  }

  const diffs = compareTokens(tokens, parsed);
  if (diffs.length > 0) {
    console.error(
      [
        'FAIL: apps/web/app/globals.css and packages/design-tokens/src/tokens.ts disagree.\n',
        ...diffs.map((d) => `  ${d}`),
        '\nThe TypeScript module is the source (ADR-050 §5, #1635). Change a token in both files.',
      ].join('\n'),
    );
    process.exit(1);
  }

  const themeCounts = Object.entries(parsed.themes)
    .map(([name, t]) => `${name}=${Object.keys(t).length}`)
    .join(', ');
  console.log(
    `OK: globals.css matches tokens.ts (:root=${Object.keys(parsed.shared).length}, ${themeCounts}).`,
  );
}

// Only run when executed directly, so the pure helpers above can be imported by a test.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main();
}
