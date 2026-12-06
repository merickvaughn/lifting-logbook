import { ArgumentsHost, HttpStatus } from '@nestjs/common';
import {
  BarbellComplexConflictError,
  CustomLiftConflictError,
  FocusBlockConflictError,
  FocusBlockStaleError,
  LiftModificationConflictError,
  LiftOverrideConflictError,
  MacrocycleNumberConflictError,
  ReservedLiftNameConflictError,
  SupplementNotRemovedError,
  SupplementWriteConflictError,
} from '../../ports/errors';
import { DomainConflictFilter } from './conflict.filter';

function capture(err: Parameters<DomainConflictFilter['catch']>[0]) {
  const send = jest.fn();
  const status = jest.fn().mockReturnValue({ send });
  const host = { switchToHttp: () => ({ getResponse: () => ({ status }) }) } as unknown as ArgumentsHost;
  new DomainConflictFilter().catch(err, host);
  return { status, body: send.mock.calls[0]?.[0] };
}

describe('DomainConflictFilter', () => {
  it.each([
    [new BarbellComplexConflictError('c'), 'barbell-complex-exists'],
    [new CustomLiftConflictError('l'), 'custom-lift-exists'],
    [new ReservedLiftNameConflictError('Squat'), 'reserved-lift-name'],
    [new FocusBlockConflictError('s', '2026-01-01'), 'focus-block-exists'],
    [new FocusBlockStaleError('f', 1, 2), 'focus-block-stale'],
    [new LiftModificationConflictError('m'), 'lift-modification-exists'],
    [new LiftOverrideConflictError('Squat'), 'lift-override-exists'],
    [new MacrocycleNumberConflictError('p', 3), 'macrocycle-number-taken'],
    [new SupplementNotRemovedError('i'), 'supplement-not-removed'],
    [new SupplementWriteConflictError(), 'supplement-stale'],
  ])('sends a 409 body with the code for %p', (err, code) => {
    const { status, body } = capture(err);
    expect(status).toHaveBeenCalledWith(HttpStatus.CONFLICT);
    expect(body).toEqual({ statusCode: 409, error: 'Conflict', message: err.message, code });
  });
});
