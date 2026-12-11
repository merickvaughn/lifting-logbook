// Set before any other imports so the production otel.ts does not start its own SDK.
process.env.OTEL_SDK_AUTOSTART = 'false';
process.env.OTEL_SDK_DISABLED = 'true';

import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import { InMemorySpanExporter, SimpleSpanProcessor } from '@opentelemetry/sdk-trace-base';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import http from 'node:http';

const exporter = new InMemorySpanExporter();
const tracerProvider = new NodeTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] });
tracerProvider.register();
// As in supplements/catalog-lookup-redaction.e2e.spec.ts: Jest loads `http` before this file runs,
// so apply the instrumentation's `http` patch to the loaded module directly.
const instrumentation = new HttpInstrumentation();
instrumentation.setTracerProvider(tracerProvider);
type ModuleDefinition = { name: string; patch?: (exports: unknown) => unknown; unpatch?: (exports: unknown) => void };
const httpDefinition = (instrumentation as unknown as { _modules?: ModuleDefinition[] })._modules?.find((d) => d.name === 'http');
if (!httpDefinition?.patch) throw new Error('HttpInstrumentation has no http module definition');
httpDefinition.patch(http);

import 'reflect-metadata';
import { Writable } from 'stream';
import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PARAMS_PROVIDER_TOKEN } from 'nestjs-pino';
import type { BodyFatHistoryResponse } from '@lifting-logbook/types';
import { AppModule, pinoHttpOptions } from '../app.module';
import { createTestApp } from '../testing/create-test-app';

/**
 * #2071: body fat and the body-fat formula are health data. This records a reading, chooses a
 * formula and reads the calculated history over a real socket, with the real pino-http options and
 * the HTTP auto-instrumentation, and checks no value and no formula reaches a log line or a span.
 */

const RECORDED = '23.457';
const WAIST = '33.719';
const NECK = '15.083';
const HEIGHT = '69.871';
const rawLines: string[] = [];
const capture = new Writable({
  write(chunk: Buffer, _enc, callback) {
    rawLines.push(chunk.toString());
    callback();
  },
});

describe('Body-fat redaction (#2071, e2e, in-memory adapters)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PARAMS_PROVIDER_TOKEN)
      .useValue({ pinoHttp: [pinoHttpOptions, capture] })
      .compile();
    app = await createTestApp(moduleRef);
    await app.listen(0, '127.0.0.1');
  });

  afterAll(async () => {
    await app.close();
    // `http` is shared by every suite this worker runs next, so take the patch back off.
    httpDefinition.unpatch?.(http);
    await tracerProvider.shutdown();
  });

  // Takes the Logger spy back off even when an assertion fails before the test restores it.
  afterEach(() => jest.restoreAllMocks());

  const send = (method: string, path: string, body?: unknown) => {
    const { port } = app.getHttpServer().address() as { port: number };
    return new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          method,
          path,
          headers: { authorization: 'Bearer body-fat-redaction-e2e', 'content-type': 'application/json' },
        },
        (res) => {
          let data = '';
          res.on('data', (chunk) => (data += chunk));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body: data }));
        },
      );
      req.on('error', reject);
      req.end(body === undefined ? undefined : JSON.stringify(body));
    });
  };

  it('keeps body-fat values and the formula out of every log line and span', async () => {
    // The request lines go to the pino stream; the controllers' own lines through Nest's Logger.
    const log = jest.spyOn(Logger.prototype, 'log');
    expect((await send('PATCH', '/users/me/settings', { bodyFatFormula: 'female' })).status).toBe(200);
    const put = await send('PUT', '/measurements/2026-11-02', {
      values: [
        { kind: 'body_fat', value: Number(RECORDED), unit: '%', method: 'dexa' },
        { kind: 'height', value: Number(HEIGHT), unit: 'in' },
        { kind: 'neck', value: Number(NECK), unit: 'in' },
        { kind: 'natural_waist', value: Number(WAIST), unit: 'in' },
      ],
    });
    expect(put.status).toBe(204);
    const read = await send('GET', '/measurements/body-fat?method=relative_fat_mass');
    expect(read.status).toBe(200);
    const history = JSON.parse(read.body) as BodyFatHistoryResponse;
    expect(history.formula).toBe('female');
    expect(history.methods).toEqual(['dexa', 'relative_fat_mass']);
    const calculated = String(history.readings[0]?.percent);
    expect(calculated).not.toBe('undefined');

    const logs = [...rawLines, ...log.mock.calls.map((call) => JSON.stringify(call))].join('\n');
    log.mockRestore();
    expect(logs).toContain('Body-fat history read');
    expect(logs).toContain('/measurements/body-fat');
    const spans = JSON.stringify(exporter.getFinishedSpans().map((span) => span.attributes));
    expect(spans).toContain('/measurements/body-fat');
    for (const secret of [RECORDED, WAIST, NECK, HEIGHT, calculated, 'female']) {
      expect(logs).not.toContain(secret);
      expect(spans).not.toContain(secret);
    }
  });
});
