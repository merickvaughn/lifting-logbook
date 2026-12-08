import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { complexIdOf, plannedStages } from '@lifting-logbook/core';
import type {
  BarbellComplexResponse,
  LastSetPlan,
  LiftingProgramSpecResponse,
  WorkoutResponse,
} from '@lifting-logbook/types';
import { createTestApp } from '../testing/create-test-app';
import {
  completeProgram,
  logWorkout,
  OPEN_STAGE_REPS,
  plannedWorkSets,
  programClient,
  slotsOf,
  startBuiltInProgram,
  type LogWorkoutOptions,
  type ProgramClient,
} from '../testing/program-completion';

/**
 * Completing a workout, then a whole program, of each grouping type through the API (#1825): a
 * superset (the built-in 10×10), a circuit, a complex, a drop set and a rest-pause set. Each logs
 * every planned set at its planned weight and reps, reads the workout back complete, then starts
 * the next macrocycle and checks the training maxes moved by the program's rules. In-memory
 * adapters only, not the programs contract: each program logs hundreds of sets, which a Postgres
 * run would make slow, and grouped-sets.db.e2e.spec.ts covers the grouped sets' storage there.
 */
// Logging all 24 workouts of the 10×10 can pass Jest's 5 s default on a CI runner, where the
// win32-only 15 s testTimeout doesn't apply (#1861).
const FULL_PROGRAM_TIMEOUT_MS = 30_000;

