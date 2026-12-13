import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { fencedLines, findViolations, trackedFiles } from './check-board-enumeration.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fence = (body) => ['```bash', body, '```'].join('\n');

// Known-bad references: lines that shipped and truncated (#852, #857), taken from git history.
const KNOWN_BAD = [
  // CLAUDE.md before #856 (6be446ab3^), line 188.
  'gh project item-list 2 --owner brownm09 --limit 500 --format json > "$TMPFILE"',
  // CLAUDE.md's backup snapshot before #857.
  '      items(first: 200) { nodes { id content { ... on Issue { number title } }',
  // gh's default page of 30, with no --limit at all.
  'ITEM_COUNT=$(gh project item-list "$PROJECT_NUMBER" --owner "$OWNER" --format json)',
  '        items(first: 50) {',
];

// Known-good references: the structural fixes now in CLAUDE.md.
const KNOWN_GOOD = [
  '        items(first: 100, after: $endCursor) {',
  `ITEM_ID=$(gh api graphql -f query='query($number:Int!){repository(owner:"merickvaughn",name:"lifting-logbook"){issue(number:$number){projectItems(first:10){nodes{id project{number}}}}}}' -F number=<N>)`,
  'LIVE_ITEMS=$(gh api graphql -f query=\'query { node(id: "PVT_x") { ... on ProjectV2 { items { totalCount } } } }\')',
];

test('every known-bad line is flagged', () => {
  for (const line of KNOWN_BAD) {
    assert.equal(findViolations(line).length, 1, line);
  }
});

test('no known-good line is flagged', () => {
  for (const line of KNOWN_GOOD) {
    assert.deepEqual(findViolations(line), [], line);
  }
});

test('in Markdown only fenced code is read, so prose may name a bad pattern', () => {
  const md = [
    'Never use `gh project item-list --limit N`: it truncates.',
    fence(KNOWN_BAD[0]),
    'Prose about `items(first: 100)` alone capping a snapshot.',
  ].join('\n');
  const found = findViolations(md, { markdown: true });
  assert.equal(found.length, 1);
  assert.equal(found[0].line, 3);
});

test('a fence opened with tildes is not closed by backticks', () => {
  const md = ['~~~', '```', KNOWN_BAD[1], '~~~', KNOWN_BAD[1]].join('\n');
  assert.deepEqual(fencedLines(md).map((l) => l.line), [2, 3]);
});

test('the repository passes, and the extraction it relies on is not empty', () => {
  const files = trackedFiles(ROOT);
  assert.ok(files.includes('CLAUDE.md'), 'CLAUDE.md must be read');
  const claude = readFileSync(resolve(ROOT, 'CLAUDE.md'), 'utf8');
  const fenced = fencedLines(claude).map((l) => l.text).join('\n');
  // The snippets this guard protects must be inside the fenced lines it reads.
  assert.match(fenced, /items\(first: 100, after: \$endCursor\)/);
  assert.match(fenced, /issue\(number:\$number\)\{projectItems/);
  const violations = files.flatMap((f) =>
    findViolations(readFileSync(resolve(ROOT, f), 'utf8'), { markdown: f.endsWith('.md') }).map(
      (v) => `${f}:${v.line}`,
    ),
  );
  assert.deepEqual(violations, []);
});
