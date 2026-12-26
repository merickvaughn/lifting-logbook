/** @jest-environment node */
import { connect, type Socket } from 'node:net';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
// Imported here, not inside a test: loading either module transpiles it under ts-jest, which
// holds this worker's event loop for seconds under load. Inside a test, the mock closed the
// idle keep-alive connection meanwhile (Node's 5 s keepAliveTimeout), and the next fetch went
// out on the closed socket and failed with ECONNRESET (#2169). The mock no longer closes idle
// sockets (#2374), so the ECONNRESET can't recur, but a test still shouldn't pay for the load.
import {
  COMPLEX_CATALOG,
  DEFAULT_PHYSIQUE_SETTINGS,
  PHYSIQUE_TABLE_AREAS,
  PICKER_LIFT_NAMES,
  builtInLiftFor,
  physiqueFocusAreas,
  standingSwapResolver,
} from '@lifting-logbook/core';
import type { EquipmentItem } from '@lifting-logbook/types';
import { liftRecordResponseSchema } from '@lifting-logbook/types/response-schemas';

// The Playwright mock API (e2e/mock-api.mjs) must mirror the real Fastify API's rejection of an
// empty or malformed JSON body with a 400 (FST_ERR_CTP_EMPTY_JSON_BODY / parse error — #667).
// Before #699 it swallowed both into `{}` and returned 200/201, so a client bug that sent a
// broken body passed the mock-backed tests while failing against the real API. This exercises
// the mock over real HTTP. It starts a listener when loaded and is an ES module Jest can't
// import, so it runs in a worker thread. A thread, not a child process: under load a new
// Node process took 2 to 8 s to start here, a thread under 2 s (#2249). See #687 / #699.

// MOCK_API_PORT=0 lets the OS pick a free port, so this test never collides with a running
// Playwright/dev mock on 3004 or with this test running in another worktree (#1671). The port
// is the one the mock reports binding, so every request below reaches that mock and no other
// server.
// 127.0.0.1 (not localhost): IPv4-only mock bind + Windows localhost -> ::1 (#741, CLAUDE.md).
let BASE = '';
// API paths carry the version prefix, as the real API's do (#1658); /__reset stays on BASE.
let API = '';
let mock: Worker | undefined;

// Resolves with the port in the mock's "Listening on" line, which it prints once bound. A
// failure says how long the mock ran, whether it was still running, and what it wrote to
// stdout and stderr, so a slow start can be told apart from a mock that crashed (#2249).
function listeningPort(worker: Worker, timeoutMs = 15000): Promise<number> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    let out = '';
    let err = '';
    let exit = 'still running';
    let found = false;
    const state = () =>
      `after ${Date.now() - started} ms; ${exit}; ` +
      `stdout: ${JSON.stringify(out.slice(-2000))}; stderr: ${JSON.stringify(err.slice(-2000))}`;
    const timer = setTimeout(
      () => reject(new Error(`mock-api reported no listening port within ${timeoutMs} ms (${state()})`)),
      timeoutMs,
    );
    // Keeps reading after the match too, so the mock never blocks on a full stream.
    worker.stdout.on('data', (chunk: Buffer) => {
      if (found) return;
      out += chunk.toString();
      const match = /Listening on http:\/\/127\.0\.0\.1:(\d+)/.exec(out);
      if (match) {
        found = true;
        clearTimeout(timer);
        resolve(Number(match[1]));
      }
    });
    worker.stderr.on('data', (chunk: Buffer) => {
      if (!found) err += chunk.toString();
    });
    // An uncaught error in the mock, such as a failed listen.
    worker.on('error', (e) => {
      err += `${e.stack ?? e}\n`;
    });
    worker.on('exit', (code) => {
      exit = `exited (code ${code})`;
      clearTimeout(timer);
      reject(new Error(`mock-api exited (code ${code}) before reporting a listening port (${state()})`));
    });
  });
}

function jsonRequest(path: string, method: string, body?: string): Promise<Response> {
  return fetch(`${API}${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    ...(body !== undefined ? { body } : {}),
  });
}

beforeAll(async () => {
  mock = new Worker(join(__dirname, 'mock-api.mjs'), {
    stdout: true,
    stderr: true,
    env: { ...process.env, MOCK_API_PORT: '0' },
  });
  const port = await listeningPort(mock);
  BASE = `http://127.0.0.1:${port}`;
  API = `${BASE}/v1`;
  const res = await fetch(`${BASE}/__reset`);
  if (!res.ok) throw new Error(`mock-api on :${port} answered /__reset with ${res.status}`);
}, 25000);

afterAll(async () => {
  await mock?.terminate();
});

// Sends `GET /__reset` on `socket` and resolves with the status line of the answer.
function resetOn(socket: Socket): Promise<string> {
  return new Promise((resolve, reject) => {
    socket.once('data', (chunk: Buffer) => resolve(chunk.toString().split('\r\n')[0]));
    socket.once('error', reject);
    socket.write('GET /__reset HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: keep-alive\r\n\r\n');
  });
}

describe('mock-api idle keep-alive sockets (#2374)', () => {
  // The mock closing a pooled socket on a timer races a client that has just sent a request on it:
  // a stalled mock read the request after its timer had closed the socket, and the client got
  // `read ECONNRESET` at random under load. So the mock never closes an idle socket itself.
  it('keeps an idle socket open past Node’s 5 s default, and answers on it', async () => {
    const socket = connect(Number(new URL(BASE).port), '127.0.0.1');
    let closed = false;
    socket.on('close', () => {
      closed = true;
    });
    try {
      expect(await resetOn(socket)).toBe('HTTP/1.1 200 OK');
      // Past Node's default keepAliveTimeout (5 s) and the 1 s server buffer Node 24 adds to it.
      await new Promise((resolve) => setTimeout(resolve, 7_000));
      expect(closed).toBe(false);
      expect(await resetOn(socket)).toBe('HTTP/1.1 200 OK');
    } finally {
      socket.destroy();
    }
  }, 15_000);
});

describe('mock-api version prefix (#1658)', () => {
  it('serves API routes under /v1', async () => {
    expect((await fetch(`${API}/programs/5-3-1/training-maxes`)).status).toBe(200);
  });

  it('answers an unversioned API path with 404, so a caller missing the prefix fails', async () => {
    const res = await fetch(`${BASE}/programs/5-3-1/training-maxes`);
    expect(res.status).toBe(404);
    expect((await res.json()).message).toMatch(/\/v1/);
  });
});

