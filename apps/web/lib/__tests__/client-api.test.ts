// Verifies the browser API client resolves its base URL from the runtime-injected
// window.__PUBLIC_CONFIG__ rather than a build-time constant (#396 / ADR-028). The base
// URL is a thunk, so it is read per request — setting the window global before the call
// is sufficient.

// A plain constant with no module-level mutable state — safe to import statically even
// though client-api.ts itself is always loaded dynamically below via jest.isolateModulesAsync.
import { CLERK_TOKEN_TIMEOUT_MS } from '../with-timeout';

describe('client-api runtime base URL', () => {
  const fetchMock = jest.fn<Promise<unknown>, [string, RequestInit?]>();

  // jsdom has no Fetch `Response` global; unskipWorkout is a DELETE whose client path
  // only reads res.ok / res.status (204 → returns undefined), so a minimal stub suffices.
  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({ ok: true, status: 204 });
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    delete window.__PUBLIC_CONFIG__;
    jest.resetModules();
  });

  async function importClientApi(): Promise<typeof import('../client-api')> {
    let mod: typeof import('../client-api') | undefined;
    await jest.isolateModulesAsync(async () => {
      mod = await import('../client-api');
    });
    if (!mod) throw new Error('client-api module failed to load');
    return mod;
  }

  function firstCall(): [string, RequestInit] {
    const call = fetchMock.mock.calls[0];
    if (!call) throw new Error('fetch was not called');
    return [call[0], call[1] ?? {}];
  }

  it('prefixes requests with the injected apiUrl', async () => {
    window.__PUBLIC_CONFIG__ = { apiUrl: 'https://injected.example', defaultProgram: '5-3-1' };
    const { unskipWorkout, setAuthTokenGetter } = await importClientApi();
    setAuthTokenGetter(async () => null);

    await unskipWorkout('5-3-1', 1, 2);

    const [url] = firstCall();
    expect(url).toBe('https://injected.example/v1/programs/5-3-1/macrocycles/1/workouts/2/skip');
  });

  it('sends the dev bearer token only for a non-Cloud-Run (http) apiUrl', async () => {
    window.__PUBLIC_CONFIG__ = {
      apiUrl: 'http://localhost:3004',
      defaultProgram: '5-3-1',
      devAuthToken: 'dev-user',
    };
    const { unskipWorkout } = await importClientApi();

    await unskipWorkout('5-3-1', 1, 2);

    const [url, init] = firstCall();
    expect(url).toBe('http://localhost:3004/v1/programs/5-3-1/macrocycles/1/workouts/2/skip');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer dev-user');
  });

  it('omits the dev token on a Cloud Run (https) apiUrl even when one is present', async () => {
    window.__PUBLIC_CONFIG__ = {
      apiUrl: 'https://api.prod.example',
      defaultProgram: '5-3-1',
      devAuthToken: 'dev-user',
    };
    const { unskipWorkout, setAuthTokenGetter } = await importClientApi();
    // A signed-out Clerk session: the getter is registered and has no token (#708).
    setAuthTokenGetter(async () => null);

    await unskipWorkout('5-3-1', 1, 2);

    const [, init] = firstCall();
    expect((init.headers as Record<string, string> | undefined)?.Authorization).toBeUndefined();
  });

  // #708: a page's mount-time read could run before ClerkApiInitializer registered the token
  // getter, and went out with no Authorization header (→ 401 in production on 2026-12-23).
  it('waits for the token getter when a request starts before it is registered', async () => {
    window.__PUBLIC_CONFIG__ = { apiUrl: 'https://api.prod.example', defaultProgram: '5-3-1' };
    const { unskipWorkout, setAuthTokenGetter } = await importClientApi();

    const result = unskipWorkout('5-3-1', 1, 2);
    await Promise.resolve();
    setAuthTokenGetter(async () => 'clerk-token');
    await expect(result).resolves.toBeUndefined();

    const [, init] = firstCall();
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer clerk-token');
  });

  it('reports the wait and sends the request without a token when no getter is registered in time', async () => {
    window.__PUBLIC_CONFIG__ = { apiUrl: 'https://api.prod.example', defaultProgram: '5-3-1' };
    const logClientError = jest.fn();
    let mod: typeof import('../client-api') | undefined;
    await jest.isolateModulesAsync(async () => {
      jest.doMock('../log-client-error', () => ({ ...jest.requireActual('../log-client-error'), logClientError }));
      mod = await import('../client-api');
    });
    if (!mod) throw new Error('client-api module failed to load');
    const { unskipWorkout, AUTH_TOKEN_GETTER_WAIT_MS, AUTH_TOKEN_GETTER_NOT_READY } = mod;

    jest.useFakeTimers();
    try {
      const result = unskipWorkout('5-3-1', 1, 2);
      await jest.advanceTimersByTimeAsync(AUTH_TOKEN_GETTER_WAIT_MS - 1);
      expect(fetchMock).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);
      await expect(result).resolves.toBeUndefined();

      const [, init] = firstCall();
      expect((init.headers as Record<string, string> | undefined)?.Authorization).toBeUndefined();
      expect(logClientError).toHaveBeenCalledTimes(1);
      expect(logClientError.mock.calls[0]?.[0]).toBe(AUTH_TOKEN_GETTER_NOT_READY);
    } finally {
      jest.useRealTimers();
    }
  });

  // #933: getClientAuthHeaders previously awaited the injected Clerk getToken() with no
  // timeout and no try/catch at all — a hang there blocked the request indefinitely, the
  // same externally-observable bug #922/#932 fixed for a hung fetch() itself, just one
  // layer earlier. It must now degrade to "no token" instead of hanging forever.
  it('proceeds without an Authorization header when the Clerk token getter hangs past the timeout', async () => {
    window.__PUBLIC_CONFIG__ = { apiUrl: 'https://api.prod.example', defaultProgram: '5-3-1' };
    const { unskipWorkout, setAuthTokenGetter } = await importClientApi();
    setAuthTokenGetter(() => new Promise<string | null>(() => {})); // never resolves

    jest.useFakeTimers();
    try {
      const result = unskipWorkout('5-3-1', 1, 2);
      await jest.advanceTimersByTimeAsync(CLERK_TOKEN_TIMEOUT_MS);
      await expect(result).resolves.toBeUndefined();

      const [, init] = firstCall();
      expect((init.headers as Record<string, string> | undefined)?.Authorization).toBeUndefined();
    } finally {
      jest.useRealTimers();
    }
  });
});

