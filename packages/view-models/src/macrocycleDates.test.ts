import type { FocusBlockResponse, LiftingProgramSpecResponse } from '@lifting-logbook/types';
import { focusBlocksBetween, macrocycleLastDay } from './macrocycleDates';

const row = (week: number, offset: number) =>
  ({ week, offset, lift: 'Squat', order: 1 }) as unknown as LiftingProgramSpecResponse;

// A program with no canonical length runs the weeks its spec has: here two, three days each.
const SPEC = [1, 2].flatMap((week) => [0, 2, 4].map((offset) => row(week, offset)));
const PROGRAM = '0b9f6a4e-3c1d-4f7a-9e2b-1a2b3c4d5e6f';

describe('macrocycleLastDay', () => {
  it('follows the program’s own weeks with no training days', () => {
    // Monday Dec 21, then week 2's third day, 7 + 4 days later.
    expect(macrocycleLastDay(PROGRAM, SPEC, null, '2026-12-21')).toBe('2027-01-01');
  });

  it('follows the lifter’s training days, so fewer of them push the last day out', () => {
    // Six workouts on Mondays and Thursdays take three weeks.
    expect(macrocycleLastDay(PROGRAM, SPEC, { type: 'fixed', days: [0, 3] }, '2026-12-21')).toBe('2027-01-07');
  });

  it('follows the program’s own weeks when the schedule has no days', () => {
    expect(macrocycleLastDay(PROGRAM, SPEC, { type: 'fixed', days: [] }, '2026-12-21')).toBe('2027-01-01');
  });

  it('is null when the program plans no workouts', () => {
    expect(macrocycleLastDay(PROGRAM, [], null, '2026-12-21')).toBeNull();
  });
});

describe('focusBlocksBetween', () => {
  const block = (id: string, rangeStart: string, rangeEnd: string, priority = 1) =>
    ({ id, rangeStart, rangeEnd, priority }) as FocusBlockResponse;
  const ids = (blocks: FocusBlockResponse[]) => blocks.map((b) => b.id);

  const ENDED = block('ended', '2026-11-01', '2026-12-20');
  const ACTIVE = block('active', '2026-12-01', '2026-12-21');
  const QUEUED = block('queued', '2027-01-07', '2027-02-06');
  const AFTER = block('after', '2027-01-08', '2027-02-07');

  it('keeps a block that shares even one day with the macrocycle, earliest first', () => {
    expect(ids(focusBlocksBetween([AFTER, QUEUED, ENDED, ACTIVE], '2026-12-21', '2027-01-07'))).toEqual([
      'active',
      'queued',
    ]);
  });

  it('keeps every block not ended by the start when there is no last day', () => {
    expect(ids(focusBlocksBetween([AFTER, ENDED, ACTIVE], '2026-12-21', null))).toEqual(['active', 'after']);
  });

  it('puts the higher priority first when two start together', () => {
    const low = block('low', '2026-12-01', '2026-12-31', 2);
    const high = block('high', '2026-12-01', '2026-12-31', 1);
    expect(ids(focusBlocksBetween([low, high], '2026-12-21', '2027-01-07'))).toEqual(['high', 'low']);
  });
});
