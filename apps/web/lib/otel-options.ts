import type { Configuration } from '@vercel/otel';
import { callbackSpanScrubber } from './scrub-callback-span';

/**
 * What instrumentation.ts hands to `registerOTel`. Built here so a test can check the span
 * scrubber is registered, and ahead of the exporter's processor (`'auto'`): the callback's query
 * must be gone before that processor sees the span (#1433, ADR-047 decision 26).
 */
export function buildOtelOptions(deploymentEnvironment: string): Configuration {
  return {
    serviceName: 'lifting-logbook-web',
    attributes: {
      'deployment.environment.name': deploymentEnvironment,
    },
    spanProcessors: [callbackSpanScrubber, 'auto'],
    // Record every request and let the collector's tail sampling decide what to keep (ADR-020).
    // Without this, @vercel/otel resolves to OTel's default `parentbased_always_on` and obeys the
    // `traceparent` that Cloud Run's front end stamps on each request, which says "not sampled"
    // (-00) for most of them. Those traces, including the ERROR span /api/client-errors records,
    // were never recorded (#1536, #1537). The API made the same change in #1343. `always_on`
    // still joins the incoming trace. An operator who sets OTEL_TRACES_SAMPLER keeps that choice:
    // `'auto'` makes @vercel/otel read the variable itself.
    traceSampler: process.env.OTEL_TRACES_SAMPLER ? 'auto' : 'always_on',
  };
}
