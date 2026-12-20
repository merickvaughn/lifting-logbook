import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { TestingModule } from '@nestjs/testing';
import { Logger } from 'nestjs-pino';
// Imported here, so AppModule's whole import graph loads when the spec file loads, which Jest
// doesn't time. Loaded inside createTestApp instead, it ran in the spec's beforeAll and took up to
// 45 s of that hook's 30 s on a loaded Windows machine (#2122); app boot itself took under 5 s.
// create-test-app.spec.ts fails if the import moves back into the function.
import { AppModule } from '../app.module';
import { configureApp, ConfigureAppOptions } from '../configure-app';

export interface CreateTestAppOptions extends ConfigureAppOptions {
  /**
   * Route Nest's own logs through nestjs-pino, as main.ts does. Off by default: specs build
   * apps with `logger: false` to keep test output quiet. The module must import LoggerModule.
   */
  pinoLogger?: boolean;
}

/**
 * Builds a Nest app with the same global setup as production, through `configureApp`, then
 * initializes it. `module` is a module class (AppModule by default) or a compiled
 * `TestingModule` for a spec that overrides providers. Specs use this rather than building an
 * app and registering filters or pipes themselves (#1657).
 */
export async function createTestApp(
  module?: Parameters<typeof NestFactory.create>[0] | TestingModule,
  {
    pinoLogger = false,
    // Specs send hundreds of requests as one user, so the production limits (or a low one set
    // in apps/api/.env for manual testing) would 429 them; rate-limit.e2e.spec.ts passes its own.
    rateLimit = { userMax: 1_000_000, addressMax: 1_000_000, windowMs: 60_000 },
    ...configureOptions
  }: CreateTestAppOptions = {},
): Promise<NestFastifyApplication> {
  const nestOptions = pinoLogger ? { bufferLogs: true } : { logger: false as const };
  const entry = module ?? AppModule;
  const app =
    entry instanceof TestingModule
      ? entry.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), nestOptions)
      : await NestFactory.create<NestFastifyApplication>(entry, new FastifyAdapter(), nestOptions);
  if (pinoLogger) app.useLogger(app.get(Logger));
  await configureApp(app, { ...configureOptions, rateLimit });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}