describe('mock-api 5-3-1 squat name (#2339)', () => {
  // The shipped 5-3-1 preset stores `Squat`, a catalog spelling; `squat` matched no catalog lift.
  it('names the squat `Squat`, which resolves to the catalog Back Squat', async () => {
    const specs: { lift: string }[] = await (await fetch(`${API}/programs/5-3-1/spec`)).json();
    const lifts = specs.map((s) => s.lift);
    expect(lifts).toContain('Squat');
    expect(lifts).not.toContain('squat');
    expect(builtInLiftFor('Squat')?.id).toBe('back-squat');
  });
});

describe('mock-api JSON body fidelity (#699)', () => {
  it('rejects a malformed JSON body with 400 (like real Fastify), not a swallowed 200', async () => {
    const res = await jsonRequest('/programs/rpt/lift-records', 'POST', '{not json');
    expect(res.status).toBe(400);
  });

  it('rejects an empty JSON body with 400', async () => {
    const res = await jsonRequest('/programs/rpt/lift-records', 'POST');
    expect(res.status).toBe(400);
  });

  it('still accepts a valid JSON body (201)', async () => {
    const res = await jsonRequest(
      '/programs/rpt/lift-records',
      'POST',
      JSON.stringify({ lift: 'Squat', weight: 100 }),
    );
    expect(res.status).toBe(201);
  });

  it('rejects a malformed body on PATCH training-maxes with 400', async () => {
    const res = await jsonRequest('/programs/rpt/training-maxes', 'PATCH', 'nope');
    expect(res.status).toBe(400);
  });

  it('leaves body-less endpoints unaffected (switch → 200)', async () => {
    const res = await jsonRequest('/programs/rpt/switch', 'POST');
    expect(res.status).toBe(200);
  });

  // The focus setup page's Playwright spec runs against these routes (#1057), so they must
  // keep the real API's contract: `?today=` required, status derived from the dates, the
  // reorder listing every block not ended, and Cancel declining the roll it covered.
  describe('focus routes (#1057)', () => {
    const TODAY = '2026-10-26';
    const NEW_BLOCK = {
      area: 'Triceps',
      period: 'monthly',
      align: 'calendar',
      start: '2026-10-01',
      selection: 'rules',
      overlap: 'reduce',
      progression: 'double',
      timer: { prep: 10, set: 45, rest: 60 },
      onEnd: 'prompt',
      nextArea: null,
      pool: [],
    };

    beforeEach(async () => {
      await fetch(`${BASE}/__reset`);
    });

    async function create(body: object): Promise<{ id: string; status: string; priority: number }> {
      const res = await jsonRequest(`/focus/blocks?today=${TODAY}`, 'POST', JSON.stringify(body));
      expect(res.status).toBe(201);
      return res.json();
    }

    it('requires today on block reads', async () => {
      expect((await fetch(`${API}/focus/blocks`)).status).toBe(400);
    });

    it('creates, lists with derived status, and patches focus blocks', async () => {
      const created = await create(NEW_BLOCK);
      expect(created).toMatchObject({ status: 'active', priority: 1, rangeEnd: '2026-10-31' });

      const patched = await jsonRequest(
        `/focus/blocks/${created.id}?today=${TODAY}`,
        'PATCH',
        JSON.stringify({ period: 'quarterly' }),
      );
      expect(await patched.json()).toMatchObject({ period: 'quarterly', rangeEnd: '2026-12-31' });

      const list = await (await fetch(`${API}/focus/blocks?today=2027-01-05`)).json();
      expect(list).toEqual([expect.objectContaining({ id: created.id, status: 'ended' })]);
    });

    it('reorders only with every block not ended, exactly once', async () => {
      const a = await create(NEW_BLOCK);
      const b = await create({ ...NEW_BLOCK, area: 'Core' });
      const bad = await jsonRequest(`/focus/blocks/order?today=${TODAY}`, 'PUT', JSON.stringify({ ids: [b.id] }));
      expect(bad.status).toBe(400);

      const ok = await jsonRequest(`/focus/blocks/order?today=${TODAY}`, 'PUT', JSON.stringify({ ids: [b.id, a.id] }));
      const blocks: { id: string; priority: number }[] = await ok.json();
      expect(Object.fromEntries(blocks.map((x) => [x.id, x.priority]))).toEqual({ [b.id]: 1, [a.id]: 2 });
    });

    it('declines the auto-roll a cancelled block covered', async () => {
      const shoulders = await create({ ...NEW_BLOCK, area: 'Shoulders', onEnd: 'autoroll', nextArea: 'Back' });
      const next = await create({ ...NEW_BLOCK, series: shoulders.id, area: 'Back', start: '2026-11-01' });
      expect(next.status).toBe('queued');

      expect((await fetch(`${API}/focus/blocks/${next.id}`, { method: 'DELETE' })).status).toBe(204);
      const list = await (await fetch(`${API}/focus/blocks?today=${TODAY}`)).json();
      expect(list).toEqual([expect.objectContaining({ id: shoulders.id, onEnd: 'prompt' })]);
    });

    it('creates an auto-roll successor on read, once, as the API does', async () => {
      const shoulders = await create({ ...NEW_BLOCK, area: 'Shoulders', onEnd: 'autoroll', nextArea: 'Back' });
      const read = async () => (await fetch(`${API}/focus/blocks?today=${TODAY}`)).json();
      const first = await read();
      expect(first).toEqual([
        expect.objectContaining({ id: shoulders.id }),
        expect.objectContaining({ series: shoulders.id, area: 'Back', start: '2026-11-01', status: 'queued', onEnd: 'prompt' }),
      ]);
      expect(await read()).toHaveLength(2);
    });

    it("copies the block's pool into a successor in the same area, as the API does (#2580)", async () => {
      const shoulders = await create({ ...NEW_BLOCK, area: 'Shoulders', onEnd: 'autoroll', nextArea: 'Shoulders' });
      const list: { id: string; pool: unknown }[] = await (await fetch(`${API}/focus/blocks?today=${TODAY}`)).json();
      expect(list.find((b) => b.id !== shoulders.id)?.pool).toEqual(shoulders.pool);
    });

    it('stores the timer settings it is sent, whole (#2375)', async () => {
      const path = '/users/me/settings/timer';
      expect(await (await fetch(`${API}${path}`)).json()).toEqual({ settings: null });
      const settings = { preset: 'Light day' };
      const put = await jsonRequest(path, 'PUT', JSON.stringify({ settings }));
      expect(await put.json()).toEqual({ settings });
      expect(await (await fetch(`${API}${path}`)).json()).toEqual({ settings });
      expect((await jsonRequest(path, 'PUT', JSON.stringify({}))).status).toBe(400);
    });

    it('stores the daily focus guide', async () => {
      const put = await jsonRequest('/focus/settings', 'PUT', JSON.stringify({ sets: 12, minutes: 25 }));
      expect(put.status).toBe(200);
      expect(await (await fetch(`${API}/focus/settings`)).json()).toEqual({ sets: 12, minutes: 25 });
    });

    it("plans a workout's focus work from the active blocks against the guide", async () => {
      await create({
        ...NEW_BLOCK,
        pool: [
          { lift: 'Rope Pushdown', include: 'auto', ruleLift: '', swapTo: '', sets: 3, repsLow: 10, repsHigh: 12, weight: 25, trainingMax: 40, percent: 65, rpe: 8 },
          { lift: 'Skull Crusher', include: 'off', ruleLift: '', swapTo: '', sets: 3, repsLow: 10, repsHigh: 12, weight: 25, trainingMax: 40, percent: 65, rpe: 8 },
        ],
      });
      const plan = await (await fetch(`${API}/programs/rpt/workouts/2/focus?today=${TODAY}`)).json();
      expect(plan.groups[0].items.map((i: { lift: string }) => i.lift)).toEqual(['Rope Pushdown']);
      // 3 × (10 + 45) + 2 × 60 between sets + 60 after: 345 s.
      expect(plan).toMatchObject({ workoutNum: 2, sets: 3, seconds: 345, over: false });
    });

    it("plans a wave lift's week for the workout's own date, as the API does (#2581)", async () => {
      await create({
        ...NEW_BLOCK,
        period: 'quarterly',
        pool: [{ lift: 'Rope Pushdown', include: 'auto', ruleLift: '', swapTo: '', sets: 3, repsLow: 5, repsHigh: 5, weight: 25, trainingMax: 100, percent: 65, rpe: 8, style: 'wave_531' }],
      });
      // The wave starts on TODAY, so 2026-11-09 is week 3 and the day before it week 2.
      const week = async (query: string) =>
        (await (await fetch(`${API}/programs/5-3-1/workouts/1/focus?${query}`)).json()).groups[0].items[0].prescription.waveWeek;
      expect(await week('today=2026-11-09')).toBe(3);
      expect(await week('today=2026-11-09&date=2026-11-08')).toBe(2);
      expect((await fetch(`${API}/programs/5-3-1/workouts/1/focus?today=2026-11-09&date=nope`)).status).toBe(400);
    });

    // Core's recordLastSessions and prescribe, which focus.spec.ts's progression test relies on (#2236).
    it('plans a double-progression lift from its last session before today', async () => {
      await create({
        ...NEW_BLOCK,
        pool: [{ lift: 'Rope Pushdown', include: 'auto', ruleLift: '', swapTo: '', sets: 2, repsLow: 10, repsHigh: 12, weight: 25, trainingMax: 40, percent: 65, rpe: 8 }],
      });
      const log = async (date: string, weight: number, reps: number[]) => {
        for (const [i, setReps] of reps.entries()) {
          const set = { lift: 'Rope Pushdown', date, workoutNum: 1, setNum: i + 1, weight, reps: setReps };
          expect((await jsonRequest('/programs/5-3-1/lift-records', 'POST', JSON.stringify(set))).status).toBe(201);
        }
      };
      const planned = async (workoutNum = 2) => {
        const plan = await (await fetch(`${API}/programs/5-3-1/workouts/${workoutNum}/focus?today=${TODAY}`)).json();
        return plan.groups[0].items[0].prescription;
      };

      // Before the block's range, and on the day itself: neither counts.
      await log('2026-09-30', 25, [12, 12]);
      await log(TODAY, 25, [12, 12]);
      expect(await planned()).toMatchObject({ weight: 25, lastReps: null, progressed: false });

      await log('2026-10-20', 25, [12, 12]);
      expect(await planned()).toMatchObject({ weight: 30, lastReps: [12, 12], progressed: true });
      // The workout they were logged in keeps its own plan (#2439).
      expect(await planned(1)).toMatchObject({ weight: 25, lastReps: null, progressed: false });

      // A later session short of the top holds its weight.
      await log('2026-10-22', 30, [12, 11]);
      expect(await planned()).toMatchObject({ weight: 30, lastReps: [12, 11], progressed: false });
    });

    it.each([
      ['reduce', { weight: 25, lastReps: null, progressed: false }],
      ['none', { weight: 30, lastReps: [12, 12], progressed: true }],
    ])('plans past a deload-week session under %s (#2363)', async (deload, expected) => {
      await fetch(`${BASE}/__reset?deloadWorkout=1`);
      await create({
        ...NEW_BLOCK,
        deload,
        pool: [{ lift: 'Rope Pushdown', include: 'auto', ruleLift: '', swapTo: '', sets: 3, repsLow: 10, repsHigh: 12, weight: 25, trainingMax: 40, percent: 65, rpe: 8 }],
      });
      for (const setNum of [1, 2]) {
        const set = { lift: 'Rope Pushdown', date: '2026-10-20', workoutNum: 1, setNum, weight: 25, reps: 12 };
        expect((await jsonRequest('/programs/5-3-1/lift-records', 'POST', JSON.stringify(set))).status).toBe(201);
      }
      const plan = await (await fetch(`${API}/programs/5-3-1/workouts/2/focus?today=${TODAY}`)).json();
      expect(plan.groups[0].items[0].prescription).toMatchObject(expected);
    });

    it('rejects a malformed focus body with 400', async () => {
      const res = await jsonRequest(`/focus/blocks?today=${TODAY}`, 'POST', '{nope');
      expect(res.status).toBe(400);
    });
  });

  describe('focus work routes (#1058)', () => {
    const FOCUS = '/programs/5-3-1/workouts/1/focus';
    const STATE = '/programs/5-3-1/workouts/1/focus-state';
    const DAY_STATE = { modes: {}, picks: {}, trims: {}, placement: 'after', order: null, dismissed: false };

    afterEach(async () => {
      await fetch(`${BASE}/__reset`);
    });

    it('requires today, as the real API does', async () => {
      expect((await fetch(`${API}${FOCUS}`)).status).toBe(400);
      expect((await fetch(`${API}${FOCUS}?today=2026-10-26`)).status).toBe(200);
    });

    it('plans no focus work by default, so other specs see a plain workout', async () => {
      const plan = await (await fetch(`${API}${FOCUS}?today=2026-10-26`)).json();
      expect(plan.groups).toEqual([]);
      expect(plan.dayState).toEqual(DAY_STATE);
    });

    it('plans an over-guide focus block once opted in, and applies saved trims', async () => {
      await fetch(`${BASE}/__reset?withFocus=true`);
      const before = await (await fetch(`${API}${FOCUS}?today=2026-10-26`)).json();
      expect(before.groups[0].items.map((i: { lift: string }) => i.lift)).toEqual(['Lateral Raise', 'Face Pull', 'Arnold Press']);
      expect(before).toMatchObject({ sets: 9, over: true, suggestion: { lift: 'Arnold Press', sets: 6 } });

      const trimmed = { ...DAY_STATE, trims: { 'fb-shoulders': ['Arnold Press'] } };
      expect((await jsonRequest(STATE, 'PUT', JSON.stringify(trimmed))).status).toBe(200);

      const after = await (await fetch(`${API}${FOCUS}?today=2026-10-26`)).json();
      expect(after).toMatchObject({ sets: 6, over: false, suggestion: null, dayState: trimmed });
      expect(after.groups[0].trimmed).toEqual(['Arnold Press']);
      expect(await (await fetch(`${API}${STATE}`)).json()).toEqual(trimmed);
    });

    it('fails the plan when asked to', async () => {
      await fetch(`${BASE}/__reset?withFocusError=true`);
      expect((await fetch(`${API}${FOCUS}?today=2026-10-26`)).status).toBe(500);
    });

    it('rejects a malformed or invalid day state with 400', async () => {
      expect((await jsonRequest(STATE, 'PUT', '{nope')).status).toBe(400);
      expect((await jsonRequest(STATE, 'PUT', JSON.stringify({ ...DAY_STATE, placement: 'sideways' }))).status).toBe(400);
      // The real DTO's limits: modes from FOCUS_SELECTIONS, ids of at most 100 characters.
      expect((await jsonRequest(STATE, 'PUT', JSON.stringify({ ...DAY_STATE, modes: { b: 'random' } }))).status).toBe(400);
      expect((await jsonRequest(STATE, 'PUT', JSON.stringify({ ...DAY_STATE, order: ['x'.repeat(101)] }))).status).toBe(400);
    });
  });
});

