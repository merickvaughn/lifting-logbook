import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { TestingModule } from '@nestjs/testing';
import { Logger } from 'nestjs-pino';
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
  module: Parameters<typeof NestFactory.create>[0] | TestingModule = AppModule,
  { pinoLogger = false, ...configureOptions }: CreateTestAppOptions = {},
): Promise<NestFastifyApplication> {
  const nestOptions = pinoLogger ? { bufferLogs: true } : { logger: false as const };
  const app =
    module instanceof TestingModule
      ? module.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), nestOptions)
      : await NestFactory.create<NestFastifyApplication>(module, new FastifyAdapter(), nestOptions);
  if (pinoLogger) app.useLogger(app.get(Logger));
  await configureApp(app, configureOptions);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}
