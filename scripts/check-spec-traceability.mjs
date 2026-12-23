#!/usr/bin/env node
/**
 * Reports how the specification catalogue in docs/spec/ and the tests trace to each other (#2650).
 *
 * A test names the catalogue entries it checks in a comment above its `describe`, `it` or `test`
 * (docs/spec/README.md, "Tests cite entries"); a repository guard (`scripts/check-*.mjs`) that
 * measures an entry names it the same way, in its header:
 *
 *     // spec: requirement-37, rule-4
 *
 * This script lists:
 *
 *   1. `accepted` entries no test cites, apart from those marked `**Checked by:** review`;
 *   2. `accepted` entries checked by review, which no test is expected to cite;
 *   3. citations of IDs that don't exist, and of entries that aren't `accepted`;
 *   4. use cases' `<!-- cite <id> once accepted (#N) -->` notes whose entry is now accepted;
 *   5. problems with the catalogue's own shape: each entry's heading and status line, IDs 1 to N
 *      with no gaps or repeats, reference labels defined and used, link targets that exist and
 *      anchors that name a catalogue entry, a rule's `Code:` line and its paths, a quality entry's `**Measured by:**` line and a
 *      use case's `**Exercises:**` line.
 *
 * It reports and never blocks (ADR-060 decision 8): it exits 0 whatever it finds, until it has been
 * calibrated and a separate change makes it blocking. It exits 1 only when a catalogue file is
 * missing or has no entries, or it reads no test files, so a pass can't be vacuous.
 *
 * Usage: node scripts/check-spec-traceability.mjs
 */

import { execFileSync } from 'child_process';
import { existsSync, readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join, posix, resolve } from 'path';

export const SPEC_DIR = 'docs/spec';
export const CATALOGUE = [
  { file: 'requirements.md', kind: 'requirement' },
  { file: 'rules.md', kind: 'rule' },
  { file: 'use-cases.md', kind: 'use-case' },
  { file: 'quality.md', kind: 'quality' },
];

const KINDS = CATALOGUE.map((c) => c.kind).join('|');
const HEADING = new RegExp(`^### (${KINDS})-(\\d+)\\s*$`);
const LOOSE_HEADING = new RegExp(`^### (?:${KINDS})-`);
const STATUS =
  /^\*\*Status:\*\* (accepted|proposed|retired|superseded by \[(\S+?)\]\(\S*?\)) · \*\*Authority:\*\* \S.*?( · \*\*Checked by:\*\* review)?$/;
const ID_IN_TEXT = new RegExp(`\\b(?:${KINDS})-\\d+\\b`, 'g');
const WHOLE_ID = new RegExp(`^(?:${KINDS})-\\d+$`);
// A `spec:` comment line in a test: `// spec: rule-4`, ` * spec: rule-4`, or a one-line JSDoc
// comment holding `spec: rule-4`.
const CITATION = /^\s*(?:\/\/|\/\*\*?|\*)\s*spec:\s*(.*?)\s*(?:\*\/)?$/;
const TEST_FILE = /\.(?:test|spec)\.(?:c|m)?[jt]sx?$/;
/** A repository guard CI runs (`scripts/check-*.mjs`): it measures some quality entries itself. */
const GUARD_FILE = /^scripts\/check-[^/]+\.mjs$/;
const PENDING_CITE = /<!--\s*cite\s+(.*?)\s*-->/g;

/**
 * Parses one catalogue file's text into its entries and the problems with its shape.
 * Each entry is `{ id, kind, n, status, review, supersededBy, line }`.
 */