// The calendar's Playwright spec (#1059) reads these routes; they mirror the real API's
// derived status and range (core's blockRange/blockStatus) and its Cancel semantics (ADR-039).
describe('mock-api focus blocks (#1059)', () => {
  interface Block {
    id: string;
    area: string;
    status: string;
    rangeStart: string;
    rangeEnd: string;
    onEnd: string;
  }
  async function blocks(today: string): Promise<Block[]> {
    const res = await fetch(`${API}/focus/blocks?today=${today}`);
    const data: Block[] = await res.json();
    return data;
  }

  beforeEach(async () => {
    await fetch(`${BASE}/__reset?withFocusBlocks=2025-01-23`);
  });

  afterAll(async () => {
    await fetch(`${BASE}/__reset`);
  });

  it('has no focus blocks unless seeded', async () => {
    await fetch(`${BASE}/__reset`);
    expect(await blocks('2025-01-23')).toEqual([]);
  });

  it('derives each focus block’s range and status from today', async () => {
    const byId = Object.fromEntries((await blocks('2025-01-23')).map((b) => [b.id, b]));
    expect(byId['fb-shoulders']).toMatchObject({ status: 'active', rangeStart: '2025-01-01', rangeEnd: '2025-03-31' });
    expect(byId['fb-back']).toMatchObject({ status: 'queued', rangeStart: '2025-04-01', rangeEnd: '2025-06-30' });
    expect(byId['fb-biceps']).toMatchObject({ status: 'active', rangeEnd: '2025-01-31' });
    expect(byId['fb-biceps-prev']).toMatchObject({ status: 'ended', rangeStart: '2024-12-01' });
  });

  it('requires today', async () => {
    expect((await fetch(`${API}/focus/blocks`)).status).toBe(400);
  });

  it('creates a focus block in the given series', async () => {
    const res = await jsonRequest(
      '/focus/blocks?today=2025-01-23',
      'POST',
      JSON.stringify({ series: 'fs-2', area: 'Biceps', period: 'monthly', align: 'calendar', start: '2025-02-01' }),
    );
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ series: 'fs-2', status: 'queued', rangeEnd: '2025-02-28' });
  });

  it('rejects a malformed create body with 400', async () => {
    expect((await jsonRequest('/focus/blocks?today=2025-01-23', 'POST', '{nope')).status).toBe(400);
  });

  it('cancels a queued successor and stops its predecessor rolling', async () => {
    expect((await fetch(`${API}/focus/blocks/fb-back`, { method: 'DELETE' })).status).toBe(204);
    const after = await blocks('2025-01-23');
    expect(after.map((b) => b.id)).not.toContain('fb-back');
    expect(after.find((b) => b.id === 'fb-shoulders')?.onEnd).toBe('prompt');
  });

  it('keeps the predecessor rolling when a later focus block still covers its roll', async () => {
    // A third quarter in the series covers the roll whether or not Back is there.
    await jsonRequest(
      '/focus/blocks?today=2025-01-23',
      'POST',
      JSON.stringify({ series: 'fs-1', area: 'Core', period: 'quarterly', align: 'calendar', start: '2025-07-01' }),
    );
    await fetch(`${API}/focus/blocks/fb-back`, { method: 'DELETE' });
    expect((await blocks('2025-01-23')).find((b) => b.id === 'fb-shoulders')?.onEnd).toBe('autoroll');
  });

  it('answers 404 for deleting an unknown focus block, like the API', async () => {
    expect((await fetch(`${API}/focus/blocks/nope`, { method: 'DELETE' })).status).toBe(404);
  });

  it('puts a new focus block below only the ones that have not ended', async () => {
    // The ended December block has priority 9; the rest top out at 3.
    const res = await jsonRequest(
      '/focus/blocks?today=2025-01-23',
      'POST',
      JSON.stringify({ area: 'Core', period: 'monthly', align: 'calendar', start: '2025-03-01' }),
    );
    const created: { priority: number } = await res.json();
    expect(created.priority).toBe(4);
  });

  it('never reuses a created id after a delete', async () => {
    const create = async () => {
      const res = await jsonRequest(
        '/focus/blocks?today=2025-01-23',
        'POST',
        JSON.stringify({ area: 'Core', period: 'monthly', align: 'calendar', start: '2025-03-01' }),
      );
      const created: Block = await res.json();
      return created.id;
    };
    const first = await create();
    await fetch(`${API}/focus/blocks/${first}`, { method: 'DELETE' });
    expect(await create()).not.toBe(first);
  });

  it('returns an ended focus block’s summary, and 404 for an unknown one', async () => {
    const res = await fetch(`${API}/focus/blocks/fb-biceps-prev/summary`);
    expect(await res.json()).toMatchObject({ blockId: 'fb-biceps-prev', rangeStart: '2024-12-01', sessions: 12 });
    expect((await fetch(`${API}/focus/blocks/nope/summary`)).status).toBe(404);
  });
});

