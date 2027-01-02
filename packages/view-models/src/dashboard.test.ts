import type {
  BarbellComplexResponse,
  CustomLiftResponse,
  LiftingProgramSpecResponse,
  MacrocycleDashboardResponse,
  TrainingMaxResponse,
} from '@lifting-logbook/types';
import {
  buildDashboardWeeks,
  dashboardMesocycleWeeks,
  findCurrentWeek,
  findOpenWeek,
  findUpNext,
  groupWeeksIntoBlocks,
  withUnderWay,
  type DashboardWeeksInput,
  type WeekRow,
} from './dashboard';
import { computePlannedSets } from './workoutPlan';

const row = (week: number, offset: number, lift = 'Squat'): LiftingProgramSpecResponse => ({
  week,
  lift,
  order: 1,
  offset,
  increment: 5,
  sets: 3,
  reps: 5,
  amrap: false,
  warmUpPct: '0.4,0.5,0.6',
  wtDecrementPct: 0,
  activation: '',
});

// A program with no canonical length runs the weeks its spec has: two weeks, three days each,
// starting Monday 2026-12-21, so workouts 1-3 fall on the 21st, 23rd and 25th.
const SPECS = [1, 2].flatMap((week) => [0, 2, 4].map((offset) => row(week, offset)));
const PROGRAM = '0b9f6a4e-3c1d-4f7a-9e2b-1a2b3c4d5e6f';

const dashboard = (overrides: Partial<MacrocycleDashboardResponse> = {}): MacrocycleDashboardResponse => ({
  program: PROGRAM,
  macrocycleNum: 1,
  macrocycleStartDate: '2026-12-21',
  weeks: [],
  currentWeekType: 'training',
  dateOverrides: {},
  loggedDates: {},
  skippedWorkoutNums: [],
  completedWorkoutNums: [],
  liftOverrides: {},
  loggedSetCounts: [],
  ...overrides,
} as MacrocycleDashboardResponse);

const max = (lift: string, weight: number) => ({ lift, weight, dateUpdated: '2026-12-01', unit: 'lbs' }) as TrainingMaxResponse;

const input = (overrides: Partial<DashboardWeeksInput> = {}): DashboardWeeksInput => ({
  dashboard: dashboard(),
  programSpecs: SPECS,
  maxes: [max('Squat', 300), max('Front Squat', 200)],
  complexes: [],
  customLifts: [],
  unit: 'lbs',
  today: '2026-12-24',
  ...overrides,
});

