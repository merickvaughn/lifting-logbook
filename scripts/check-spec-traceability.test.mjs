import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReport, checkLinks, findCitations, findPendingCites, formatReport, parseCatalogue } from './check-spec-traceability.mjs';

const entry = (id, status = 'accepted', extra = '', body = 'The app does a thing.') =>
  `### ${id}\n\n**Status:** ${status} · **Authority:** [J1][jobs]${extra}\n\n${body}\n`;
const refs = '\n[jobs]: ../PRD.md#jobs\n';
const catalogue = (requirements, rules = '', useCases = '', quality = '') => [
  { file: 'requirements.md', kind: 'requirement', text: requirements + refs },
  { file: 'rules.md', kind: 'rule', text: rules + (rules ? refs : '') },
  { file: 'use-cases.md', kind: 'use-case', text: useCases + (useCases ? refs : '') },
  { file: 'quality.md', kind: 'quality', text: quality + (quality ? refs : '') },
];
const exists = () => true;

test('reads the IDs on a spec: comment line, and nothing on other lines', () => {
  const text = [
    '// spec: requirement-1, rule-2',
    ' * spec: quality-3',
    "it('mentions requirement-9 in its name', () => {});",
    '// see requirement-8 for why',
  ].join('\n');
  assert.deepEqual(findCitations(text), [
    { id: 'requirement-1', line: 1 },
    { id: 'rule-2', line: 1 },
    { id: 'quality-3', line: 2 },
  ]);
});

test('an accepted entry no test cites is reported, and a cited one is not', () => {
  const r = buildReport(catalogue(entry('requirement-1') + entry('requirement-2')), [{ path: 'a.test.ts', text: '// spec: requirement-1' }], exists);
  assert.deepEqual(r.byKind[0].uncited, ['requirement-2']);
  assert.equal(r.byKind[0].cited, 1);
});

test('an entry checked by review is listed apart, not as uncited', () => {
  const r = buildReport(catalogue(entry('requirement-1', 'accepted', ' · **Checked by:** review')), [{ path: 'a.test.ts', text: '' }], exists);
  assert.deepEqual(r.byKind[0].uncited, []);
  assert.deepEqual(r.byKind[0].review, ['requirement-1']);
});

test('the report counts the entries checked by review, not the lines that list them', () => {
  const review = ' · **Checked by:** review';
  const r = buildReport(catalogue(entry('requirement-1', 'accepted', review) + entry('requirement-2', 'accepted', review)), [{ path: 'a.test.ts', text: '' }], exists);
  assert.match(formatReport(r), /^Accepted entries checked by review: 2$/m);
});

test('the report says it never fails a build, and counts the accepted entries', () => {
  const r = buildReport(catalogue(entry('requirement-1') + entry('requirement-2', 'proposed')), [{ path: 'a.test.ts', text: '' }], exists);
  const text = formatReport(r);
  assert.match(text, /2 catalogue entries \(1 accepted\)/);
  assert.match(text, /never fails a build or a PR/);
});

test('uncited entries are listed in number order, not file order', () => {
  const r = buildReport(catalogue(entry('requirement-1') + entry('requirement-3') + entry('requirement-2')), [{ path: 'a.test.ts', text: '' }], exists);
  assert.deepEqual(r.byKind[0].uncited, ['requirement-1', 'requirement-2', 'requirement-3']);
});

test('proposed, retired and superseded entries are not expected to be cited', () => {
  const text =
    entry('requirement-1', 'proposed') +
    entry('requirement-2', 'retired') +
    entry('requirement-3', 'superseded by [requirement-4](#requirement-4)') +
    entry('requirement-4');
  const r = buildReport(catalogue(text), [{ path: 'a.test.ts', text: '// spec: requirement-4' }], exists);
  assert.deepEqual(r.byKind[0].uncited, []);
  assert.equal(r.byKind[0].accepted, 1);
});

test('a citation of an ID that does not exist is reported with its place', () => {
  const r = buildReport(catalogue(entry('requirement-1')), [{ path: 'a.test.ts', text: 'x\n// spec: requirement-1, requirement-99' }], exists);
  assert.deepEqual(r.unknown, ['a.test.ts:2: requirement-99 does not exist']);
});

test('a citation of an entry that is not accepted is reported', () => {
  const r = buildReport(catalogue(entry('requirement-1', 'proposed')), [{ path: 'a.test.ts', text: '// spec: requirement-1' }], exists);
  assert.deepEqual(r.notAccepted, ['a.test.ts:1: requirement-1 is proposed']);
});

test('an ID used twice, and a gap in the IDs, are shape problems', () => {
  const { problems } = parseCatalogue('requirements.md', 'requirement', entry('requirement-1') + entry('requirement-3') + entry('requirement-3'));
  assert.ok(problems.includes('requirements.md: requirement-3 appears more than once'));
  assert.ok(problems.includes('requirements.md: requirement-2 is missing (the highest is requirement-3)'));
});