// #1695: a response that breaks its route's schema is reported once through logClientError, by
// route and field, with nothing from the response body, and the call still rejects.
describe('client-api invalid responses', () => {
  afterEach(() => {
    delete window.__PUBLIC_CONFIG__;
    jest.resetModules();
  });

  it('reports a mismatched response through logClientError without its body', async () => {
    window.__PUBLIC_CONFIG__ = { apiUrl: 'https://api.prod.example', defaultProgram: '5-3-1' };
    const max = { dateUpdated: '2026-12-01', lift: 'Secret Lift', weight: '987', unit: 'lbs' };
    global.fetch = jest
      .fn()
      .mockResolvedValue({ ok: true, status: 200, json: async () => [max] }) as unknown as typeof fetch;
    const logClientError = jest.fn();
    let mod: typeof import('../client-api') | undefined;
    await jest.isolateModulesAsync(async () => {
      jest.doMock('../log-client-error', () => ({ ...jest.requireActual('../log-client-error'), logClientError }));
      mod = await import('../client-api');
    });
    if (!mod) throw new Error('client-api module failed to load');
    mod.setAuthTokenGetter(async () => null);

    await expect(mod.fetchTrainingMaxes('5-3-1')).rejects.toThrow(
      'Unexpected response from GET /programs/:program/training-maxes: [0].weight expected number, got string',
    );
    expect(logClientError).toHaveBeenCalledTimes(1);
    const [operation, error, context] = logClientError.mock.calls[0] as [string, Error, Record<string, unknown>];
    expect(operation).toBe('invalidApiResponse');
    expect(error.name).toBe('ApiResponseError');
    expect(context).toEqual({ route: 'GET /programs/:program/training-maxes', field: '[0].weight' });
    const reported = JSON.stringify(context) + error.message;
    expect(reported).not.toContain('Secret Lift');
    expect(reported).not.toContain('987');
  });
});
