import { HttpException, HttpStatus, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import rateLimit, { type RateLimitPluginOptions } from '@fastify/rate-limit';
import type { FastifyRequest } from 'fastify';
import type { ApiErrorBody, RateLimitedErrorCode } from '@lifting-logbook/types';
import { bearerToken } from './auth/bearer-token';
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
 * per address is twice that. See ADR-054 for the figures.
 */
export const RATE_LIMIT_DEFAULTS: RateLimitOptions = {
  userMax: 300,
  addressMax: 120,
  windowMs: 60_000,
};

/** Paths never limited: the deploy pipeline and uptime checks probe them. */
const EXEMPT_PATHS = new Set(['/health', '/readyz', '/version']);
const EXEMPT_KEY = 'exempt';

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
export function clientAddress(req: FastifyRequest): string {
  const forwarded = req.headers['x-forwarded-for'];
  const list = Array.isArray(forwarded) ? forwarded.join(',') : forwarded;
  const last = list?.split(',').pop()?.trim();
  return last || req.ip;
}

/**
 * Registers @fastify/rate-limit. It runs as an onRequest hook, before Nest's guards, so it
 * verifies the token itself to key by user: an unverified `sub` would let anyone spend another
 * lifter's allowance. The verify is a local JWT signature check (the Clerk adapter makes no
 * network call per request), and AuthGuard repeats it.
 */
export async function registerRateLimit(
  app: NestFastifyApplication,
  options: RateLimitOptions,
): Promise<void> {
  let authProvider: IAuthProvider | undefined;
  try {
    // Through ModuleRef: a failed `app.get` exits the process (Nest's abortOnError).
    authProvider = app.get(ModuleRef).get<IAuthProvider>(AUTH_PROVIDER, { strict: false });
  } catch {
    // A spec's probe module without AuthModule: every request is keyed by address.
  }
  const logger = new Logger('RateLimit');

  const pluginOptions: RateLimitPluginOptions = {
    timeWindow: options.windowMs,
    max: (_req, key) => (key.startsWith('user:') ? options.userMax : options.addressMax),
    keyGenerator: async (req) => {
      if (EXEMPT_PATHS.has(pathOf(req))) return EXEMPT_KEY;
      const token = bearerToken(req.headers);
      if (token && authProvider) {
        try {
          return `user:${(await authProvider.verifyToken(token)).id}`;
        } catch {
          // A bad token counts against the address, so a flood of them is limited too.
        }
      }
      return `address:${clientAddress(req)}`;
    },
    allowList: (_req, key) => key === EXEMPT_KEY,
    onExceeded: (req, key) => {
      const [kind, ...rest] = key.split(':');
      const who = rest.join(':');
      logger.warn({
        msg: 'Rate limit exceeded',
        ...(kind === 'user' ? { userId: who } : { address: who }),
        route: `${req.method} ${req.routeOptions.url ?? pathOf(req)}`,
      });
    },
    // Thrown from the hook; Nest's error handler sends an HttpException's response as the body.
    errorResponseBuilder: (_req, context) => {
      const body: ApiErrorBody<RateLimitedErrorCode> = {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        error: 'Too Many Requests',
        message: `Too many requests. Retry in ${context.after}.`,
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