describe('Completing grouped workouts and programs (e2e, in-memory adapters, #1825)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  const ROW = {
    week: 1,
    increment: 5,
    sets: 3,
    reps: 5,
    amrap: false,
    warmUpPct: '',
    wtDecrementPct: 0,
    activation: 'compound',
    progression: 'linear',
  };

  /** A custom program of `specs`, `lengthWeeks` long, switched to, with its macrocycle id held. */
  const customProgram = async (user: string, specs: object[], lengthWeeks: number): Promise<ProgramClient> => {
    const created = await programClient(app, user, 'custom').inject('POST', '/programs/custom', {
      name: user,
      specs,
      lengthWeeks,
    });
    expect(created.statusCode).toBe(201);
    const client = programClient(app, user, (created.json() as { id: string }).id);
    expect((await client.inject('POST', `${client.base}/switch`)).statusCode).toBe(200);
    await client.holdMacrocycleId();
    return client;
  };

  /**
   * Checks a logged workout read back: every slot lists its planned sets, none planned, each set
   * in its slot's group, and a staged last set with its stages, or none where it was logged plain.
   */
  const expectComplete = (
    spec: readonly LiftingProgramSpecResponse[],
    read: WorkoutResponse,
    { complexes = new Map(), withStages }: LogWorkoutOptions = {},
  ) => {
    for (const { lift, row } of slotsOf(spec, read)) {
      expect(lift.planned).toBe(false);
      const complexId = complexIdOf(row.lift);
      const components = complexId === undefined ? 1 : complexes.get(complexId)?.components.length ?? 0;
      expect(lift.sets).toHaveLength(row.sets * components);
      for (const set of lift.sets) expect(set.setGroup).toBe(lift.group);
      if (lift.lastSet) {
        const last = lift.sets[lift.sets.length - 1];
        const staged = withStages?.(lift) ?? true;
        expect(last?.setStyle).toBe(staged ? lift.lastSet.style : undefined);
        expect(last?.stages?.length ?? 0).toBe(staged ? lift.lastSet.stages : 0);
      }
    }
  };

  /** Logs all `count` workouts of the program, checking each reads back complete, then starts the next macrocycle. */
  const completeAll = (client: ProgramClient, maxes: Record<string, number>, count: number, options: LogWorkoutOptions = {}) =>
    completeProgram(client, maxes, count, (spec, read) => expectComplete(spec, read, options), options);

  /** Each listed lift's max raised by `by`. */
  const raised = (maxes: Record<string, number>, by: number) =>
    Object.fromEntries(Object.entries(maxes).map(([lift, w]) => [lift, w + by]));

  describe('superset: the built-in 10×10', () => {
    const PROGRAM = 'gvt-10x10';
    // Each lift's training max. Its sets plan at 75% of it below and two thirds above (#1841).
    const MAXES = {
      Squat: 200,
      'Dumbbell Lunge': 50,
      'Incline Dumbbell Press': 60,
      'Dumbbell Row': 70,
      'Front Squat': 150,
      'Romanian Deadlift': 180,
      'Lat Pulldown': 120,
      'Dumbbell Bench Press': 65,
    };
    const SUPERSET_LIFTS = new Set(['Incline Dumbbell Press', 'Dumbbell Row', 'Lat Pulldown', 'Dumbbell Bench Press']);

    const start = (user: string) => startBuiltInProgram(app, user, PROGRAM, MAXES);

    it('logs a full upper day as one superset: every set saved in group A, every planned set logged', async () => {
      const client = await start('complete-gvt-workout');
      const spec = await client.spec();
      // Workout 2 is Tuesday, the first upper day.
      const tuesday = await client.workout(2);
      expect(tuesday.lifts.map((l) => [l.lift, l.group])).toEqual([
        ['Incline Dumbbell Press', 'A'],
        ['Dumbbell Row', 'A'],
      ]);
      // Every set at one weight, 10 × 10: two thirds of 60 and of 70, rounded to the bar.
      const WEIGHTS: Record<string, number> = { 'Incline Dumbbell Press': 40, 'Dumbbell Row': 45 };
      for (const { lift, row } of slotsOf(spec, tuesday)) {
        expect(plannedWorkSets(row, MAXES[lift.lift as keyof typeof MAXES])).toEqual(
          Array.from({ length: 10 }, (_, i) => ({ setNum: i + 1, weight: WEIGHTS[lift.lift], reps: 10 })),
        );
      }

      const written = await logWorkout(client, spec, tuesday, MAXES);
      expect(written).toHaveLength(20);
      for (const set of written) expect(set.setGroup).toBe('A');

      const read = await client.workout(2);
      expectComplete(spec, read);
      expect(read.lifts.map((l) => [l.lift, l.sets.map((s) => [s.weight, s.reps])])).toEqual([
        ['Incline Dumbbell Press', Array.from({ length: 10 }, () => [40, 10])],
        ['Dumbbell Row', Array.from({ length: 10 }, () => [45, 10])],
      ]);
    });

    it("completes all 6 weeks: each lift's weight gains 5 lb once, and the macrocycle number advances", async () => {
      const client = await start('complete-gvt-program');
      const result = await completeAll(client, MAXES, 24);

      // Four days a week for six weeks.
      expect(result.workouts).toHaveLength(24);
      for (const w of result.workouts) {
        for (const lift of w.lifts) expect(lift.group).toBe(SUPERSET_LIFTS.has(lift.lift) ? 'A' : undefined);
      }
      expect(result.macrocycleNum).toBe(2);
      // Each max is the one whose share plans 5 lb more than before (#1840): Squat's 150 becomes
      // 155 from 205, and Dumbbell Row's 45 becomes 50 from 75.
      expect(result.maxes).toEqual({
        Squat: 205,
        'Dumbbell Lunge': 60,
        'Incline Dumbbell Press': 65,
        'Dumbbell Row': 75,
        'Front Squat': 160,
        'Romanian Deadlift': 185,
        'Lat Pulldown': 125,
        'Dumbbell Bench Press': 75,
      });
    }, FULL_PROGRAM_TIMEOUT_MS);
  });

  describe('circuit: three lifts in one group', () => {
    const SPECS = [
      { ...ROW, offset: 0, lift: 'Squat', order: 1, group: 'A' },
      { ...ROW, offset: 0, lift: 'Bench Press', order: 2, group: 'A' },
      { ...ROW, offset: 0, lift: 'Barbell Row', order: 3, group: 'A' },
      { ...ROW, offset: 3, lift: 'Deadlift', order: 1, group: 'A' },
      { ...ROW, offset: 3, lift: 'Overhead Press', order: 2, group: 'A' },
      { ...ROW, offset: 3, lift: 'Barbell Row', order: 3, group: 'A' },
    ];
    const MAXES = { Squat: 250, 'Bench Press': 200, 'Barbell Row': 150, Deadlift: 300, 'Overhead Press': 100 };

    it('completes a circuit workout, then the 2-week program: every lift progresses as it would alone', async () => {
      const client = await customProgram('complete-circuit', SPECS, 2);
      await client.setMaxes(MAXES);
      const spec = await client.spec();

      const first = await client.workout(1);
      const written = await logWorkout(client, spec, first, MAXES);
      expect(written).toHaveLength(9);
      for (const set of written) expect(set.setGroup).toBe('A');
      expectComplete(spec, await client.workout(1));

      const result = await completeAll(client, MAXES, 4, { logs: (lift) => lift.sets.length === 0 });
      expect(result.workouts).toHaveLength(4);
      expect(result.macrocycleNum).toBe(2);
      expect(result.maxes).toEqual(raised(MAXES, 5));
    });
  });

  describe('complex', () => {
    const COMPONENTS = [
      { lift: 'Deadlift', reps: 5 },
      { lift: 'Front Squat', reps: 5 },
      { lift: 'Push Press', reps: 5 },
    ];
    // The complex plans from its weakest component, Push Press.
    const MAXES = { Deadlift: 300, 'Front Squat': 200, 'Push Press': 150, Squat: 250, 'Bench Press': 200 };

    it('completes a complex workout, then the 2-week program: complex sets move no max, the lifts beside it do', async () => {
      const USER = 'complete-complex';
      const createdComplex = await programClient(app, USER, 'custom').inject('POST', '/lifts/complexes', {
        name: 'Bear',
        components: COMPONENTS,
      });
      expect(createdComplex.statusCode).toBe(201);
      const complex = createdComplex.json() as BarbellComplexResponse;
      const complexes = new Map([[complex.id, complex]]);

      // A complex row plans its rounds as sets; it takes no progression of its own.
      const COMPLEX_ROW = { ...ROW, lift: `complex:${complex.id}`, order: 1, progression: null };
      const user = await customProgram(
        USER,
        [
          { ...COMPLEX_ROW, offset: 0 },
          { ...ROW, offset: 0, lift: 'Squat', order: 2 },
          { ...COMPLEX_ROW, offset: 3 },
          { ...ROW, offset: 3, lift: 'Bench Press', order: 2 },
        ],
        2,
      );
      await user.setMaxes(MAXES);
      const spec = await user.spec();

      const first = await user.workout(1);
      expect(first.lifts.map((l) => l.lift)).toEqual([`complex:${complex.id}`, 'Squat']);
      const written = await logWorkout(user, spec, first, MAXES, { complexes });
      const complexSets = written.filter((s) => s.complex === 'Bear');
      // Three rounds of three lifts, each at the weakest lift's max.
      expect(complexSets).toHaveLength(9);
      for (const set of complexSets) {
        expect(set.weight).toBe(150);
        expect(set.complexRound).toBeGreaterThanOrEqual(1);
      }
      const read = await user.workout(1);
      expectComplete(spec, read, { complexes });
      expect(read.lifts[0]?.sets.map((s) => [s.lift, s.complexRound])).toEqual([
        ['Deadlift', 1], ['Front Squat', 1], ['Push Press', 1],
        ['Deadlift', 2], ['Front Squat', 2], ['Push Press', 2],
        ['Deadlift', 3], ['Front Squat', 3], ['Push Press', 3],
      ]);

      const result = await completeAll(user, MAXES, 4, { complexes, logs: (lift) => lift.sets.length === 0 });
      expect(result.workouts).toHaveLength(4);
      expect(result.macrocycleNum).toBe(2);
      expect(result.maxes).toEqual({
        ...MAXES,
        Squat: MAXES.Squat + 5,
        'Bench Press': MAXES['Bench Press'] + 5,
      });
    });
  });

  // A last-set plan with the stage rule `all`: the session moves the max only with its last set's
  // planned stages done (#1740).
  describe.each<[string, LastSetPlan]>([
    ['drop set', { style: 'drop', stages: 2, reps: null, dropPct: 20, rule: 'all' }],
    ['rest-pause set', { style: 'rest_pause', stages: 2, reps: 3, restSeconds: 15, rule: 'all' }],
  ])('%s', (name, plan) => {
    const slug = plan.style;
    const SPECS = [
      { ...ROW, offset: 0, lift: 'Bench Press', order: 1, reps: 8, lastSet: plan },
      { ...ROW, offset: 0, lift: 'Squat', order: 2 },
      { ...ROW, offset: 3, lift: 'Overhead Press', order: 1, reps: 8, lastSet: plan },
      { ...ROW, offset: 3, lift: 'Deadlift', order: 2 },
    ];
    const MAXES = { 'Bench Press': 200, Squat: 250, 'Overhead Press': 100, Deadlift: 300 };

    it(`completes a workout ending in a ${name}, then the 2-week program: each lift gains its increment`, async () => {
      const client = await customProgram(`complete-${slug}`, SPECS, 2);
      await client.setMaxes(MAXES);
      const spec = await client.spec();

      const first = await client.workout(1);
      expect(first.lifts.map((l) => [l.lift, l.lastSet])).toEqual([
        ['Bench Press', plan],
        ['Squat', undefined],
      ]);
      const written = await logWorkout(client, spec, first, MAXES);
      // Bench Press's three sets at 200, the last with its stages; then Squat's three, plain.
      const staged = written.filter((s) => s.setStyle !== undefined);
      expect(staged).toEqual([
        expect.objectContaining({
          lift: 'Bench Press',
          setNum: 3,
          weight: 200,
          setStyle: plan.style,
          stages: plannedStages(plan, 200, 5).map((s) => ({
            weight: s.weight,
            reps: s.reps ?? OPEN_STAGE_REPS,
            ...(s.restSeconds === undefined ? {} : { restSeconds: s.restSeconds }),
          })),
        }),
      ]);
      expect(staged[0]?.stages).toHaveLength(2);
      const read = await client.workout(1);
      expectComplete(spec, read);
      expect(read.lifts[0]?.sets[2]?.stages).toEqual(staged[0]?.stages);

      const result = await completeAll(client, MAXES, 4, { logs: (lift) => lift.sets.length === 0 });
      expect(result.workouts).toHaveLength(4);
      expect(result.macrocycleNum).toBe(2);
      expect(result.maxes).toEqual(raised(MAXES, 5));
    });

    it(`holds a lift whose ${name} is logged without its stages, under the rule all`, async () => {
      const client = await customProgram(`complete-${slug}-unstaged`, SPECS, 2);
      await client.setMaxes(MAXES);
      // Every set logged, but each Bench Press session's last set as a plain set: every rep reached,
      // no stages. Any one session that did its stages would move the max.
      const result = await completeAll(client, MAXES, 4, { withStages: (lift) => lift.lift !== 'Bench Press' });
      expect(result.macrocycleNum).toBe(2);
      expect(result.maxes).toEqual({ ...raised(MAXES, 5), 'Bench Press': MAXES['Bench Press'] });
    });
  });
});
