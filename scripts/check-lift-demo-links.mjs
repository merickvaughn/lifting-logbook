#!/usr/bin/env node
/**
 * Checks every catalog lift's how-to video (`demo.url` in packages/core/src/catalog/lifts.ts)
 * against YouTube's public oEmbed endpoint, and keeps one tracking issue listing the links that
 * need a person (#2294, part D of #2284; decision 5 of
 * docs/proposals/2026-12-13-lift-how-to-video-links.md).
 *
 * oEmbed answers:
 *   - 200: the video is public. Nothing to report.
 *   - 404: the video is gone.
 *   - 401 or 403: the video is private, or its owner turned embedding off. The app links out rather
 *     than embedding, so the second case still works for a lifter; a person has to look.
 *   - anything else, or no answer: the check couldn't tell.
 *
 * Only .github/workflows/lift-demo-links.yml runs this, weekly and by hand, so pull-request CI
 * never depends on YouTube. PR CI runs the offline format check (`liftDemoProblems` in core) and
 * this script's unit test, which mocks every response.
 *
 * Usage:
 *   npx turbo run build --filter=@lifting-logbook/core   # the catalog is read from core's dist
 *   node scripts/check-lift-demo-links.mjs [--sync-issue] [extra-url ...]
 *
 * Extra URLs (arguments, or EXTRA_DEMO_URLS separated by spaces or commas) are checked alongside
 * the catalog, so a manual run can include a deliberately dead link. --sync-issue opens, updates
 * or closes the tracking issue with `gh` (needs GH_TOKEN with issues: write); without it the
 * script only prints what it found.
 */

import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

export const OEMBED_ENDPOINT = 'https://www.youtube.com/oembed';
export const REQUEST_TIMEOUT_MS = 15000;
export const TRACKING_LABEL = 'lift-demo-link-check';
export const TRACKING_TITLE = 'Lift how-to video links need attention';
export const CATALOG_PATH = 'packages/core/src/catalog/lifts.ts';

export const VERDICT_GONE = 'gone';
export const VERDICT_CHECK_BY_HAND = 'private or embedding turned off: check by hand';

/** The oEmbed URL that asks about one video. */
export function oembedUrl(videoUrl) {
  return `${OEMBED_ENDPOINT}?url=${encodeURIComponent(videoUrl)}&format=json`;
}

/** The verdict for one oEmbed HTTP status, or null when the video is fine. */
export function classifyStatus(status) {
  if (status === 200) return null;
  if (status === 404) return VERDICT_GONE;
  if (status === 401 || status === 403) return VERDICT_CHECK_BY_HAND;
  return `could not check (HTTP ${status})`;
}

/** Every catalog lift that has a demo, as `{ lift, source, url }`. */
export function catalogLinks(catalog) {
  return catalog
    .filter((lift) => lift.demo)
    .map((lift) => ({ lift: lift.name, source: lift.demo.source, url: lift.demo.url }));
}

/** Extra URLs from the arguments and EXTRA_DEMO_URLS, labelled as manual test links. */
export function extraLinks(args, envValue) {
  const urls = [...args, ...(envValue ?? '').split(/[\s,]+/)].map((u) => u.trim()).filter(Boolean);
  return [...new Set(urls)].map((url) => ({ lift: '(extra link from a manual run)', source: 'manual run', url }));
}

/**
 * Checks each link in turn (one request at a time, to stay polite to YouTube) and returns the
 * links that need attention, each with its verdict. `fetchImpl` is injectable for the unit test.
 */