describe("mock-api lift metadata and the lifter's how-to link (#2293)", () => {
  beforeEach(async () => {
    await fetch(`${BASE}/__reset`);
  });

  const LINK = 'https://www.instagram.com/p/squat-form/';
  const patch = (body: unknown) => jsonRequest('/lifts/Squat/metadata', 'PATCH', JSON.stringify(body));

  it('stores a patch, so the lift and the list read it back, and clears the link with null', async () => {
    expect((await patch({ demoUrl: `  ${LINK} ` })).status).toBe(200);
    expect(await (await fetch(`${API}/lifts/Squat/metadata`)).json()).toMatchObject({ lift: 'Squat', demoUrl: LINK });
    expect(await (await fetch(`${API}/lifts/metadata`)).json()).toEqual([expect.objectContaining({ lift: 'Squat', demoUrl: LINK })]);

    await patch({ demoUrl: null });
    expect(await (await fetch(`${API}/lifts/Squat/metadata`)).json()).toMatchObject({ demoUrl: null });
  });

  it("refuses a link that is not https with the API's 400, and keeps the stored one", async () => {
    await patch({ demoUrl: LINK });
    const res = await patch({ demoUrl: 'javascript:alert(1)' });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string[] }).message).toEqual([
      'Your how-to video link must be a web address starting with https://',
    ]);
    expect(await (await fetch(`${API}/lifts/Squat/metadata`)).json()).toMatchObject({ demoUrl: LINK });
  });

  // The same answers as apps/api's lift-demo-url.e2e.spec.ts.
  const NOT_HTTPS = 'Your how-to video link must be a web address starting with https://';
  const UNUSABLE = 'Your how-to video link can\'t contain a space or any of these characters: " < > \\ ^ ` { | }';
  it.each([
    ['https:example.com/x', NOT_HTTPS],
    ['https://?watch=abc', NOT_HTTPS],
    ['', NOT_HTTPS],
    [42, NOT_HTTPS],
    [{ url: LINK }, NOT_HTTPS],
    ['https://example.com/a|b', UNUSABLE],
    ['https://example.com/a\\b', UNUSABLE],
  ])('refuses %p as the API does', async (demoUrl, message) => {
    const res = await patch({ demoUrl });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string[] }).message).toEqual([message]);
    expect(await (await fetch(`${API}/lifts/metadata`)).json()).toEqual([]);
  });

  it('stores nothing after a reset', async () => {
    await patch({ demoUrl: LINK });
    await fetch(`${BASE}/__reset`);
    expect(await (await fetch(`${API}/lifts/metadata`)).json()).toEqual([]);
  });
});

