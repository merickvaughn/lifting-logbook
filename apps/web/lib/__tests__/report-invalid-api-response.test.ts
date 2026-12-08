// The web server's report of a response that breaks its schema (#1695): a log line and an ERROR
// span naming the route and the field, with none of the response's values.
import { ApiResponseError } from '@lifting-logbook/api-client';

const span = {
  setAttribute: jest.fn(),
  recordException: jest.fn(),
  setStatus: jest.fn(),
  end: jest.fn(),
};
const startSpan = jest.fn((_name: string) => span);

jest.mock('@opentelemetry/api', () => ({
  SpanStatusCode: { ERROR: 2 },
  trace: { getTracer: () => ({ startSpan }) },
}));

import { reportInvalidApiResponse } from '../report-invalid-api-response';

describe('reportInvalidApiResponse', () => {
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => errorSpy.mockRestore());

  it('logs the error and ends an ERROR span carrying the route and the field', () => {
    const error = new ApiResponseError('GET /programs/:program/lift-records', '[2].notes', 'expected string, got number');
    reportInvalidApiResponse(error);

    expect(errorSpy).toHaveBeenCalledWith(
      '[api-response] Unexpected response from GET /programs/:program/lift-records: [2].notes expected string, got number',
    );
    expect(startSpan).toHaveBeenCalledWith('api.response.invalid');
    expect(span.setAttribute).toHaveBeenCalledWith('api.route', 'GET /programs/:program/lift-records');
    expect(span.setAttribute).toHaveBeenCalledWith('api.field', '[2].notes');
    expect(span.setStatus).toHaveBeenCalledWith({ code: 2, message: error.message });
    expect(span.end).toHaveBeenCalledTimes(1);
  });
});
