import type { CreateFocusBlockRequest, CreateLiftRecordRequest, NextMacrocycleResponse } from '@lifting-logbook/types';
import { emptyFocusDayState } from '@lifting-logbook/types/values';
import { createApiClient } from './index';

const AUTH = { Authorization: 'Bearer identity', 'X-Clerk-Authorization': 'Bearer clerk' };

const mockFetch = jest.fn<Promise<Response>, [string, RequestInit?]>();

function makeClient() {
  return createApiClient({
    baseUrl: 'http://api.test',
    getAuthHeaders: async () => ({ ...AUTH }),
  });
}

beforeEach(() => {
  mockFetch.mockReset();
  global.fetch = mockFetch as unknown as typeof fetch;
});

function lastCall(): [string, RequestInit] {
  const calls = mockFetch.mock.calls;
  const call = calls[calls.length - 1];
  if (!call) throw new Error('fetch was not called');
  return [call[0], call[1] ?? {}];
}

describe('createApiClient', () => {
  describe('request plumbing', () => {
    it('prefixes baseUrl and merges auth headers with a call-site header (auth-wins)', async () => {
      mockFetch.mockResolvedValue(new Response(null, { status: 204 }));
      const client = makeClient();
      await client.rescheduleWorkout('5-3-1', 1, 2, '2026-07-01');

      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/programs/5-3-1/macrocycles/1/workouts/2/reschedule');
      expect(init.method).toBe('PATCH');
      // Content-Type from the call site coexists with both injected auth headers.
      expect(init.headers).toEqual({
        'Content-Type': 'application/json',
        Authorization: 'Bearer identity',
        'X-Clerk-Authorization': 'Bearer clerk',
      });
    });

    it('auth headers override a colliding call-site Authorization header', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify([]), { status: 200 }));
      // A strategy that returns Authorization must win over anything a method set.
      const client = createApiClient({
        baseUrl: 'http://api.test',
        getAuthHeaders: async () => ({ Authorization: 'Bearer WINS' }),
      });
      await client.fetchTrainingMaxes('5-3-1');
      const [, init] = lastCall();
      expect((init.headers as Record<string, string>).Authorization).toBe('Bearer WINS');
    });

    it('resolves a thunk baseUrl per request (runtime-injected URL — #396)', async () => {
      // Fresh Response per call: a Response body can only be read once.
      mockFetch.mockImplementation(async () => new Response(JSON.stringify([]), { status: 200 }));
      // The browser client passes a getter so the base URL can change after construction
      // (e.g. once window.__PUBLIC_CONFIG__ is populated). Each request re-reads it.
      let current = 'http://first.test';
      const client = createApiClient({
        baseUrl: () => current,
        getAuthHeaders: async () => ({ ...AUTH }),
      });

      await client.fetchTrainingMaxes('5-3-1');
      expect(lastCall()[0]).toBe('http://first.test/v1/programs/5-3-1/training-maxes');

      current = 'http://second.test';
      await client.fetchTrainingMaxes('5-3-1');
      expect(lastCall()[0]).toBe('http://second.test/v1/programs/5-3-1/training-maxes');
    });

    it('encodes path segments', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify({}), { status: 200 }));
      const client = makeClient();
      await client.fetchLiftMetadata('Front Squat/Variant');
      const [url] = lastCall();
      expect(url).toBe('http://api.test/v1/lifts/Front%20Squat%2FVariant/metadata');
    });

    it('lists every lift metadata row from one path', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify([]), { status: 200 }));
      const client = makeClient();
      await expect(client.fetchAllLiftMetadata()).resolves.toEqual([]);
      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/lifts/metadata');
      expect((init as { cache?: string }).cache).toBe('no-store');
    });

    it('lists the programs holding the user\'s sets (#1454)', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify(['531', 'rpt']), { status: 200 }));
      await expect(makeClient().fetchRecordedPrograms()).resolves.toEqual(['531', 'rpt']);
      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/users/me/recorded-programs');
      expect((init as { cache?: string }).cache).toBe('no-store');
    });

    it('asks for the programs holding macrocycles too when told to (#1304)', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify(['5-3-1']), { status: 200 }));
      await expect(makeClient().fetchRecordedPrograms({ macrocycles: true })).resolves.toEqual(['5-3-1']);
      expect(lastCall()[0]).toBe('http://api.test/v1/users/me/recorded-programs?macrocycles=true');
    });

    it('forwards the Next.js revalidate directive for cacheable reads', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify([]), { status: 200 }));
      const client = makeClient();
      await client.fetchProgramSpec('5-3-1');
      const [, init] = lastCall();
      expect((init as { next?: { revalidate?: number } }).next).toEqual({ revalidate: 3600 });
    });

    it('reads a custom program spec fresh, since its length can change (#1552)', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify([]), { status: 200 }));
      await makeClient().fetchProgramSpec('0b6f4c1e-8a2d-4c3b-9e5f-1a2b3c4d5e6f');
      const [, init] = lastCall();
      expect((init as { cache?: string }).cache).toBe('no-store');
      expect((init as { next?: unknown }).next).toBeUndefined();
    });

    it('throws the joined NestJS validation message on a 400', async () => {
      mockFetch.mockResolvedValue(
        new Response(JSON.stringify({ message: ['too short', 'must be a number'] }), {
          status: 400,
        }),
      );
      const client = makeClient();
      await expect(client.fetchTrainingMaxes('5-3-1')).rejects.toThrow(
        'too short; must be a number',
      );
    });

    it('falls back to a generic message when the error body has no message field', async () => {
      mockFetch.mockResolvedValue(new Response('not json', { status: 500, statusText: 'Boom' }));
      const client = makeClient();
      await expect(client.fetchTrainingMaxes('5-3-1')).rejects.toThrow(
        'API 500 Boom for /programs/5-3-1/training-maxes',
      );
    });

    it('returns undefined for a 204 No Content response', async () => {
      mockFetch.mockResolvedValue(new Response(null, { status: 204 }));
      const client = makeClient();
      await expect(client.unskipWorkout('5-3-1', 1, 2)).resolves.toBeUndefined();
    });

    // spec: requirement-320
    it('sends a skip with its note and its reason from the list, and nothing not given (#3339)', async () => {
      mockFetch.mockResolvedValue(new Response(null, { status: 204 }));
      const client = makeClient();
      await client.skipWorkout('5-3-1', 1, 2, { reason: 'Slept 4 hours', reasonCode: 'excessive_fatigue' });
      expect(String(lastCall()[0])).toContain('/programs/5-3-1/macrocycles/1/workouts/2/skip');
      expect(JSON.parse(String(lastCall()[1].body))).toEqual({ reason: 'Slept 4 hours', reasonCode: 'excessive_fatigue' });
      await client.skipWorkout('5-3-1', 1, 2);
      expect(JSON.parse(String(lastCall()[1].body))).toEqual({});
    });

    // spec: rule-331
    it("reads compliance for the lifter's day (#3339)", async () => {
      const body = { windowStart: '2026-10-02', windowEnd: '2026-12-31', due: 5, done: 4, missed: 1, legitimateMisses: 0, percent: 80, goal: 90, reasons: [] };
      mockFetch.mockResolvedValue(new Response(JSON.stringify(body), { status: 200 }));
      await expect(makeClient().fetchCompliance('2026-12-31')).resolves.toEqual(body);
      expect(String(lastCall()[0])).toContain('/compliance?today=2026-12-31');
    });

    it('marks a workout ended with a PUT to its end route (#2851)', async () => {
      mockFetch.mockResolvedValue(new Response(null, { status: 204 }));
      const client = makeClient();
      await expect(client.endWorkout('5-3-1', 1, 2)).resolves.toBeUndefined();
      const [url, init] = lastCall();
      expect(String(url)).toContain('/programs/5-3-1/macrocycles/1/workouts/2/end');
      expect(init.method).toBe('PUT');
    });

    it('passes an AbortSignal on every request even though no call site supplies one', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify([]), { status: 200 }));
      const client = makeClient();
      await client.fetchTrainingMaxes('5-3-1');
      const [, init] = lastCall();
      expect(init.signal).toBeInstanceOf(AbortSignal);
      expect((init.signal as AbortSignal).aborted).toBe(false);
    });

    it('bounds a request that never settles with the configured timeout (#922)', async () => {
      // global.fetch is fully replaced by mockFetch, so it must mirror real
      // fetch's own signal contract itself (reject with the abort reason once
      // the signal aborts) — otherwise a signal nothing listens to would never
      // cause this mock's returned promise to settle, same as the bug this
      // guards against: a hung connection with no default timeout left the
      // caller's `await` pending forever (ImportWizard's remap-row `busy` state
      // never cleared, permanently disabling that row's controls).
      mockFetch.mockImplementation(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            const signal = init?.signal;
            if (!signal) return; // no signal wired up at all — would hang forever
            if (signal.aborted) {
              reject(signal.reason);
              return;
            }
            signal.addEventListener('abort', () => reject(signal.reason), { once: true });
          }),
      );
      const client = createApiClient({
        baseUrl: 'http://api.test',
        getAuthHeaders: async () => ({ ...AUTH }),
        requestTimeoutMs: 25,
      });

      await expect(client.fetchTrainingMaxes('5-3-1')).rejects.toThrow(/timeout/i);
    });

    it('still times a request out where AbortSignal.timeout is missing, as on React Native (#1619)', async () => {
      mockFetch.mockImplementation(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
          }),
      );
      const timeout = Object.getOwnPropertyDescriptor(AbortSignal, 'timeout');
      Object.defineProperty(AbortSignal, 'timeout', { value: undefined, configurable: true });
      try {
        const client = createApiClient({
          baseUrl: 'http://api.test',
          getAuthHeaders: async () => ({ ...AUTH }),
          requestTimeoutMs: 25,
        });
        await expect(client.fetchTrainingMaxes('5-3-1')).rejects.toMatchObject({ name: 'TimeoutError' });
        expect(mockFetch).toHaveBeenCalledTimes(1);
      } finally {
        if (timeout) Object.defineProperty(AbortSignal, 'timeout', timeout);
      }
      expect(typeof AbortSignal.timeout).toBe('function');
    });

    // #2726 review: the dashboard always passes its own signal, which must not replace the timeout.
    describe('changeMacrocycleLength with a caller signal', () => {
      const hangUntilAborted = (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          if (init?.signal?.aborted) reject(init.signal.reason);
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
        });
      const body = { lengthWeeks: 15, schedule: 'extend' as const, today: '2025-01-06', dryRun: true };

      it('still times out when the caller never aborts', async () => {
        mockFetch.mockImplementation(hangUntilAborted);
        const client = createApiClient({ baseUrl: 'http://api.test', getAuthHeaders: async () => ({ ...AUTH }), requestTimeoutMs: 25 });
        const caller = new AbortController();
        await expect(client.changeMacrocycleLength('5-3-1', 1, body, caller.signal)).rejects.toMatchObject({
          name: 'TimeoutError',
        });
      });

      it('aborts when the caller aborts', async () => {
        mockFetch.mockImplementation(hangUntilAborted);
        const client = createApiClient({ baseUrl: 'http://api.test', getAuthHeaders: async () => ({ ...AUTH }), requestTimeoutMs: 60_000 });
        const caller = new AbortController();
        const pending = client.changeMacrocycleLength('5-3-1', 1, body, caller.signal);
        caller.abort(new Error('typed past'));
        await expect(pending).rejects.toThrow('typed past');
      });
    });
  });

  describe('nullable reads', () => {
    it('returns null on 404 instead of throwing', async () => {
      mockFetch.mockResolvedValue(new Response('', { status: 404 }));
      const client = makeClient();
      await expect(client.fetchMacrocycleDashboard('5-3-1')).resolves.toBeNull();
    });

    it('returns the parsed body on 200', async () => {
      mockFetch.mockResolvedValue(
        new Response(JSON.stringify({ program: '5-3-1', macrocycleNum: 3 }), { status: 200 }),
      );
      const client = makeClient();
      await expect(client.fetchMacrocycleDashboard('5-3-1')).resolves.toEqual({
        program: '5-3-1',
        macrocycleNum: 3,
      });
    });

    it('throws on a non-404 error', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify({ message: 'boom' }), { status: 500 }));
      const client = makeClient();
      await expect(client.fetchWorkout('5-3-1', 1)).rejects.toThrow('boom');
    });
  });

  describe('idempotent deletes', () => {
    it('resolves when the resource is already absent (404)', async () => {
      mockFetch.mockResolvedValue(new Response('', { status: 404 }));
      const client = makeClient();
      await expect(client.deleteStrengthGoal('5-3-1', 'Squat')).resolves.toBeUndefined();
    });

    it('throws on a non-404 failure', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify({ message: 'denied' }), { status: 403 }));
      const client = makeClient();
      await expect(client.deleteCustomProgram('p1')).rejects.toThrow('denied');
    });
  });

  describe('conflict-tolerant POSTs (initializeMacrocycle)', () => {
    it('returns null on 409 Conflict instead of throwing', async () => {
      mockFetch.mockResolvedValue(
        new Response(JSON.stringify({ message: 'A macrocycle for "rpt" already exists.' }), { status: 409 }),
      );
      const client = makeClient();
      await expect(client.initializeMacrocycle('rpt')).resolves.toBeNull();
    });

    it('returns the parsed dashboard on 200', async () => {
      mockFetch.mockResolvedValue(
        new Response(JSON.stringify({ program: 'rpt', macrocycleNum: 1 }), { status: 200 }),
      );
      const client = makeClient();
      await expect(client.initializeMacrocycle('rpt')).resolves.toMatchObject({ program: 'rpt', macrocycleNum: 1 });
    });

    it('throws on a non-409 error', async () => {
      mockFetch.mockResolvedValue(
        new Response(JSON.stringify({ message: 'server exploded' }), { status: 500 }),
      );
      const client = makeClient();
      await expect(client.initializeMacrocycle('rpt')).rejects.toThrow('server exploded');
    });
  });

  describe('createMacrocycle (#1862)', () => {
    it('posts the chosen start date', async () => {
      mockFetch.mockResolvedValue(
        new Response(JSON.stringify({ program: 'rpt', macrocycleNum: 2 }), { status: 200 }),
      );
      const client = makeClient();
      await client.createMacrocycle('rpt', { macrocycleDate: '2026-03-02' });
      const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
      expect(url).toContain('/programs/rpt/macrocycles');
      expect(init.method).toBe('POST');
      expect(init.body).toBe(JSON.stringify({ macrocycleDate: '2026-03-02' }));
    });
  });

  describe('next macrocycle (#2316)', () => {
    it('reads the preview for a program and the program that ends', async () => {
      const preview: NextMacrocycleResponse = { program: 'rpt', ending: null, alsoEnding: null, maxes: [] };
      mockFetch.mockResolvedValue(new Response(JSON.stringify(preview), { status: 200 }));
      const client = makeClient();
      await expect(client.getNextMacrocycle('rpt', '5-3-1')).resolves.toEqual(preview);
      const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
      expect(url).toContain('/macrocycles/next?program=rpt&from=5-3-1');
      expect(init.method ?? 'GET').toBe('GET');
    });

    it('posts the start with its program, date and maxes', async () => {
      mockFetch.mockResolvedValue(
        new Response(JSON.stringify({ activeProgram: 'rpt', dashboard: { program: 'rpt', macrocycleNum: 1 } }), {
          status: 201,
        }),
      );
      const client = makeClient();
      const body = {
        fromProgram: '5-3-1',
        program: 'rpt',
        macrocycleDate: '2026-12-14',
        trainingMaxes: [{ lift: 'Squat', weight: 305, unit: 'lbs' as const }],
      };
      await expect(client.startNextMacrocycle(body)).resolves.toMatchObject({ activeProgram: 'rpt' });
      const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
      expect(url).toMatch(/\/macrocycles\/next$/);
      expect(init.method).toBe('POST');
      expect(init.body).toBe(JSON.stringify(body));
    });

    it('throws the API error, such as a stale macrocycle', async () => {
      mockFetch.mockResolvedValue(
        new Response(JSON.stringify({ message: 'stale', code: 'macrocycle-not-current' }), { status: 409 }),
      );
      await expect(
        makeClient().startNextMacrocycle({ fromProgram: '5-3-1', program: '5-3-1', macrocycleDate: '2026-12-14' }),
      ).rejects.toMatchObject({ status: 409, code: 'macrocycle-not-current' });
    });
  });

  describe('conflict-with-reason POSTs (createCustomLift)', () => {
    // Unlike initializeMacrocycle's single conflict cause, custom-lift creation
    // 409s for two distinct, both-true reasons (a duplicate name vs. a name
    // reserved by a canonical alias) — so this endpoint must surface the
    // server's actual message rather than collapsing to bare null (#917).
    it('returns { ok: false, conflictMessage } with the server message on 409, without throwing', async () => {
      mockFetch.mockResolvedValue(
        new Response(
          JSON.stringify({ message: "A custom lift named 'Curls' already exists" }),
          { status: 409 },
        ),
      );
      const client = makeClient();
      await expect(
        client.createCustomLift({ name: 'Curls', classification: 'accessory' }),
      ).resolves.toEqual({ ok: false, conflictMessage: "A custom lift named 'Curls' already exists" });
    });

    it('passes through a differently-worded 409 message unchanged (reserved-alias conflict)', async () => {
      // Same status code as the duplicate-name case above, deliberately
      // different message — proves the helper forwards whatever the server
      // says rather than assuming a single fixed wording for every 409.
      mockFetch.mockResolvedValue(
        new Response(
          JSON.stringify({
            message: "'Squat' is a reserved lift name and cannot be used for a custom lift",
          }),
          { status: 409 },
        ),
      );
      const client = makeClient();
      await expect(
        client.createCustomLift({ name: 'Squat', classification: 'compound' }),
      ).resolves.toEqual({
        ok: false,
        conflictMessage: "'Squat' is a reserved lift name and cannot be used for a custom lift",
      });
    });

    it('returns { ok: true, data } with the parsed body on 201', async () => {
      const lift = { id: 'custom-1', name: 'Curls', classification: 'accessory' };
      mockFetch.mockResolvedValue(new Response(JSON.stringify(lift), { status: 201 }));
      const client = makeClient();
      await expect(
        client.createCustomLift({ name: 'Curls', classification: 'accessory' }),
      ).resolves.toEqual({ ok: true, data: lift });
    });

    it('throws on a non-409 error', async () => {
      mockFetch.mockResolvedValue(
        new Response(JSON.stringify({ message: 'server exploded' }), { status: 500 }),
      );
      const client = makeClient();
      await expect(
        client.createCustomLift({ name: 'Curls', classification: 'accessory' }),
      ).rejects.toThrow('server exploded');
    });
  });

  describe('lift modifications (#1152)', () => {
    it("lists one lift's modifications by its encoded name", async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify([]), { status: 200 }));
      const client = makeClient();
      await expect(client.fetchLiftModifications('Bench P.')).resolves.toEqual([]);
      expect(mockFetch.mock.calls[0]?.[0]).toBe('http://api.test/v1/lifts/modifications?lift=Bench%20P.');
    });

    it("lists several lifts' modifications in one request, one encoded `lift` per name (#1242)", async () => {
      const byLift = { 'Bench P.': [], 'Squat & Co': [] };
      mockFetch.mockResolvedValue(new Response(JSON.stringify(byLift), { status: 200 }));
      const client = makeClient();
      await expect(client.fetchLiftModificationsByLift(['Bench P.', 'Squat & Co'])).resolves.toEqual(byLift);
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch.mock.calls[0]?.[0]).toBe(
        'http://api.test/v1/lifts/modifications/by-lift?lift=Bench%20P.&lift=Squat%20%26%20Co',
      );
    });

    it('returns the server message on a 409 create', async () => {
      mockFetch.mockResolvedValue(
        new Response(JSON.stringify({ message: "'Paused' already exists" }), { status: 409 }),
      );
      const client = makeClient();
      await expect(client.createLiftModification({ lift: 'Squat', name: 'Paused' })).resolves.toEqual({
        ok: false,
        conflictMessage: "'Paused' already exists",
      });
    });

    it('PATCHes a modification by its encoded id, and returns the message on a 409 (#1153)', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify({ message: "'Wide' already exists" }), { status: 409 }));
      const client = makeClient();
      await expect(client.updateLiftModification('m 1', { name: 'Wide', maxMode: 'own' })).resolves.toEqual({
        ok: false,
        conflictMessage: "'Wide' already exists",
      });
      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/lifts/modifications/m%201');
      expect(init.method).toBe('PATCH');
      expect(init.body).toBe(JSON.stringify({ name: 'Wide', maxMode: 'own' }));
    });

    it("reads a program's own maxes, and PUTs one by modification (#1153)", async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify([]), { status: 200 }));
      const client = makeClient();
      await expect(client.fetchModificationMaxes('rpt')).resolves.toEqual([]);
      expect(lastCall()[0]).toBe('http://api.test/v1/programs/rpt/modification-maxes');

      const max = { modificationId: 'm1', weight: 65, unit: 'lbs', dateUpdated: '2026-04-20' };
      mockFetch.mockResolvedValue(new Response(JSON.stringify(max), { status: 200 }));
      await expect(client.putModificationMax('rpt', 'm1', { weight: 65 })).resolves.toEqual(max);
      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/programs/rpt/modification-maxes/m1');
      expect(init.method).toBe('PUT');
      expect(init.body).toBe(JSON.stringify({ weight: 65 }));
    });
  });

  describe('body weight (#1627)', () => {
    it('PUTs a weigh-in to its date, with the date left out of the body', async () => {
      mockFetch.mockResolvedValue(new Response(null, { status: 204 }));
      await makeClient().recordBodyWeight({ date: '2026-03-02', weight: 181.2, unit: 'lbs' });
      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/body-weight/2026-03-02');
      expect(init.method).toBe('PUT');
      expect(JSON.parse(init.body as string)).toEqual({ weight: 181.2, unit: 'lbs' });
    });

    it('lists weigh-ins with only the bounds given', async () => {
      mockFetch.mockImplementation(async () => new Response(JSON.stringify([]), { status: 200 }));
      await makeClient().fetchBodyWeights();
      expect(lastCall()[0]).toBe('http://api.test/v1/body-weight');
      await makeClient().fetchBodyWeights({ from: '2026-01-01', to: '2026-03-31' });
      expect(lastCall()[0]).toBe('http://api.test/v1/body-weight?from=2026-01-01&to=2026-03-31');
    });

    it('lists measurements with only the filters given, a left-out kind included (#1928)', async () => {
      mockFetch.mockImplementation(async () => new Response(JSON.stringify([]), { status: 200 }));
      await makeClient().fetchMeasurements();
      expect(lastCall()[0]).toBe('http://api.test/v1/measurements');
      await makeClient().fetchMeasurements({ excludeKind: 'weight' });
      expect(lastCall()[0]).toBe('http://api.test/v1/measurements?excludeKind=weight');
    });

    it('reads the live custom lifts, or the deleted ones too when asked (#1293)', async () => {
      mockFetch.mockImplementation(async () => new Response('[]', { status: 200 }));
      await makeClient().fetchCustomLifts();
      expect(lastCall()[0]).toBe('http://api.test/v1/lifts/custom');
      await makeClient().fetchCustomLifts({ includeArchived: true });
      expect(lastCall()[0]).toBe('http://api.test/v1/lifts/custom?includeArchived=true');
    });

    it('deletes a body-fat reading by its method, and reads the body-fat history of one method (#2072)', async () => {
      mockFetch.mockImplementation(async () => new Response(null, { status: 204 }));
      await makeClient().deleteMeasurement('2026-11-02', 'body_fat', 'none', 'dexa');
      expect(lastCall()[0]).toBe('http://api.test/v1/measurements/2026-11-02/body_fat?side=none&method=dexa');
      await makeClient().deleteMeasurement('2026-11-02', 'neck');
      expect(lastCall()[0]).toBe('http://api.test/v1/measurements/2026-11-02/neck?side=none');
      const history = { formula: null, methods: [], method: null, readings: [] };
      mockFetch.mockImplementation(async () => new Response(JSON.stringify(history), { status: 200 }));
      await expect(makeClient().fetchBodyFatHistory()).resolves.toEqual(history);
      expect(lastCall()[0]).toBe('http://api.test/v1/measurements/body-fat');
      await makeClient().fetchBodyFatHistory('us_navy');
      expect(lastCall()[0]).toBe('http://api.test/v1/measurements/body-fat?method=us_navy');
    });

    it('reads the physique findings for the lifter\'s date, uncached (#2276)', async () => {
      const body = { formula: null, areas: [] };
      mockFetch.mockImplementation(async () => new Response(JSON.stringify(body), { status: 200 }));
      await expect(makeClient().fetchPhysique('2026-12-14')).resolves.toEqual(body);
      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/physique?today=2026-12-14');
      expect(init.method ?? 'GET').toBe('GET');
      expect(init.cache).toBe('no-store');
    });

    it('reads the Physique settings, and PATCHes them with the lifter\'s date, throwing a 400\'s reason (#2276)', async () => {
      const stored = { age: 34, ageSetOn: '2026-12-14', settings: {} };
      mockFetch.mockImplementation(async () => new Response(JSON.stringify(stored), { status: 200 }));
      await expect(makeClient().fetchPhysiqueSettings()).resolves.toEqual(stored);
      expect(lastCall()[0]).toBe('http://api.test/v1/users/me/settings/physique');
      expect(lastCall()[1].cache).toBe('no-store');

      await expect(makeClient().updatePhysiqueSettings({ age: 34 }, '2026-12-14')).resolves.toEqual(stored);
      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/users/me/settings/physique?today=2026-12-14');
      expect(init.method).toBe('PATCH');
      expect(init.cache).toBe('no-store');
      expect(JSON.parse(String(init.body))).toEqual({ age: 34 });

      mockFetch.mockResolvedValue(new Response(JSON.stringify({ message: 'Send age, settings or both' }), { status: 400 }));
      await expect(makeClient().updatePhysiqueSettings({}, '2026-12-14')).rejects.toThrow('Send age, settings or both');
    });

    it('reads and replaces the equipment, null for no saved list (#2287)', async () => {
      mockFetch.mockImplementation(async () => new Response(JSON.stringify({ equipment: null }), { status: 200 }));
      await expect(makeClient().fetchEquipment()).resolves.toEqual({ equipment: null });
      expect(lastCall()[0]).toBe('http://api.test/v1/equipment');
      expect(lastCall()[1].cache).toBe('no-store');

      await makeClient().putEquipment({ equipment: null });
      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/equipment');
      expect(init.method).toBe('PUT');
      expect(JSON.parse(String(init.body))).toEqual({ equipment: null });
    });

    it('POSTs for a web sign-in token and returns it (#2997)', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify({ token: 'ticket-1' }), { status: 201 }));
      await expect(makeClient().createWebSignInToken()).resolves.toEqual({ token: 'ticket-1' });
      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/web-sign-in-tokens');
      expect(init.method).toBe('POST');
    });

    it('reads the latest weigh-in, null when there is none', async () => {
      mockFetch.mockResolvedValue(new Response(null, { status: 404 }));
      await expect(makeClient().fetchLatestBodyWeight()).resolves.toBeNull();
      expect(lastCall()[0]).toBe('http://api.test/v1/body-weight/latest');
    });

    it('DELETEs a date, treating a 404 as already gone', async () => {
      mockFetch.mockResolvedValue(new Response(null, { status: 404 }));
      await expect(makeClient().deleteBodyWeight('2026-03-02')).resolves.toBeUndefined();
      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/body-weight/2026-03-02');
      expect(init.method).toBe('DELETE');
    });

    it('reads the note candidates (#1630)', async () => {
      const candidates = [{ date: '2025-12-18', weight: 178.6, unit: 'lbs', sources: [], conflict: false }];
      mockFetch.mockResolvedValue(new Response(JSON.stringify(candidates), { status: 200 }));
      await expect(makeClient().fetchBodyWeightNoteCandidates()).resolves.toEqual(candidates);
      expect(lastCall()[0]).toBe('http://api.test/v1/body-weight/note-candidates');
    });

    it('POSTs several weigh-ins in one batch (#1630)', async () => {
      mockFetch.mockResolvedValue(new Response(null, { status: 204 }));
      const entries = [{ date: '2025-12-18', weight: 178.6, unit: 'lbs' as const }];
      await makeClient().recordBodyWeights(entries);
      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/body-weight/batch');
      expect(init.method).toBe('POST');
      expect(JSON.parse(init.body as string)).toEqual({ entries });
    });
  });

  describe('lift aliases (#1574)', () => {
    it('lists the aliases', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify([]), { status: 200 }));
      await expect(makeClient().fetchLiftAliases()).resolves.toEqual([]);
      expect(lastCall()[0]).toBe('http://api.test/v1/lifts/aliases');
    });

    it('DELETEs an alias by its encoded id, treating a 404 as already gone and throwing on another error', async () => {
      mockFetch.mockResolvedValue(new Response(null, { status: 404 }));
      await expect(makeClient().deleteLiftAlias('a 1')).resolves.toBeUndefined();
      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/lifts/aliases/a%201');
      expect(init.method).toBe('DELETE');

      mockFetch.mockResolvedValue(new Response(JSON.stringify({ message: 'boom' }), { status: 500 }));
      await expect(makeClient().deleteLiftAlias('a1')).rejects.toThrow();
    });
  });

  describe('barbell complexes (#1495)', () => {
    const components = [
      { lift: 'Deadlift', reps: 5 },
      { lift: 'Front Squat', reps: 5 },
    ];

    it('lists the complexes', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify([]), { status: 200 }));
      await expect(makeClient().fetchBarbellComplexes()).resolves.toEqual([]);
      expect(lastCall()[0]).toBe('http://api.test/v1/lifts/complexes');
    });

    it('POSTs a complex, and returns the message on a 409', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify({ message: "'Bear' already exists" }), { status: 409 }));
      await expect(makeClient().createBarbellComplex({ name: 'Bear', components })).resolves.toEqual({
        ok: false,
        conflictMessage: "'Bear' already exists",
      });
      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/lifts/complexes');
      expect(init.method).toBe('POST');
      expect(init.body).toBe(JSON.stringify({ name: 'Bear', components }));
    });

    it('PATCHes a complex by its encoded id', async () => {
      const complex = { id: 'c 1', name: 'Bear', components, createdAt: '2026-11-27T00:00:00.000Z' };
      mockFetch.mockResolvedValue(new Response(JSON.stringify(complex), { status: 200 }));
      await expect(makeClient().updateBarbellComplex('c 1', { components })).resolves.toEqual({ ok: true, data: complex });
      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/lifts/complexes/c%201');
      expect(init.method).toBe('PATCH');
      expect(init.body).toBe(JSON.stringify({ components }));
    });

    it('DELETEs a lift record by its encoded id (#1496)', async () => {
      mockFetch.mockResolvedValue(new Response(null, { status: 204 }));
      await expect(makeClient().deleteLiftRecord('5-3-1', '5-3-1-1-1-20261127-Bench Press-1~20')).resolves.toBeUndefined();
      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/programs/5-3-1/lift-records/5-3-1-1-1-20261127-Bench%20Press-1~20');
      expect(init.method).toBe('DELETE');
    });

    it('treats a 404 for the set as already deleted, but throws for a missing macrocycle or another error (#1496)', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify({ message: 'Lift record not found' }), { status: 404 }));
      await expect(makeClient().deleteLiftRecord('5-3-1', 'r1', 'm1')).resolves.toBeUndefined();

      mockFetch.mockResolvedValue(
        new Response(JSON.stringify({ code: 'macrocycle-not-found', message: 'Reload the page.' }), { status: 404 }),
      );
      await expect(makeClient().deleteLiftRecord('5-3-1', 'r1', 'm1')).rejects.toMatchObject({
        status: 404,
        code: 'macrocycle-not-found',
      });

      mockFetch.mockResolvedValue(new Response(JSON.stringify({ message: 'boom' }), { status: 500 }));
      await expect(makeClient().deleteLiftRecord('5-3-1', 'r1', 'm1')).rejects.toMatchObject({ status: 500 });
    });

    it('DELETEs a complex, treating a 404 as already gone and throwing on another error', async () => {
      mockFetch.mockResolvedValue(new Response(null, { status: 404 }));
      await expect(makeClient().deleteBarbellComplex('c1')).resolves.toBeUndefined();
      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/lifts/complexes/c1');
      expect(init.method).toBe('DELETE');

      mockFetch.mockResolvedValue(new Response(JSON.stringify({ message: 'boom' }), { status: 500 }));
      await expect(makeClient().deleteBarbellComplex('c1')).rejects.toThrow();
    });
  });

  describe('saved groups (#1742)', () => {
    const lifts = ['Bench Press', 'Barbell Row'];

    it('lists the groups', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify([]), { status: 200 }));
      await expect(makeClient().fetchSavedGroups()).resolves.toEqual([]);
      expect(lastCall()[0]).toBe('http://api.test/v1/lifts/groups');
    });

    it('POSTs a group, and returns the message on a 409', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify({ message: "A superset or circuit named 'Arms' already exists" }), { status: 409 }));
      await expect(makeClient().createSavedGroup({ name: 'Arms', lifts })).resolves.toEqual({
        ok: false,
        conflictMessage: "A superset or circuit named 'Arms' already exists",
      });
      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/lifts/groups');
      expect(init.method).toBe('POST');
      expect(init.body).toBe(JSON.stringify({ name: 'Arms', lifts }));
    });

    it('PATCHes a group by its encoded id', async () => {
      const group = { id: 'g 1', name: 'Arms', lifts: lifts.map((lift) => ({ lift, name: lift })), createdAt: '2026-12-07T00:00:00.000Z' };
      mockFetch.mockResolvedValue(new Response(JSON.stringify(group), { status: 200 }));
      await expect(makeClient().updateSavedGroup('g 1', { lifts })).resolves.toEqual({ ok: true, data: group });
      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/lifts/groups/g%201');
      expect(init.method).toBe('PATCH');
      expect(init.body).toBe(JSON.stringify({ lifts }));
    });

    it('DELETEs a group, treating a 404 as already gone and throwing on another error', async () => {
      mockFetch.mockResolvedValue(new Response(null, { status: 404 }));
      await expect(makeClient().deleteSavedGroup('g1')).resolves.toBeUndefined();
      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/lifts/groups/g1');
      expect(init.method).toBe('DELETE');

      mockFetch.mockResolvedValue(new Response(JSON.stringify({ message: 'boom' }), { status: 500 }));
      await expect(makeClient().deleteSavedGroup('g1')).rejects.toThrow();
    });
  });

  describe('proposed additions (#2853)', () => {
    const entry = {
      id: 'a 1',
      lift: 'Face Pull',
      liftName: 'Face Pull',
      programId: 'p1',
      day: 2,
      note: null,
      createdAt: '2026-12-23T00:00:00.000Z',
    };

    it('lists the entries', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify([entry]), { status: 200 }));
      await expect(makeClient().fetchProposedAdditions()).resolves.toEqual([entry]);
      expect(lastCall()[0]).toBe('http://api.test/v1/proposed-additions');
    });

    it('POSTs an entry', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify(entry), { status: 201 }));
      const body = { lift: 'Face Pull', programId: 'p1', day: 2 };
      await expect(makeClient().createProposedAddition(body)).resolves.toEqual(entry);
      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/proposed-additions');
      expect(init.method).toBe('POST');
      expect(init.body).toBe(JSON.stringify(body));
    });

    it('PATCHes an entry by its encoded id, sending null to clear a field', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify({ ...entry, programId: null, day: null }), { status: 200 }));
      await makeClient().updateProposedAddition('a 1', { programId: null });
      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/proposed-additions/a%201');
      expect(init.method).toBe('PATCH');
      expect(init.body).toBe(JSON.stringify({ programId: null }));
    });

    it('DELETEs an entry, treating a 404 as already gone and throwing on another error', async () => {
      mockFetch.mockResolvedValue(new Response(null, { status: 404 }));
      await expect(makeClient().deleteProposedAddition('a1')).resolves.toBeUndefined();
      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/proposed-additions/a1');
      expect(init.method).toBe('DELETE');

      mockFetch.mockResolvedValue(new Response(JSON.stringify({ message: 'boom' }), { status: 500 }));
      await expect(makeClient().deleteProposedAddition('a1')).rejects.toThrow();
    });
  });

  describe('phase stretches (#1563)', () => {
    const stretch = {
      id: 's 1',
      setting: 'diet' as const,
      phase: 'cut' as const,
      startDate: '2026-01-05',
      endDate: null,
      createdAt: '2026-12-09T00:00:00.000Z',
    };

    it('lists the stretches', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify([stretch]), { status: 200 }));
      await expect(makeClient().fetchPhaseStretches()).resolves.toEqual([stretch]);
      expect(lastCall()[0]).toBe('http://api.test/v1/phases');
    });

    it('POSTs a stretch, and returns the message on a 409', async () => {
      const message = 'This overlaps the cut stretch from 2026-01-05, which has no end date';
      mockFetch.mockResolvedValue(new Response(JSON.stringify({ message }), { status: 409 }));
      const body = { setting: 'diet' as const, phase: 'bulk' as const, startDate: '2026-01-01', endDate: '2026-02-01' };
      await expect(makeClient().createPhaseStretch(body)).resolves.toEqual({ ok: false, conflictMessage: message });
      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/phases');
      expect(init.method).toBe('POST');
      expect(init.body).toBe(JSON.stringify(body));
    });

    it('PATCHes a stretch by its encoded id', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify(stretch), { status: 200 }));
      await expect(makeClient().updatePhaseStretch('s 1', { endDate: null })).resolves.toEqual({ ok: true, data: stretch });
      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/phases/s%201');
      expect(init.method).toBe('PATCH');
      expect(init.body).toBe(JSON.stringify({ endDate: null }));
    });

    it('DELETEs a stretch, treating a 404 as already gone and throwing on another error', async () => {
      mockFetch.mockResolvedValue(new Response(null, { status: 404 }));
      await expect(makeClient().deletePhaseStretch('s1')).resolves.toBeUndefined();
      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/phases/s1');
      expect(init.method).toBe('DELETE');

      mockFetch.mockResolvedValue(new Response(JSON.stringify({ message: 'boom' }), { status: 500 }));
      await expect(makeClient().deletePhaseStretch('s1')).rejects.toThrow();
    });
  });

  describe('program-day groups (#1743)', () => {
    const lifts = [{ lift: 'Bench Press' }, { lift: 'Barbell Row', occurrence: 1 }];

    it('POSTs a group and returns the created group', async () => {
      const created = {
        id: 'g1',
        program: '5-3-1',
        offset: 2,
        lifts: [
          { lift: 'Bench Press', name: 'Bench Press' },
          { lift: 'Barbell Row', name: 'Barbell Row', occurrence: 1 },
        ],
        createdAt: '2026-12-07T00:00:00.000Z',
      };
      mockFetch.mockResolvedValue(new Response(JSON.stringify(created), { status: 201 }));
      await expect(makeClient().createProgramDayGroup('5-3-1', { offset: 2, lifts })).resolves.toEqual({ ok: true, data: created });
    });

    it("lists a program's groups", async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify([]), { status: 200 }));
      await expect(makeClient().fetchProgramDayGroups('5-3-1')).resolves.toEqual([]);
      expect(lastCall()[0]).toBe('http://api.test/v1/programs/5-3-1/day-groups');
    });

    it('POSTs a group, and returns the message on a 409', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify({ message: 'Bench Press is already in a group on this day' }), { status: 409 }));
      await expect(makeClient().createProgramDayGroup('my program', { offset: 2, lifts })).resolves.toEqual({
        ok: false,
        conflictMessage: 'Bench Press is already in a group on this day',
      });
      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/programs/my%20program/day-groups');
      expect(init.method).toBe('POST');
      expect(init.body).toBe(JSON.stringify({ offset: 2, lifts }));
    });

    it('DELETEs a group by its encoded id, treating a 404 as already gone and throwing on another error', async () => {
      mockFetch.mockResolvedValue(new Response(null, { status: 404 }));
      await expect(makeClient().deleteProgramDayGroup('5-3-1', 'g 1')).resolves.toBeUndefined();
      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/programs/5-3-1/day-groups/g%201');
      expect(init.method).toBe('DELETE');

      mockFetch.mockResolvedValue(new Response(JSON.stringify({ message: 'boom' }), { status: 500 }));
      await expect(makeClient().deleteProgramDayGroup('5-3-1', 'g1')).rejects.toThrow();
    });
  });

  describe('missing training maxes (#1246)', () => {
    it('reads the list, narrowed by one encoded `lifts` per name', async () => {
      mockFetch.mockImplementation(async () => new Response(JSON.stringify([]), { status: 200 }));
      const client = makeClient();
      await expect(client.fetchMissingTrainingMaxes('5-3-1')).resolves.toEqual([]);
      expect(lastCall()[0]).toBe('http://api.test/v1/programs/5-3-1/training-maxes/missing');

      await client.fetchMissingTrainingMaxes('5-3-1', ['Romanian Deadlift', 'Squat & Co']);
      expect(lastCall()[0]).toBe(
        'http://api.test/v1/programs/5-3-1/training-maxes/missing?lifts=Romanian%20Deadlift&lifts=Squat%20%26%20Co',
      );
    });

    it('asks about no lift, with no request, for an empty `lifts`', async () => {
      const client = makeClient();
      await expect(client.fetchMissingTrainingMaxes('5-3-1', [])).resolves.toEqual([]);
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('PUTs and DELETEs a dismissal by the encoded lift id', async () => {
      mockFetch.mockImplementation(async () => new Response(null, { status: 204 }));
      const client = makeClient();
      await expect(client.dismissMissingTrainingMax('5-3-1', 'Cable Curl ')).resolves.toBeUndefined();
      expect(lastCall()[0]).toBe('http://api.test/v1/programs/5-3-1/training-maxes/missing/Cable%20Curl%20/dismissal');
      expect(lastCall()[1].method).toBe('PUT');

      await expect(client.undismissMissingTrainingMax('5-3-1', 'romanian-deadlift')).resolves.toBeUndefined();
      expect(lastCall()[0]).toBe('http://api.test/v1/programs/5-3-1/training-maxes/missing/romanian-deadlift/dismissal');
      expect(lastCall()[1].method).toBe('DELETE');
    });

    it('throws on a failed dismissal', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify({ message: 'nope' }), { status: 500 }));
      const client = makeClient();
      await expect(client.dismissMissingTrainingMax('5-3-1', 'squat')).rejects.toThrow('nope');
    });
  });

  describe('fetchGoogleSheetWorkbook (#1111)', () => {
    it('POSTs the pasted link as JSON and returns the tabs', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify({ tabs: [] }), { status: 200 }));
      const client = makeClient();
      const result = await client.fetchGoogleSheetWorkbook('rpt', 'https://docs.google.com/spreadsheets/d/abc/edit');

      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/programs/rpt/import/google-sheet');
      expect(init.method).toBe('POST');
      expect(init.body).toBe(JSON.stringify({ url: 'https://docs.google.com/spreadsheets/d/abc/edit' }));
      expect(result).toEqual({ tabs: [] });
    });

    it('throws with the server message so the UI can show sharing instructions', async () => {
      mockFetch.mockResolvedValue(
        new Response(JSON.stringify({ statusCode: 422, message: 'This sheet is not shared.' }), { status: 422 }),
      );
      await expect(makeClient().fetchGoogleSheetWorkbook('rpt', 'x')).rejects.toThrow('This sheet is not shared.');
    });
  });

  describe('downloadDataExport (#947)', () => {
    it('returns the archive as a blob, with auth and its own timeout', async () => {
      mockFetch.mockResolvedValue(new Response('zip-bytes', { status: 200 }));
      const timeout = jest.spyOn(AbortSignal, 'timeout');

      const blob = await makeClient().downloadDataExport();

      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/users/me/export');
      expect(init.headers).toEqual(AUTH);
      expect(timeout).toHaveBeenCalledWith(60_000);
      expect(init.signal).toBe(timeout.mock.results[0]!.value);
      expect(await blob.text()).toBe('zip-bytes');
      timeout.mockRestore();
    });

    it('throws with the server message and status on failure', async () => {
      mockFetch.mockResolvedValue(
        new Response(JSON.stringify({ message: 'No access' }), { status: 403 }),
      );

      await expect(makeClient().downloadDataExport()).rejects.toMatchObject({
        message: expect.stringContaining('No access'),
        status: 403,
      });
    });
  });

  describe('sets export and snapshots (#1310)', () => {
    const counts = {
      liftRecords: 3,
      macrocycles: 1,
      macrocycleDashboards: 1,
      macrocycleScheduledWorkouts: 0,
      trainingMaxes: 2,
      trainingMaxHistory: 0,
      liftModificationMaxes: 0,
      workoutDateOverrides: 0,
      workoutSkipOverrides: 0,
      workoutLiftOverrides: 0,
      workoutEndMarks: 0,
      focusDayStates: 0,
      importBatches: 0,
    };

    it('lists a filter’s parts, sending only the filters that are set', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify({ rows: 0, parts: [], split: 'a' }), { status: 200 }));

      await makeClient().fetchLiftRecordExportParts({ program: '5-3-1', from: '2024-01-01', to: '' });

      expect(lastCall()[0]).toBe('http://api.test/v1/users/me/export/lift-records/parts?program=5-3-1&from=2024-01-01');
    });

    it('lists every set when no filter is set', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify({ rows: 0, parts: [], split: 'a' }), { status: 200 }));

      await makeClient().fetchLiftRecordExportParts({});

      expect(lastCall()[0]).toBe('http://api.test/v1/users/me/export/lift-records/parts');
    });

    it('downloads one part with its split, and surfaces a changed split as a 409', async () => {
      mockFetch.mockResolvedValueOnce(new Response('Date,Lift', { status: 200 }));
      const blob = await makeClient().downloadLiftRecordExport({ macrocycle: 'm 1', part: 2, split: '0123456789abcdef' });
      expect(lastCall()[0]).toBe(
        'http://api.test/v1/users/me/export/lift-records?macrocycle=m+1&part=2&split=0123456789abcdef',
      );
      expect(await blob.text()).toBe('Date,Lift');

      mockFetch.mockResolvedValueOnce(new Response(JSON.stringify({ message: 'List the parts again' }), { status: 409 }));
      await expect(
        makeClient().downloadLiftRecordExport({ part: 1, split: '0123456789abcdef' }),
      ).rejects.toMatchObject({ status: 409, message: 'List the parts again' });
    });

    it('clears with the confirmed counts and its own timeout, and keeps the current counts of a 409', async () => {
      const timeout = jest.spyOn(AbortSignal, 'timeout');
      mockFetch.mockResolvedValueOnce(new Response(JSON.stringify({ snapshot: { id: 's1' } }), { status: 200 }));

      await expect(makeClient().clearTrainingData(counts)).resolves.toEqual({ snapshot: { id: 's1' } });
      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/users/me/training-data/clear');
      expect(init.method).toBe('POST');
      expect(JSON.parse(init.body as string)).toEqual({ counts });
      expect(timeout).toHaveBeenCalledWith(90_000);
      timeout.mockRestore();

      const now = { ...counts, liftRecords: 4 };
      mockFetch.mockResolvedValueOnce(
        new Response(JSON.stringify({ code: 'counts-changed', message: 'Check the counts', counts: now }), { status: 409 }),
      );
      await expect(makeClient().clearTrainingData(counts)).rejects.toMatchObject({
        status: 409,
        code: 'counts-changed',
        body: expect.objectContaining({ counts: now }),
      });
    });

    it('restores, deletes and downloads a snapshot by its encoded id', async () => {
      const timeout = jest.spyOn(AbortSignal, 'timeout');
      mockFetch.mockResolvedValueOnce(new Response(JSON.stringify({ restored: counts }), { status: 200 }));
      await expect(makeClient().restoreSnapshot('a/b')).resolves.toEqual({ restored: counts });
      expect(lastCall()[0]).toBe('http://api.test/v1/users/me/snapshots/a%2Fb/restore');
      expect(lastCall()[1].method).toBe('POST');
      expect(timeout).toHaveBeenCalledWith(90_000);
      timeout.mockRestore();

      mockFetch.mockResolvedValueOnce(new Response(null, { status: 204 }));
      await makeClient().deleteSnapshot('s1');
      expect(lastCall()[0]).toBe('http://api.test/v1/users/me/snapshots/s1');
      expect(lastCall()[1].method).toBe('DELETE');

      mockFetch.mockResolvedValueOnce(new Response('csv', { status: 200 }));
      const blob = await makeClient().downloadSnapshotLiftRecords('s1', 1, 'fedcba9876543210');
      expect(lastCall()[0]).toBe('http://api.test/v1/users/me/snapshots/s1/lift-records?part=1&split=fedcba9876543210');
      expect(await blob.text()).toBe('csv');
    });

    it('treats deleting a snapshot that’s already gone as deleted', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify({ message: 'No backup with that id.' }), { status: 404 }));

      await expect(makeClient().deleteSnapshot('gone')).resolves.toBeUndefined();
    });
  });

  describe('switchProgram', () => {
    it('sends a JSON body alongside the JSON content-type header (issue #665)', async () => {
      mockFetch.mockResolvedValue(
        new Response(JSON.stringify({ activeProgram: 'leangains', macrocycleNum: 1 }), { status: 200 }),
      );
      const client = makeClient();
      await client.switchProgram('leangains');

      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/programs/leangains/switch');
      expect(init.method).toBe('POST');
      // A Content-Type: application/json header with no body is rejected outright by Fastify's
      // JSON body parser in production — inject()-based E2E tests don't set Content-Type and so
      // never caught this. Assert on the constructed request shape directly instead.
      expect(init.body).toBe('{}');
    });

    it('resolves with the parsed response', async () => {
      mockFetch.mockResolvedValue(
        new Response(JSON.stringify({ activeProgram: 'leangains', macrocycleNum: 3 }), { status: 200 }),
      );
      const client = makeClient();
      await expect(client.switchProgram('leangains')).resolves.toEqual({
        activeProgram: 'leangains',
        macrocycleNum: 3,
      });
    });
  });

  describe('importLiftRecords', () => {
    const file = new File(['a,b\n1,2'], 'records.csv', { type: 'text/csv' });

    it('returns ok:true with data on 201', async () => {
      const data = { written: 2, skipped: [{ row: 1, naturalKey: 'k', label: 'Bench' }], skippedTotal: 30 };
      mockFetch.mockResolvedValue(new Response(JSON.stringify(data), { status: 201 }));
      const client = makeClient();
      const result = await client.importLiftRecords('5-3-1', file);
      expect(result).toEqual({ ok: true, data });
      // FormData body must not carry a manual Content-Type (boundary is auto-set).
      const [, init] = lastCall();
      expect((init.headers as Record<string, string>)['Content-Type']).toBeUndefined();
    });

    // A server from before #928 sent every skipped row and no total.
    it('counts the skipped rows when the server sends no total', async () => {
      const skipped = [
        { row: 1, naturalKey: 'k1', label: 'Bench' },
        { row: 2, naturalKey: 'k2', label: 'Bench' },
      ];
      mockFetch.mockResolvedValue(new Response(JSON.stringify({ written: 0, skipped }), { status: 201 }));
      const result = await makeClient().importLiftRecords('5-3-1', file);
      expect(result).toEqual({ ok: true, data: { written: 0, skipped, skippedTotal: 2 } });
    });

    it('returns ok:false with the server-reported row errors, their total and codes (#928)', async () => {
      const body = {
        errors: [{ row: 3, code: 'weight-invalid', message: 'bad weight' }],
        errorTotal: 30,
        errorCodes: ['weight-invalid', 'unrecognized-lift'],
      };
      mockFetch.mockResolvedValue(new Response(JSON.stringify(body), { status: 400 }));
      const client = makeClient();
      const result = await client.importLiftRecords('5-3-1', file);
      expect(result).toEqual({ ok: false, ...body });
    });

    // A server from before #928 sent every error with no total or codes.
    it('counts the total and codes from the list when the server sends neither', async () => {
      const errors = [
        { row: 3, code: 'weight-invalid', message: 'bad weight' },
        { row: 4, code: 'weight-invalid', message: 'bad weight' },
        { row: 5, code: 'lift-empty', message: 'no lift' },
      ];
      mockFetch.mockResolvedValue(new Response(JSON.stringify({ errors }), { status: 400 }));
      const result = await makeClient().importLiftRecords('5-3-1', file);
      expect(result).toEqual({ ok: false, errors, errorTotal: 3, errorCodes: ['weight-invalid', 'lift-empty'] });
    });

    it('synthesizes a fallback error when the body omits errors', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify({}), { status: 500 }));
      const client = makeClient();
      const result = await client.importLiftRecords('5-3-1', file);
      expect(result).toEqual({
        ok: false,
        errors: [{ row: 0, code: 'unexpected-error', message: 'Unexpected error (HTTP 500)' }],
        errorTotal: 1,
        errorCodes: ['unexpected-error'],
      });
    });
  });

  describe('imports while workouts are being saved (#1198)', () => {
    const file = new File(['a,b\n1,2'], 'records.csv', { type: 'text/csv' });
    const busy = (action: string) =>
      new Response(
        JSON.stringify({
          statusCode: 409,
          code: 'macrocycle-busy',
          message: `Your workouts are being saved. Try the ${action} again in a moment.`,
        }),
        { status: 409 },
      );
    const retry = {
      errors: [
        { row: 0, code: 'unexpected-error', message: 'Your workouts are being saved. Try the import again in a moment.' },
      ],
      errorTotal: 1,
      errorCodes: ['unexpected-error'],
    };

    it('importLiftRecords shows the retry message of a 409 macrocycle-busy', async () => {
      mockFetch.mockResolvedValue(busy('import'));
      await expect(makeClient().importLiftRecords('5-3-1', file)).resolves.toEqual({ ok: false, ...retry });
    });

    it('commitImport shows the retry message of a 409 macrocycle-busy', async () => {
      mockFetch.mockResolvedValue(busy('import'));
      await expect(makeClient().commitImport('5-3-1', file, 'lift-records')).resolves.toEqual({ ok: false, ...retry });
    });

    it('commitImport keeps the generic message for a 409 with another code', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify({ code: 'other', message: 'no' }), { status: 409 }));
      await expect(makeClient().commitImport('5-3-1', file, 'lift-records')).resolves.toEqual({
        ok: false,
        errors: [{ row: 0, code: 'unexpected-error', message: 'Unexpected error (HTTP 409)' }],
        errorTotal: 1,
        errorCodes: ['unexpected-error'],
      });
    });

    it('undoImport throws the retry message and code of a 409 macrocycle-busy', async () => {
      mockFetch.mockResolvedValue(busy('undo'));
      await expect(makeClient().undoImport('5-3-1', 'b-1', '2026-11-13')).rejects.toMatchObject({
        name: 'ApiClientError',
        status: 409,
        code: 'macrocycle-busy',
        message: 'Your workouts are being saved. Try the undo again in a moment.',
      });
    });

    it('initializeMacrocycle throws a 409 import-in-progress rather than reading it as already initialized', async () => {
      mockFetch.mockResolvedValue(
        new Response(JSON.stringify({ code: 'import-in-progress', message: 'An import is changing your macrocycles.' }), { status: 409 }),
      );
      await expect(makeClient().initializeMacrocycle('5-3-1')).rejects.toMatchObject({ status: 409, code: 'import-in-progress' });
      mockFetch.mockResolvedValue(new Response(JSON.stringify({ message: 'exists' }), { status: 409 }));
      await expect(makeClient().initializeMacrocycle('5-3-1')).resolves.toBeNull();
    });

    it('every request helper reports the response code: a failed workout read and delete carry it', async () => {
      const failure = () => new Response(JSON.stringify({ code: 'import-in-progress', message: 'busy' }), { status: 409 });
      mockFetch.mockResolvedValueOnce(failure()).mockResolvedValueOnce(failure());
      await expect(makeClient().fetchWorkout('5-3-1', 1)).rejects.toMatchObject({ code: 'import-in-progress', message: 'busy' });
      await expect(makeClient().deleteCurrentMacrocycle('5-3-1')).rejects.toMatchObject({ code: 'import-in-progress' });
    });

    it('undoImport keeps its generic message for other failures, with the status and code', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify({ message: 'boom', code: 'oops' }), { status: 500 }));
      await expect(makeClient().undoImport('5-3-1', 'b-1', '2026-11-13')).rejects.toMatchObject({
        name: 'ApiClientError',
        status: 500,
        code: 'oops',
        message: 'Undo import failed (HTTP 500)',
      });
    });

    it("undoImport throws a 400's message, such as a device clock too far off (#1257)", async () => {
      const message = 'today must be within a day of the server date. Check your device clock.';
      mockFetch.mockResolvedValue(new Response(JSON.stringify({ message, statusCode: 400 }), { status: 400 }));
      await expect(makeClient().undoImport('5-3-1', 'b-1', '2026-11-13')).rejects.toMatchObject({
        name: 'ApiClientError',
        status: 400,
        message,
      });
      mockFetch.mockResolvedValue(new Response('not json', { status: 400 }));
      await expect(makeClient().undoImport('5-3-1', 'b-1', '2026-11-13')).rejects.toMatchObject({
        status: 400,
        message: 'Undo import failed (HTTP 400)',
      });
    });

    it.each([
      ['overwrite-undo-later-overwrite', 'A later import replaced your history too. Undo that import first, then this one.'],
      ['overwrite-undo-backup-gone', 'The backup of the history this import replaced has expired or was deleted.'],
      ['import-in-progress', 'An import is changing your macrocycles. Try again in a moment.'],
    ])('undoImport throws the message and code of a 409 %s (#1182)', async (code, message) => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify({ statusCode: 409, code, message }), { status: 409 }));
      await expect(makeClient().undoImport('5-3-1', 'b-1', '2026-11-13')).rejects.toMatchObject({
        name: 'ApiClientError',
        status: 409,
        code,
        message,
      });
    });

    it('undoImport sends the user day with the undo (#1257)', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify({ batchId: 'b-1', restored: 1, removed: 0, skipped: 0, flagged: [] })));
      await makeClient().undoImport('5-3-1', 'b-1', '2026-11-13');
      expect(mockFetch.mock.calls[0]?.[0]).toBe('http://api.test/v1/programs/5-3-1/import/b-1/undo?today=2026-11-13');
    });

    it('fetchTrainingMaxImportBatches lists the training-maxes destination (#1405)', async () => {
      const batch = { id: 'tm-1', program: '5-3-1', createdAt: '2026-11-21T18:04:09.000Z' };
      mockFetch.mockResolvedValue(new Response(JSON.stringify([batch])));
      await expect(makeClient().fetchTrainingMaxImportBatches('5-3-1')).resolves.toEqual([batch]);
      expect(mockFetch.mock.calls[0]?.[0]).toBe('http://api.test/v1/programs/5-3-1/import/batches?destination=training-maxes');
    });
  });

  describe('smart import (previewImport / commitImport)', () => {
    const file = new File(['a,b\n1,2'], 'records.csv', { type: 'text/csv' });

    it('previewImport POSTs to mode=preview and returns the parsed preview', async () => {
      mockFetch.mockResolvedValue(
        new Response(
          JSON.stringify({ classification: {}, destination: 'training-maxes', preview: {}, errors: [] }),
          { status: 200 },
        ),
      );
      const client = makeClient();
      const result = await client.previewImport('5-3-1', file);
      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/programs/5-3-1/import?mode=preview');
      expect(init.method).toBe('POST');
      // FormData body must not carry a manual Content-Type.
      expect((init.headers as Record<string, string>)['Content-Type']).toBeUndefined();
      expect(result).toMatchObject({ destination: 'training-maxes' });
    });

    it('previewImport passes the error total and codes through (#928)', async () => {
      const body = {
        destination: 'custom-lifts',
        preview: null,
        errors: [{ row: 1, code: 'classification-invalid', message: 'bad' }],
        errorTotal: 30,
        errorCodes: ['classification-invalid', 'lift-empty'],
      };
      mockFetch.mockResolvedValue(new Response(JSON.stringify(body), { status: 200 }));
      await expect(makeClient().previewImport('5-3-1', file)).resolves.toEqual(body);
    });

    // A server from before #928 sent every error with no total or codes.
    it('previewImport counts the errors and codes when the server sends neither', async () => {
      const errors = [
        { row: 1, code: 'lift-empty', message: 'a' },
        { row: 2, code: 'lift-empty', message: 'b' },
      ];
      mockFetch.mockResolvedValue(new Response(JSON.stringify({ preview: null, errors }), { status: 200 }));
      await expect(makeClient().previewImport('5-3-1', file)).resolves.toEqual({
        preview: null,
        errors,
        errorTotal: 2,
        errorCodes: ['lift-empty'],
      });
    });

    it('previewImport appends the destination override when supplied', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify({ errors: [] }), { status: 200 }));
      const client = makeClient();
      await client.previewImport('5-3-1', file, 'strength-goals');
      const [url] = lastCall();
      expect(url).toBe('http://api.test/v1/programs/5-3-1/import?mode=preview&destination=strength-goals');
    });

    it('previewImport sends column overrides when supplied', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify({ errors: [] }), { status: 200 }));
      const client = makeClient();
      await client.previewImport('5-3-1', file, 'lift-records', { overrides: { Exercise: 'lift' } });
      const [url] = lastCall();
      expect(new URL(url).searchParams.get('overrides')).toBe('{"Exercise":"lift"}');
    });

    it('previewImport sends lift overrides in the body, as the commit does (#1169)', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify({ errors: [] }), { status: 200 }));
      const client = makeClient();
      await client.previewImport('5-3-1', file, 'strength-goals', { liftOverrides: { 1: 'custom-1' } });
      const [url, init] = lastCall();
      expect(new URL(url).searchParams.has('liftOverrides')).toBe(false);
      expect((init.body as FormData).get('liftOverrides')).toBe('{"1":"custom-1"}');
    });

    it('previewImport throws on a non-ok response', async () => {
      mockFetch.mockResolvedValue(new Response('', { status: 500 }));
      const client = makeClient();
      await expect(client.previewImport('5-3-1', file)).rejects.toThrow(
        'Import preview failed (HTTP 500)',
      );
    });

    it('commitImport returns ok:true with data on success', async () => {
      mockFetch.mockResolvedValue(
        new Response(JSON.stringify({ destination: 'training-maxes', created: 2, updated: 1, skipped: 0 }), {
          status: 200,
        }),
      );
      const client = makeClient();
      const result = await client.commitImport('5-3-1', file, 'training-maxes');
      const [url] = lastCall();
      expect(url).toBe('http://api.test/v1/programs/5-3-1/import?mode=commit&destination=training-maxes');
      expect(result).toEqual({
        ok: true,
        data: { destination: 'training-maxes', created: 2, updated: 1, skipped: 0 },
      });
    });

    it('commitImport passes the skipped-row total through, and counts it for an older server (#928)', async () => {
      const skippedDetail = [{ row: 1, naturalKey: 'k', label: 'Bench' }];
      const data = { destination: 'lift-records', created: 0, updated: 0, skipped: 25, skippedDetail, skippedDetailTotal: 25 };
      mockFetch.mockResolvedValueOnce(new Response(JSON.stringify(data), { status: 200 }));
      await expect(makeClient().commitImport('5-3-1', file, 'lift-records')).resolves.toEqual({ ok: true, data });

      const { skippedDetailTotal: _total, ...older } = data;
      mockFetch.mockResolvedValueOnce(new Response(JSON.stringify(older), { status: 200 }));
      await expect(makeClient().commitImport('5-3-1', file, 'lift-records')).resolves.toEqual({
        ok: true,
        data: { ...older, skippedDetailTotal: 1 },
      });
    });

    it('dryRunImport sends what commitImport sends, under mode=dry-run (#1123)', async () => {
      const counts = { destination: 'lift-records', created: 1, updated: 0, skipped: 0 };
      mockFetch.mockResolvedValue(new Response(JSON.stringify(counts), { status: 200 }));
      const client = makeClient();
      const result = await client.dryRunImport('5-3-1', file, 'lift-records', {
        excludeKeys: ['__row_2'],
        splitDest: true,
      });
      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/programs/5-3-1/import?mode=dry-run&destination=lift-records&splitDest=1');
      expect((init?.body as FormData).get('excludeKeys')).toBe('["__row_2"]');
      expect(result).toEqual({ ok: true, data: counts });
    });

    it('dryRunImport returns validation errors as data, like commitImport (#1123)', async () => {
      const errors = [{ row: 2, code: 'lift-empty', message: 'Lift is empty' }];
      mockFetch.mockResolvedValue(
        new Response(JSON.stringify({ errors, errorTotal: 40, errorCodes: ['lift-empty'] }), { status: 400 }),
      );
      const result = await makeClient().dryRunImport('5-3-1', file, 'lift-records');
      expect(result).toEqual({ ok: false, errors, errorTotal: 40, errorCodes: ['lift-empty'] });
    });

    it('dryRunImport throws on a failure that is not about the file (#1123)', async () => {
      mockFetch.mockResolvedValue(new Response('upstream down', { status: 503 }));
      await expect(makeClient().dryRunImport('5-3-1', file, 'lift-records')).rejects.toMatchObject({
        name: 'ApiClientError',
        status: 503,
      });
    });

    it('dryRunImport throws the server message when a 400 carries no row errors (#1123)', async () => {
      mockFetch.mockResolvedValue(
        new Response(JSON.stringify({ message: 'Could not parse file: bad row' }), { status: 400 }),
      );
      await expect(makeClient().dryRunImport('5-3-1', file, 'lift-records')).rejects.toThrow(
        'Could not parse file: bad row',
      );
    });

    it('commitImport sends excludeKeys and liftOverrides in the body, never the URL (#1121)', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify({ created: 0 }), { status: 200 }));
      const client = makeClient();
      await client.commitImport('5-3-1', file, 'lift-records', {
        // The comma matters: this list was once comma-joined, which split such a key.
        excludeKeys: ['1:1:20260101:Rows, Cable:1'],
        liftOverrides: { 2: 'bench-press' },
        overrides: { Exercise: 'lift' },
        splitDest: true,
      });
      const [url, init] = lastCall();
      const { searchParams } = new URL(url);
      expect(searchParams.has('excludeKeys')).toBe(false);
      expect(searchParams.has('liftOverrides')).toBe(false);
      expect(searchParams.get('overrides')).toBe('{"Exercise":"lift"}');
      expect(searchParams.get('splitDest')).toBe('1');
      const form = init.body as FormData;
      expect(JSON.parse(form.get('excludeKeys') as string)).toEqual(['1:1:20260101:Rows, Cable:1']);
      expect(JSON.parse(form.get('liftOverrides') as string)).toEqual({ '2': 'bench-press' });
      expect((form.get('file') as File).name).toBe('records.csv');
    });

    it('assignImport POSTs mode=assign for lift records, with its fields in the body (#1256)', async () => {
      const assign = { importDate: '2026-11-13', stretches: [] };
      mockFetch.mockResolvedValue(new Response(JSON.stringify(assign), { status: 200 }));
      const result = await makeClient().assignImport('5-3-1', file, {
        excludeKeys: ['__row_2'],
        splitDest: true,
        today: '2026-11-13',
      });
      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/programs/5-3-1/import?mode=assign&destination=lift-records&splitDest=1');
      const form = init.body as FormData;
      expect(form.get('excludeKeys')).toBe('["__row_2"]');
      expect(form.get('today')).toBe('2026-11-13');
      expect(result).toEqual(assign);
    });

    it('assignImport throws with the API code on a failure (#1256)', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify({ code: 'x', message: 'nope' }), { status: 400 }));
      await expect(makeClient().assignImport('5-3-1', file)).rejects.toMatchObject({
        name: 'ApiClientError',
        status: 400,
        code: 'x',
      });
    });

    it('suggestImport POSTs to the suggestions route with the Review request and the notes choice (#1174)', async () => {
      mockFetch.mockImplementation(async () => new Response(JSON.stringify({ status: 'off' }), { status: 200 }));
      const result = await makeClient().suggestImport('5-3-1', file, {
        overrides: { Exercise: 'lift' },
        excludeKeys: ['__row_2'],
        splitDest: true,
        today: '2026-11-14',
        notes: true,
      });
      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/programs/5-3-1/import/suggestions?overrides=%7B%22Exercise%22%3A%22lift%22%7D&splitDest=1');
      const form = init.body as FormData;
      expect(form.get('excludeKeys')).toBe('["__row_2"]');
      expect(form.get('notes')).toBe('1');
      expect(result).toEqual({ status: 'off' });

      await makeClient().suggestImport('5-3-1', file, { notes: false });
      expect(lastCall()[0]).toBe('http://api.test/v1/programs/5-3-1/import/suggestions');
      expect((lastCall()[1].body as FormData).has('notes')).toBe(false);
    });

    it('suggestImport aborts the request when the caller’s signal aborts (#1174)', async () => {
      let sent: () => void = () => undefined;
      const fetched = new Promise<void>((resolve) => (sent = resolve));
      // Like fetch, it rejects with the signal's reason once the signal aborts.
      mockFetch.mockImplementation(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
            sent();
          }),
      );
      const caller = new AbortController();
      const pending = makeClient().suggestImport('5-3-1', file, { notes: false }, caller.signal);
      await fetched;
      caller.abort(new Error('left the step'));
      await expect(pending).rejects.toThrow('left the step');
    });

    it('suggestImport rejects a request that runs out of time with a plain Error named TimeoutError (#1619)', async () => {
      jest.useFakeTimers();
      try {
        let sent: () => void = () => undefined;
        const fetched = new Promise<void>((resolve) => (sent = resolve));
        mockFetch.mockImplementation(
          (_url, init) =>
            new Promise((_resolve, reject) => {
              init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
              sent();
            }),
        );
        const pending = makeClient().suggestImport('5-3-1', file, { notes: false });
        const settled = pending.catch((err: unknown) => err);
        await fetched;
        await jest.advanceTimersByTimeAsync(10 * 60_000);
        const err = await settled;
        expect(err).toMatchObject({ name: 'TimeoutError' });
        // A plain Error: Hermes has no DOM exception class to construct (#1619).
        expect(Object.getPrototypeOf(err)).toBe(Error.prototype);
      } finally {
        jest.useRealTimers();
      }
    });

    it('uploads React Native’s { uri, name, type } file form as the file field (#1619)', async () => {
      const appended: [string, unknown][] = [];
      const append = jest.spyOn(FormData.prototype, 'append').mockImplementation(function (this: FormData, name: string, value: unknown) {
        appended.push([name, value]);
      });
      try {
        mockFetch.mockImplementation(async () => new Response(JSON.stringify({ status: 'off' }), { status: 200 }));
        const native = { uri: 'file:///records.csv', name: 'records.csv', type: 'text/csv' };
        await makeClient().assignImport('5-3-1', native);
        expect(appended).toContainEqual(['file', native]);
      } finally {
        append.mockRestore();
      }
    });

    it('dryRunImport and commitImport send the breakdown, and both throw a mismatch with its code (#1256)', async () => {
      const breakdown = { stretches: [{ program: 'rpt', dates: ['2026-01-01'], status: 'completed' as const, statusChosen: false }], excludedDates: [], nonCycleDates: [] };
      mockFetch.mockResolvedValue(new Response(JSON.stringify({ created: 1 }), { status: 200 }));
      const sent = () => lastCall()[1].body as FormData;
      await makeClient().dryRunImport('5-3-1', file, 'lift-records', { breakdown, today: '2026-11-13' });
      expect(JSON.parse(sent().get('breakdown') as string)).toEqual(breakdown);
      expect(sent().get('today')).toBe('2026-11-13');

      mockFetch.mockImplementation(async () =>
        new Response(JSON.stringify({ code: 'breakdown-mismatch', reason: 'date-not-in-file', message: 'x' }), { status: 400 }),
      );
      const mismatch = { name: 'ApiClientError', status: 400, code: 'breakdown-mismatch' };
      await expect(makeClient().commitImport('5-3-1', file, 'lift-records', { breakdown })).rejects.toMatchObject(mismatch);
      expect(JSON.parse(sent().get('breakdown') as string)).toEqual(breakdown);
      await expect(makeClient().dryRunImport('5-3-1', file, 'lift-records', { breakdown })).rejects.toMatchObject(mismatch);
    });

    it('commitImport throws changed overwrite counts with their code and counts (#1182)', async () => {
      const counts = { sets: 3, macrocycles: 1, current: 0, shortened: 0 };
      mockFetch.mockResolvedValue(
        new Response(JSON.stringify({ statusCode: 409, code: 'overwrite-counts-changed', message: 'changed', counts }), { status: 409 }),
      );
      await expect(makeClient().commitImport('5-3-1', file, 'lift-records')).rejects.toMatchObject({
        name: 'ApiClientError',
        status: 409,
        code: 'overwrite-counts-changed',
        body: { counts },
      });
    });

    it('commitImport shows the message of a 503 overwrite-backup-failed (#1182)', async () => {
      const message = 'Your history couldn’t be backed up, so nothing was replaced or imported. Please try again in a moment.';
      mockFetch.mockResolvedValue(
        new Response(JSON.stringify({ statusCode: 503, code: 'overwrite-backup-failed', message }), { status: 503 }),
      );
      await expect(makeClient().commitImport('5-3-1', file, 'lift-records')).resolves.toEqual({
        ok: false,
        errors: [{ row: 0, code: 'unexpected-error', message }],
        errorTotal: 1,
        errorCodes: ['unexpected-error'],
      });
    });

    it('reads the overwrite counts for all and imported history, and for a date range alone (#1182)', async () => {
      const counts = { sets: 3, macrocycles: 1, current: 0, shortened: 1 };
      mockFetch.mockResolvedValueOnce(new Response(JSON.stringify({ all: counts, imported: counts }), { status: 200 }));
      await expect(makeClient().fetchOverwriteCounts('5-3-1')).resolves.toEqual({ all: counts, imported: counts });
      expect(lastCall()[0]).toBe('http://api.test/v1/programs/5-3-1/import/overwrite-counts');

      mockFetch.mockResolvedValueOnce(new Response(JSON.stringify({ range: counts }), { status: 200 }));
      await expect(makeClient().fetchOverwriteRangeCounts('5-3-1', '2026-01-01', '2026-02-01')).resolves.toEqual(counts);
      expect(lastCall()[0]).toBe('http://api.test/v1/programs/5-3-1/import/overwrite-counts?from=2026-01-01&to=2026-02-01');
    });

    it('commitImport sends neither field when there is nothing to exclude or remap', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify({ created: 0 }), { status: 200 }));
      const client = makeClient();
      await client.commitImport('5-3-1', file, 'lift-records', {
        excludeKeys: [],
        liftOverrides: {},
        liftNames: {},
        rememberLifts: {},
      });
      const form = lastCall()[1].body as FormData;
      expect(form.has('excludeKeys')).toBe(false);
      expect(form.has('liftOverrides')).toBe(false);
      expect(form.has('liftNames')).toBe(false);
      expect(form.has('rememberLifts')).toBe(false);
    });

    it('dryRunImport sends liftNames in the body, never the URL (#1575)', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify({ created: 0 }), { status: 200 }));
      await makeClient().dryRunImport('5-3-1', file, 'program-spec', { liftNames: { 'Incl. Bench P.': 'Incline Bench Press' } });
      const [url, init] = lastCall();
      expect(new URL(url).searchParams.has('liftNames')).toBe(false);
      expect(JSON.parse((init.body as FormData).get('liftNames') as string)).toEqual({
        'Incl. Bench P.': 'Incline Bench Press',
      });
    });

    it('commitImport sends rememberLifts in the body, never the URL (#1574)', async () => {
      mockFetch.mockResolvedValue(new Response(JSON.stringify({ created: 0 }), { status: 200 }));
      await makeClient().commitImport('5-3-1', file, 'training-maxes', { rememberLifts: { 'Incl. Bench': 'Incline Bench Press' } });
      const [url, init] = lastCall();
      expect(new URL(url).searchParams.has('rememberLifts')).toBe(false);
      expect(JSON.parse((init.body as FormData).get('rememberLifts') as string)).toEqual({
        'Incl. Bench': 'Incline Bench Press',
      });
    });

    it('commitImport returns ok:false with row errors on validation failure', async () => {
      mockFetch.mockResolvedValue(
        new Response(
          JSON.stringify({ errors: [{ row: 5, code: 'weight-invalid', message: 'bad row' }], errorTotal: 21, errorCodes: ['weight-invalid'] }),
          { status: 400 },
        ),
      );
      const client = makeClient();
      const result = await client.commitImport('5-3-1', file, 'lift-records');
      expect(result).toEqual({
        ok: false,
        errors: [{ row: 5, code: 'weight-invalid', message: 'bad row' }],
        errorTotal: 21,
        errorCodes: ['weight-invalid'],
      });
    });

    it('commitImport synthesizes a fallback error when the body is unparseable', async () => {
      mockFetch.mockResolvedValue(new Response('not json', { status: 500 }));
      const client = makeClient();
      const result = await client.commitImport('5-3-1', file, 'lift-records');
      expect(result).toEqual({
        ok: false,
        errors: [{ row: 0, code: 'unexpected-error', message: 'Unexpected error (HTTP 500)' }],
        errorTotal: 1,
        errorCodes: ['unexpected-error'],
      });
    });
  });

  describe('focus work (#1056)', () => {
    const ok = (body: unknown = {}) => new Response(JSON.stringify(body), { status: 200 });
    const NEW_BLOCK: CreateFocusBlockRequest = {
      area: 'Core',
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

    it.each([
      ['fetchFocusBlocks', (c: ReturnType<typeof makeClient>) => c.fetchFocusBlocks('2026-10-25'), 'GET', '/focus/blocks?today=2026-10-25'],
      ['fetchFocusBlockSummary', (c: ReturnType<typeof makeClient>) => c.fetchFocusBlockSummary('a b'), 'GET', '/focus/blocks/a%20b/summary'],
      ['fetchFocusSettings', (c: ReturnType<typeof makeClient>) => c.fetchFocusSettings(), 'GET', '/focus/settings'],
      ['fetchFocusPlan', (c: ReturnType<typeof makeClient>) => c.fetchFocusPlan('5-3-1', 4, '2026-10-25'), 'GET', '/programs/5-3-1/workouts/4/focus?today=2026-10-25'],
      ['fetchFocusPlan with the workout’s date', (c: ReturnType<typeof makeClient>) => c.fetchFocusPlan('5-3-1', 4, '2026-10-25', '2026-10-24'), 'GET', '/programs/5-3-1/workouts/4/focus?today=2026-10-25&date=2026-10-24'],
      ['fetchFocusPlan with the day whose blocks it plans', (c: ReturnType<typeof makeClient>) => c.fetchFocusPlan('5-3-1', 4, '2026-10-25', undefined, { blocksOn: '2026-10-28' }), 'GET', '/programs/5-3-1/workouts/4/focus?today=2026-10-25&blocksOn=2026-10-28'],
      ['fetchFocusDayState', (c: ReturnType<typeof makeClient>) => c.fetchFocusDayState('5-3-1', 4), 'GET', '/programs/5-3-1/workouts/4/focus-state'],
    ])('%s requests the right URL', async (_name, call, method, path) => {
      mockFetch.mockResolvedValue(ok());
      await call(makeClient());
      const [url, init] = lastCall();
      expect(url).toBe(`http://api.test/v1${path}`);
      expect(init.method ?? 'GET').toBe(method);
    });

    it.each([
      ['createFocusBlock', (c: ReturnType<typeof makeClient>) => c.createFocusBlock(NEW_BLOCK, '2026-10-25'), 'POST', '/focus/blocks?today=2026-10-25', NEW_BLOCK],
      ['updateFocusBlock', (c: ReturnType<typeof makeClient>) => c.updateFocusBlock('b1', { area: 'Core' }, '2026-10-25'), 'PATCH', '/focus/blocks/b1?today=2026-10-25', { area: 'Core' }],
      ['reorderFocusBlocks', (c: ReturnType<typeof makeClient>) => c.reorderFocusBlocks(['b2', 'b1'], '2026-10-25'), 'PUT', '/focus/blocks/order?today=2026-10-25', { ids: ['b2', 'b1'] }],
      ['updateFocusSettings', (c: ReturnType<typeof makeClient>) => c.updateFocusSettings({ sets: 9, minutes: 20 }), 'PUT', '/focus/settings', { sets: 9, minutes: 20 }],
      ['saveFocusDayState', (c: ReturnType<typeof makeClient>) => c.saveFocusDayState('5-3-1', 4, { modes: {}, picks: {}, trims: {}, placement: 'after', order: null, dismissed: true }), 'PUT', '/programs/5-3-1/workouts/4/focus-state', { modes: {}, picks: {}, trims: {}, placement: 'after', order: null, dismissed: true }],
    ])('%s sends its body as JSON', async (_name, call, method, path, body) => {
      mockFetch.mockResolvedValue(ok());
      await call(makeClient());
      const [url, init] = lastCall();
      expect(url).toBe(`http://api.test/v1${path}`);
      expect(init.method).toBe(method);
      expect(JSON.parse(init.body as string)).toEqual(body);
    });

    it('treats deleting an already-deleted focus block as success', async () => {
      mockFetch.mockResolvedValue(new Response(null, { status: 404 }));
      await expect(makeClient().deleteFocusBlock('gone')).resolves.toBeUndefined();
      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/focus/blocks/gone');
      expect(init.method).toBe('DELETE');
    });
  });

  describe('the macrocycle id on page writes (#1198)', () => {
    const ID = { 'X-Macrocycle-Id': 'mc-a' };
    // A lift-record write's answer is checked against its schema (#1695), so it gets a whole record.
    const RECORD = { id: 'rec-1', program: '5-3-1', macrocycleNum: 1, workoutNum: 2, date: '2026-07-01', lift: 'Squat', setNum: 1, weight: 225, reps: 5, notes: '' };
    const ok = () =>
      mockFetch.mockImplementation(
        async (url) => new Response(JSON.stringify(url.includes('/lift-records') ? RECORD : {}), { status: 200 }),
      );
    const headersOf = () => lastCall()[1].headers as Record<string, string>;

    it('sends the id as a header on every page write that takes one', async () => {
      ok();
      const client = makeClient();
      const calls: [string, () => Promise<unknown>][] = [
        ['rescheduleWorkout', () => client.rescheduleWorkout('5-3-1', 1, 2, '2026-07-01', 'mc-a')],
        ['skipWorkout', () => client.skipWorkout('5-3-1', 1, 2, undefined, 'mc-a')],
        ['unskipWorkout', () => client.unskipWorkout('5-3-1', 1, 2, 'mc-a')],
        ['endWorkout', () => client.endWorkout('5-3-1', 1, 2, 'mc-a')],
        ['createLiftRecord', () => client.createLiftRecord(
          '5-3-1',
          { program: '5-3-1', macrocycleNum: 1, workoutNum: 2, date: '2026-07-01', lift: 'Squat', setNum: 1, weight: 225, reps: 5 },
          'mc-a',
        )],
        ['updateLiftRecord', () => client.updateLiftRecord('5-3-1', 'rec-1', {}, 'mc-a')],
        ['deleteLiftRecord', () => client.deleteLiftRecord('5-3-1', 'rec-1', 'mc-a')],
        ['upsertLiftOverride', () => client.upsertLiftOverride('5-3-1', 1, 2, { action: 'add', lift: 'Dips' }, 'mc-a')],
        ['deleteLiftOverride', () => client.deleteLiftOverride('5-3-1', 1, 2, 'Dips', 'mc-a')],
        ['saveFocusDayState', () => client.saveFocusDayState('5-3-1', 2, emptyFocusDayState(), 'mc-a')],
        ['attachWorkout', () => client.attachWorkout('5-3-1', 1, 2, { sourceMacrocycleId: 'mc-n', sourceWorkoutNum: 7 }, 'mc-a')],
      ];
      for (const [name, call] of calls) {
        await call();
        expect({ name, headers: headersOf() }).toEqual({ name, headers: expect.objectContaining(ID) });
      }
    });

    it('sends the idempotency key of a lift-override write as a header, and none without one (#1662)', async () => {
      ok();
      const client = makeClient();
      await client.upsertLiftOverride('5-3-1', 1, 2, { action: 'add', lift: 'Dips' }, 'mc-a', 'key-1');
      expect(headersOf()).toEqual(expect.objectContaining({ ...ID, 'Idempotency-Key': 'key-1' }));
      await client.upsertLiftOverride('5-3-1', 1, 2, { action: 'add', lift: 'Dips' }, 'mc-a');
      expect(headersOf()).not.toHaveProperty('Idempotency-Key');
    });

    it('sends the idempotency key of a lift-record create as a header, and none without one (#2878)', async () => {
      ok();
      const client = makeClient();
      const body = { lift: 'Squat' } as CreateLiftRecordRequest;
      await client.createLiftRecord('5-3-1', body, 'mc-a', 'key-1');
      expect(headersOf()).toEqual(expect.objectContaining({ ...ID, 'Idempotency-Key': 'key-1' }));
      await client.createLiftRecord('5-3-1', body, 'mc-a');
      expect(headersOf()).not.toHaveProperty('Idempotency-Key');
    });

    it('sends the idempotency key of a focus block create as a header, and none without one (#2404)', async () => {
      ok();
      const client = makeClient();
      const body = { area: 'Calves' } as CreateFocusBlockRequest;
      await client.createFocusBlock(body, '2026-10-25', 'key-1');
      expect(headersOf()).toEqual(expect.objectContaining({ 'Content-Type': 'application/json', 'Idempotency-Key': 'key-1' }));
      await client.createFocusBlock(body, '2026-10-25');
      expect(headersOf()).not.toHaveProperty('Idempotency-Key');
    });

    it('names the occurrence of a lift-override delete in the query, and none for the first (#1778)', async () => {
      ok();
      const client = makeClient();
      await client.deleteLiftOverride('5-3-1', 1, 2, 'Bench Press', 'mc-a', 2);
      expect(lastCall()[0]).toMatch(/\/lift-overrides\/Bench%20Press\?occurrence=2$/);
      await client.deleteLiftOverride('5-3-1', 1, 2, 'Bench Press', 'mc-a');
      expect(lastCall()[0]).toMatch(/\/lift-overrides\/Bench%20Press$/);
    });

    it('posts the workout to move to the target workout’s attach route (#2790)', async () => {
      ok();
      await makeClient().attachWorkout('5-3-1', 1, 2, { sourceMacrocycleId: 'mc-n', sourceWorkoutNum: 7 }, 'mc-a');
      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/programs/5-3-1/macrocycles/1/workouts/2/attach');
      expect(init.method).toBe('POST');
      expect(JSON.parse(init.body as string)).toEqual({ sourceMacrocycleId: 'mc-n', sourceWorkoutNum: 7 });
    });

    it('reads the workouts that could move into a macrocycle (#2790)', async () => {
      ok();
      await makeClient().fetchAttachableWorkouts('5-3-1', 3);
      const [url, init] = lastCall();
      expect(url).toBe('http://api.test/v1/programs/5-3-1/macrocycles/3/attachable-workouts');
      expect(init.method ?? 'GET').toBe('GET');
    });

    it('sends no id header when the caller has none', async () => {
      ok();
      await makeClient().rescheduleWorkout('5-3-1', 1, 2, '2026-07-01');
      expect(headersOf()).not.toHaveProperty('X-Macrocycle-Id');
    });

    it('carries the error code and body on the thrown error', async () => {
      const body = { statusCode: 409, code: 'macrocycle-moved', message: 'Moved', macrocycleNum: 2 };
      mockFetch.mockResolvedValue(new Response(JSON.stringify(body), { status: 409 }));
      await expect(makeClient().skipWorkout('5-3-1', 1, 2, undefined, 'mc-a')).rejects.toMatchObject({
        name: 'ApiClientError',
        status: 409,
        code: 'macrocycle-moved',
        body: expect.objectContaining({ macrocycleNum: 2 }),
      });
    });

    it('leaves the code undefined for an error body without one', async () => {
      mockFetch.mockResolvedValue(new Response('upstream down', { status: 503 }));
      await expect(makeClient().skipWorkout('5-3-1', 1, 2)).rejects.toMatchObject({ status: 503, code: undefined });
    });
  });
});

