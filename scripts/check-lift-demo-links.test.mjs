import test from 'node:test';
import assert from 'node:assert/strict';

import {
  TRACKING_LABEL,
  TRACKING_TITLE,
  VERDICT_GONE,
  VERDICT_CHECK_BY_HAND,
  oembedUrl,
  classifyStatus,
  catalogLinks,
  extraLinks,
  checkLinks,
  renderIssueBody,
  decideIssueAction,
  isActionable,
  syncTrackingIssue,
} from './check-lift-demo-links.mjs';

const LIVE = 'https://www.youtube.com/watch?v=live0000000';
const PRIVATE = 'https://www.youtube.com/watch?v=private0000';
const GONE = 'https://www.youtube.com/watch?v=gone0000000';

const LINKS = [
  { lift: 'Squat', source: 'Rogue Fitness', url: LIVE },
  { lift: 'Bench Press', source: 'Rogue Fitness', url: PRIVATE },
  { lift: 'Deadlift', source: 'Rogue Fitness', url: GONE },
];

/** A fetch that answers each oEmbed request with the status mapped to its video URL. */
function mockFetch(statusByVideo) {
  const calls = [];
  const fetchImpl = async (requestUrl) => {
    calls.push(requestUrl);
    const video = new URL(requestUrl).searchParams.get('url');
    if (!(video in statusByVideo)) throw new Error(`unexpected request ${requestUrl}`);
    const status = statusByVideo[video];
    if (status instanceof Error) throw status;
    return { status };
  };
  return { fetchImpl, calls };
}

test('a 404 is listed as gone, a 401 as check by hand, and a 200 is left out', async () => {
  const { fetchImpl, calls } = mockFetch({ [LIVE]: 200, [PRIVATE]: 401, [GONE]: 404 });
  const problems = await checkLinks(LINKS, { fetchImpl });

  assert.equal(calls.length, 3, 'every link is checked');
  assert.deepEqual(
    problems.filter((p) => p.verdict === VERDICT_GONE).map((p) => p.url),
    [GONE],
  );
  assert.deepEqual(
    problems.filter((p) => p.verdict === 'private or embedding turned off: check by hand').map((p) => p.url),
    [PRIVATE],
  );
  assert.ok(!problems.some((p) => p.url === LIVE), 'the 200 link is not listed');
  assert.equal(problems.length, 2);
  assert.deepEqual(problems.find((p) => p.url === GONE), { lift: 'Deadlift', source: 'Rogue Fitness', url: GONE, verdict: VERDICT_GONE });
});

test('classifyStatus: 403 is check by hand; other statuses could not be checked', () => {
  assert.equal(classifyStatus(200), null);
  assert.equal(classifyStatus(403), VERDICT_CHECK_BY_HAND);
  assert.equal(classifyStatus(400), 'could not check (HTTP 400)');
  assert.equal(classifyStatus(500), 'could not check (HTTP 500)');
});

test('a network error or timeout is reported as could not check, and the run carries on', async () => {
  const timeout = new Error('aborted');
  timeout.name = 'TimeoutError';
  const { fetchImpl } = mockFetch({ [LIVE]: new Error('getaddrinfo ENOTFOUND'), [PRIVATE]: timeout, [GONE]: 404 });
  const problems = await checkLinks(LINKS, { fetchImpl, timeoutMs: 5000 });
  assert.deepEqual(problems.map((p) => p.verdict), [
    'could not check (getaddrinfo ENOTFOUND)',
    'could not check (no answer in 5 s)',
    VERDICT_GONE,
  ]);
});

test('oembedUrl encodes the video URL into the url parameter', () => {
  assert.equal(
    oembedUrl('https://www.youtube.com/watch?v=abc&t=5'),
    'https://www.youtube.com/oembed?url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3Dabc%26t%3D5&format=json',
  );
});

test('catalogLinks takes only lifts with a demo; extraLinks splits and dedupes', () => {
  const catalog = [
    { name: 'Squat', demo: { url: LIVE, source: 'Rogue Fitness', durationSec: 40 } },
    { name: 'Curl' },
  ];
  assert.deepEqual(catalogLinks(catalog), [{ lift: 'Squat', source: 'Rogue Fitness', url: LIVE }]);
  assert.deepEqual(extraLinks([GONE], ` ${GONE}, ${PRIVATE} `).map((l) => l.url), [GONE, PRIVATE]);
  assert.deepEqual(extraLinks([], undefined), []);
});