export function parseCatalogue(file, kind, text) {
  const lines = text.split(/\r?\n/);
  const entries = [];
  const problems = [];
  lines.forEach((line, i) => {
    const m = HEADING.exec(line);
    if (!m) {
      if (LOOSE_HEADING.test(line)) problems.push(`${file}:${i + 1}: malformed entry heading: ${line}`);
      return;
    }
    const id = `${m[1]}-${m[2]}`;
    if (m[1] !== kind) problems.push(`${file}:${i + 1}: ${id} is in the ${kind} file`);
    const body = [];
    for (let j = i + 1; j < lines.length && !/^#{1,3} /.test(lines[j]) && !/^\[[^\]]+\]: \S/.test(lines[j]); j++) body.push(lines[j]);
    const statusAt = body.findIndex((l) => l.trim());
    const s = STATUS.exec(body[statusAt] ?? '');
    if (!s) problems.push(`${file}:${i + 1}: ${id} has no valid status line`);
    const status = s ? (s[1].startsWith('superseded') ? 'superseded' : s[1]) : 'unknown';
    entries.push({ id, kind: m[1], n: Number(m[2]), status, review: Boolean(s?.[3]), supersededBy: s?.[2], line: i + 1 });
    const rest = body.slice(statusAt + 1);
    const has = (prefix) => rest.some((l) => l.startsWith(prefix));
    if (kind === 'rule' && !has('Code: ')) problems.push(`${file}:${i + 1}: ${id} has no Code: line`);
    if (kind === 'quality' && !has('**Measured by:**')) problems.push(`${file}:${i + 1}: ${id} has no **Measured by:** line`);
    if (kind === 'use-case' && !has('**Exercises:**')) problems.push(`${file}:${i + 1}: ${id} has no **Exercises:** line`);
    // A statement is a paragraph that doesn't open with `Code:` or `**Measured by:**`, so the
    // continuation lines of a long Measured-by paragraph don't count as one.
    const paragraphStarts = rest.filter((l, j) => l.trim() && !(rest[j - 1] ?? '').trim());
    if (kind !== 'use-case' && !paragraphStarts.some((l) => !l.startsWith('Code: ') && !l.startsWith('**Measured by:**'))) {
      problems.push(`${file}:${i + 1}: ${id} has no statement`);
    }
  });
  const seen = new Set();
  for (const { n } of entries.filter((e) => e.kind === kind)) {
    if (seen.has(n)) problems.push(`${file}: ${kind}-${n} appears more than once`);
    seen.add(n);
  }
  const max = Math.max(0, ...seen);
  for (let n = 1; n <= max; n++) if (!seen.has(n)) problems.push(`${file}: ${kind}-${n} is missing (the highest is ${kind}-${max})`);
  return { entries, problems };
}

/**
 * Problems with a catalogue file's reference labels, links and `Code:` paths. `exists` takes a
 * repository-relative path; `idsByFile` maps each catalogue file's repository path to its IDs.
 */
export function checkLinks(file, text, { exists, idsByFile }) {
  const problems = [];
  // Labels match without regard to case (CommonMark), and `[label][]` and a bare `[label]` count as uses.
  const defs = new Map([...text.matchAll(/^\[([^\]]+)\]: (\S+)/gm)].map((m) => [m[1].toLowerCase(), m[2]]));
  const used = new Set([...text.matchAll(/\]\[([^\]]+)\]/g)].map((m) => m[1].toLowerCase()));
  for (const m of text.matchAll(/\[([^\]]+)\](?:\[\])?(?![[(:])/g)) if (defs.has(m[1].toLowerCase())) used.add(m[1].toLowerCase());
  for (const label of used) if (!defs.has(label)) problems.push(`${file}: reference [${label}] is not defined`);
  for (const label of defs.keys()) if (!used.has(label)) problems.push(`${file}: reference [${label}] is never used`);
  const inline = [...text.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]);
  for (const target of [...defs.values(), ...inline]) {
    if (/^[a-z]+:/i.test(target)) continue;
    const [path, anchor] = target.split('#');
    const repoPath = path ? posix.normalize(posix.join(SPEC_DIR, path)).replace(/\/$/, '') : posix.join(SPEC_DIR, file);
    if (path && !exists(repoPath)) {
      problems.push(`${file}: link target ${target} does not exist`);
      continue;
    }
    const ids = idsByFile.get(repoPath);
    if (anchor && ids && WHOLE_ID.test(anchor) && !ids.has(anchor)) {
      problems.push(`${file}: link ${target} points at an entry that does not exist`);
    }
  }
  for (const m of text.matchAll(/^Code: (.*)$/gm)) {
    for (const p of m[1].matchAll(/`([^`\s]+\/[^`\s]+?\.[a-z]+)`/g)) {
      if (!exists(p[1])) problems.push(`${file}: Code: path ${p[1]} does not exist`);
    }
  }
  return problems;
}

/** The citations in one test file's text: `{ id, line }` for each ID on a `spec:` comment line. */
export function findCitations(text) {
  const out = [];
  text.split(/\r?\n/).forEach((line, i) => {
    const m = CITATION.exec(line);
    if (m) for (const id of m[1].match(ID_IN_TEXT) ?? []) out.push({ id, line: i + 1 });
  });
  return out;
}

/** The IDs named in a catalogue file's `<!-- cite <ids> once accepted (#N) -->` notes. */
export function findPendingCites(text) {
  return [...text.matchAll(PENDING_CITE)].flatMap((m) => (m[1].match(ID_IN_TEXT) ?? []).map((id) => ({ id, note: m[0] })));
}

/**
 * Builds the report from the catalogue (`[{ file, kind, text }]`), the test files
 * (`[{ path, text }]`) and `exists`, which takes a repository-relative path.
 */
