import { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { BodyMeasurementResponse, BodyMeasurementValue } from '@lifting-logbook/types';

/**
 * A lifter's client for the measurement routes (#1865), used by the in-memory and Postgres e2e
 * specs. `list` asserts the read succeeded and returns each value as [date, kind, side, value, unit].
 */
export function measurementClient(app: NestFastifyApplication, user: string) {
  const send = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, body?: unknown) =>
    app.inject({
      method,
      url,
      headers: {
        authorization: `Bearer ${user}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
    });
  const put = (date: string, values: BodyMeasurementValue[]) => send('PUT', `/measurements/${date}`, { values });
  const list = async (query = '') => {
    const res = await send('GET', `/measurements${query}`);
    expect(res.statusCode).toBe(200);
    return (res.json() as BodyMeasurementResponse[]).map(({ date, kind, side, value, unit }) => [date, kind, side, value, unit]);
  };
  return { user, send, put, list };
}