describe('supplements', () => {
  it('fetchSupplements reads GET /supplements uncached', async () => {
    const stack = { items: [], dayTypes: [], caffeineCutoff: '15:00' };
    mockFetch.mockResolvedValue(new Response(JSON.stringify(stack), { status: 200 }));
    await expect(makeClient().fetchSupplements()).resolves.toEqual(stack);
    const [url, init] = lastCall();
    expect(url).toBe('http://api.test/v1/supplements');
    expect(init.cache).toBe('no-store');
  });

  it('updateSupplementItem PATCHes the links with the lifter\'s date, escaping the id', async () => {
    mockFetch.mockResolvedValue(new Response(JSON.stringify({ items: [] }), { status: 200 }));
    await makeClient().updateSupplementItem('a b', { links: [{ label: '', url: 'https://www.amazon.com/s?k=Glycine' }] }, '2026-11-21');
    const [url, init] = lastCall();
    expect(url).toBe('http://api.test/v1/supplements/items/a%20b?today=2026-11-21');
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(String(init.body))).toEqual({ links: [{ label: '', url: 'https://www.amazon.com/s?k=Glycine' }] });
  });

  it('createSupplementItem POSTs the item with the lifter\'s date, and removeSupplementItem DELETEs it', async () => {
    mockFetch.mockResolvedValue(new Response(JSON.stringify({ items: [], id: 'n' }), { status: 201 }));
    await expect(makeClient().createSupplementItem({ name: 'Creatine', catalogKey: 'creatine' }, '2026-11-21')).resolves.toEqual({ items: [], id: 'n' });
    let [url, init] = lastCall();
    expect(url).toBe('http://api.test/v1/supplements/items?today=2026-11-21');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ name: 'Creatine', catalogKey: 'creatine' });

    mockFetch.mockResolvedValue(new Response(JSON.stringify({ items: [] }), { status: 200 }));
    await makeClient().removeSupplementItem('a b', '2026-11-21');
    [url, init] = lastCall();
    expect(url).toBe('http://api.test/v1/supplements/items/a%20b?today=2026-11-21');
    expect(init.method).toBe('DELETE');
  });

  it('removeSupplementItems POSTs the ids to the bulk remove endpoint with the lifter\'s date', async () => {
    mockFetch.mockResolvedValue(new Response(JSON.stringify({ items: [] }), { status: 200 }));
    await makeClient().removeSupplementItems(['a', 'b'], '2026-11-21');
    const [url, init] = lastCall();
    expect(url).toBe('http://api.test/v1/supplements/items/remove?today=2026-11-21');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ itemIds: ['a', 'b'] });
  });

  it('fetchSupplementCatalog POSTs the name in the body, not the URL, uncached (#1458)', async () => {
    mockFetch.mockResolvedValue(new Response('[]', { status: 200 }));
    await makeClient().fetchSupplementCatalog('vitamin d&k');
    const [url, init] = lastCall();
    expect(url).toBe('http://api.test/v1/supplements/catalog');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ name: 'vitamin d&k' });
    expect(init.cache).toBe('no-store');
  });

  it('fetchSupplementLabelLookup POSTs the name in the body, not the URL, uncached (#1381)', async () => {
    mockFetch.mockResolvedValue(new Response(JSON.stringify({ status: 'none' }), { status: 200 }));
    await expect(makeClient().fetchSupplementLabelLookup('Zorblax d&k')).resolves.toEqual({ status: 'none' });
    const [url, init] = lastCall();
    expect(url).toBe('http://api.test/v1/supplements/label-lookup');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ name: 'Zorblax d&k' });
    expect(init.cache).toBe('no-store');
  });

  it('moveSupplementDoses, setSupplementStatus and createSupplementMix POST their bodies with the lifter\'s date', async () => {
    mockFetch.mockImplementation(async () => new Response(JSON.stringify({ items: [] }), { status: 200 }));
    const client = makeClient();
    await client.moveSupplementDoses({ itemIds: ['a'], from: 'pre', to: 'pm', dayTypes: [] }, '2026-11-21');
    let [url, init] = lastCall();
    expect(url).toBe('http://api.test/v1/supplements/doses/move?today=2026-11-21');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ itemIds: ['a'], from: 'pre', to: 'pm', dayTypes: [] });
    const doses = [{ itemId: 'a', index: 1, slot: 'pre' as const }];
    await client.moveSupplementDoses({ itemIds: ['a'], doses, to: 'pm' }, '2026-11-21');
    [url, init] = lastCall();
    expect(JSON.parse(String(init.body))).toEqual({ itemIds: ['a'], doses, to: 'pm' });
    await client.setSupplementStatus(['a', 'b'], 'active', '2026-11-21');
    [url, init] = lastCall();
    expect(url).toBe('http://api.test/v1/supplements/items/status?today=2026-11-21');
    expect(JSON.parse(String(init.body))).toEqual({ itemIds: ['a', 'b'], status: 'active' });
    await client.createSupplementMix('Broth', ['a', 'b'], '2026-11-21');
    [url, init] = lastCall();
    expect(url).toBe('http://api.test/v1/supplements/mixes?today=2026-11-21');
    expect(JSON.parse(String(init.body))).toEqual({ name: 'Broth', itemIds: ['a', 'b'] });
    await client.addToSupplementMix('m 1', ['c'], '2026-11-21');
    [url, init] = lastCall();
    expect(url).toBe('http://api.test/v1/supplements/mixes/m%201/parts?today=2026-11-21');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ itemIds: ['c'] });
    await client.splitSupplementMix('m 1', '2026-11-21');
    [url, init] = lastCall();
    expect(url).toBe('http://api.test/v1/supplements/mixes/m%201/split?today=2026-11-21');
    expect(init.method).toBe('POST');
  });

  it('fetchSupplementChanges reads GET /supplements/changes, with the paging params only when given, uncached', async () => {
    mockFetch.mockImplementation(async () => new Response('[]', { status: 200 }));
    const client = makeClient();
    await client.fetchSupplementChanges();
    expect(lastCall()[0]).toBe('http://api.test/v1/supplements/changes');
    await client.fetchSupplementChanges({ beforeSeq: 40, limit: 25 });
    const [url, init] = lastCall();
    expect(url).toBe('http://api.test/v1/supplements/changes?beforeSeq=40&limit=25');
    expect(init.cache).toBe('no-store');
  });

  it('fetchSupplementsAsOf reads GET /supplements/as-of/:date uncached, and restoreSupplementItem POSTs the restore with the lifter\'s date', async () => {
    const asOf = { items: [], dayTypes: [], firstChangeDate: null, anomalies: [] };
    mockFetch.mockResolvedValue(new Response(JSON.stringify(asOf), { status: 200 }));
    await expect(makeClient().fetchSupplementsAsOf('2026-11-20')).resolves.toEqual(asOf);
    expect(lastCall()[0]).toBe('http://api.test/v1/supplements/as-of/2026-11-20');
    expect(lastCall()[1].cache).toBe('no-store');

    mockFetch.mockResolvedValue(new Response('{"items":[]}', { status: 200 }));
    await makeClient().restoreSupplementItem('a b', '2026-11-21');
    const [url, init] = lastCall();
    expect(url).toBe('http://api.test/v1/supplements/items/a%20b/restore?today=2026-11-21');
    expect(init.method).toBe('POST');
  });

  it('updateSupplementSettings PUTs the day types and cutoff with the lifter\'s date, and throws a 400\'s reason', async () => {
    mockFetch.mockImplementation(async () => new Response(JSON.stringify({ items: [] }), { status: 200 }));
    const client = makeClient();
    const body = { dayTypes: [{ id: 'lift', name: 'Lift day', sessionTime: '16:30' }], caffeineCutoff: '15:00' };
    await client.updateSupplementSettings(body, '2026-11-21');
    const [url, init] = lastCall();
    expect(url).toBe('http://api.test/v1/supplements/settings?today=2026-11-21');
    expect(init.method).toBe('PUT');
    expect(init.cache).toBe('no-store');
    expect(JSON.parse(String(init.body))).toEqual(body);
    mockFetch.mockResolvedValue(new Response(JSON.stringify({ message: 'leaves Creatine on no day' }), { status: 400 }));
    await expect(client.updateSupplementSettings(body, '2026-11-21')).rejects.toThrow('leaves Creatine on no day');
  });

  it('updateSupplementItem throws the server message on failure', async () => {
    mockFetch.mockResolvedValue(new Response(JSON.stringify({ message: 'stale' }), { status: 409 }));
    await expect(makeClient().updateSupplementItem('x', { links: [] }, '2026-11-21')).rejects.toThrow('stale');
  });
});
