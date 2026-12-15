import { Controller, Get, Logger, Module, UnauthorizedException } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { AuthModule } from './auth/auth.module';
import { Public } from './auth/public.decorator';
import * as userTagModule from './auth/user-tag';
import { corsOptions, resolveCorsOrigins } from './cors.config';
import type { IAuthProvider } from './ports/auth';
import { AUTH_PROVIDER } from './ports/tokens';
import { createTestApp } from './testing/create-test-app';

// The rate limit configureApp registers (#1693), through the real AuthGuard and DevAuthProvider,
// which takes the bearer token as the user id. The probe controller stands in for the app's
// routes so the spec needs no database.
@Controller()
class RateLimitProbeController {
  @Get('probe')
  probe() {
    return { ok: true };
  }

  @Public()
  @Get('open')
  open() {
    return { ok: true };
  }

  @Public()
  @Get('health')
  health() {
    return { status: 'ok' };
  }

  @Public()
  @Get('readyz')
  readyz() {
    return { status: 'ok' };
  }

  @Public()
  @Get('version')
  version() {
    return { gitSha: 'test' };
  }
}

@Module({ imports: [AuthModule], controllers: [RateLimitProbeController] })
class RateLimitProbeModule {}

const USER_MAX = 3;
const ADDRESS_MAX = 2;
const ORIGIN = 'https://liftinglogbook.com';
// jest.env.setup.js freezes CLERK_SECRET_KEY at '', so the user-tag key is stubbed (#1759).
const USER_TAG_KEY = 'a'.repeat(64);

