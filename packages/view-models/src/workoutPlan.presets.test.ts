import { PRESET_BASE_SPECS } from '@lifting-logbook/core';
import type { LiftingProgramSpecResponse } from '@lifting-logbook/types';
import { computePlannedSets } from './workoutPlan';

// #1825: what the workout page plans from the built-in 5/3/1 Boring But Big's rows. The API's
// completion tests plan with their own copy of this arithmetic, so this pins the page's.
describe('computePlannedSets over Boring But Big (#1825)', () => {
  const rowsOf = (week: number, lift: string) =>
    (PRESET_BASE_SPECS['531-bbb'] ?? []).filter((row) => row.week === week && row.lift === lift) as LiftingProgramSpecResponse[];
  const plan = (row: LiftingProgramSpecResponse | undefined, max: number) =>
    row ? computePlannedSets(row, max).map((s) => [s.type, s.weight, s.reps]) : [];

  it("plans week 1's bench at 40/50/60% warm-ups, 65/75/85% sets of 5 climbing (#1819), then a 5×10 at 50%", () => {
    const [main, fiveByTen] = rowsOf(1, 'Bench Press');
    expect(plan(main, 200)).toEqual([
      ['warmup', 80, 5],
      ['warmup', 100, 4],
      ['warmup', 120, 3],
      ['work', 130, 5],
      ['work', 150, 5],
      ['work', 170, 5],
    ]);
    expect(plan(fiveByTen, 200)).toEqual(Array.from({ length: 5 }, () => ['work', 100, 10]));
  });

  it("plans week 3's squat at 40/50/60% warm-ups and 75/85/95% sets of 5, 3 and 1+ (#1819)", () => {
    expect(plan(rowsOf(3, 'Squat')[0], 200)).toEqual([
      ['warmup', 80, 5],
      ['warmup', 100, 4],
      ['warmup', 120, 3],
      ['work', 150, 5],
      ['work', 170, 3],
      ['work', 190, 1],
    ]);
  });

  it('plans the deload at 40/50/60%, climbing, with no warm-ups, and the 5×10 cut to 3×10', () => {
    const [main, threeByTen] = rowsOf(4, 'Bench Press');
    expect(plan(main, 200)).toEqual([
      ['work', 80, 5],
      ['work', 100, 5],
      ['work', 120, 5],
    ]);
    expect(plan(threeByTen, 200)).toEqual(Array.from({ length: 3 }, () => ['work', 100, 10]));
  });
});
