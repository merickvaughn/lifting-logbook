import { test, expect, type Page } from './fixtures';

// Mock API base. Host pinned to 127.0.0.1 (not localhost): IPv4-only dev servers + Windows
// localhost -> ::1 (#741). The PORT is injected per-run by playwright.config.ts so concurrent
// worktree runs don't collide (#746); the literal is a fallback for a bare `playwright test`.
const MOCK_API = process.env.PLAYWRIGHT_MOCK_API_URL ?? 'http://127.0.0.1:3004';

// Timed groups (#2066, docs/proposals/2026-12-10-timed-groups.md). Under withRowGroup the
// program's rows plan squat and deadlift as Superset A on workout 1, and rowGroupTiming times it.

/** Logs set `setNum` of `lift` on Superset A's card at 250 lbs, and returns what was sent. */
async function logSet(page: Page, lift: string, name: string, setNum: number) {
  const card = page.getByRole('region', { name: 'Superset A' });
  const row = card.getByRole('listitem').filter({ hasText: `${name}, set ${setNum}` });
  const posted = page.waitForRequest(
    (req) => req.method() === 'POST' && req.url().endsWith('/lift-records') && req.postDataJSON()?.lift === lift,
  );
  await row.getByLabel(`${name} set ${setNum} weight in lbs`).fill('250');
  await row.getByRole('button', { name: 'Log' }).click();
  const body = (await posted).postDataJSON();
  await expect(row.getByText('✓')).toBeVisible();
  return body;
}

test('runs a capped group: the zone counts down from the first set, then marks the group done', async ({
  page,
  request,
}) => {
  await request.get(`${MOCK_API}/__reset?withGroups=true&withRowGroup=true&rowGroupTiming=cap:120`);
  await page.clock.install({ time: new Date('2026-12-11T10:00:00') });
  await page.goto('/macrocycle/1/workout/1');
  const card = page.getByRole('region', { name: 'Superset A' });
  await expect(card.getByText('A 2-minute time cap: the clock starts with your first set', { exact: false })).toBeVisible();

  const first = await logSet(page, 'Squat', 'Squat', 1);
  expect(first).toMatchObject({ lift: 'Squat', setNum: 1, setGroup: 'A' });
  expect(first.overTime).toBeUndefined();
  const clock = card.getByRole('timer', { name: 'Superset A time left' });
  await expect(clock).toHaveText('2:00 left');
  await expect(card.getByText('Next: Deadlift set 1')).toBeVisible();

  await page.clock.runFor(30_000);
  await expect(clock).toHaveText('1:30 left');

  await page.clock.runFor(95_000);
  await expect(card.getByText('Time’s up: Superset A is done. A set logged now is kept and marked over time.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Go to Superset A' })).toHaveClass(/dotDone/);

  const late = await logSet(page, 'deadlift', 'Deadlift', 1);
  expect(late).toMatchObject({ lift: 'deadlift', setNum: 1, setGroup: 'A', overTime: true });
  await expect(card.getByRole('listitem').filter({ hasText: 'Deadlift, set 1' })).toContainText('(over time)');
});

test('runs an interval group: each round rests for what is left of its interval', async ({ page, request }) => {
  // Every 10 minutes: far longer than any rest the preset plans, so a round's rest shows it.
  await request.get(`${MOCK_API}/__reset?withRowGroup=true&rowGroupTiming=every:600:3`);
  // The timer sheet over the logger, on its Timer tab (#3067).
  await page.goto('/macrocycle/1/workout/1?timer=settings');
  await page.getByRole('dialog', { name: 'Workout timer' }).getByRole('tab', { name: 'Timer' }).click();
  await expect(page.getByText('Ready')).toBeVisible();

  const kinds = page.getByTestId('queue-kind');
  await expect(kinds.first()).toBeVisible();
  const labels = await kinds.allTextContents();
  const durs = await page.getByTestId('queue-dur').allTextContents();
  expect(durs).toHaveLength(labels.length);
  const queue = labels.map((label, i) => ({ label: label.trim(), dur: (durs[i] ?? '').trim() }));
  const toSeconds = (dur: string) => {
    const [m = '0', s = '0'] = dur.split(':');
    return Number(m) * 60 + Number(s);
  };
  // Each round's rest, named for the round it hands over to, is the interval less the round's own
  // phases since the rest before it.
  const isRoundRest = (label: string) => label.startsWith('Every 600 seconds: next round starts');
  const isRest = (label: string) => label === 'Rest' || isRoundRest(label);
  const roundRests = queue.flatMap((row, i) => {
    if (!isRoundRest(row.label)) return [];
    const start = queue.slice(0, i).findLastIndex((r) => isRest(r.label)) + 1;
    // A lift's activation isn't part of its round, so the round's rest doesn't count it.
    const worked = queue
      .slice(start, i)
      .reduce((sum, r) => sum + (r.label === 'Activation' ? 0 : toSeconds(r.dur)), 0);
    return [toSeconds(row.dur) + worked];
  });
  // Three rounds hand over twice.
  expect(roundRests).toHaveLength(2);
  for (const total of roundRests) expect(total).toBe(600);
});

// #2150: a work/rest timing, Tabata-style, on squat alone.
test('runs a lone lift timed work/rest: its rounds in the logger, and its work and rest in the timer', async ({
  page,
  request,
}) => {
  await request.get(`${MOCK_API}/__reset?withRowGroup=true&rowGroupLone=true&rowGroupTiming=workrest:20:10:8`);
  await page.goto('/macrocycle/1/workout/1');
  await expect(page.getByText('Work/rest · 20 s on, 10 s off, 8 rounds · the rest timer times each round')).toBeVisible();
  // The note times the rounds on this page (#2709), as a timed complex's card does.
  await expect(page.getByRole('button', { name: '▶ Time the rounds' })).toBeVisible();
  // One set row per round, each with its own reps, all at one weight and none taken to failure.
  const rounds = page.getByRole('region', { name: 'Working sets' }).getByRole('listitem');
  await expect(rounds).toHaveCount(8);
  await expect(rounds.getByRole('spinbutton', { name: 'Reps' })).toHaveCount(8);
  const weights = await rounds.getByRole('spinbutton', { name: 'Weight in lbs' }).evaluateAll((els) =>
    els.map((el) => (el as HTMLInputElement).value),
  );
  expect(new Set(weights).size).toBe(1);
  await expect(rounds.getByText('AMRAP')).toHaveCount(0);

  await page.goto('/macrocycle/1/workout/1?timer=settings');
  await page.getByRole('dialog', { name: 'Workout timer' }).getByRole('tab', { name: 'Timer' }).click();
  await expect(page.getByText('Ready')).toBeVisible();
  const kinds = page.getByTestId('queue-kind');
  await expect(kinds.first()).toBeVisible();
  const labels = (await kinds.allTextContents()).map((l) => l.trim());
  const durs = (await page.getByTestId('queue-dur').allTextContents()).map((d) => d.trim());
  const rows = labels.map((label, i) => `${label} ${durs[i]}`);
  // Eight 20-second rounds of work, each followed by a 10-second rest (the last leads into the next
  // lift), with no "Get set" before a round.
  const tabata = rows.filter((row) => row === 'Working set 0:20' || row === 'Rest 0:10');
  expect(tabata).toEqual(
    Array.from({ length: 16 }, (_, i) => (i % 2 === 0 ? 'Working set 0:20' : 'Rest 0:10')),
  );
});
