import { HttpException, HttpStatus, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import rateLimit, { type RateLimitPluginOptions } from '@fastify/rate-limit';
import type { FastifyRequest } from 'fastify';
import { isIPv6 } from 'node:net';
import type { ApiErrorBody, RateLimitedErrorCode } from '@lifting-logbook/types';
import { bearerToken } from './auth/bearer-token';
import { userTag, userTagKeyFromEnv } from './auth/user-tag';
import type { IAuthProvider } from './ports/auth';
import { AUTH_PROVIDER } from './ports/tokens';

/**
 * Requests allowed per window, per key (#1693, ADR-054). A request with a token that verifies is
 * counted against its user; any other request (a public route, a missing or bad token) against
 * the client address.
 */
export interface RateLimitOptions {
  userMax: number;
  addressMax: number;
  windowMs: number;
}

/**
 * The defaults, from 30 days of Cloud Run request logs (2026-11-06 to 2026-12-06, probes
 * excluded): the busiest minute was 66 requests in production and 85 in staging, the staging
 * figure being the integration tests. 300 per user is 3.5 times the staging peak. Unauthenticated
 * traffic is the sheet-mirror task callback, whose queue dispatches at most 1 a second, so 120
 * per address is twice that. See ADR-054 for the figures; #1752 checks them per user.
 */
export const RATE_LIMIT_DEFAULTS: RateLimitOptions = {
  userMax: 300,
  addressMax: 120,
  windowMs: 60_000,
};

/** Paths never limited: the deploy pipeline and uptime checks probe them. */
export const EXEMPT_PATHS: ReadonlySet<string> = new Set(['/health', '/readyz', '/version']);
const EXEMPT_KEY = 'exempt';

/**
 * Keys each counter holds at most, the oldest dropped first. The plugin's own default is 5,000,
 * few enough that a client cycling through addresses could push every other counter out
 * (including a lifter's) and reset it. An entry is a few hundred bytes, so this is about 10 MB.
 */
const MAX_KEYS = 50_000;

/** Issuers of Google-signed identity tokens, which the sheet-mirror task and web server send. */
const GOOGLE_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);