test('the issue body names each link with its lift, source and verdict, and the catalog file', () => {
  const body = renderIssueBody(
    [{ lift: 'Deadlift', source: 'Rogue Fitness', url: GONE, verdict: VERDICT_GONE }],
    { runUrl: 'https://example.test/run/1', repoUrl: 'https://github.com/o/r' },
  );
  assert.match(body, /\| 1 \| Deadlift \| Rogue Fitness \| https:\/\/www\.youtube\.com\/watch\?v=gone0000000 \| gone \|/);
  assert.match(body, /\[`packages\/core\/src\/catalog\/lifts\.ts`\]\(https:\/\/github\.com\/o\/r\/blob\/main\/packages\/core\/src\/catalog\/lifts\.ts\)/);
  assert.match(body, /replace or remove the lift's `demo` entry/);
  assert.match(body, /Last run: https:\/\/example\.test\/run\/1/);
});

test('decideIssueAction: create, update the oldest, close, or nothing', () => {
  const problem = [{ lift: 'Deadlift', source: 'Rogue Fitness', url: GONE, verdict: VERDICT_GONE }];
  assert.deepEqual(decideIssueAction([], problem), { action: 'create' });
  assert.deepEqual(decideIssueAction([{ number: 9 }, { number: 7 }], problem), { action: 'update', number: 7 });
  assert.deepEqual(decideIssueAction([{ number: 7 }], []), { action: 'close', number: 7 });
  assert.deepEqual(decideIssueAction([], []), { action: 'none' });
});

test('decideIssueAction: "could not check" alone neither opens nor closes the issue', () => {
  const couldNot = { lift: 'Squat', source: 'Rogue Fitness', url: LIVE, verdict: 'could not check (HTTP 503)' };
  const gone = { lift: 'Deadlift', source: 'Rogue Fitness', url: GONE, verdict: VERDICT_GONE };
  assert.equal(isActionable(couldNot), false);
  assert.equal(isActionable(gone), true);
  assert.equal(isActionable({ ...gone, verdict: VERDICT_CHECK_BY_HAND }), true);
  assert.deepEqual(decideIssueAction([], [couldNot]), { action: 'none' });
  assert.deepEqual(decideIssueAction([{ number: 7 }], [couldNot]), { action: 'update', number: 7 });
  assert.deepEqual(decideIssueAction([], [couldNot, gone]), { action: 'create' });
});

/** A gh runner that records each call and answers `issue list` with the given open issues. */
function mockGh(openIssues) {
  const calls = [];
  const gh = (args, input) => {
    calls.push({ args, input });
    if (args[0] === 'issue' && args[1] === 'list') return JSON.stringify(openIssues);
    return '';
  };
  return { gh, calls };
}

const PROBLEMS = [{ lift: 'Deadlift', source: 'Rogue Fitness', url: GONE, verdict: VERDICT_GONE }];

test('syncTrackingIssue creates the label and one issue when none is open', () => {
  const { gh, calls } = mockGh([]);
  assert.deepEqual(syncTrackingIssue(PROBLEMS, { gh }), { action: 'create' });
  assert.deepEqual(calls[0].args.slice(0, 3), ['label', 'create', TRACKING_LABEL]);
  assert.ok(calls[0].args.includes('--force'), 'label create is idempotent');
  assert.deepEqual(calls[1].args.slice(0, 5), ['issue', 'list', '--label', TRACKING_LABEL, '--state']);
  const create = calls[2];
  assert.deepEqual(create.args, ['issue', 'create', '--title', TRACKING_TITLE, '--label', TRACKING_LABEL, '--body-file', '-']);
  assert.match(create.input, /gone0000000/);
  assert.equal(calls.length, 3);
});

test('syncTrackingIssue edits the open issue instead of opening another', () => {
  const { gh, calls } = mockGh([{ number: 42 }]);
  assert.deepEqual(syncTrackingIssue(PROBLEMS, { gh }), { action: 'update', number: 42 });
  const edit = calls[2];
  assert.deepEqual(edit.args, ['issue', 'edit', '42', '--body-file', '-']);
  assert.match(edit.input, /gone0000000/);
  assert.ok(!calls.some((c) => c.args[1] === 'create' && c.args[0] === 'issue'), 'no new issue');
});

test('syncTrackingIssue closes the open issue with a comment when nothing is wrong', () => {
  const { gh, calls } = mockGh([{ number: 42 }]);
  assert.deepEqual(syncTrackingIssue([], { gh, runUrl: 'https://example.test/run/2' }), { action: 'close', number: 42 });
  const close = calls[2];
  assert.deepEqual(close.args.slice(0, 4), ['issue', 'close', '42', '--comment']);
  assert.match(close.args[4], /https:\/\/example\.test\/run\/2/);
});

test('syncTrackingIssue does nothing more when nothing is wrong and no issue is open', () => {
  const { gh, calls } = mockGh([]);
  assert.deepEqual(syncTrackingIssue([], { gh }), { action: 'none' });
  assert.equal(calls.length, 2, 'only the label and the list');
});
