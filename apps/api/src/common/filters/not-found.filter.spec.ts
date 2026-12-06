import { ArgumentsHost, HttpStatus } from '@nestjs/common';
import {
  BarbellComplexNotFoundError,
  CustomLiftNotFoundError,
  FocusBlockNotFoundError,
  HistoryEntryNotFoundError,
  LiftAliasNotFoundError,
  LiftModificationNotFoundError,
  ProgramNotFoundError,
  StrengthGoalNotFoundError,
  WorkoutNotFoundError,
} from '../../ports/errors';
import { DomainNotFoundFilter } from './not-found.filter';

function capture(err: Parameters<DomainNotFoundFilter['catch']>[0]) {
  const send = jest.fn();
  const status = jest.fn().mockReturnValue({ send });
  const host = { switchToHttp: () => ({ getResponse: () => ({ status }) }) } as unknown as ArgumentsHost;
  new DomainNotFoundFilter().catch(err, host);
  return { status, body: send.mock.calls[0]?.[0] };
}

describe('DomainNotFoundFilter', () => {
  it.each([
    [new ProgramNotFoundError('p'), 'program-not-found'],
    [new WorkoutNotFoundError('p', 1, 2), 'workout-not-found'],
    [new HistoryEntryNotFoundError('h'), 'history-entry-not-found'],
    [new StrengthGoalNotFoundError('Squat'), 'strength-goal-not-found'],
    [new CustomLiftNotFoundError('c'), 'custom-lift-not-found'],
    [new FocusBlockNotFoundError('f'), 'focus-block-not-found'],
    [new LiftAliasNotFoundError('a'), 'lift-alias-not-found'],
    [new LiftModificationNotFoundError('m'), 'lift-modification-not-found'],
    [new BarbellComplexNotFoundError('x'), 'barbell-complex-not-found'],
  ])('sends a 404 body with the code for %p', (err, code) => {
    const { status, body } = capture(err);
    expect(status).toHaveBeenCalledWith(HttpStatus.NOT_FOUND);
    expect(body).toEqual({ statusCode: 404, error: 'Not Found', message: err.message, code });
  });
});