export function buildReport(catalogue, tests, exists) {
  const parsed = catalogue.map(({ file, kind, text }) => ({ file, text, ...parseCatalogue(file, kind, text) }));
  const entries = new Map(parsed.flatMap((p) => p.entries.map((e) => [e.id, e])));
  const idsByFile = new Map(parsed.map((p) => [posix.join(SPEC_DIR, p.file), new Set(p.entries.map((e) => e.id))]));
  const shape = parsed.flatMap((p) => [...p.problems, ...checkLinks(p.file, p.text, { exists, idsByFile })]);
  for (const e of entries.values()) {
    if (e.supersededBy && !entries.has(e.supersededBy)) shape.push(`${e.id} is superseded by ${e.supersededBy}, which does not exist`);
  }

  const cited = new Set();
  const unknown = [];
  const notAccepted = [];
  for (const { path, text } of tests) {
    for (const { id, line } of findCitations(text)) {
      const entry = entries.get(id);
      if (!entry) unknown.push(`${path}:${line}: ${id} does not exist`);
      else if (entry.status !== 'accepted') notAccepted.push(`${path}:${line}: ${id} is ${entry.status}`);
      cited.add(id);
    }
  }

  const byNumber = (a, b) => Number(a.id.slice(a.id.lastIndexOf('-') + 1)) - Number(b.id.slice(b.id.lastIndexOf('-') + 1));
  const accepted = [...entries.values()].filter((e) => e.status === 'accepted').sort(byNumber);
  const pending = parsed
    .flatMap((p) => findPendingCites(p.text).map((c) => ({ ...c, file: p.file })))
    .filter((c) => entries.get(c.id)?.status === 'accepted')
    .map((c) => `${c.file}: ${c.id} is now accepted; act on the note ${c.note}`);
  const byKind = CATALOGUE.map(({ kind }) => {
    const ofKind = accepted.filter((e) => e.kind === kind);
    return {
      kind,
      accepted: ofKind.length,
      cited: ofKind.filter((e) => cited.has(e.id)).length,
      review: ofKind.filter((e) => e.review).map((e) => e.id),
      uncited: ofKind.filter((e) => !e.review && !cited.has(e.id)).map((e) => e.id),
    };
  });
  const emptyFiles = parsed.filter((p) => p.entries.length === 0).map((p) => p.file);
  return { entryCount: entries.size, emptyFiles, acceptedCount: accepted.length, testCount: tests.length, byKind, unknown, notAccepted, pending, shape };
}

/** The report as text: a summary table, then one section per kind of finding. */
export function formatReport(r) {
  const out = [
    `Specification traceability: ${r.entryCount} catalogue entries (${r.acceptedCount} accepted), ${r.testCount} test files and guards read.`,
    'This report never fails a build or a PR: it exits 0 whatever it finds, and 1 only when a catalogue file or the tests are missing.',
    'Accepted: an entry the app must meet now; proposed: one not yet agreed. Checked by review: an accepted entry a person',
    'checks instead of a test. A test cites an entry with a "// spec: <id>" comment. More: docs/runbooks/repo-guards.md.',
    '',
  ];
  out.push('| # | Kind | Accepted | Cited by a test | Checked by review | Uncited |', '|---|---|---|---|---|---|');
  r.byKind.forEach((k, i) => out.push(`| ${i + 1} | ${k.kind} | ${k.accepted} | ${k.cited} | ${k.review.length} | ${k.uncited.length} |`));
  const section = (title, items) => {
    out.push('', `${title}: ${items.length}`);
    for (const item of items) out.push(`  ${item}`);
  };
  const ids = (list) => (list.length ? [list.join(', ')] : []);
  for (const k of r.byKind) {
    out.push('', `Accepted ${k.kind} entries no test cites: ${k.uncited.length}`, ...ids(k.uncited).map((l) => `  ${l}`));
  }
  const review = r.byKind.flatMap((k) => k.review);
  out.push('', `Accepted entries checked by review: ${review.length}`, ...ids(review).map((l) => `  ${l}`));
  section('Citations of IDs that do not exist', r.unknown);
  section('Citations of entries that are not accepted', r.notAccepted);
  section('Pending citation notes whose entry is now accepted', r.pending);
  section('Catalogue shape problems', r.shape);
  return out.join('\n');
}

/**
 * The catalogue files, and every test file and repository guard git tracks outside archive/, read
 * from the repository.
 */
export function readRepo(repoRoot) {
  const catalogue = CATALOGUE.map(({ file, kind }) => {
    const path = resolve(repoRoot, SPEC_DIR, file);
    return { file, kind, text: existsSync(path) ? readFileSync(path, 'utf8') : '' };
  });
  const tests = execFileSync('git', ['ls-files', '-z'], { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0')
    .filter((p) => (TEST_FILE.test(p) || GUARD_FILE.test(p)) && !p.startsWith('archive/'))
    .map((path) => ({ path, text: readFileSync(resolve(repoRoot, path), 'utf8') }));
  return { catalogue, tests, exists: (p) => existsSync(join(repoRoot, p)) };
}

function main() {
  const repoRoot = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..'));
  const { catalogue, tests, exists } = readRepo(repoRoot);
  const report = buildReport(catalogue, tests, exists);
  if (report.emptyFiles.length > 0 || report.testCount === 0) {
    const empty = report.emptyFiles.length ? `no entries in ${report.emptyFiles.join(', ')}` : 'entries in every catalogue file';
    console.error(`FAIL: read ${empty} and ${report.testCount} test files, so a report would mean nothing.`);
    process.exit(1);
  }
  console.log(formatReport(report));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