describe('API rate limit (#1693)', () => {
  let app: NestFastifyApplication;
  let warn: jest.SpyInstance;

  beforeEach(async () => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(userTagModule, 'userTagKeyFromEnv').mockReturnValue(USER_TAG_KEY);
    app = await createTestApp(RateLimitProbeModule, {
      rateLimit: { userMax: USER_MAX, addressMax: ADDRESS_MAX, windowMs: 60_000 },
      cors: corsOptions(resolveCorsOrigins(undefined, 'production')),
    });
    // Nest warns while it boots when a module takes over 10 ms to serialize, as on a busy CI
    // runner (#2434). Only what the rate limiter logs counts here.
    warn.mockClear();
  });

  afterEach(async () => {
    await app.close();
    jest.restoreAllMocks();
  });

  function get(url: string, headers: Record<string, string> = {}) {
    return app.getHttpAdapter().getInstance().inject({ method: 'GET', url, headers });
  }

  const asUser = (id: string) => ({ authorization: `Bearer ${id}` });

  it('answers 429 with Retry-After and the error body once a user is over the limit', async () => {
    for (let i = 0; i < USER_MAX; i++) {
      expect((await get('/probe', asUser('lifter-a'))).statusCode).toBe(200);
    }

    const res = await get('/probe', { ...asUser('lifter-a'), origin: ORIGIN });

    expect(res.statusCode).toBe(429);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    expect(res.json()).toEqual({
      statusCode: 429,
      error: 'Too Many Requests',
      code: 'rate-limited',
      message: expect.stringMatching(/^Too many requests\. Retry in \d+ seconds\.$/),
    });
    // A browser can read the 429, and its Retry-After, only with these CORS headers.
    expect(res.headers['access-control-allow-origin']).toBe(ORIGIN);
    expect(res.headers['access-control-expose-headers']).toBe('Retry-After, Idempotent-Replayed');
  });

  it('does not limit another user', async () => {
    for (let i = 0; i <= USER_MAX; i++) await get('/probe', asUser('lifter-a'));
    expect((await get('/probe', asUser('lifter-a'))).statusCode).toBe(429);

    for (let i = 0; i < USER_MAX; i++) {
      expect((await get('/probe', asUser('lifter-b'))).statusCode).toBe(200);
    }
  });

  it('logs a limited user once per window at warn, with the user tag and route, and no id or token', async () => {
    for (let i = 0; i < USER_MAX + 4; i++) await get('/probe?x=1', asUser('lifter-a'));

    expect(warn).toHaveBeenCalledTimes(1);
    const [entry] = warn.mock.calls[0];
    expect(entry).toEqual({
      msg: 'Rate limit exceeded',
      limited: 'user',
      user_tag: userTagModule.userTag('lifter-a', USER_TAG_KEY),
      route: 'GET /probe',
    });
    expect(JSON.stringify(warn.mock.calls)).not.toContain('lifter-a');
    expect(JSON.stringify(warn.mock.calls)).not.toContain('Bearer');
  });

  it('limits unauthenticated requests per address, logging the address', async () => {
    const from = (address: string) => ({ 'x-forwarded-for': `203.0.113.9, ${address}` });
    for (let i = 0; i < ADDRESS_MAX; i++) {
      expect((await get('/open', from('198.51.100.1'))).statusCode).toBe(200);
    }
    expect((await get('/open', from('198.51.100.1'))).statusCode).toBe(429);
    // The last X-Forwarded-For entry is the address; the forgeable first one is ignored.
    expect((await get('/open', from('198.51.100.2'))).statusCode).toBe(200);

    expect(warn.mock.calls[0][0]).toEqual({
      msg: 'Rate limit exceeded',
      address: '198.51.100.1',
      route: 'GET /open',
    });
  });

  it('counts a request with a bad token against its address', async () => {
    // DevAuthProvider accepts any non-empty token, so make verification fail outright.
    const provider = app.get<IAuthProvider>(AUTH_PROVIDER);
    jest.spyOn(provider, 'verifyToken').mockRejectedValue(new UnauthorizedException());

    for (let i = 0; i < ADDRESS_MAX; i++) {
      expect((await get('/probe', asUser('forged'))).statusCode).toBe(401);
    }
    expect((await get('/probe', asUser('forged'))).statusCode).toBe(429);
    expect(warn.mock.calls[0][0]).toMatchObject({ address: '127.0.0.1' });
  });

  it('stops verifying for an address after addressMax failed verifies in the window', async () => {
    // A verify can call Clerk (#1753), so a flood of bad tokens must not keep reaching it.
    const provider = app.get<IAuthProvider>(AUTH_PROVIDER);
    const verify = jest.spyOn(provider, 'verifyToken').mockRejectedValue(new UnauthorizedException());

    for (let i = 0; i < ADDRESS_MAX + 5; i++) await get('/probe', asUser('forged'));

    // The limiter and AuthGuard each verify the ADDRESS_MAX requests let through; the rest, over
    // the address's limit, reach neither.
    expect(verify).toHaveBeenCalledTimes(ADDRESS_MAX * 2);
  });

  it('counts a Google identity token against the address without verifying it', async () => {
    // The sheet-mirror task and the web server send these; they never name a lifter.
    const provider = app.get<IAuthProvider>(AUTH_PROVIDER);
    const verify = jest.spyOn(provider, 'verifyToken');
    const claims = Buffer.from(JSON.stringify({ iss: 'https://accounts.google.com', sub: '1' })).toString(
      'base64url',
    );
    const google = { authorization: `Bearer eyJhbGciOiJSUzI1NiJ9.${claims}.sig` };

    for (let i = 0; i < ADDRESS_MAX; i++) {
      expect((await get('/open', google)).statusCode).toBe(200);
    }
    expect((await get('/open', google)).statusCode).toBe(429);
    expect(verify).not.toHaveBeenCalled();
  });

  it('counts the addresses of one IPv6 /64 together', async () => {
    const from = (address: string) => ({ 'x-forwarded-for': address });
    for (let i = 0; i < ADDRESS_MAX; i++) {
      expect((await get('/open', from(`2001:db8:1:2::${i + 1}`))).statusCode).toBe(200);
    }
    expect((await get('/open', from('2001:db8:1:2::ff'))).statusCode).toBe(429);
    expect((await get('/open', from('2001:db8:1:3::1'))).statusCode).toBe(200);
  });

  it('never limits /health, /readyz or /version', async () => {
    for (let i = 0; i < ADDRESS_MAX + 3; i++) {
      expect((await get('/health')).statusCode).toBe(200);
      expect((await get('/readyz')).statusCode).toBe(200);
      expect((await get('/version')).statusCode).toBe(200);
    }
    expect(warn).not.toHaveBeenCalled();
  });
});
