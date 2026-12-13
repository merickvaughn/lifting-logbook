#!/usr/bin/env node
/**
 * Fails if a GitHub Project board query that silently truncates comes back.
 *
 * The board has outgrown a hardcoded page size four times (#601, #632, #852, #857), and each fix
 * raised the number until the board passed it again. Two patterns did it:
 *
 *   - `gh project item-list` — returns at most `--limit` items (30 without it), with no error past
 *     that, so a lookup for a later issue finds nothing.
 *   - `items(first: N)` in GraphQL without `after:` — one page, so everything past N is dropped.
 *
 * The structural fixes are already in place: single-item lookups query
 * `issue(number:){projectItems}` directly, and the backup snapshot pages with `gh api graphql
 * --paginate` and `items(first: 100, after: $endCursor)`. This guard keeps the truncating forms
 * from being reintroduced (#950).
 *
 * Scope: tracked files under CLAUDE.md, .claude/ (except the board snapshots in .claude/backups/,
 * which are data), .github/, docs/ and scripts/. In Markdown only
 * fenced code blocks are read, so prose that names a bad pattern to warn against it is allowed.
 * It does not check that the cached board IDs are live; scripts/check-board-id-sync.mjs checks
 * that the caches agree with each other.
 *
 * Usage: node scripts/check-board-enumeration.mjs
 */

import { execFileSync } from 'child_process';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';

const ROOTS = ['CLAUDE.md', '.claude/', '.github/', 'docs/', 'scripts/'];
const EXTENSIONS = /\.(md|sh|mjs|cjs|js|ts|py|ps1|ya?ml|json)$/;
// This guard and its tests hold the patterns on purpose.
const SELF = new Set(['scripts/check-board-enumeration.mjs', 'scripts/check-board-enumeration.test.mjs']);
// Board snapshots are data: issue titles there name the bug ("gh project item-list truncation").
const DATA = /^\.claude\/backups\//;

export const RULES = [
  {
    pattern: /\bgh\s+project\s+item-list\b/,
    message:
      '`gh project item-list` returns at most --limit items (30 by default) and drops the rest silently. ' +
      'Look up one item with `issue(number:){projectItems}`, or page with `gh api graphql --paginate`.',
  },
  {
    pattern: /\bitems\s*\(\s*first\s*:\s*\d+(?![^)]*\bafter\s*:)/,
    message:
      '`items(first: N)` without `after:` reads one page and drops everything past N. ' +
      'Page with `items(first: 100, after: $endCursor)` and `gh api graphql --paginate`, or read `items { totalCount }` for a count.',
  },
];

/** The lines of a Markdown file's fenced code blocks, with their 1-based line numbers. */
export function fencedLines(text) {
  const out = [];
  let fence = null;
  text.split(/\r?\n/).forEach((line, i) => {
    const marker = line.match(/^\s*(`{3,}|~{3,})/)?.[1][0];
    if (fence === null) {
      if (marker) fence = marker;
    } else if (marker === fence) {
      fence = null;
    } else {
      out.push({ line: i + 1, text: line });
    }
  });
  return out;
}

/** Every rule violation in one file's text. */
export function findViolations(text, { markdown = false } = {}) {
  const lines = markdown
    ? fencedLines(text)
    : text.split(/\r?\n/).map((t, i) => ({ line: i + 1, text: t }));
  const found = [];
  for (const { line, text: t } of lines) {
    for (const rule of RULES) {
      if (rule.pattern.test(t)) found.push({ line, text: t.trim(), message: rule.message });
    }
  }
  return found;
}

/** Tracked files this guard reads, relative to the repo root. */
export function trackedFiles(root) {
  const out = execFileSync('git', ['ls-files', '--', ...ROOTS], { cwd: root, encoding: 'utf8' });
  return out.split('\n').filter((f) => f && EXTENSIONS.test(f) && !SELF.has(f) && !DATA.test(f));
}

function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const files = trackedFiles(root);
  // An empty file list would pass vacuously; CLAUDE.md alone holds the board snippets.
  if (!files.includes('CLAUDE.md')) {
    console.error('check-board-enumeration: CLAUDE.md is not among the files read; the file list is wrong.');
    process.exit(2);
  }
  let count = 0;
  for (const file of files) {
    const text = readFileSync(resolve(root, file), 'utf8');
    for (const v of findViolations(text, { markdown: file.endsWith('.md') })) {
      console.error(`${file}:${v.line}: ${v.text}\n  ${v.message}`);
      count++;
    }
  }
  if (count > 0) {
    console.error(`\ncheck-board-enumeration: ${count} truncating board quer${count === 1 ? 'y' : 'ies'} found (#950).`);
    process.exit(1);
  }
  console.log(`check-board-enumeration: OK — ${files.length} files read, no truncating board queries.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
