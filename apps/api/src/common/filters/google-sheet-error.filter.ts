import { ArgumentsHost, Catch, ExceptionFilter } from '@nestjs/common';
import { FastifyReply } from 'fastify';
import { GoogleSheetError } from '../../ports/errors';

/**
 * Sends the response for a {@link GoogleSheetError} (#1720): its status and
 * `{ statusCode, error, message }`, the body the Google Sheet services built as an `HttpException`
 * before they stopped depending on Nest.
 */
@Catch(GoogleSheetError)
export class GoogleSheetErrorFilter implements ExceptionFilter {
  catch(err: GoogleSheetError, host: ArgumentsHost): void {
    host
      .switchToHttp()
      .getResponse<FastifyReply>()
      .status(err.status)
      .send({ statusCode: err.status, error: err.error, message: err.message });
  }
}
