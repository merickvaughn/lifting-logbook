import type { AddressInfo } from 'node:net';
import { Writable } from 'node:stream';
import { Controller, Get, Module, UseGuards } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { trace, type Span } from '@opentelemetry/api';
import { LoggerModule } from 'nestjs-pino';
import { pinoHttpOptions } from '../app.module';
import { AUTH_PROVIDER } from '../ports/tokens';
import { createTestApp } from '../testing/create-test-app';
import { AuthGuard } from './auth.guard';
import { Public } from './public.decorator';
import * as userTagModule from './user-tag';
import {
  USER_TAG_SPAN_ATTRIBUTE,
  tagRequestUser,
  userTag,
  userTagKeyFromEnv,
} from './user-tag';

function keyFor(clerkSecretKey: string): string {
  const key = userTagKeyFromEnv({ CLERK_SECRET_KEY: clerkSecretKey });
  if (!key) throw new Error('expected a key');
  return key;
}

const KEY = keyFor('sk_test_example');

describe('userTagKeyFromEnv', () => {
  it('derives a key from CLERK_SECRET_KEY without returning the secret itself', () => {
    expect(KEY).toMatch(/^[0-9a-f]{64}$/);
    expect(KEY).not.toContain('sk_test_example');
  });

  it('gives no key when CLERK_SECRET_KEY is unset or empty', () => {
    expect(userTagKeyFromEnv({})).toBeUndefined();
    expect(userTagKeyFromEnv({ CLERK_SECRET_KEY: '' })).toBeUndefined();
  });
});

// spec: quality-11, requirement-207
describe('userTag', () => {
  it('is stable for one user and differs between users', () => {
    expect(userTag('user_a', KEY)).toBe(userTag('user_a', KEY));
    expect(userTag('user_a', KEY)).not.toBe(userTag('user_b', KEY));
  });

  it('depends on the key, so it cannot be recomputed from the id alone', () => {
    const otherKey = keyFor('sk_test_other');
    expect(userTag('user_a', KEY)).not.toBe(userTag('user_a', otherKey));
  });

  it('does not contain the user id', () => {
    expect(userTag('user_a', KEY)).toMatch(/^[0-9a-f]{16}$/);
  });
});

// spec: quality-11, requirement-207
describe('tagRequestUser', () => {
  afterEach(() => jest.restoreAllMocks());

  it('puts the tag on the raw request and the active span', () => {
    const span = { setAttribute: jest.fn() } as unknown as Span;
    jest.spyOn(trace, 'getActiveSpan').mockReturnValue(span);
    const raw: { userTag?: string } = {};

    tagRequestUser({ raw }, 'user_a', KEY);

    expect(raw.userTag).toBe(userTag('user_a', KEY));
    expect(span.setAttribute).toHaveBeenCalledWith(USER_TAG_SPAN_ATTRIBUTE, raw.userTag);
  });

  it('tags nothing when there is no key', () => {
    const span = { setAttribute: jest.fn() } as unknown as Span;
    jest.spyOn(trace, 'getActiveSpan').mockReturnValue(span);
    const raw: { userTag?: string } = {};

    tagRequestUser({ raw }, 'user_a', undefined);

    expect(raw.userTag).toBeUndefined();
    expect(span.setAttribute).not.toHaveBeenCalled();
  });
});

// Sends real requests through AuthGuard, Fastify, nestjs-pino and pino-http, so the tag is checked
// on the `request completed` line the API actually writes: under Fastify pino-http sees the raw
// Node request, not the one the guard is handed.
describe('request completed log line', () => {
  const lines: Array<Record<string, unknown>> = [];
  const capture = new Writable({
    write(chunk: Buffer, _enc, callback) {
      lines.push(JSON.parse(chunk.toString()));
      callback();
    },
  });

  @Controller('probe')
  @UseGuards(AuthGuard)
  class ProbeController {
    @Get('private')
    private() {
      return { ok: true };
    }

    @Public()
    @Get('public')
    public() {
      return { ok: true };
    }
  }

  @Module({
    imports: [LoggerModule.forRoot({ pinoHttp: [pinoHttpOptions, capture] })],
    controllers: [ProbeController],
    providers: [
      AuthGuard,
      // The bearer token is the user id, so each test picks its user.
      { provide: AUTH_PROVIDER, useValue: { verifyToken: async (token: string) => ({ id: token, email: '', provider: 'test' }) } },
    ],
  })
  class ProbeModule {}

  let app: NestFastifyApplication;
  let baseUrl: string;

  beforeAll(async () => {
    // AuthGuard reads the key when it is constructed. jest.env.setup.js freezes CLERK_SECRET_KEY
    // at '', so the key is stubbed rather than set through the environment.
    jest.spyOn(userTagModule, 'userTagKeyFromEnv').mockReturnValue(KEY);
    app = await createTestApp(ProbeModule);
    await app.listen(0, '127.0.0.1');
    const { port } = app.getHttpServer().address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await app.close();
    jest.restoreAllMocks();
  });

  // pino-http logs when the response finishes, which can land just after the client has read it.
  async function logLineFor(url: string, headers: Record<string, string> = {}) {
    const response = await fetch(`${baseUrl}${url}`, { headers });
    expect(response.status).toBe(200);
    const deadline = Date.now() + 2000;
    for (;;) {
      const line = lines.find((entry) => (entry.req as { url?: string } | undefined)?.url === url && entry.res);
      if (line) return line;
      if (Date.now() > deadline) throw new Error(`no request log line for ${url}`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  it('carries the user tag and not the user id for an authenticated request', async () => {
    const line = await logLineFor('/probe/private?a=1', { authorization: 'Bearer user_secret_id' });
    expect(line.msg).toBe('request completed');
    expect(line.user_tag).toBe(userTag('user_secret_id', KEY));
    expect(JSON.stringify(line)).not.toContain('user_secret_id');
  });

  it('gives two users different tags', async () => {
    const first = await logLineFor('/probe/private?b=1', { authorization: 'Bearer user_one' });
    const second = await logLineFor('/probe/private?b=2', { authorization: 'Bearer user_two' });
    expect(first.user_tag).toBe(userTag('user_one', KEY));
    expect(second.user_tag).toBe(userTag('user_two', KEY));
    expect(first.user_tag).not.toBe(second.user_tag);
  });

  it('has no user tag for a @Public() request', async () => {
    const line = await logLineFor('/probe/public?c=1');
    expect(line).not.toHaveProperty('user_tag');
  });
});
