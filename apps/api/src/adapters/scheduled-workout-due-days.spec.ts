import { withDueDays } from './scheduled-workout-due-days';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const row = (workoutNum: number, scheduledDate: string) => ({ workoutNum, weekNum: 1, scheduledDate: day(scheduledDate) });
// Late evening of 2026-01-12 in New York is already 2026-01-13 in UTC.
const NOW = new Date('2026-01-13T03:00:00.000Z');

describe('withDueDays (#2840)', () => {
  it('gives a new row its own date as its due day', () => {
    expect(withDueDays([], [row(1, '2026-01-20')], NOW)).toEqual([{ ...row(1, '2026-01-20'), firstDueDate: day('2026-01-20') }]);
  });

  it('keeps the due day of a workout whose day has passed when it is re-dated', () => {
    const [moved] = withDueDays([{ ...row(1, '2026-01-09'), firstDueDate: day('2026-01-09') }], [row(1, '2026-01-14')], NOW);
    expect(moved).toEqual({ ...row(1, '2026-01-14'), firstDueDate: day('2026-01-09') });
  });

  it('keeps it through a second re-date, rather than taking the date it was moved to', () => {
    const [moved] = withDueDays([{ ...row(1, '2026-01-11'), firstDueDate: day('2026-01-09') }], [row(1, '2026-01-16')], NOW);
    expect(moved.firstDueDate).toEqual(day('2026-01-09'));
  });

  it("reads a row saved before the column by its date, and keeps that once it's passed", () => {
    const [moved] = withDueDays([{ ...row(1, '2026-01-09'), firstDueDate: null }], [row(1, '2026-01-14')], NOW);
    expect(moved.firstDueDate).toEqual(day('2026-01-09'));
  });

  it('lets the due day follow a re-date made before the day comes: a re-plan, not a miss', () => {
    const [moved] = withDueDays([{ ...row(1, '2026-01-15'), firstDueDate: day('2026-01-15') }], [row(1, '2026-01-20')], NOW);
    expect(moved.firstDueDate).toEqual(day('2026-01-20'));
  });

  it("counts a day as passed only once it is over in UTC: a workout due today isn't missed yet", () => {
    const [today] = withDueDays([{ ...row(1, '2026-01-13'), firstDueDate: day('2026-01-13') }], [row(1, '2026-01-14')], NOW);
    const [yesterday] = withDueDays([{ ...row(1, '2026-01-12'), firstDueDate: day('2026-01-12') }], [row(1, '2026-01-14')], NOW);
    expect(today.firstDueDate).toEqual(day('2026-01-14'));
    expect(yesterday.firstDueDate).toEqual(day('2026-01-12'));
  });

  it('matches rows by workout number, and drops the due days of rows left out', () => {
    const result = withDueDays(
      [{ ...row(1, '2026-01-05'), firstDueDate: day('2026-01-05') }, { ...row(2, '2026-01-07'), firstDueDate: day('2026-01-07') }],
      [row(2, '2026-01-15'), row(3, '2026-01-17')],
      NOW,
    );
    expect(result.map((r) => [r.workoutNum, r.firstDueDate.toISOString().slice(0, 10)])).toEqual([
      [2, '2026-01-07'],
      [3, '2026-01-17'],
    ]);
  });
});