describe('mock-api barbell complexes (#1495)', () => {
  beforeEach(async () => {
    await fetch(`${BASE}/__reset`);
  });

  const create = async (name: string) => {
    const res = await jsonRequest(
      '/lifts/complexes',
      'POST',
      JSON.stringify({ name, components: [{ lift: 'Squat', reps: 5 }, { lift: 'Deadlift', reps: 5 }] }),
    );
    return (await res.json()) as { id: string; components: { lift: string; name: string }[] };
  };

  it('never reuses a created id after a delete', async () => {
    const first = await create('One');
    const second = await create('Two');
    await fetch(`${API}/lifts/complexes/${first.id}`, { method: 'DELETE' });
    const third = await create('Three');
    expect(third.id).not.toBe(second.id);
    expect(third.id).not.toBe(first.id);
  });

  it("lists the built-in complexes as core's COMPLEX_CATALOG defines them (#1818)", async () => {
    const listed = (await (await fetch(`${API}/lifts/complexes`)).json()) as {
      id: string;
      name: string;
      builtIn?: true;
      components: { lift: string; reps: number }[];
    }[];
    expect(
      listed
        .filter((c) => c.builtIn)
        .map((c) => ({ id: c.id, name: c.name, components: c.components.map(({ lift, reps }) => ({ lift, reps })) })),
    ).toEqual(COMPLEX_CATALOG.map(({ id, name, components }) => ({ id, name, components })));
  });

  it('answers each component with a name to show, as the API does', async () => {
    const created = await create('Bear');
    expect(created.components).toEqual([
      { lift: 'Squat', reps: 5, name: 'Squat' },
      { lift: 'Deadlift', reps: 5, name: 'Deadlift' },
    ]);
  });
});

describe('mock-api complex logging (#1496)', () => {
  beforeEach(async () => {
    await fetch(`${BASE}/__reset?withComplex=true`);
  });

  const slotSets = async () => {
    const workout = (await (await fetch(`${API}/programs/5-3-1/workouts/1`)).json()) as {
      lifts: { lift: string; sets: { id: string; lift?: string; complexRound?: number }[] }[];
    };
    return workout.lifts.find((l) => l.lift === 'complex:complex-bear')?.sets;
  };

  it('lists a logged complex set under the slot, and deletes it by id', async () => {
    expect(await slotSets()).toEqual([]);
    const set = { macrocycleNum: 1, workoutNum: 1, lift: 'Squat', occurrence: 20, setNum: 2, weight: 135, reps: 2 };
    const res = await jsonRequest('/programs/5-3-1/lift-records', 'POST', JSON.stringify({ ...set, complex: 'Bear', complexRound: 1 }));
    const { id } = (await res.json()) as { id: string };
    expect(await slotSets()).toEqual([expect.objectContaining({ id, lift: 'Squat', complexRound: 1 })]);

    const del = () => fetch(`${API}/programs/5-3-1/lift-records/${encodeURIComponent(id)}`, { method: 'DELETE' });
    expect((await del()).status).toBe(204);
    expect(await slotSets()).toEqual([]);
    expect((await del()).status).toBe(404);
  });

  it('plans no complex slot without the flag', async () => {
    await fetch(`${BASE}/__reset`);
    expect(await slotSets()).toBeUndefined();
  });
});

