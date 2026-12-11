import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { LastSetPlan, WorkoutResponse } from '@lifting-logbook/types';
import { MACROCYCLE_ID_HEADER } from '@lifting-logbook/types/values';
import { plannedStages } from '@lifting-logbook/core';
import { createTestApp } from '../testing/create-test-app';

/**
 * A custom program row's last-set plan reaches the workout response (#1740): each planned lift
 * carries its slot's plan, a swapped-in lift keeps its slot's, and an added lift has none. The
 * response carries the plan; the stage weights follow from it and the last set's planned weight
 * through core's `plannedStages`, which the web logger calls. Through the API and the in-memory
 * repositories.
 */
describe('Workout last-set plans (e2e, in-memory adapters, #1740)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  const DROP: LastSetPlan = { style: 'drop', stages: 3, reps: null, dropPct: 20, rule: 'first' };
  const REST_PAUSE: LastSetPlan = { style: 'rest_pause', stages: 3, reps: 3, restSeconds: 15, rule: 'all' };
  const ROW = {
    week: 1,
    offset: 0,
    increment: 5,
    sets: 3,
    reps: 8,
    amrap: false,
    warmUpPct: '0.5',
    wtDecrementPct: 0,
    activation: 'none',
  };
  // Day 1: Bench Press ends in a drop set, Barbell Row in a rest-pause set, Squat in a plain set.
  const SPECS = [
    { ...ROW, lift: 'Bench Press', order: 1, lastSet: DROP },
    { ...ROW, lift: 'Barbell Row', order: 2, lastSet: REST_PAUSE },
    { ...ROW, lift: 'Squat', order: 3 },
  ];

  /** Each test acts as its own user, with its own program switched to. */
  const as = async (user: string) => {
    const sent: { macrocycleId?: string } = {};
    const inject = (method: string, url: string, body?: unknown) =>
      app.getHttpAdapter().getInstance().inject({
        method: method as 'GET',
        url,
        headers: {
          authorization: `Bearer ${user}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(sent.macrocycleId === undefined ? {} : { [MACROCYCLE_ID_HEADER]: sent.macrocycleId }),
        },
        ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
      });
    const created = await inject('POST', '/programs/custom', { name: 'Last sets', specs: SPECS });
    expect(created.statusCode).toBe(201);
    const base = `/programs/${created.json().id}`;
    expect((await inject('POST', `${base}/switch`)).statusCode).toBe(200);
    const workout = async () => {
      const res = await inject('GET', `${base}/workouts/1`);
      expect(res.statusCode).toBe(200);
      return res.json() as WorkoutResponse;
    };
    sent.macrocycleId = (await workout()).macrocycleId;
    const save = async (body: Record<string, unknown>) => {
      const res = await inject('POST', `${base}/macrocycles/1/workouts/1/lift-overrides`, body);
      expect(res.statusCode).toBe(201);
    };
    return { save, workout };
  };

  /** Each listed lift with its plan, or none. */
  const plans = (w: WorkoutResponse) => w.lifts.map((l) => [l.lift, l.lastSet]);

  it("gives each planned lift its slot's plan, and none for a slot without one", async () => {
    const user = await as('last-set-planned');
    const w = await user.workout();
    expect(plans(w)).toEqual([
      ['Bench Press', DROP],
      ['Barbell Row', REST_PAUSE],
      ['Squat', undefined],
    ]);
    expect(w.lifts[2]).not.toHaveProperty('lastSet');

    // The stages after a 200 lb last set: each drop 20% lighter than the one before, rounded to the
    // increment (128 → 130, 104 → 105).
    const [bench] = w.lifts;
    expect(bench?.lastSet && plannedStages(bench.lastSet, 200, ROW.increment)).toEqual([
      { weight: 160, reps: null },
      { weight: 130, reps: null },
      { weight: 105, reps: null },
    ]);
  });

  it("keeps a swapped-in lift's slot plan, and gives an added lift none", async () => {
    const user = await as('last-set-replace');
    await user.save({ action: 'replace', lift: 'Bench Press', replacedBy: 'Dumbbell Bench Press' });
    await user.save({ action: 'add', lift: 'Chin-up' });
    expect(plans(await user.workout())).toEqual([
      ['Dumbbell Bench Press', DROP],
      ['Barbell Row', REST_PAUSE],
      ['Squat', undefined],
      ['Chin-up', undefined],
    ]);
  });
});
