// Child process for otel-sampler.test.ts. @vercel/otel ships ESM only, which this repo's Jest
// (CommonJS) can't load, so the test runs the real registerOTel here and reads the result from
// stdout. argv[2] is the `traceSampler` value buildOtelOptions() returned.
import { context, trace, TraceFlags } from '@opentelemetry/api';
import { InMemorySpanExporter, SimpleSpanProcessor } from '@opentelemetry/sdk-trace-base';
import { registerOTel } from '@vercel/otel';

const [traceId, spanId] = [process.argv[3], process.argv[4]];
const exporter = new InMemorySpanExporter();
registerOTel({
  serviceName: 'otel-sampler-child',
  // null means buildOtelOptions() set no sampler, so @vercel/otel picks its own default.
  traceSampler: JSON.parse(process.argv[2]) ?? undefined,
  spanProcessors: [new SimpleSpanProcessor(exporter)],
});

const parent = trace.setSpanContext(context.active(), {
  traceId,
  spanId,
  traceFlags: TraceFlags.NONE,
  isRemote: true,
});
const span = trace.getTracer('test').startSpan('client.mutation.error', {}, parent);
const recording = span.isRecording();
span.end();

const [exported] = exporter.getFinishedSpans();
process.stdout.write(
  JSON.stringify({
    recording,
    exported: exported
      ? {
          traceId: exported.spanContext().traceId,
          parentSpanId: exported.parentSpanId,
          sampled: (exported.spanContext().traceFlags & TraceFlags.SAMPLED) === TraceFlags.SAMPLED,
        }
      : null,
  }),
);
