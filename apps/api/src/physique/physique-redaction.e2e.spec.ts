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
// As in measurements/body-fat-redaction.e2e.spec.ts: Jest loads `http` before this file runs, so
// apply the instrumentation's `http` patch to the loaded module directly.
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
import type { PhysiqueResponse } from '@lifting-logbook/types';
import { AppModule, pinoHttpOptions } from '../app.module';
import { createTestApp } from '../testing/create-test-app';

/**
 * #2275: measurements, age and the Physique settings are health data. This saves an age and
 * settings, records measurements and reads GET /physique over a real socket, with the real
 * pino-http options and the HTTP auto-instrumentation, and checks no value, no age and no setting
 * reaches a log line or a span attribute. Spans and logs carry counts only.
 */

const LEFT = '38.417';
const RIGHT = '40.583';
const WAIST = '81.269';
const SHOULDERS = '121.937';
const AGE = 47;
const THRESHOLD = '2.375';
const SHARE = '87.625';
const rawLines: string[] = [];
const capture = new Writable({
  write(chunk: Buffer, _enc, callback) {
    rawLines.push(chunk.toString());
    callback();
  },
});

describe('Physique redaction (#2275, e2e, in-memory adapters)', () => {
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
          headers: { authorization: 'Bearer physique-redaction-e2e', 'content-type': 'application/json' },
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

  it('keeps measurement values, the age and the settings out of every log line and span', async () => {
    // The request lines go to the pino stream; the controllers' own lines through Nest's Logger.
    const log = jest.spyOn(Logger.prototype, 'log');
    const settings = await send('PATCH', '/users/me/settings/physique?today=2026-12-14', {
      age: AGE,
      settings: {
        leftRight: { thresholdPercent: Number(THRESHOLD) },
        frame: { sharePercent: Number(SHARE) },
        ratio: { bands: { shoulders_to_waist: { min: 1.618 } } },
      },
    });
    expect(settings.status).toBe(200);
    expect((await send('GET', '/users/me/settings/physique')).status).toBe(200);
    const put = await send('PUT', '/measurements/2026-12-01', {
      values: [
        { kind: 'upper_arm', side: 'left', value: Number(LEFT), unit: 'cm' },
        { kind: 'upper_arm', side: 'right', value: Number(RIGHT), unit: 'cm' },
        { kind: 'natural_waist', value: Number(WAIST), unit: 'cm' },
        { kind: 'shoulders', value: Number(SHOULDERS), unit: 'cm' },
      ],
    });
    expect(put.status).toBe(204);
    const read = await send('GET', '/physique?today=2026-12-14');
    expect(read.status).toBe(200);
    const physique = JSON.parse(read.body) as PhysiqueResponse;
    // Both findings exist, so their computed numbers are in the response to look for.
    const gap = String(physique.checks.leftRight.findings[0]?.differencePercent);
    const ratio = String(physique.checks.ratio.findings[0]?.value);
    expect(gap).not.toBe('undefined');
    expect(ratio).not.toBe('undefined');

    const logs = [...rawLines, ...log.mock.calls.map((call) => JSON.stringify(call))].join('\n');
    log.mockRestore();
    expect(logs).toContain('Physique read');
    expect(logs).toContain('Physique settings saved');
    const spans = JSON.stringify(exporter.getFinishedSpans().map((span) => span.attributes));
    expect(spans).toContain('/physique');
    // The counts the span does carry.
    expect(spans).toContain('"physique.findings":2');
    for (const secret of [LEFT, RIGHT, WAIST, SHOULDERS, THRESHOLD, SHARE, '1.618', gap, ratio]) {
      expect([secret, logs.includes(secret)]).toEqual([secret, false]);
      expect([secret, spans.includes(secret)]).toEqual([secret, false]);
    }
    // The age is a small whole number that response times and lengths can hold too, so look for it
    // under its name, and for the setting names that would carry the settings' values.
    for (const text of [logs, spans]) {
      expect(text).not.toMatch(/"age"|\bage=|ageSetOn/);
      expect(text).not.toMatch(/thresholdPercent|sharePercent|shoulders_to_waist|windowMonths/);
    }
  });
});
