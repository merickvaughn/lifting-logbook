import { HttpStatus } from '@nestjs/common';
import {
  BarbellComplexConflictError,
  CustomLiftConflictError,
  FocusBlockConflictError,
  FocusBlockStaleError,
  LiftModificationConflictError,
  IdempotencyKeyInUseError,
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
import { caughtClasses, runFilter } from '../../testing/filter-host';
import { DomainConflictFilter } from './conflict.filter';

const cases = [
  [new BarbellComplexConflictError('c'), 'barbell-complex-exists'],
  [new SavedGroupConflictError('g'), 'saved-group-exists'],
  [new ProgramDayGroupOverlapError('Bench Press'), 'program-day-group-overlap'],
  [new PhaseStretchOverlapError('cut', '2026-01-05', null), 'phase-stretch-overlap'],
  [new PhaseStretchChangedError('power'), 'phase-stretch-changed'],
  [new CustomLiftConflictError('l'), 'custom-lift-exists'],
  [new ReservedLiftNameConflictError('Squat'), 'reserved-lift-name'],
  [new FocusBlockConflictError('s', '2026-01-01'), 'focus-block-exists'],
  [new FocusBlockStaleError('f', 1, 2), 'focus-block-stale'],
  [new LiftModificationConflictError('m'), 'lift-modification-exists'],
  [new LiftOverrideConflictError('Squat'), 'lift-override-exists'],
  [new LiftOverrideLimitError('Pull-up'), 'lift-override-limit'],
  [new LiftOccurrenceNotListedError('Squat'), 'lift-occurrence-not-listed'],
  [new IdempotencyKeyInUseError(), 'idempotency-key-in-use'],
  [new MacrocycleNumberConflictError('p', 3), 'macrocycle-number-taken'],
  [new SupplementNotRemovedError('i'), 'supplement-not-removed'],
  [new SupplementWriteConflictError(), 'supplement-stale'],
] as const;

describe('DomainConflictFilter', () => {
  it('has a case for every error its @Catch names', () => {
    const tested = cases.map(([err]) => err.constructor);
    expect(new Set(tested)).toEqual(new Set(caughtClasses(DomainConflictFilter)));
  });

  it.each(cases)('sends a 409 body with the code for %p', (err, code) => {
    const { status, body } = runFilter(new DomainConflictFilter(), err);
    expect(status).toHaveBeenCalledWith(HttpStatus.CONFLICT);
    expect(body).toEqual({ statusCode: 409, error: 'Conflict', message: err.message, code });
  });
});
