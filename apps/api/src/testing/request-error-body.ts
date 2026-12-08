import { requestErrorBody, type RequestErrorBody } from '../common/filters/request-error.filter';
import { RequestError } from '../ports/errors';

/**
 * The HTTP body the global `RequestErrorFilter` would send for the promise's rejection, so a spec
 * that calls a controller or service directly can assert the status and code a client sees.
 * Rethrows anything that isn't a `RequestError`, and fails if the promise resolves.
 */
export async function rejectionBody(promise: Promise<unknown>): Promise<RequestErrorBody> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof RequestError) return requestErrorBody(err);
    throw err;
  }
  throw new Error('Expected the promise to reject with a RequestError');
}