describe('buildDashboardWeeks', () => {
  it('dates and judges every workout from the dashboard read, week by week', () => {
    const { weeks } = buildDashboardWeeks(
      input({ dashboard: dashboard({ completedWorkoutNums: [1], skippedWorkoutNums: [4], dateOverrides: { 5: '2026-12-31' } }) }),
    );
    expect(weeks.map((w) => w.week)).toEqual([1, 2]);
    expect(weeks.flatMap((w) => w.workouts).map(({ workoutNum, dayNumber, date, status }) => ({ workoutNum, dayNumber, date, status }))).toEqual([
      { workoutNum: 1, dayNumber: 1, date: '2026-12-21', status: 'completed' },
      { workoutNum: 2, dayNumber: 2, date: '2026-12-23', status: 'missed' },
      { workoutNum: 3, dayNumber: 3, date: '2026-12-25', status: 'upcoming' },
      { workoutNum: 4, dayNumber: 1, date: '2026-12-28', status: 'skipped' },
      { workoutNum: 5, dayNumber: 2, date: '2026-12-31', status: 'upcoming' },
      { workoutNum: 6, dayNumber: 3, date: '2027-01-01', status: 'upcoming' },
    ]);
  });

  it('plans each lift from its max, and leaves a skipped workout out of the planned sets', () => {
    const { weeks } = buildDashboardWeeks(input({ dashboard: dashboard({ skippedWorkoutNums: [4] }) }));
    const first = weeks[0]?.workouts[0];
    expect(first?.lifts).toEqual([{ name: 'Squat', sets: computePlannedSets({ ...row(1, 0) }, 300, undefined, 'lbs') }]);
    expect(weeks[0]?.planned).toHaveLength(3);
    expect(weeks[1]?.planned).toHaveLength(2);
  });

  it('lists a swap under its replacement, priced from the replacement’s own max, and an added lift with no sets', () => {
    const { weeks } = buildDashboardWeeks(
      input({
        dashboard: dashboard({
          liftOverrides: {
            1: [{ action: 'replace', lift: 'Squat', replacedBy: 'Front Squat' }],
            2: [{ action: 'add', lift: 'Barbell Row' }],
          },
        }),
      }),
    );
    expect(weeks[0]?.workouts[0]?.lifts).toEqual([
      { name: 'Front Squat', sets: computePlannedSets({ ...row(1, 0), lift: 'Front Squat' }, 200, undefined, 'lbs') },
    ]);
    expect(weeks[0]?.workouts[1]?.lifts).toEqual([
      { name: 'Squat', sets: computePlannedSets(row(1, 2), 300, undefined, 'lbs') },
      { name: 'Barbell Row', sets: [] },
    ]);
  });

  it('names a custom lift stored by its id and marks a bodyweight one', () => {
    const custom = {
      id: 'c0ffee00-0000-4000-8000-000000000001',
      name: 'Ring Dip',
      isBodyweightComponent: true,
    } as CustomLiftResponse;
    const { weeks } = buildDashboardWeeks(
      input({ programSpecs: [row(1, 0, custom.id)], customLifts: [custom], maxes: [max(custom.id, 50)] }),
    );
    expect(weeks[0]?.workouts[0]?.lifts[0]).toMatchObject({ name: 'Ring Dip', bodyweight: true });
  });

  it('marks a lift with no training max, whose sets are planned at 0 (#3493)', () => {
    const { weeks } = buildDashboardWeeks(input({ programSpecs: [row(1, 0, 'Squat'), row(1, 0, 'Deadlift')], maxes: [max('Squat', 300)] }));
    const [squat, deadlift] = weeks[0]?.workouts[0]?.lifts ?? [];
    expect(squat?.noMax).toBeUndefined();
    expect(deadlift).toMatchObject({ name: 'Deadlift', noMax: true });
    expect(deadlift?.sets.every((s) => s.weight === 0)).toBe(true);
  });

  it('plans a complex row by the complex’s name and counts it as its lifts', () => {
    const complex = {
      id: 'c0ffee00-0000-4000-8000-0000000000aa',
      name: 'Bear Complex',
      components: [
        { lift: 'Power Clean', reps: 1, name: 'Power Clean' },
        { lift: 'Front Squat', reps: 1, name: 'Front Squat' },
      ],
      interval: null,
      trainingMax: 135,
      createdAt: '2026-12-01',
    } as BarbellComplexResponse;
    const { weeks } = buildDashboardWeeks(input({ programSpecs: [row(1, 0, `complex:${complex.id}`)], complexes: [complex] }));
    expect(weeks[0]?.workouts[0]?.lifts[0]?.name).toBe('Bear Complex');
    expect(new Set(weeks[0]?.planned.map((s) => s.lift))).toEqual(new Set(['Power Clean', 'Front Squat']));
  });

  it('notes sets logged in a workout the grid doesn’t list, and dates the last workout', () => {
    const built = buildDashboardWeeks(
      input({
        dashboard: dashboard({
          loggedSetCounts: [
            { workoutNum: 9, lift: 'Squat', occurrence: 1, inComplex: false, sets: 2 },
            { workoutNum: 9, lift: 'Squat', occurrence: 2, inComplex: false, sets: 1 },
            { workoutNum: 1, lift: 'Squat', occurrence: 1, inComplex: false, sets: 3 },
          ],
        }),
      }),
    );
    expect(built.unlistedLogged).toEqual([{ workoutNum: 9, sets: 3 }]);
    expect(built.lastDate).toBe('2027-01-01');
    expect(built.weeks[0]?.done).toEqual([{ lift: 'Squat', sets: 3, week: 1 }]);
  });
});

