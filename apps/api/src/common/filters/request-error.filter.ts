import { ArgumentsHost, Catch, ExceptionFilter, HttpStatus } from '@nestjs/common';
import type { ApiErrorCode } from '@lifting-logbook/types';
import { FastifyReply } from 'fastify';
import { RequestError, type RequestErrorKind } from '../../ports/errors';

/** Each kind's status and reason phrase, as Nest's matching exception sends them. */
const STATUS: Record<RequestErrorKind, { statusCode: HttpStatus; error: string }> = {
  invalid: { statusCode: HttpStatus.BAD_REQUEST, error: 'Bad Request' },
  'not-found': { statusCode: HttpStatus.NOT_FOUND, error: 'Not Found' },
  conflict: { statusCode: HttpStatus.CONFLICT, error: 'Conflict' },
  unavailable: { statusCode: HttpStatus.SERVICE_UNAVAILABLE, error: 'Service Unavailable' },
};

/** The body of a {@link RequestError}'s response. Without a code it's Nest's default error body. */
export interface RequestErrorBody {
  statusCode: number;
  error: string;
  message: string;
  code?: ApiErrorCode;
  [field: string]: unknown;
}

/** The status a {@link RequestError}'s response has, for a log line. */
export function requestErrorStatus(err: RequestError): HttpStatus {
  return STATUS[err.kind].statusCode;
}

export function requestErrorBody(err: RequestError): RequestErrorBody {
  const { statusCode, error } = STATUS[err.kind];
  return {
    ...err.fields,
    statusCode,
    error,
    message: err.message,
    ...(err.code === undefined ? {} : { code: err.code }),
  };
}

/**
 * Sends the response for a {@link RequestError} a util or service threw (#1667): the status for
 * its kind and the body Nest's `BadRequestException`, `NotFoundException`, `ConflictException` or
 * `ServiceUnavailableException` sent before those rules stopped throwing them.
 */
@Catch(RequestError)
export class RequestErrorFilter implements ExceptionFilter {
  catch(err: RequestError, host: ArgumentsHost): void {
    const body = requestErrorBody(err);
    host.switchToHttp().getResponse<FastifyReply>().status(body.statusCode).send(body);
  }
}