function positiveInt(name: string, fallback: number, env: NodeJS.ProcessEnv): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer, got "${raw}"`);
  }
  return value;
}

/** Reads the limits from the environment, falling back to {@link RATE_LIMIT_DEFAULTS}. */
export function rateLimitOptionsFromEnv(env: NodeJS.ProcessEnv = process.env): RateLimitOptions {
  return {
    userMax: positiveInt('API_RATE_LIMIT_USER_MAX', RATE_LIMIT_DEFAULTS.userMax, env),
    addressMax: positiveInt('API_RATE_LIMIT_ADDRESS_MAX', RATE_LIMIT_DEFAULTS.addressMax, env),
    windowMs: positiveInt('API_RATE_LIMIT_WINDOW_MS', RATE_LIMIT_DEFAULTS.windowMs, env),
  };
}

/** The request's path, without the query string. */
function pathOf(req: FastifyRequest): string {
  const query = req.url.indexOf('?');
  return query === -1 ? req.url : req.url.slice(0, query);
}

/**
 * The client's address. Cloud Run's front end appends the address it received the request from
 * to X-Forwarded-For, so the last entry is the one a client can't forge; earlier entries are
 * whatever the client sent. Without the header (local dev, tests) it's the socket address.
 */
function clientAddress(req: FastifyRequest): string {
  const forwarded = req.headers['x-forwarded-for'];
  const list = Array.isArray(forwarded) ? forwarded.join(',') : forwarded;
  const last = list?.split(',').pop()?.trim();
  return last || req.ip;
}

/**
 * The address a counter is kept for. One IPv6 client usually holds a whole /64, so counting
 * each address separately would let it pick a new one per request; it's counted per /64. An
 * IPv4 address, and an IPv4 address mapped into IPv6, is counted as itself.
 */
export function addressKey(address: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  if (mapped) return mapped;
  const bare = address.replace(/%.*$/, ''); // without a zone id such as %eth0
  if (!isIPv6(bare)) return address;
  const [head, tail] = bare.split('::');
  const headGroups = head ? head.split(':') : [];
  const tailGroups = tail ? tail.split(':') : [];
  const missing = 8 - headGroups.length - tailGroups.length;
  const groups =
    tail === undefined ? headGroups : [...headGroups, ...Array<string>(missing).fill('0'), ...tailGroups];
  return `${groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(':')}::/64`;
}

/** Whether the token is a Google-signed identity token: it authenticates a service, never a lifter. */
function isGoogleIdentityToken(token: string): boolean {
  const payload = token.split('.')[1];
  if (!payload) return false;
  try {
    const { iss } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { iss?: unknown };
    return typeof iss === 'string' && GOOGLE_ISSUERS.has(iss);
  } catch {
    return false;
  }
}

/** Counts per key within one window, forgetting a key when its window ends. */
class WindowCounts {
  private readonly counts = new Map<string, { count: number; resetAt: number }>();

  constructor(private readonly windowMs: number) {}

  get(key: string, now = Date.now()): number {
    const entry = this.counts.get(key);
    return entry && entry.resetAt > now ? entry.count : 0;
  }

  increment(key: string, now = Date.now()): number {
    const count = this.get(key, now) + 1;
    if (count === 1) {
      this.counts.delete(key);
      if (this.counts.size >= MAX_KEYS) {
        const oldest = this.counts.keys().next();
        if (!oldest.done) this.counts.delete(oldest.value);
      }
      this.counts.set(key, { count, resetAt: now + this.windowMs });
    } else {
      const entry = this.counts.get(key);
      if (entry) entry.count = count;
    }
    return count;
  }
}

/**
 * Registers @fastify/rate-limit. It runs as an onRequest hook, before Nest's guards, so it
 * verifies the token itself to key by user: an unverified `sub` would let anyone spend another
 * lifter's allowance. AuthGuard repeats the verify.
 *
 * A verify is local: Clerk checks the signature with the instance's public key (`CLERK_JWT_KEY`,
 * #1753) and makes no network call. The limiter still doesn't verify a Google identity token (the
 * sheet-mirror task's and the web server's), which never names a lifter, and stops verifying for
 * an address once it has had `addressMax` failed verifies in the window, so a flood of bad tokens
 * costs no signature checks. Its requests then count against the address, which is already over
 * its limit.
 */
export async function registerRateLimit(
  app: NestFastifyApplication,
  options: RateLimitOptions,
): Promise<void> {
  const logger = new Logger('RateLimit');
  let authProvider: IAuthProvider | undefined;
  try {
    // Through ModuleRef: a failed `app.get` exits the process (Nest's abortOnError).
    authProvider = app.get(ModuleRef).get<IAuthProvider>(AUTH_PROVIDER, { strict: false });
  } catch {
    // Only a spec's probe module lacks AuthModule; in the app this would key lifters by address.
    logger.warn('No auth provider: every request is rate-limited per address');
  }
  const failedVerifies = new WindowCounts(options.windowMs);
  const warned = new WindowCounts(options.windowMs);
  const userTagKey = userTagKeyFromEnv();

  const pluginOptions: RateLimitPluginOptions = {
    timeWindow: options.windowMs,
    cache: MAX_KEYS,
    max: (_req, key) => (key.startsWith('user:') ? options.userMax : options.addressMax),
    keyGenerator: async (req) => {
      if (EXEMPT_PATHS.has(pathOf(req))) return EXEMPT_KEY;
      const address = `address:${addressKey(clientAddress(req))}`;
      const token = bearerToken(req.headers);
      if (
        token &&
        authProvider &&
        !isGoogleIdentityToken(token) &&
        failedVerifies.get(address) < options.addressMax
      ) {
        try {
          return `user:${(await authProvider.verifyToken(token)).id}`;
        } catch {
          // A bad token counts against the address, so a flood of them is limited too.
          failedVerifies.increment(address);
        }
      }
      return address;
    },
    allowList: (_req, key) => key === EXEMPT_KEY,
    // The plugin calls this for every request over the limit; one line per key per window is
    // enough, so a client retrying in a loop doesn't fill the logs.
    onExceeded: (req, key) => {
      if (warned.increment(key) > 1) return;
      const [kind, ...rest] = key.split(':');
      const who = rest.join(':');
      logger.warn({
        msg: 'Rate limit exceeded',
        // A user appears only as the keyed tag on the request log line (#1759), never the raw id.
        ...(kind === 'user'
          ? { limited: 'user', ...(userTagKey ? { user_tag: userTag(who, userTagKey) } : {}) }
          : { address: who }),
        route: `${req.method} ${req.routeOptions.url}`,
      });
    },
    // Thrown from the hook; Nest's error handler sends an HttpException's response as the body.
    errorResponseBuilder: (_req, context) => {
      const body: ApiErrorBody<RateLimitedErrorCode> = {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        error: 'Too Many Requests',
        message: `Too many requests. Retry in ${Math.ceil(context.ttl / 1000)} seconds.`,
        code: 'rate-limited',
      };
      return new HttpException(body, HttpStatus.TOO_MANY_REQUESTS);
    },
  };
  // Nest types the instance with its own nested copy of fastify, which lacks the plugins'
  // type augmentations, so the plugin's type doesn't match it (as with multipart in
  // configureApp). The options above are still checked against the plugin's own type.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await app.register(rateLimit as any, pluginOptions);
}