export async function checkLinks(links, { fetchImpl = fetch, timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  const problems = [];
  for (const link of links) {
    let verdict;
    try {
      const response = await fetchImpl(oembedUrl(link.url), { signal: AbortSignal.timeout(timeoutMs) });
      verdict = classifyStatus(response.status);
    } catch (err) {
      verdict = `could not check (${err?.name === 'TimeoutError' ? `no answer in ${timeoutMs / 1000} s` : err?.message ?? String(err)})`;
    }
    if (verdict !== null) problems.push({ ...link, verdict });
  }
  return problems;
}

/** The tracking issue's body: one row per problem link, and what to do about it. */
export function renderIssueBody(problems, { runUrl, repoUrl } = {}) {
  const catalogLink = repoUrl ? `[\`${CATALOG_PATH}\`](${repoUrl}/blob/main/${CATALOG_PATH})` : `\`${CATALOG_PATH}\``;
  const escape = (text) => String(text).replace(/\|/g, '\\|');
  const lines = [
    'The weekly check of the lift catalog\'s how-to videos (`.github/workflows/lift-demo-links.yml`, #2294) found links that need a person.',
    '',
    '| # | Lift | Source | Link | Verdict |',
    '|---|---|---|---|---|',
    ...problems.map((p, i) => `| ${i + 1} | ${escape(p.lift)} | ${escape(p.source)} | ${escape(p.url)} | ${escape(p.verdict)} |`),
    '',
    `For each link, replace or remove the lift's \`demo\` entry in ${catalogLink} in a catalog PR. Without a \`demo\`, the app links a YouTube search for the lift's form instead. A replacement must meet the curation bar in that file's \`CatalogLift.demo\` comment, including embedding allowed.`,
    '',
    '- **gone**: YouTube says the video doesn\'t exist any more.',
    '- **private or embedding turned off: check by hand**: open the link. If it plays, its owner turned embedding off, which fails the curation bar; if it doesn\'t, it is private.',
    '- **could not check**: YouTube didn\'t give a usable answer. If the next run says the same, open the link by hand.',
    '',
    'Each run rewrites this list, and a run that finds nothing closes this issue.',
  ];
  if (runUrl) lines.push('', `Last run: ${runUrl}`);
  return lines.join('\n') + '\n';
}

/** True when a person has to act on the link: it is gone, or private or not embeddable. */
export function isActionable(problem) {
  return problem.verdict === VERDICT_GONE || problem.verdict === VERDICT_CHECK_BY_HAND;
}

/**
 * What to do with the tracking issue: `create`, `update`, `close` or `none`. With more than one
 * open, the oldest is the one kept.
 *   - Any gone or check-by-hand link: update the open issue, or create one.
 *   - Only "could not check" links (a timeout, a 429, a 5xx): update an open issue, else `none`.
 *     A transient error never opens the issue and never closes it, so the issue doesn't flap.
 *   - No problems: close the open issue, else `none`.
 */
export function decideIssueAction(openIssues, problems) {
  const existing = [...openIssues].sort((a, b) => a.number - b.number)[0];
  if (problems.some(isActionable)) return existing ? { action: 'update', number: existing.number } : { action: 'create' };
  if (problems.length > 0) return existing ? { action: 'update', number: existing.number } : { action: 'none' };
  return existing ? { action: 'close', number: existing.number } : { action: 'none' };
}

/** Runs `gh` with the given arguments and optional stdin, returning stdout. */
export function runGh(args, input) {
  return execFileSync('gh', args, { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'inherit'] });
}

/** Opens, updates or closes the one tracking issue. `gh` is injectable for the unit test. */
export function syncTrackingIssue(problems, { gh = runGh, runUrl, repoUrl } = {}) {
  gh(['label', 'create', TRACKING_LABEL, '--description', 'A curated lift how-to video link needs a person (#2294)', '--color', 'FBCA04', '--force']);
  const open = JSON.parse(gh(['issue', 'list', '--label', TRACKING_LABEL, '--state', 'open', '--json', 'number', '--limit', '100']) || '[]');
  const decision = decideIssueAction(open, problems);
  const body = () => renderIssueBody(problems, { runUrl, repoUrl });

  if (decision.action === 'create') {
    gh(['issue', 'create', '--title', TRACKING_TITLE, '--label', TRACKING_LABEL, '--body-file', '-'], body());
  } else if (decision.action === 'update') {
    gh(['issue', 'edit', String(decision.number), '--body-file', '-'], body());
  } else if (decision.action === 'close') {
    const comment = `The weekly check found every catalog how-to video link public${runUrl ? ` (${runUrl})` : ''}, so this is closed. A later dead link opens a new issue.`;
    gh(['issue', 'close', String(decision.number), '--comment', comment]);
  }
  return decision;
}

function loadCatalog(root) {
  const require = createRequire(import.meta.url);
  const distEntry = resolve(root, 'packages/core/dist/index.js');
  try {
    return require(distEntry).LIFT_CATALOG;
  } catch (err) {
    throw new Error(`Could not load ${distEntry} (${err.message}). Build core first: npx turbo run build --filter=@lifting-logbook/core`);
  }
}

async function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const args = process.argv.slice(2);
  const sync = args.includes('--sync-issue');
  const extraArgs = args.filter((a) => a !== '--sync-issue');

  const catalog = loadCatalog(root);
  if (!Array.isArray(catalog)) throw new Error('LIFT_CATALOG from core\'s dist is not an array.');
  const links = [...catalogLinks(catalog), ...extraLinks(extraArgs, process.env.EXTRA_DEMO_URLS)];
  // An empty list would "pass" while checking nothing, and close the tracking issue.
  if (links.length === 0) throw new Error('No catalog lift has a demo URL and no extra URL was given, so there is nothing to check.');

  console.log(`Checking ${links.length} how-to video link(s) against ${OEMBED_ENDPOINT} ...`);
  const problems = await checkLinks(links);
  if (problems.length === 0) {
    console.log('All links are public.');
  } else {
    for (const p of problems) console.log(`- ${p.lift} (${p.source}): ${p.url} → ${p.verdict}`);
  }

  if (sync) {
    const repo = process.env.GITHUB_REPOSITORY;
    const server = process.env.GITHUB_SERVER_URL ?? 'https://github.com';
    const runUrl = repo && process.env.GITHUB_RUN_ID ? `${server}/${repo}/actions/runs/${process.env.GITHUB_RUN_ID}` : undefined;
    const decision = syncTrackingIssue(problems, { runUrl, repoUrl: repo ? `${server}/${repo}` : undefined });
    console.log(`Tracking issue: ${decision.action}${decision.number ? ` #${decision.number}` : ''}`);
  }
}

// Only run when executed directly, so the test can import the helpers above.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`ERROR: ${err.message}`);
    process.exit(1);
  });
}
