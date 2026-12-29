import { ValidationPipe, VERSION_NEUTRAL, VersioningType } from '@nestjs/common';
import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';
import { HttpAdapterHost } from '@nestjs/core';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import multipart from '@fastify/multipart';
import { corsOptions } from './cors.config';
import { DomainConflictFilter } from './common/filters/conflict.filter';
import { GoogleSheetErrorFilter } from './common/filters/google-sheet-error.filter';
import { DomainNotFoundFilter } from './common/filters/not-found.filter';
import { RequestErrorFilter } from './common/filters/request-error.filter';
import { PrismaTransactionTimeoutFilter } from './common/filters/transaction-timeout.filter';
import { ImportErrorFilter } from './programs/import-error.filter';
import { MAX_IMPORT_FILE_BYTES } from './programs/import-file.util';
import { rateLimitOptionsFromEnv, RateLimitOptions, registerRateLimit } from './rate-limit';
import { VALIDATION_PIPE_OPTIONS } from './validation-pipe.config';

/** The current API version: routes are served under `/v1/`. `packages/api-client` matches it. */
export const API_VERSION = '1';

export interface ConfigureAppOptions {
  /**
   * CORS options for `app.enableCors`. Defaults to `corsOptions()`, the allowlist for this
   * environment. `main.ts` never passes it: it's for `cors.preflight.spec.ts`, which tests
   * against the deployed allowlist.
   */
  cors?: CorsOptions;
  /** Rate limits. Defaults to `rateLimitOptionsFromEnv()`; specs pass small ones. */
  rateLimit?: RateLimitOptions;
}

/**
 * Applies every app-wide setting: the multipart parser, the global exception filters, the
 * validation pipe, CORS and the rate limit. `main.ts` calls it, and so does the test helper
 * `testing/create-test-app.ts`, so specs run against the setup production uses (#1657).
 * Add a new global setting here, not in `main.ts` or a spec.
 */
export async function configureApp(
  app: NestFastifyApplication,
  options: ConfigureAppOptions = {},
): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await app.register(multipart as any, { limits: { fileSize: MAX_IMPORT_FILE_BYTES, files: 1 } });
  // PrismaTransactionTimeoutFilter extends BaseExceptionFilter, so it needs the
  // HTTP adapter to delegate non-P2028 Prisma errors to the framework default.
  const { httpAdapter } = app.get(HttpAdapterHost);
  app.useGlobalFilters(
    new DomainNotFoundFilter(),
    new DomainConflictFilter(),
    new RequestErrorFilter(),
    new GoogleSheetErrorFilter(),
    new ImportErrorFilter(),
    new PrismaTransactionTimeoutFilter(httpAdapter),
  );
  app.useGlobalPipes(new ValidationPipe(VALIDATION_PIPE_OPTIONS));
  // React Native's fetch (whatwg-fetch) appends a `_=<time>` cache-buster to every GET sent with
  // `cache: 'no-store'`, which the api-client sends. A query DTO refuses unknown properties, so
  // the mobile app's sets download failed with "property _ should not exist" (#3233). The value
  // means nothing to a route, so it's dropped before any route reads the query.
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('preValidation', async (request: { query: unknown }) => {
      if (request.query && typeof request.query === 'object') delete (request.query as Record<string, unknown>)._;
    });
  // Every route is served under /v<API_VERSION>/ (ADR-052, #1658), so a mobile build that can't
  // be made to upgrade keeps the shapes it was built against. VERSION_NEUTRAL also serves each
  // route at its old unversioned path, for browser tabs still running a web bundle from before
  // the deploy; #1709 removes it. Controllers that stay unversioned, by `version: VERSION_NEUTRAL`:
  //   - health/health.controller.ts: /health, /readyz, /version (probes and deploy smoke tests)
  //   - supplement-sheet-mirror.controller.ts: /internal/supplement-sheet-mirror (Cloud Tasks)
  app.enableVersioning({
    type: VersioningType.URI,
    defaultVersion: [API_VERSION, VERSION_NEUTRAL],
  });
  // Browser → API calls are cross-origin (ADR-028/ADR-032): the web app calls the API's
  // external URL directly from the browser, so without these CORS headers the browser blocks
  // every client-side write. enableCors registers @fastify/cors, which also answers the
  // preflight OPTIONS. See cors.config.ts for the allowlist and its rationale.
  app.enableCors(options.cors ?? corsOptions());
  // Per user, or per address for unauthenticated requests (#1693, ADR-054).
  await registerRateLimit(app, options.rateLimit ?? rateLimitOptionsFromEnv());
}
