// Reports an API response that breaks its schema on the web app's server (#1695): server
// components and server actions read most of the logging path, and a page that catches the error
// would otherwise drop it. Records the route and the field, never the response itself, which can
// carry the lifter's notes. The browser client reports through logClientError instead.
import { SpanStatusCode, trace } from '@opentelemetry/api';
import type { ApiResponseError } from '@lifting-logbook/api-client';

export function reportInvalidApiResponse(error: ApiResponseError): void {
  console.error(`[api-response] ${error.message}`);
  const span = trace.getTracer('web-api-client').startSpan('api.response.invalid');
  span.setAttribute('api.route', error.route);
  span.setAttribute('api.field', error.field);
  span.recordException({ name: error.name, message: error.message });
  span.setStatus({ code: SpanStatusCode.ERROR, message: error.message });
  span.end();
}
