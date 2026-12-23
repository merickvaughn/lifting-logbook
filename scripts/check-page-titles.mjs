#!/usr/bin/env node
/**
 * spec: quality-18
 *
 * Fails when a page in apps/web has no browser title of its own (#2523).
 *
 * The root layout's title is "Lifting Logbook", so a page that sets none shows only that in the
 * tab, the history list and a screen reader, and pages can't be told apart (WCAG 2.2 SC 2.4.2).
 * Before #2523, 18 pages did.
 *
 * Every `page.tsx` under apps/web/app must export `metadata` or `generateMetadata`. A page that
 * only redirects shows nothing, and says so on a line of its own:
 *
 *     // page title: redirects only
 *
 * It reads the source for the export, not the rendered title; the browser test
 * apps/web/e2e/page-titles.spec.ts reads each page's real title. It refuses to pass vacuously:
 * it fails if it finds no page.
 *
 * Usage: node scripts/check-page-titles.mjs
 */

import { execFileSync } from 'child_process';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';

export const APP_ROOT = 'apps/web/app';
const TITLED = /^export\s+(?:const\s+metadata\b|(?:async\s+)?function\s+generateMetadata\b)/m;
const REDIRECTS_ONLY = /^\s*\/\/\s*page title: redirects only\s*$/m;

/** Whether one page's source sets a title, or says it only redirects. */
export function pageState(text) {
  if (TITLED.test(text)) return 'titled';
  if (REDIRECTS_ONLY.test(text)) return 'redirects';
  return 'untitled';
}

/** Checks pages, each `{ path, text }`: how many there are, and the paths with no title. */
export function checkPages(pages) {
  return { count: pages.length, untitled: pages.filter(({ text }) => pageState(text) === 'untitled').map((p) => p.path) };
}

/** Every page.tsx git tracks under apps/web/app, with its text. */
export function readPages(repoRoot) {
  const out = execFileSync('git', ['ls-files', '-z', '--', APP_ROOT], { cwd: repoRoot, encoding: 'utf8' });
  return out
    .split('\0')
    .filter((path) => path.endsWith('/page.tsx'))
    .map((path) => ({ path, text: readFileSync(resolve(repoRoot, path), 'utf8') }));
}

function main() {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const { count, untitled } = checkPages(readPages(repoRoot));
  if (count === 0) {
    console.error(`FAIL: no page.tsx was found under ${APP_ROOT}, so a pass would mean nothing.`);
    process.exit(1);
  }
  if (untitled.length > 0) {
    console.error(
      [
        `FAIL: ${untitled.length} page(s) under ${APP_ROOT} have no browser title of their own:\n`,
        ...untitled.map((path) => `  ${path}`),
        "\nExport one, written like the others: the page's name first, then the app, as",
        "  export const metadata: Metadata = { title: pageTitle('Lift History') };",
        'with pageTitle from @/lib/page-title, or generateMetadata for a title that needs the URL.',
        'A page that only redirects says so on a line of its own instead:',
        '  // page title: redirects only',
        'See #2523.',
      ].join('\n'),
    );
    process.exit(1);
  }
  console.log(`OK: all ${count} pages under ${APP_ROOT} set a browser title or only redirect.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
