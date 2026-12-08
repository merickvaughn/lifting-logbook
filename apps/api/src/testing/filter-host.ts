import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import { FILTER_CATCH_EXCEPTIONS } from '@nestjs/common/constants';

/** Runs `filter` on `err` with a stub reply, and returns the status and body it sent (#1659). */
export function runFilter<E>(filter: ExceptionFilter<E>, err: E): { status: jest.Mock; body: unknown } {
  const send = jest.fn();
  const status = jest.fn().mockReturnValue({ send });
  const host = { switchToHttp: () => ({ getResponse: () => ({ status }) }) } as unknown as ArgumentsHost;
  filter.catch(err, host);
  return { status, body: send.mock.calls[0]?.[0] };
}

/** The error classes a filter's `@Catch(...)` names, so a spec can check it covers every one. */
export function caughtClasses(filterClass: abstract new (...args: never[]) => unknown): unknown[] {
  return Reflect.getMetadata(FILTER_CATCH_EXCEPTIONS, filterClass) as unknown[];
}