describe('mock-api groups (#1744)', () => {
  type Lift = { lift: string; planned: boolean; group?: string; dayGroupId?: string; sets: { id: string; setGroup?: string }[] };
  const lifts = async (workoutNum = 1) =>
    ((await (await fetch(`${API}/programs/5-3-1/workouts/${workoutNum}`)).json()) as { lifts: Lift[] }).lifts;

  it('keeps a logged set with its group under withGroups, and clears the group on a PATCH', async () => {
    await fetch(`${BASE}/__reset?withGroups=true`);
    const set = { macrocycleNum: 1, workoutNum: 1, date: '2025-01-06', lift: 'Squat', setNum: 1, weight: 250, reps: 5, setGroup: 'A' };
    const { id } = (await (await jsonRequest('/programs/5-3-1/lift-records', 'POST', JSON.stringify(set))).json()) as { id: string };
    expect((await lifts()).find((l) => l.lift === 'Squat')).toMatchObject({ planned: false, sets: [{ id, setGroup: 'A' }] });

    const patched = await jsonRequest(`/programs/5-3-1/lift-records/${id}`, 'PATCH', JSON.stringify({ setGroup: null }));
    expect(await patched.json()).not.toHaveProperty('setGroup');
    expect((await lifts()).find((l) => l.lift === 'Squat')?.sets[0]).not.toHaveProperty('setGroup');
  });

  // What macrocycle-changes.spec.ts reads back after each change (#2239).
  describe('macrocycle changes (#2239)', () => {
    const read = async (path: string) => (await fetch(`${API}${path}`)).json();
    const next = (expectedMacrocycleNum: number) =>
      jsonRequest(
        '/macrocycles/next',
        'POST',
        JSON.stringify({ fromProgram: '5-3-1', program: '5-3-1', expectedMacrocycleNum, macrocycleDate: '2025-04-07' }),
      );

    it('gives an unlogged rescheduled workout its new day as overrideDate, and a logged one as its date too', async () => {
      await fetch(`${BASE}/__reset?withGroups=true`);
      const set = { macrocycleNum: 1, workoutNum: 1, date: '2025-01-06', lift: 'Squat', setNum: 1, weight: 250, reps: 5 };
      await jsonRequest('/programs/5-3-1/lift-records', 'POST', JSON.stringify(set));
      expect(await read('/programs/5-3-1/workouts/1')).not.toHaveProperty('overrideDate');
      for (const workoutNum of [1, 2]) {
        const path = `/programs/5-3-1/macrocycles/1/workouts/${workoutNum}/reschedule`;
        expect((await jsonRequest(path, 'PATCH', JSON.stringify({ newDate: '2025-01-09' }))).status).toBe(204);
      }
      expect(await read('/programs/5-3-1/workouts/1')).toMatchObject({ date: '2025-01-09', overrideDate: '2025-01-09' });
      expect(await read('/programs/5-3-1/workouts/2')).toMatchObject({ date: '2025-01-06', overrideDate: '2025-01-09' });
    });

    it('lists the ended macrocycle as abandoned and the new one as current, and refuses a second end', async () => {
      await fetch(`${BASE}/__reset`);
      expect((await next(1)).status).toBe(201);
      const listed = (await read('/programs/5-3-1/macrocycles')) as object[];
      expect(listed.slice(-2)).toEqual([
        expect.objectContaining({ startDate: '2025-01-06', endDate: '2025-01-06', status: 'abandoned', current: false }),
        expect.objectContaining({ startDate: '2025-04-07', endDate: null, status: 'in-progress', current: true }),
      ]);
      const refused = await next(1);
      expect(refused.status).toBe(409);
      expect(await refused.json()).toMatchObject({ code: 'macrocycle-not-current', macrocycleNum: 2 });
      expect(await read('/programs/5-3-1/macrocycles')).toEqual(listed);
    });

    it('starts a switched-to program on Macrocycle 1', async () => {
      await fetch(`${BASE}/__reset`);
      await next(1);
      expect(await (await jsonRequest('/programs/rpt/switch', 'POST')).json()).toEqual({ activeProgram: 'rpt', macrocycleNum: 1 });
      expect(await read('/programs/rpt/macrocycles/current')).toMatchObject({ macrocycleNum: 1 });
    });

    it('serves a saved custom program’s own rows with its length, and re-dates its workouts by the schedule', async () => {
      await fetch(`${BASE}/__reset?withSchedule=true`);
      // Two weeks of rows, run for three: week 3 repeats week 1's two days.
      const row = { lift: 'Back Squat', order: 1, increment: 5, sets: 3, reps: 5, amrap: false, warmUpPct: '', wtDecrementPct: 0, activation: '' };
      const specs = [
        { ...row, week: 1, offset: 0 },
        { ...row, week: 1, offset: 2 },
        { ...row, week: 2, offset: 0 },
      ];
      const created = await jsonRequest('/programs/custom', 'POST', JSON.stringify({ name: 'Block', lengthWeeks: 3, specs }));
      const { id } = (await created.json()) as { id: string };
      expect(await read(`/programs/${id}/spec`)).toEqual(specs.map((s) => ({ ...s, lengthWeeks: 3 })));

      // A Tuesday, with a Mon/Wed/Fri schedule.
      const path = `/programs/${id}/macrocycles/current/redate`;
      const redated = await jsonRequest(path, 'POST', JSON.stringify({ today: '2025-03-04' }));
      expect(await redated.json()).toMatchObject({ scheduled: true, redated: 5, firstDate: '2025-03-05' });
      const { weeks } = (await read(`/programs/${id}/macrocycles/current`)) as { weeks: { workouts: { workoutNum: number; date: string }[] }[] };
      expect(weeks.map((w) => w.workouts.map((x) => [x.workoutNum, x.date]))).toEqual([
        [[1, '2025-03-05'], [2, '2025-03-07']],
        [[3, '2025-03-10']],
        [[4, '2025-03-12'], [5, '2025-03-14']],
      ]);
    });
  });

  // Finish workout's max reset holds sets the mock doesn't keep (#2262). The answer must pass the
  // API client's response check, or every hold logs an invalidApiResponse client error.
  it('answers a PATCH of a set it does not keep with a full lift record', async () => {
    await fetch(`${BASE}/__reset`);
    const res = await jsonRequest('/programs/5-3-1/lift-records/r-unknown', 'PATCH', JSON.stringify({ holdsMax: true }));
    const body = await res.json();
    expect(body).toMatchObject({ id: 'r-unknown', program: '5-3-1', holdsMax: true });
    expect(liftRecordResponseSchema.safeParse(body).success).toBe(true);
  });

  it('answers a PATCH of a logged set it does not keep with that set and the change', async () => {
    await fetch(`${BASE}/__reset`);
    // As the API client sends it: CreateLiftRecordRequest carries the program.
    const set = { program: '5-3-1', macrocycleNum: 1, workoutNum: 3, date: '2025-01-08', lift: 'deadlift', setNum: 2, weight: 300, reps: 5 };
    const { id } = (await (await jsonRequest('/programs/5-3-1/lift-records', 'POST', JSON.stringify(set))).json()) as { id: string };
    const res = await jsonRequest(`/programs/5-3-1/lift-records/${id}`, 'PATCH', JSON.stringify({ holdsMax: true }));
    const body = await res.json();
    expect(body).toMatchObject({ id, ...set, holdsMax: true });
    expect(liftRecordResponseSchema.safeParse(body).success).toBe(true);
  });

  it('keeps no logged set without the flag', async () => {
    await fetch(`${BASE}/__reset`);
    const set = { macrocycleNum: 1, workoutNum: 1, date: '2025-01-06', lift: 'Squat', setNum: 1, weight: 250, reps: 5 };
    await jsonRequest('/programs/5-3-1/lift-records', 'POST', JSON.stringify(set));
    expect((await lifts()).find((l) => l.lift === 'Squat')).toMatchObject({ planned: true, sets: [] });
  });

  it('groups the lifts of a program-day group on every workout of its day, but one it is ungrouped for, until deleted', async () => {
    await fetch(`${BASE}/__reset`);
    const created = await jsonRequest(
      '/programs/5-3-1/day-groups',
      'POST',
      JSON.stringify({ offset: 0, lifts: [{ lift: 'Squat' }, { lift: 'deadlift' }] }),
    );
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };
    const grouped = (l: Lift) => [l.lift, l.group, l.dayGroupId];
    expect((await lifts(1)).map(grouped)).toEqual([
      ['Squat', 'A', id],
      ['deadlift', 'A', id],
    ]);

    await jsonRequest('/programs/5-3-1/macrocycles/1/workouts/1/lift-overrides', 'POST', JSON.stringify({ action: 'ungroup', lift: id }));
    expect((await lifts(1)).map(grouped)).toEqual([
      ['Squat', undefined, undefined],
      ['deadlift', undefined, undefined],
    ]);
    expect((await lifts(2)).map(grouped)[0]).toEqual(['Squat', 'A', id]);

    expect((await fetch(`${API}/programs/5-3-1/day-groups/${id}`, { method: 'DELETE' })).status).toBe(204);
    expect((await lifts(2)).map(grouped)[0]).toEqual(['Squat', undefined, undefined]);
  });
});

