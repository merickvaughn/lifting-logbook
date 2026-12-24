import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpStatus,
} from '@nestjs/common';
import type { ApiErrorBody, NotFoundErrorCode } from '@lifting-logbook/types';
import { FastifyReply } from 'fastify';
import {
  BarbellComplexNotFoundError,
  CustomLiftNotFoundError,
  FocusBlockNotFoundError,
  LiftAliasNotFoundError,
  HistoryEntryNotFoundError,
  LiftModificationNotFoundError,
  ProgramDayGroupNotFoundError,
  PhaseStretchNotFoundError,
  ProgramNotFoundError,
  ProposedAdditionNotFoundError,
  SavedGroupNotFoundError,
  StrengthGoalNotFoundError,
  WorkoutNotFoundError,
} from '../../ports/errors';

type DomainNotFound =
  | ProgramNotFoundError
  | WorkoutNotFoundError
  | HistoryEntryNotFoundError
  | StrengthGoalNotFoundError
  | CustomLiftNotFoundError
  | FocusBlockNotFoundError
  | LiftModificationNotFoundError
  | BarbellComplexNotFoundError
  | SavedGroupNotFoundError
  | ProposedAdditionNotFoundError
  | ProgramDayGroupNotFoundError
  | PhaseStretchNotFoundError
  | LiftAliasNotFoundError;

/**
 * Translates framework-agnostic domain "not found" errors raised by port
 * adapters into HTTP 404 responses. Keeps adapters free of `@nestjs/common`
 * HTTP dependencies so they can be reused by non-HTTP callers.
 */
@Catch(
  ProgramNotFoundError,
  WorkoutNotFoundError,
  HistoryEntryNotFoundError,
  StrengthGoalNotFoundError,
  CustomLiftNotFoundError,
  FocusBlockNotFoundError,
  LiftAliasNotFoundError,
  LiftModificationNotFoundError,
  BarbellComplexNotFoundError,
  SavedGroupNotFoundError,
  ProposedAdditionNotFoundError,
  ProgramDayGroupNotFoundError,
  PhaseStretchNotFoundError,
)
export class DomainNotFoundFilter implements ExceptionFilter {
  catch(err: DomainNotFound, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<FastifyReply>();
    const body: ApiErrorBody<NotFoundErrorCode> = {
      statusCode: HttpStatus.NOT_FOUND,
      message: err.message,
      error: 'Not Found',
      code: err.code,
    };
    res.status(HttpStatus.NOT_FOUND).send(body);
  }
}