test('a malformed status line is a shape problem', () => {
  const { problems } = parseCatalogue('requirements.md', 'requirement', '### requirement-1\n\n**Status:** maybe\n\nText.\n');
  assert.deepEqual(problems, ['requirements.md:1: requirement-1 has no valid status line']);
});

test("a rule needs a Code: line, a quality entry a Measured by line and a use case an Exercises line", () => {
  assert.deepEqual(parseCatalogue('rules.md', 'rule', entry('rule-1')).problems, ['rules.md:1: rule-1 has no Code: line']);
  assert.deepEqual(parseCatalogue('quality.md', 'quality', entry('quality-1')).problems, [
    'quality.md:1: quality-1 has no **Measured by:** line',
  ]);
  assert.deepEqual(parseCatalogue('use-cases.md', 'use-case', entry('use-case-1')).problems, [
    'use-cases.md:1: use-case-1 has no **Exercises:** line',
  ]);
  assert.deepEqual(parseCatalogue('rules.md', 'rule', entry('rule-1', 'accepted', '', 'A rule.\n\nCode: `a/b.ts` (`f`)')).problems, []);
});

test('undefined and unused reference labels, missing files and missing anchors are shape problems', () => {
  const text = `${entry('requirement-1', 'accepted', '', 'See [x][nope] and [r](rules.md#rule-7) and [f](gone.md).')}\n[jobs]: ../PRD.md\n[spare]: ../PRD.md\n`;
  const r = buildReport(
    [
      { file: 'requirements.md', kind: 'requirement', text },
      { file: 'rules.md', kind: 'rule', text: entry('rule-1', 'accepted', '', 'R.\n\nCode: `a/b.ts`') + refs },
      { file: 'use-cases.md', kind: 'use-case', text: '' },
      { file: 'quality.md', kind: 'quality', text: '' },
    ],
    [{ path: 'a.test.ts', text: '' }],
    (p) => !p.endsWith('gone.md'),
  );
  assert.ok(r.shape.includes('requirements.md: reference [nope] is not defined'));
  assert.ok(r.shape.includes('requirements.md: reference [spare] is never used'));
  assert.ok(r.shape.includes('requirements.md: link target gone.md does not exist'));
  assert.ok(r.shape.includes('requirements.md: link rules.md#rule-7 points at an entry that does not exist'));
});

test("a pending cite note is reported once the entry it waits for is accepted", () => {
  assert.deepEqual(findPendingCites('<!-- cite rule-31 and rule-47 once accepted (#2764) -->').map((c) => c.id), ['rule-31', 'rule-47']);
  const useCase = entry('use-case-1', 'accepted', '', '**Exercises:** [r](rules.md#rule-1) <!-- cite rule-2 once accepted (#2764) -->');
  const rules = entry('rule-1', 'accepted', '', 'R.\n\nCode: `a/b.ts`') + entry('rule-2', 'accepted', '', 'R.\n\nCode: `a/b.ts`');
  const r = buildReport(catalogue('', rules, useCase), [{ path: 'a.test.ts', text: '' }], exists);
  assert.equal(r.pending.length, 1);
  assert.match(r.pending[0], /rule-2 is now accepted/);
});

test('a catalogue file with no entries is named, so the run can fail instead of reporting nothing', () => {
  const r = buildReport(catalogue(entry('requirement-1')), [{ path: 'a.test.ts', text: '' }], exists);
  assert.deepEqual(r.emptyFiles, ['rules.md', 'use-cases.md', 'quality.md']);
});

test('reference labels match whatever their case, and a bare [label] or [label][] counts as a use', () => {
  const text = `${entry('requirement-1', 'accepted', '', 'See [J2][JOBS2], [notes] and [later][].')}\n[jobs]: ../PRD.md\n[jobs2]: ../PRD.md\n[notes]: ../a.md\n[later]: ../b.md\n`;
  assert.deepEqual(checkLinks('requirements.md', text, { exists, idsByFile: new Map() }), []);
});

test('a one-line JSDoc comment cites, and its closing */ is not part of the IDs', () => {
  assert.deepEqual(findCitations('/** spec: rule-1, quality-2 */'), [
    { id: 'rule-1', line: 1 },
    { id: 'quality-2', line: 1 },
  ]);
});

test('a quality entry whose only text is a long Measured by paragraph has no statement', () => {
  const body = '**Measured by:** a test that checks\nthe thing over two lines.';
  assert.deepEqual(parseCatalogue('quality.md', 'quality', entry('quality-1', 'accepted', '', body)).problems, [
    'quality.md:1: quality-1 has no statement',
  ]);
});
