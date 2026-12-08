import {
  ArgumentsHost,
  BadGatewayException,
  BadRequestException,
  Catch,
  ExceptionFilter,
  HttpException,
  NotFoundException,
  PayloadTooLargeException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { FastifyReply } from 'fastify';
import { ImportFileRejectedError } from './import-use-cases/import-rows';
import { GoogleSheetWorkbookError } from './import-use-cases/google-sheet-workbook';

/**
 * Sends the response for the two import errors whose status or body no `RequestError` kind gives
 * (#1665): a rejected file's 400, whose body is the error's own, and a Google Sheets workbook that
 * couldn't be read. Each response is the one the Nest exception the use case threw before sent.
 * `configureApp` registers it app-wide, so the mapping holds wherever an import use case runs.
 */
@Catch(ImportFileRejectedError, GoogleSheetWorkbookError)
export class ImportErrorFilter implements ExceptionFilter {
  catch(err: ImportFileRejectedError | GoogleSheetWorkbookError, host: ArgumentsHost): void {
    const exception = toHttpException(err);
    host.switchToHttp().getResponse<FastifyReply>().status(exception.getStatus()).send(exception.getResponse());
  }
}

export function toHttpException(err: ImportFileRejectedError | GoogleSheetWorkbookError): HttpException {
  if (err instanceof ImportFileRejectedError) return new BadRequestException(err.body);
  switch (err.kind) {
    case 'not-shared':
      return new UnprocessableEntityException(err.message);
    case 'not-found':
      return new NotFoundException(err.message);
    case 'too-large':
      return new PayloadTooLargeException(err.message);
    case 'unavailable':
      return new BadGatewayException(err.message);
  }
}
