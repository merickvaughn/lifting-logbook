import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createTestApp } from '../testing/create-test-app';
import {
  completeProgram,
  plannedWorkSets,
  slotsOf,
  startBuiltInProgram,
  type LogWorkoutOptions,
  WHOLE_PROGRAM_TIMEOUT_MS,
} from '../testing/program-completion';

/**
 * The built-in 5/3/1 Boring But Big completed through the API (#1825): all 12 weeks, every set at
 * its planned weight and reps, then the next macrocycle. Each main lift's training max rises by its
 * increment once per 4-week cycle; the 5×10 slots, which hold the max, and the assistance rows,
 * which are `manual`, move none. In-memory adapters only, not the programs contract: each run logs
 * about 600 sets, which a Postgres run would make slow, and nothing here depends on storage.
 */
describe('Completing Boring But Big (e2e, in-memory adapters, #1825)', () => {
  const PROGRAM = '531-bbb';
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  // Chosen so each planned percentage lands on the lift's increment exactly.
  const MAXES = {
    'Overhead Press': 100,
    Deadlift: 400,
    'Bench Press': 200,
    Squat: 200,
    'Lat Pulldown': 100,
    'Cable Crunch': 50,
  };

  const start = (user: string) => startBuiltInProgram(app, user, PROGRAM, MAXES);

  /**
   * Logs all 48 workouts (or the slots `options.logs` keeps), then starts the next macrocycle. Each
   * workout read back lists its planned sets in every slot it logged, and none in the others.
   */
  const complete = async (user: string, options: LogWorkoutOptions = {}) =>
    completeProgram(
      await start(user),
      MAXES,
      48,
      (spec, read) => {
        for (const { lift, row } of slotsOf(spec, read)) {
          const logged = options.logs?.(lift, row) ?? true;
          expect([read.workoutNum, lift.lift, lift.occurrence, lift.sets.length]).toEqual([
            read.workoutNum,
            row.lift,
            lift.occurrence,
            logged ? row.sets : 0,
          ]);
        }
      },
      options,
    );

  it('plans a week-1 main lift at 65/75/85% of its max, climbing (#1819), then its 5×10 at 50%, then lat work', async () => {
    const client = await start('bbb-week-1');
    const spec = await client.spec();
    const first = await client.workout(1);
    const slots = slotsOf(spec, first);
    expect(slots.map(({ lift }) => [lift.lift, lift.occurrence])).toEqual([
      ['Overhead Press', undefined],
      ['Overhead Press', 1],
      ['Lat Pulldown', undefined],
    ]);
    const [main, fiveByTen] = slots;
    expect(main && plannedWorkSets(main.row, MAXES['Overhead Press'])).toEqual([
      { setNum: 1, weight: 65, reps: 5 },
      { setNum: 2, weight: 75, reps: 5 },
      { setNum: 3, weight: 85, reps: 5 },
    ]);
    expect(fiveByTen && plannedWorkSets(fiveByTen.row, MAXES['Overhead Press'])).toEqual(
      Array.from({ length: 5 }, (_, i) => ({ setNum: i + 1, weight: 50, reps: 10 })),
    );

    // Deadlift's day plans the same shares of its own max.
    const deadliftDay = slotsOf(spec, await client.workout(2));
    expect(deadliftDay.map(({ lift }) => lift.lift)).toEqual(['Deadlift', 'Deadlift', 'Cable Crunch']);
    expect(deadliftDay.slice(0, 2).map(({ row }) => plannedWorkSets(row, MAXES.Deadlift).map((s) => s.weight))).toEqual([
      [260, 300, 340],
      [200, 200, 200, 200, 200],
    ]);
  });

  it('completes all 12 weeks: each main lift rises by its increment once per cycle, and nothing else moves', async () => {
    const result = await complete('bbb-complete');

    // Four days a week for 12 weeks, the 4th week of each cycle a deload with a 3×10.
    expect(result.workouts).toHaveLength(48);
    const deloads = result.workouts.filter((w) => w.week % 4 === 0);
    expect(deloads).toHaveLength(12);
    for (const w of deloads) {
      expect(slotsOf(result.spec, w).map(({ row }) => [row.weekType, row.sets])).toEqual([
        ['deload', 3],
        ['deload', 3],
        ['deload', 5],
      ]);
    }

    expect(result.macrocycleNum).toBe(2);
    expect(result.maxes).toEqual({
      ...MAXES,
      'Overhead Press': MAXES['Overhead Press'] + 15,
      'Bench Press': MAXES['Bench Press'] + 15,
      Deadlift: MAXES.Deadlift + 30,
      Squat: MAXES.Squat + 30,
    });
  }, WHOLE_PROGRAM_TIMEOUT_MS);

  // The deload's rows hold the max, so each cycle's wave ends with its 5/3/1 week.
  it('moves no max from the deload weeks alone', async () => {
    const result = await complete('bbb-deload-only', { logs: (_lift, row) => row.weekType === 'deload' });
    expect(result.maxes).toEqual(MAXES);
  }, WHOLE_PROGRAM_TIMEOUT_MS);

  it('still raises each main lift once per cycle when every deload week is skipped', async () => {
    const result = await complete('bbb-no-deloads', { logs: (_lift, row) => row.weekType !== 'deload' });
    expect(result.maxes).toEqual({
      ...MAXES,
      'Overhead Press': MAXES['Overhead Press'] + 15,
      'Bench Press': MAXES['Bench Press'] + 15,
      Deadlift: MAXES.Deadlift + 30,
      Squat: MAXES.Squat + 30,
    });
  }, WHOLE_PROGRAM_TIMEOUT_MS);

  it('moves no max from the 5×10 slots and the assistance rows alone', async () => {
    const result = await complete('bbb-supplemental-only', { logs: (_lift, row) => row.order !== 1 });
    expect(result.macrocycleNum).toBe(2);
    expect(result.maxes).toEqual(MAXES);
  }, WHOLE_PROGRAM_TIMEOUT_MS);
});
