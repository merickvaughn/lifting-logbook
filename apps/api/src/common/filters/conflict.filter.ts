import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpStatus,
} from '@nestjs/common';
import type { ApiErrorBody, ConflictErrorCode } from '@lifting-logbook/types';
import { FastifyReply } from 'fastify';
import {
  BarbellComplexConflictError,
  CustomLiftConflictError,
  FocusBlockConflictError,
  FocusBlockStaleError,
  IdempotencyKeyInUseError,
  LiftModificationConflictError,
  LiftOverrideConflictError,
  LiftOverrideLimitError,
  LiftOccurrenceNotListedError,
  MacrocycleNumberConflictError,
  ProgramDayGroupOverlapError,
  PhaseStretchChangedError,
  PhaseStretchOverlapError,
  ReservedLiftNameConflictError,
  SavedGroupConflictError,
  SupplementNotRemovedError,
  SupplementWriteConflictError,
} from '../../ports/errors';

type DomainConflict =
  | BarbellComplexConflictError
  | SavedGroupConflictError
  | ProgramDayGroupOverlapError
  | PhaseStretchOverlapError
  | PhaseStretchChangedError
  | CustomLiftConflictError
  | ReservedLiftNameConflictError
  | FocusBlockConflictError
  | FocusBlockStaleError
  | IdempotencyKeyInUseError
  | LiftModificationConflictError
  | LiftOverrideConflictError
  | LiftOverrideLimitError
  | LiftOccurrenceNotListedError
  | MacrocycleNumberConflictError
  | SupplementNotRemovedError
  | SupplementWriteConflictError;

/**
 * Translates framework-agnostic domain "conflict" errors raised by port
 * adapters into HTTP 409 responses. Mirrors DomainNotFoundFilter so adapters
 * stay free of `@nestjs/common` HTTP dependencies.
 */
@Catch(
  BarbellComplexConflictError,
  SavedGroupConflictError,
  ProgramDayGroupOverlapError,
  PhaseStretchOverlapError,
  PhaseStretchChangedError,
  CustomLiftConflictError,
  ReservedLiftNameConflictError,
  FocusBlockConflictError,
  FocusBlockStaleError,
  IdempotencyKeyInUseError,
  LiftModificationConflictError,
  LiftOverrideConflictError,
  LiftOverrideLimitError,
  LiftOccurrenceNotListedError,
  MacrocycleNumberConflictError,
  SupplementNotRemovedError,
  SupplementWriteConflictError,
)
export class DomainConflictFilter implements ExceptionFilter {
  catch(err: DomainConflict, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<FastifyReply>();
    // A client tells this 409 from the others by its code (ADR-042).
    const body: ApiErrorBody<ConflictErrorCode> = {
      statusCode: HttpStatus.CONFLICT,
      message: err.message,
      error: 'Conflict',
      code: err.code,
    };
    res.status(HttpStatus.CONFLICT).send(body);
  }
}
