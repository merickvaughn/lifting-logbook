import type { LiftRecordExportRow } from '@lifting-logbook/core/csv';
import {
  calendarDay,
  describeParts,
  exportParts,
  groupsOf,
  liftRecordExportFileName,
  planParts,
  readsOf,
  splitFingerprint,
  withStatuses,
} from './lift-record-export';

const date = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
const record = (overrides: Partial<LiftRecordExportRow> = {}): LiftRecordExportRow => ({
  program: 'rpt',
  macrocycleNum: 1,
  workoutNum: 1,
  date: date('2026-01-05'),
  lift: 'Bench Press',
  occurrence: 0,
  setNum: 1,
  weight: 100,
  reps: 5,
  notes: '',
  modifications: [],
  ...overrides,
});

describe('withStatuses (#1308)', () => {
  const macrocycles = [
    { program: 'rpt', macrocycleNum: 1, status: 'completed', statusChosen: true },
    { program: '5-3-1', macrocycleNum: 1, status: 'overran', statusChosen: true },
    { program: 'rpt', macrocycleNum: 3, status: 'in-progress', statusChosen: false },
    { program: 'non-cycle', macrocycleNum: 1, status: 'unknown', statusChosen: true },
  ];

  it('gives each set its own program and number’s status', () => {
    const rows = withStatuses([record(), record({ program: '5-3-1' })], macrocycles);
    expect(rows.map((r) => r.status)).toEqual(['completed', 'overran']);
  });

  it('leaves out a status the rules inferred, which import would otherwise read as chosen', () => {
    expect(withStatuses([record({ macrocycleNum: 3 })], macrocycles).map((r) => r.status)).toEqual([null]);
  });

  it('gives none to a non-cycle set, or a set whose macrocycle has no row', () => {
    const rows = withStatuses([record({ program: 'non-cycle' }), record({ macrocycleNum: 2 })], macrocycles);
    expect(rows.map((r) => r.status)).toEqual([null, null]);
  });
});

describe('exportParts and describeParts (#1308)', () => {
  it('cuts between macrocycles and dates each part by its first and last set', () => {
    const rows = [
      record({ macrocycleNum: 1, date: date('2026-01-05') }),
      record({ macrocycleNum: 1, date: date('2026-01-07'), setNum: 2 }),
      record({ macrocycleNum: 2, date: date('2026-02-01') }),
    ];
    const parts = exportParts(rows, [], 2);
    expect(parts.map((p) => p.map((r) => r.macrocycleNum))).toEqual([[1, 1], [2]]);
    expect(describeParts(parts)).toEqual([
      { part: 1, rows: 2, from: '2026-01-05', to: '2026-01-07' },
      { part: 2, rows: 1, from: '2026-02-01', to: '2026-02-01' },
    ]);
  });

  it('has no parts for no sets', () => {
    expect(describeParts(exportParts([], []))).toEqual([]);
  });
});

const fingerprintOf = (rows: LiftRecordExportRow[], maxRows = 2) => {
  const groups = groupsOf(rows);
  return splitFingerprint(planParts(groups, maxRows), groups);
};

describe('splitFingerprint (#1308)', () => {
  const rows = [record(), record({ setNum: 2 }), record({ macrocycleNum: 2, date: date('2026-02-01') })];

  it('is the same for the same sets in the same parts, whatever their weights', () => {
    const reweighed = rows.map((r) => ({ ...r, weight: r.weight + 5, notes: 'edited' }));
    expect(fingerprintOf(reweighed)).toBe(fingerprintOf(rows));
    expect(fingerprintOf(rows)).toMatch(/^[0-9a-f]{16}$/);
  });

  it('changes when a set is added or removed, or one moves to another part', () => {
    const base = fingerprintOf(rows);
    expect(fingerprintOf([...rows, record({ setNum: 3 })])).not.toBe(base);
    expect(fingerprintOf(rows.slice(1))).not.toBe(base);
    // The same rows cut between other macrocycles.
    expect(fingerprintOf(rows, 3)).not.toBe(base);
  });

  it('changes when a set moves to another workout of its macrocycle, which can shift a cut', () => {
    const nextDay = record({ workoutNum: 2, date: date('2026-01-06') });
    const cycle = [record(), record({ setNum: 2 }), nextDay];
    const moved = [record(), record({ workoutNum: 2, setNum: 2, date: date('2026-01-06') }), nextDay];
    // The macrocycle's count and first day are the same, so its plan is too.
    expect(planParts(groupsOf(moved), 2)).toEqual(planParts(groupsOf(cycle), 2));
    expect(fingerprintOf(moved)).not.toBe(fingerprintOf(cycle));
  });

  it('is the same whatever order the workouts are counted in', () => {
    const groups = groupsOf(rows);
    expect(splitFingerprint(planParts(groups, 2), [...groups].reverse())).toBe(fingerprintOf(rows));
  });
});

