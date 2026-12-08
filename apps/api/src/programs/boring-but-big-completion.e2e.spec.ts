import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createTestApp } from '../testing/create-test-app';
import { logWorkout, plannedWorkSets, programClient, rowsOf, type LogWorkoutOptions } from '../testing/program-completion';

/**
 * The built-in 5/3/1 Boring But Big completed through the API (#1825): all 12 weeks, every set at
 * its planned weight and reps, then the next macrocycle. Each main lift's training max rises by its
 * increment once per 4-week cycle; the 5×10 slots, which hold the max, and the assistance rows,
 * which are `manual`, move none. In-memory adapters.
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

  // The whole program is about 600 writes.
  jest.setTimeout(60_000);

  // Chosen so each planned percentage lands on the lift's increment exactly.
  const MAXES = {
    'Overhead Press': 100,
    Deadlift: 400,
    'Bench Press': 200,
    Squat: 200,
    'Lat Pulldown': 100,
    'Cable Crunch': 50,
  };

  const start = async (user: string) => {
    const client = programClient(app, user, PROGRAM);
    expect(
      (await client.inject('POST', `${client.base}/macrocycles/initialize`, { macrocycleDate: '2026-01-05' })).statusCode,
    ).toBe(201);
    expect((await client.inject('POST', `${client.base}/switch`)).statusCode).toBe(200);
    await client.holdMacrocycleId();
    await client.setMaxes(MAXES);
    return client;
  };

  /** Logs every workout of the program (or the slots `options.logs` keeps), then starts the next macrocycle. */
  const complete = async (user: string, options: LogWorkoutOptions = {}) => {
    const client = await start(user);
    const spec = await client.spec();
    const workouts = await client.workouts();
    for (const w of workouts) {
      await logWorkout(client, spec, w, MAXES, options);
      // Read back: every slot it logged lists its planned sets.
      for (const { lift, row } of rowsOf(spec, await client.workout(w.workoutNum))) {
        const logged = options.logs?.(lift, row) ?? true;
        expect([w.workoutNum, lift.lift, lift.occurrence, lift.sets.length]).toEqual([
          w.workoutNum,
          row.lift,
          lift.occurrence,
          logged ? row.sets : 0,
        ]);
      }
    }
    const next = await client.startNextMacrocycle();
    return { workouts, spec, macrocycleNum: next.macrocycleNum, maxes: await client.maxes() };
  };

  it('plans a week-1 main lift at 85/75/65% of its max, then its 5×10 at 50%, then lat work', async () => {
    const client = await start('bbb-week-1');
    const spec = await client.spec();
    const first = await client.workout(1);
    const slots = rowsOf(spec, first);
    expect(slots.map(({ lift }) => [lift.lift, lift.occurrence])).toEqual([
      ['Overhead Press', undefined],
      ['Overhead Press', 1],
      ['Lat Pulldown', undefined],
    ]);
    const [main, fiveByTen] = slots;
    expect(main && plannedWorkSets(main.row, MAXES['Overhead Press'])).toEqual([
      { setNum: 1, weight: 85, reps: 5 },
      { setNum: 2, weight: 75, reps: 5 },
      { setNum: 3, weight: 65, reps: 5 },
    ]);
    expect(fiveByTen && plannedWorkSets(fiveByTen.row, MAXES['Overhead Press'])).toEqual(
      Array.from({ length: 5 }, (_, i) => ({ setNum: i + 1, weight: 50, reps: 10 })),
    );

    // Deadlift's day plans the same shares of its own max.
    const deadliftDay = rowsOf(spec, await client.workout(2));
    expect(deadliftDay.map(({ lift }) => lift.lift)).toEqual(['Deadlift', 'Deadlift', 'Cable Crunch']);
    expect(deadliftDay.slice(0, 2).map(({ row }) => plannedWorkSets(row, MAXES.Deadlift).map((s) => s.weight))).toEqual([
      [340, 300, 260],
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
      expect(rowsOf(result.spec, w).map(({ row }) => [row.weekType, row.sets])).toEqual([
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
  });

  // The deload's rows hold the max, so each cycle's wave ends with its 5/3/1 week.
  it('moves no max from the deload weeks alone', async () => {
    const result = await complete('bbb-deload-only', { logs: (_lift, row) => row.weekType === 'deload' });
    expect(result.maxes).toEqual(MAXES);
  });

  it('still raises each main lift once per cycle when every deload week is skipped', async () => {
    const result = await complete('bbb-no-deloads', { logs: (_lift, row) => row.weekType !== 'deload' });
    expect(result.maxes).toEqual({
      ...MAXES,
      'Overhead Press': MAXES['Overhead Press'] + 15,
      'Bench Press': MAXES['Bench Press'] + 15,
      Deadlift: MAXES.Deadlift + 30,
      Squat: MAXES.Squat + 30,
    });
  });

  it('moves no max from the 5×10 slots and the assistance rows alone', async () => {
    const result = await complete('bbb-supplemental-only', { logs: (_lift, row) => row.order !== 1 });
    expect(result.macrocycleNum).toBe(2);
    expect(result.maxes).toEqual(MAXES);
  });
});
