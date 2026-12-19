import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { checkPages, pageState, readPages } from './check-page-titles.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const HISTORY = 'apps/web/app/(authed)/history/page.tsx';
const COMPLEXES = 'apps/web/app/(authed)/settings/complexes/page.tsx';

test('apps/web as it is: pages are found, and every one is titled or only redirects', () => {
  const pages = readPages(REPO);
  assert.deepEqual(checkPages(pages).untitled, []);
  assert.ok(pages.length > 30);
  assert.equal(pageState(pages.find((p) => p.path === COMPLEXES).text), 'redirects');
});

test('known bad: a page with its title removed is named', () => {
  const page = readPages(REPO).find((p) => p.path === HISTORY);
  assert.equal(pageState(page.text), 'titled');
  const text = page.text.replace(/^export const metadata\b.*$/m, '');
  assert.deepEqual(checkPages([{ path: HISTORY, text }]).untitled, [HISTORY]);
});

test('both ways to export a title count', () => {
  assert.equal(pageState("export const metadata: Metadata = { title: 'A' };"), 'titled');
  assert.equal(pageState('export function generateMetadata() {}'), 'titled');
  assert.equal(pageState('export async function generateMetadata({ params }) {}'), 'titled');
});

test('a title that is not exported, or only mentioned, does not count', () => {
  assert.equal(pageState("const metadata = { title: 'A' };"), 'untitled');
  assert.equal(pageState('// export const metadata is set by the layout'), 'untitled');
  assert.equal(pageState("/** generateMetadata isn't needed */\nexport default function Page() {}"), 'untitled');
});

test('the redirect marker counts only on a line of its own', () => {
  assert.equal(pageState('// page title: redirects only\nexport default function Page() {}'), 'redirects');
  assert.equal(pageState("redirect('/a'); // page title: redirects only"), 'untitled');
});

test('no pages is reported as none, not as a pass', () => {
  assert.deepEqual(checkPages([]), { count: 0, untitled: [] });
});