describe('planParts (#1341)', () => {
  const rowsOf = (program: string, macrocycleNum: number, workouts: number, perWorkout: number, start: string) =>
    Array.from({ length: workouts }, (_, w) =>
      Array.from({ length: perWorkout }, (_, s) =>
        record({
          program,
          macrocycleNum,
          workoutNum: w + 1,
          setNum: s + 1,
          date: new Date(date(start).getTime() + w * 86_400_000),
        }),
      ),
    ).flat();

  // Cycle macrocycles of 6, 5 and 12 sets, an oversized one, and non-cycle workouts of 2 sets.
  const history = [
    ...rowsOf('rpt', 1, 3, 2, '2026-01-01'),
    ...rowsOf('rpt', 2, 5, 1, '2026-02-01'),
    ...rowsOf('5-3-1', 1, 4, 3, '2026-03-01'),
    ...rowsOf('non-cycle', 0, 4, 2, '2026-04-01').map((r, i) => ({ ...r, workoutNum: Math.floor(i / 2) + 1 })),
  ];

  it.each([4, 6, 7, 20])('cuts where exportParts does, for a limit of %i', (maxRows) => {
    const plan = planParts(groupsOf(history), maxRows);
    const parts = exportParts(history, [], maxRows);
    expect(plan.map((p) => p.reduce((n, s) => n + s.take, 0))).toEqual(parts.map((p) => p.length));
    expect(plan.map((p) => [...new Set(p.map((s) => s.program + s.macrocycleNum))])).toEqual(
      parts.map((p) => [...new Set(p.map((r) => r.program + r.macrocycleNum))]),
    );
  });
});

describe('readsOf (#1341)', () => {
  const workout = (workoutNum: number, sets: number) =>
    Array.from({ length: sets }, (_, s) =>
      record({ program: 'non-cycle', macrocycleNum: 0, workoutNum, setNum: s + 1, date: date(`2026-04-0${workoutNum}`) }),
    );

  it('reads whole non-cycle workouts of one number together', () => {
    const [part = []] = planParts(groupsOf([...workout(1, 2), ...workout(2, 2)]), 10);
    expect(readsOf(part)).toEqual([{ filter: { program: 'non-cycle', macrocycleNum: 0, workoutNums: [1, 2] } }]);
  });

  it('does not merge a workout into the read of a cut one, whose slice would cut it too', () => {
    // Workout 1's 5 sets are cut 3 + 2, and workout 2 joins the 2 in part 2.
    const plan = planParts(groupsOf([...workout(1, 5), ...workout(2, 1)]), 3);
    expect(plan).toHaveLength(2);
    expect(readsOf(plan[1] ?? [])).toEqual([
      { filter: { program: 'non-cycle', macrocycleNum: 0, workoutNums: [1] }, slice: { skip: 3, take: 2 } },
      { filter: { program: 'non-cycle', macrocycleNum: 0, workoutNums: [2] } },
    ]);
  });
});

describe('liftRecordExportFileName', () => {
  it('names the part only when there is more than one', () => {
    const now = date('2026-11-15');
    expect(liftRecordExportFileName(now, 1, 1)).toBe('lift-records-2026-11-15.csv');
    expect(liftRecordExportFileName(now, 2, 3)).toBe('lift-records-2026-11-15-part-2-of-3.csv');
  });
});

describe('calendarDay', () => {
  it('reads a real day as UTC midnight', () => {
    expect(calendarDay('2026-02-28')).toEqual(date('2026-02-28'));
  });

  it.each(['2026-02-30', '2026-13-01', 'not-a-day'])('refuses %j', (text) => {
    expect(calendarDay(text)).toBeNull();
  });
});