describe('mock-api workout journey (#2119)', () => {
  const putWeight = (date: string, weight: number) =>
    jsonRequest(`/body-weight/${date}`, 'PUT', JSON.stringify({ weight, unit: 'lbs' }));

  it('answers the latest weigh-in by date, and 404 before any', async () => {
    await fetch(`${BASE}/__reset`);
    expect((await fetch(`${API}/body-weight/latest`)).status).toBe(404);
    await putWeight('2025-01-08', 200);
    await putWeight('2025-01-06', 180);
    expect(await (await fetch(`${API}/body-weight/latest`)).json()).toEqual({ date: '2025-01-08', weight: 200, unit: 'lbs' });
  });

  it('deletes one non-cycle set, and 404s for one it has no set for (#1996)', async () => {
    await fetch(`${BASE}/__reset?withNonCycleWorkout=true`);
    const before = (await (await fetch(`${API}/non-cycle-workouts`)).json()) as { id: string }[];
    const id = before[0]?.id ?? '';
    const del = () => fetch(`${API}/programs/non-cycle/lift-records/${encodeURIComponent(id)}`, { method: 'DELETE' });
    expect((await del()).status).toBe(204);
    expect(((await (await fetch(`${API}/non-cycle-workouts`)).json()) as { id: string }[]).map((r) => r.id)).not.toContain(id);
    expect((await del()).status).toBe(404);
  });

  it('under withJourney, plans chin-ups, dates each workout on its day, and lists a logged set until its delete', async () => {
    await fetch(`${BASE}/__reset?withJourney=true&withComplex=true`);
    const workout = async (n: number) =>
      (await (await fetch(`${API}/programs/5-3-1/workouts/${n}`)).json()) as { date: string; lifts: { lift: string }[] };
    expect((await workout(1)).lifts.map((l) => l.lift)).toContain('chin-up');
    expect([(await workout(1)).date, (await workout(2)).date]).toEqual(['2025-01-06', '2025-01-08']);

    const listed = async () => ((await (await fetch(`${API}/programs/5-3-1/lift-records`)).json()) as { id: string }[]).map((r) => r.id);
    const before = await listed();
    const set = { macrocycleNum: 1, workoutNum: 1, lift: 'Squat', occurrence: 20, setNum: 1, weight: 135, reps: 2, complex: 'Bear', complexRound: 1 };
    const { id } = (await (await jsonRequest('/programs/5-3-1/lift-records', 'POST', JSON.stringify(set))).json()) as { id: string };
    expect(await listed()).toEqual([...before, id]);
    expect((await fetch(`${API}/programs/5-3-1/lift-records/${encodeURIComponent(id)}`, { method: 'DELETE' })).status).toBe(204);
    expect(await listed()).toEqual(before);
  });

  it('deletes a listed set, as History does, and 404s once it is gone (#2158)', async () => {
    await fetch(`${BASE}/__reset?withLegacyHistory=true`);
    const listed = async () => ((await (await fetch(`${API}/programs/5-3-1/lift-records`)).json()) as { id: string }[]).map((r) => r.id);
    const id = (await listed())[0] ?? '';
    const del = () => fetch(`${API}/programs/5-3-1/lift-records/${encodeURIComponent(id)}`, { method: 'DELETE' });
    expect((await del()).status).toBe(204);
    expect(await listed()).not.toContain(id);
    expect((await del()).status).toBe(404);
  });

  it('serves the lift catalog by name, as the API does, not by catalog id (#2328)', async () => {
    await fetch(`${BASE}/__reset`);
    const catalog = (await (await fetch(`${API}/programs/5-3-1/lifts`)).json()) as string[];
    expect(catalog).toEqual(PICKER_LIFT_NAMES.slice(0, catalog.length));
    expect(catalog.length).toBeGreaterThan(0);
  });

  it('plans no chin-ups without the flag', async () => {
    await fetch(`${BASE}/__reset`);
    const workout = (await (await fetch(`${API}/programs/5-3-1/workouts/1`)).json()) as { lifts: { lift: string }[] };
    expect(workout.lifts.map((l) => l.lift)).not.toContain('chin-up');
  });
});

