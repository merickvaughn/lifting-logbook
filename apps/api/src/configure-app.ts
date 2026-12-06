import { ValidationPipe } from '@nestjs/common';
import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';
import { HttpAdapterHost } from '@nestjs/core';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import multipart from '@fastify/multipart';
import { corsOptions } from './cors.config';
import { DomainConflictFilter } from './common/filters/conflict.filter';
import { DomainNotFoundFilter } from './common/filters/not-found.filter';
import { PrismaTransactionTimeoutFilter } from './common/filters/transaction-timeout.filter';
import { MAX_IMPORT_FILE_BYTES } from './programs/import-file.util';
import { VALIDATION_PIPE_OPTIONS } from './validation-pipe.config';

export interface ConfigureAppOptions {
  /**
   * CORS options for `app.enableCors`. Defaults to `corsOptions()`, the allowlist for this
   * environment. `main.ts` never passes it: it's for `cors.preflight.spec.ts`, which tests
   * against the deployed allowlist.
   */
  cors?: CorsOptions;
}

/**
 * Applies every app-wide setting: the multipart parser, the global exception filters, the
 * validation pipe and CORS. `main.ts` calls it, and so does the test helper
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
    new PrismaTransactionTimeoutFilter(httpAdapter),
  );
  app.useGlobalPipes(new ValidationPipe(VALIDATION_PIPE_OPTIONS));
  // Browser → API calls are cross-origin (ADR-028/ADR-032): the web app calls the API's
  // external URL directly from the browser, so without these CORS headers the browser blocks
  // every client-side write. enableCors registers @fastify/cors, which also answers the
  // preflight OPTIONS. See cors.config.ts for the allowlist and its rationale.
  app.enableCors(options.cors ?? corsOptions());
}
