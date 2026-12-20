import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { defaultPoolEntry } from '@lifting-logbook/core';
import type { FocusDayPlanResponse, TrainingMaxResponse, WorkoutResponse } from '@lifting-logbook/types';
import { MACROCYCLE_ID_HEADER } from '@lifting-logbook/types/values';
import { createTestApp } from '../testing/create-test-app';

/**
 * Focus sets and the program's training maxes (#2232), in-memory adapters. A focus block can list
 * a lift the program also trains, such as Overhead Press in a Shoulders block. Its sets are logged
 * as ordinary lift records on the workout, so the end-of-macrocycle pass that starting the next
 * macrocycle runs reads them too. They follow the block's own progression, not the program's, so
 * the logger sends them with `holdsMax` (`isHeld` in view-models), and they leave the program's
 * max where its own sets put it.
 */
describe('Focus sets and program training maxes (e2e, in-memory adapters)', () => {
  const PROGRAM = '5-3-1';
  const base = `/programs/${PROGRAM}`;
  // 5-3-1 workout 1 plans Squat and Bench Press; Overhead Press is on workout 2.
  const OHP = 'Overhead Press';
  const OHP_MAX = 135;
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  const today = new Date().toISOString().slice(0, 10);
  // The sets are dated after the max is written, so the pass reads them as newer than it.
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

  /** A lifter with a 135 lb Overhead Press max and an active Shoulders block whose pool is Overhead Press. */
  const lifterWithAnOverheadPressFocus = async (user: string) => {
    const inject = (method: string, url: string, body?: unknown, macrocycleId?: string) =>
      app.getHttpAdapter().getInstance().inject({
        method: method as 'GET',
        url,
        headers: {
          authorization: `Bearer ${user}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(macrocycleId === undefined ? {} : { [MACROCYCLE_ID_HEADER]: macrocycleId }),
        },
        ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
      });
    expect((await inject('POST', `${base}/macrocycles/initialize`, { macrocycleDate: '2026-01-05' })).statusCode).toBe(201);
    const workout = (await inject('GET', `${base}/workouts/1`)).json() as WorkoutResponse;
    const id = workout.macrocycleId;
    if (typeof id !== 'string') throw new Error('the workout read returned no macrocycle id');
    expect(workout.lifts.map((l) => l.lift)).not.toContain(OHP);

    const maxes = await inject('PATCH', `${base}/training-maxes`, { maxes: [{ lift: OHP, weight: OHP_MAX, unit: 'lbs' }] });
    expect(maxes.statusCode).toBe(200);

    const block = await inject('POST', `/focus/blocks?today=${today}`, {
      area: 'Shoulders',
      period: 'monthly',
      align: 'custom',
      start: today,
      selection: 'rules',
      overlap: 'reduce',
      progression: 'manual',
      timer: { prep: 10, set: 45, rest: 60 },
      onEnd: 'prompt',
      nextArea: null,
      pool: [{ ...defaultPoolEntry(OHP), include: 'always' }],
    });
    expect(block.statusCode).toBe(201);
    const plan = (await inject('GET', `${base}/workouts/1/focus?today=${today}`)).json() as FocusDayPlanResponse;
    expect(plan.groups.flatMap((g) => g.items.map((item) => item.lift))).toEqual([OHP]);

    return {
      /**
       * Logs the focus lift's three sets on workout 1. `held` sends them as the logger sends a
       * focus set; without it, as it did before #2232.
       */
      logFocusSets: async (weight: number, reps: number, held: boolean) => {
        for (const setNum of [1, 2, 3]) {
          const res = await inject(
            'POST',
            `${base}/lift-records`,
            {
              macrocycleNum: 1,
              workoutNum: 1,
              date: tomorrow,
              lift: OHP,
              setNum,
              weight,
              reps,
              ...(held && { holdsMax: true }),
            },
            id,
          );
          expect(res.statusCode).toBe(201);
        }
      },
      /** Starts the next macrocycle, which runs the end-of-macrocycle pass, and reads the press's max. */
      pressMaxAfterTheMacrocycle: async () => {
        const started = await inject('POST', `${base}/macrocycles`, undefined, id);
        expect(started.statusCode).toBe(201);
        const after = (await inject('GET', `${base}/training-maxes`)).json() as TrainingMaxResponse[];
        return after.find((m) => m.lift === OHP)?.weight;
      },
    };
  };

  it('control: with no Overhead Press sets logged, the max stays', async () => {
    const lifter = await lifterWithAnOverheadPressFocus('focus-max-control');
    expect(await lifter.pressMaxAfterTheMacrocycle()).toBe(OHP_MAX);
  });

  // Heavier than the max at more reps than a 5-3-1 week-1 row asks for: as the program's own sets
  // they would raise the max.
  it('heavy focus sets, sent as the logger sends them, leave the program max alone', async () => {
    const lifter = await lifterWithAnOverheadPressFocus('focus-max-held');
    await lifter.logFocusSets(140, 8, true);
    expect(await lifter.pressMaxAfterTheMacrocycle()).toBe(OHP_MAX);
  });

  it('contrast: the same sets without the hold raise the program max, as before #2232', async () => {
    const lifter = await lifterWithAnOverheadPressFocus('focus-max-unheld');
    await lifter.logFocusSets(140, 8, false);
    expect(await lifter.pressMaxAfterTheMacrocycle()).toBe(145);
  });
});