describe('mock-api physique (#2276)', () => {
  type Check = { status: string; findings: { kind?: string; focus: { area: string; block: { id: string } | null }[] }[]; missing: { kind: string }[] };
  const physique = async () =>
    (await (await fetch(`${API}/physique?today=2026-12-14`)).json()) as { checks: Record<string, Check> };
  const patch = (body: unknown, today = '2026-12-14') =>
    jsonRequest(`/users/me/settings/physique?today=${today}`, 'PATCH', JSON.stringify(body));

  it('has no findings and lists what is missing with no measurements', async () => {
    await fetch(`${BASE}/__reset`);
    const { checks } = await physique();
    expect(Object.values(checks).flatMap((c) => c.findings)).toEqual([]);
    expect(checks.leftRight?.missing.map((m) => m.kind)).toContain('upper_arm');
    expect(checks.frame?.missing).toEqual([{ kind: 'areas', side: 'none', reason: 'no_area_chosen' }]);
  });

  it('applies the settings to the measured findings, and offers each area its block', async () => {
    await fetch(`${BASE}/__reset?withPhysique=true`);
    expect((await physique()).checks.leftRight?.findings.map((f) => f.kind)).toEqual(['upper_arm', 'forearm']);
    expect((await patch({ settings: { leftRight: { enabled: true, thresholdPercent: 1 } } })).status).toBe(200);
    expect((await physique()).checks.leftRight?.findings.map((f) => f.kind)).toEqual(['upper_arm', 'forearm', 'calf']);
    await patch({ settings: { leftRight: { enabled: false, thresholdPercent: 3 } } });
    expect((await physique()).checks.leftRight).toMatchObject({ status: 'off', findings: [] });

    const block = { area: 'Quads', period: 'monthly', align: 'custom', start: '2026-12-14', selection: 'rules', overlap: 'reduce', progression: 'double', timer: { mode: 'off' }, onEnd: 'prompt', nextArea: null, pool: [] };
    await jsonRequest('/focus/blocks?today=2026-12-14', 'POST', JSON.stringify(block));
    const offers = (await physique()).checks.change?.findings[0]?.focus;
    expect(offers?.map((o) => [o.area, o.block !== null])).toEqual([['Quads', true], ['Hamstrings', false]]);
  });

  it('serves core’s default settings, table areas and focus areas, so its copies of them cannot drift', async () => {
    await fetch(`${BASE}/__reset`);
    expect(await (await fetch(`${API}/users/me/settings/physique`)).json()).toEqual({
      age: null,
      ageSetOn: null,
      settings: DEFAULT_PHYSIQUE_SETTINGS,
      maintenanceRange: null,
    });
    const { settings, areas } = (await (await fetch(`${API}/physique?today=2026-12-14`)).json()) as {
      settings: unknown;
      areas: { kind: string; focusAreas: string[] }[];
    };
    expect(settings).toEqual(DEFAULT_PHYSIQUE_SETTINGS);
    expect(areas.map((a) => a.kind)).toEqual(PHYSIQUE_TABLE_AREAS);
    expect(areas.map((a) => [a.kind, a.focusAreas])).toEqual(PHYSIQUE_TABLE_AREAS.map((kind) => [kind, physiqueFocusAreas(kind)]));
  });

  it('stores the age with the day it was set, and refuses a body with neither field or an age with no date', async () => {
    await fetch(`${BASE}/__reset`);
    expect(await (await patch({ age: 34 })).json()).toMatchObject({ age: 34, ageSetOn: '2026-12-14' });
    expect((await patch({})).status).toBe(400);
    expect((await jsonRequest('/users/me/settings/physique', 'PATCH', JSON.stringify({ age: 30 }))).status).toBe(400);
    expect(await (await fetch(`${API}/users/me/settings/physique`)).json()).toMatchObject({ age: 34 });
  });

  it('stores the maintenance range as sent, clears it, and refuses a bottom not below the top (#2874)', async () => {
    await fetch(`${BASE}/__reset`);
    const range = { bottom: 160, top: 175, unit: 'lbs' };
    expect(await (await patch({ maintenanceRange: range })).json()).toMatchObject({ age: null, maintenanceRange: range });
    expect((await patch({ maintenanceRange: { bottom: 175, top: 160, unit: 'lbs' } })).status).toBe(400);
    expect(await (await fetch(`${API}/users/me/settings/physique`)).json()).toMatchObject({ maintenanceRange: range });
    expect(await (await patch({ maintenanceRange: null })).json()).toMatchObject({ maintenanceRange: null });
  });
});

// The mock plans standing swaps (#2288) by its own copy of core's rule, so Playwright would keep
// passing against a mock that swaps differently from the API. This holds the copy to core's
// standingSwapResolver, on the same equipment and substitutions. Each lift has one row, so which
// row a lift reads from, where core prefers its own name, isn't compared; no spec stores two.
describe('standing swaps follow core (#2288)', () => {
  // Catalog lifts that need a barbell, dumbbells or nothing, and a name that isn't a lift, so the
  // order they are tried in shows.
  const SUBSTITUTIONS = ['Barbell Row', 'Not A Lift', 'Goblet Squat', 'Dumbbell Lunge', 'Push-up'];

  it.each<[string, EquipmentItem[], boolean]>([
    ['dumbbells', ['dumbbells'], true],
    ['a list saved empty', [], true],
    ['a barbell', ['barbell', 'rack'], false],
  ])('with %s saved', async (_name, owned, swaps) => {
    await fetch(`${BASE}/__reset`);
    const workout = async () => (await (await fetch(`${API}/programs/5-3-1/workouts/1`)).json()) as { lifts: { lift: string }[] };
    const lifts = (await workout()).lifts.map((l) => l.lift);
    for (const lift of lifts) {
      const body = JSON.stringify({ substitutions: SUBSTITUTIONS });
      expect((await jsonRequest(`/lifts/${encodeURIComponent(lift)}/metadata`, 'PATCH', body)).status).toBe(200);
    }
    expect((await jsonRequest('/equipment', 'PUT', JSON.stringify({ equipment: owned }))).status).toBe(200);
    const metadata = (await (await fetch(`${API}/lifts/metadata`)).json()) as { lift: string; substitutions: string[] }[];

    const swapFor = standingSwapResolver({ owned, metadata, customLifts: [] });
    const expected = lifts.map((lift) => swapFor(lift) ?? lift);
    expect((await workout()).lifts.map((l) => l.lift)).toEqual(expected);
    // So the comparison can fail: some cases swap a lift, and a barbell swaps none.
    if (swaps) expect(expected).not.toEqual(lifts);
    else expect(expected).toEqual(lifts);
  });
});
