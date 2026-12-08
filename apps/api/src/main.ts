// MUST be the first import. otel.ts starts the OpenTelemetry NodeSDK, which
// uses require-in-the-middle to patch http, pg, @prisma/client, etc. Any module
// that pulls those in before this line will not be instrumented. Do not let an
// import sorter (ESLint sort-imports / Prettier organize-imports) move it.
import './otel';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { configureApp } from './configure-app';

async function bootstrap() {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter(),
    { bufferLogs: false },
  );
  // The logger stays here rather than in configureApp: specs build apps with `logger: false`
  // and from modules that don't import nestjs-pino's LoggerModule.
  app.useLogger(app.get(Logger));
  await configureApp(app);
  const port = parseInt(process.env.PORT ?? '3004', 10);
  await app.listen(port, '0.0.0.0');
}

bootstrap();