describe('dashboardMesocycleWeeks', () => {
  it('groups a mesocycle program by its block and leaves a repeating or custom one flat', () => {
    expect(dashboardMesocycleWeeks('5-3-1')).toBe(3);
    expect(dashboardMesocycleWeeks('leangains')).toBe(1);
    expect(dashboardMesocycleWeeks(PROGRAM)).toBe(1);
  });
});

const weeksOf = (n: number): WeekRow[] =>
  Array.from({ length: n }, (_, i) => ({
    week: i + 1,
    workouts: [{ workoutNum: i + 1, date: '2099-01-01', status: 'upcoming' as const, lifts: [] }],
  }));

// Moved here from the web grid's test with the function (#3195).
describe('groupWeeksIntoBlocks', () => {
  it('groups 5/3/1 into four 3-week blocks', () => {
    const blocks = groupWeeksIntoBlocks(weeksOf(12), 3);
    expect(blocks?.map((b) => [b.block, b.firstWeek, b.lastWeek])).toEqual([
      [1, 1, 3],
      [2, 4, 6],
      [3, 7, 9],
      [4, 10, 12],
    ]);
  });

  it('does not group one-week blocks (Leangains, RPT)', () => {
    expect(groupWeeksIntoBlocks(weeksOf(12), 1)).toBeNull();
  });

  it('does not group a program that is a single block', () => {
    expect(groupWeeksIntoBlocks(weeksOf(3), 3)).toBeNull();
  });
});

describe('withUnderWay', () => {
  const weeks: WeekRow[] = [
    {
      week: 1,
      workouts: [
        { workoutNum: 1, date: '2026-06-01', status: 'completed', lifts: [] },
        { workoutNum: 2, date: '2026-06-03', status: 'completed', lifts: [] },
      ],
    },
    { week: 2, workouts: [{ workoutNum: 3, date: '2026-06-08', status: 'upcoming', lifts: [] }] },
  ];

  it('treats the workout under way as still to do, so its week is the current and open one', () => {
    const shown = withUnderWay(weeks, 2);
    expect(shown[0]?.workouts.map((w) => w.status)).toEqual(['completed', 'upcoming']);
    expect(findCurrentWeek(shown)).toBe(1);
    expect(findOpenWeek(shown)).toBe(1);
    // The weeks passed in are left as they were.
    expect(weeks[0]?.workouts[1]?.status).toBe('completed');
    expect(findCurrentWeek(weeks)).toBe(2);
  });

  it('leaves the weeks as they are with no workout under way', () => {
    expect(withUnderWay(weeks, undefined)).toEqual(weeks);
  });
});

describe('the open week and Up next', () => {
  const cell = (workoutNum: number, status: 'completed' | 'upcoming' | 'missed' | 'skipped') => ({
    workoutNum,
    date: '2026-12-21',
    status,
    lifts: [],
  });
  const week1: WeekRow = { week: 1, workouts: [cell(1, 'completed'), cell(2, 'missed')] };
  const weeks: WeekRow[] = [week1, { week: 2, workouts: [cell(3, 'upcoming')] }];

  it('opens the current week, else the first with a missed workout, else the last', () => {
    expect(findCurrentWeek(weeks)).toBe(2);
    expect(findOpenWeek(weeks)).toBe(2);
    const noneUpcoming: WeekRow[] = [week1, { week: 2, workouts: [cell(3, 'completed')] }];
    expect(findCurrentWeek(noneUpcoming)).toBeUndefined();
    expect(findOpenWeek(noneUpcoming)).toBe(1);
    expect(findOpenWeek([{ week: 1, workouts: [cell(1, 'completed')] }, { week: 2, workouts: [cell(2, 'skipped')] }])).toBe(2);
  });

  it('offers the first upcoming workout, else the first missed one', () => {
    expect(findUpNext(weeks)?.workoutNum).toBe(3);
    expect(findUpNext([week1])?.workoutNum).toBe(2);
    const allDone: WeekRow = { week: 1, workouts: [cell(1, 'completed')] };
    expect(findUpNext([allDone])).toBeUndefined();
  });
});
