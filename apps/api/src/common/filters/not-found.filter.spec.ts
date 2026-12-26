import { HttpStatus } from '@nestjs/common';
import {
  BarbellComplexNotFoundError,
  CustomLiftNotFoundError,
  FocusBlockNotFoundError,
  HistoryEntryNotFoundError,
  LiftAliasNotFoundError,
  LiftModificationNotFoundError,
  ProgramDayGroupNotFoundError,
  PhaseStretchNotFoundError,
  ProgramNotFoundError,
  ProposedAdditionNotFoundError,
  SavedGroupNotFoundError,
  StrengthGoalNotFoundError,
  WorkoutNotFoundError,
} from '../../ports/errors';
import { caughtClasses, runFilter } from '../../testing/filter-host';
import { DomainNotFoundFilter } from './not-found.filter';

const cases = [
  [new ProgramNotFoundError('p'), 'program-not-found'],
  [new WorkoutNotFoundError('p', 1, 2), 'workout-not-found'],
  [new HistoryEntryNotFoundError('h'), 'history-entry-not-found'],
  [new StrengthGoalNotFoundError('Squat'), 'strength-goal-not-found'],
  [new CustomLiftNotFoundError('c'), 'custom-lift-not-found'],
  [new FocusBlockNotFoundError('f'), 'focus-block-not-found'],
  [new LiftAliasNotFoundError('a'), 'lift-alias-not-found'],
  [new LiftModificationNotFoundError('m'), 'lift-modification-not-found'],
  [new BarbellComplexNotFoundError('x'), 'barbell-complex-not-found'],
  [new SavedGroupNotFoundError('g'), 'saved-group-not-found'],
  [new ProposedAdditionNotFoundError('a'), 'proposed-addition-not-found'],
  [new ProgramDayGroupNotFoundError('d'), 'program-day-group-not-found'],
  [new PhaseStretchNotFoundError('s'), 'phase-stretch-not-found'],
] as const;

describe('DomainNotFoundFilter', () => {
  it('has a case for every error its @Catch names', () => {
    const tested = cases.map(([err]) => err.constructor);
    expect(new Set(tested)).toEqual(new Set(caughtClasses(DomainNotFoundFilter)));
  });

  it.each(cases)('sends a 404 body with the code for %p', (err, code) => {
    const { status, body } = runFilter(new DomainNotFoundFilter(), err);
    expect(status).toHaveBeenCalledWith(HttpStatus.NOT_FOUND);
    expect(body).toEqual({ statusCode: 404, error: 'Not Found', message: err.message, code });
  });
});
