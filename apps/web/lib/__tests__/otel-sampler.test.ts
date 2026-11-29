/**
 * @jest-environment node
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { buildOtelOptions } from '../otel-options';

// Cloud Run's front end stamps each request with a `traceparent`, mostly "not sampled" (-00).
// The web SDK must still record the request so tail sampling can keep its errors (#1537).
// The real registerOTel runs in a child process (see support/otel-sampler-child.mjs) because
// @vercel/otel is ESM only; the child gets the sampler buildOtelOptions() chose.
const PARENT_TRACE_ID = '75bf2c8efdf627f7d590d261b0519a98';
const PARENT_SPAN_ID = 'd590d261b0519a98';

function runChild(traceSampler: unknown) {
  // OTEL_LOG_LEVEL would make @vercel/otel log to the child's stdout, which carries the result.
  const { OTEL_TRACES_SAMPLER: _sampler, OTEL_LOG_LEVEL: _logLevel, ...env } = process.env;
  const result = spawnSync(
    process.execPath,
    [
      path.join(__dirname, 'support', 'otel-sampler-child.mjs'),
      JSON.stringify(traceSampler ?? null),
      PARENT_TRACE_ID,
      PARENT_SPAN_ID,
    ],
    { env, encoding: 'utf8', cwd: path.join(__dirname, '..', '..') },
  );
  if (result.status !== 0) throw new Error(`child failed: ${result.stderr}`);
  return JSON.parse(result.stdout);
}

describe('web OTel sampler (#1537)', () => {
  const saved = process.env.OTEL_TRACES_SAMPLER;
  afterEach(() => {
    if (saved === undefined) delete process.env.OTEL_TRACES_SAMPLER;
    else process.env.OTEL_TRACES_SAMPLER = saved;
  });

  it('records a span whose remote parent says not sampled, and keeps the parent’s trace', () => {
    delete process.env.OTEL_TRACES_SAMPLER;
    const result = runChild(buildOtelOptions('test').traceSampler);
    expect(result.recording).toBe(true);
    expect(result.exported).toEqual({
      traceId: PARENT_TRACE_ID,
      parentSpanId: PARENT_SPAN_ID,
      sampled: true,
    });
  });

  it('leaves an operator’s explicit OTEL_TRACES_SAMPLER to @vercel/otel', () => {
    process.env.OTEL_TRACES_SAMPLER = 'parentbased_always_on';
    expect(buildOtelOptions('test').traceSampler).toBe('auto');
  });
});
