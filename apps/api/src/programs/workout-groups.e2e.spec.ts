import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { WorkoutResponse } from '@lifting-logbook/types';
import { MACROCYCLE_ID_HEADER } from '@lifting-logbook/types/values';
import { createTestApp } from '../testing/create-test-app';

/**
 * A custom program day's superset reaches the workout response (#1739): each planned lift names its
 * group, a swapped-in lift keeps its slot's, and a group a Manage Lifts remove leaves with one member
 * is dropped. Through the API and the in-memory repositories.
 */
describe('Workout lift groups (e2e, in-memory adapters, #1739)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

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
  // Day 1: Bench Press and Barbell Row as superset A, then Squat on its own.
  const SPECS = [
    { ...ROW, lift: 'Bench Press', order: 1, group: 'A' },
    { ...ROW, lift: 'Barbell Row', order: 2, group: 'A' },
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
    const created = await inject('POST', '/programs/custom', { name: 'Supersets', specs: SPECS });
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

  /** Each listed lift with its group, or none. */
  const groups = (w: WorkoutResponse) => w.lifts.map((l) => [l.lift, l.group]);

  it('names each planned lift its group, and none for a lift in no group', async () => {
    const user = await as('groups-planned');
    expect(groups(await user.workout())).toEqual([
      ['Bench Press', 'A'],
      ['Barbell Row', 'A'],
      ['Squat', undefined],
    ]);
  });

  it('keeps a swapped-in lift in its slot’s group, and puts an added lift in none', async () => {
    const user = await as('groups-replace');
    await user.save({ action: 'replace', lift: 'Barbell Row', replacedBy: 'Pull-up' });
    await user.save({ action: 'add', lift: 'Chin-up' });
    expect(groups(await user.workout())).toEqual([
      ['Bench Press', 'A'],
      ['Pull-up', 'A'],
      ['Squat', undefined],
      ['Chin-up', undefined],
    ]);
  });

  it('drops the group when a remove leaves it one member', async () => {
    const user = await as('groups-remove');
    await user.save({ action: 'remove', lift: 'Barbell Row' });
    const w = await user.workout();
    expect(groups(w)).toEqual([
      ['Bench Press', undefined],
      ['Squat', undefined],
    ]);
    expect(w.lifts[0]).not.toHaveProperty('group');
  });
});
