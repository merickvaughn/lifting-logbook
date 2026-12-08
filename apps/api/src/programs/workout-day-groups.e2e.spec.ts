import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { MACROCYCLE_ID_HEADER, ProgramDayGroupResponse, WorkoutResponse } from '@lifting-logbook/types';
import { createTestApp } from '../testing/create-test-app';

/**
 * A program-day group reaches the workout response (#1743): every workout on its day groups the
 * members it has, after its swaps and removes, with a letter no row group of the day uses, and a
 * workout can opt out of it with an `ungroup` override. Through the API and the in-memory
 * repositories.
 */
describe('Workout program-day groups (e2e, in-memory adapters, #1743)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  const ROW = {
    increment: 5,
    sets: 3,
    reps: 8,
    amrap: false,
    warmUpPct: '0.5',
    wtDecrementPct: 0,
    activation: 'none',
  };
  // Two weeks of two days. Offset 0: Squat and Leg Curl as row group A, then Bench Press, Barbell
  // Row and Dips. Offset 2: Deadlift, Bench Press and Barbell Row. Workouts 1 to 4 are week 1
  // offset 0, week 1 offset 2, week 2 offset 0 and week 2 offset 2.
  const day0 = (week: number) => [
    { ...ROW, week, offset: 0, lift: 'Squat', order: 1, group: 'A' },
    { ...ROW, week, offset: 0, lift: 'Leg Curl', order: 2, group: 'A' },
    { ...ROW, week, offset: 0, lift: 'Bench Press', order: 3 },
    { ...ROW, week, offset: 0, lift: 'Barbell Row', order: 4 },
    { ...ROW, week, offset: 0, lift: 'Dips', order: 5 },
  ];
  const day2 = (week: number) => [
    { ...ROW, week, offset: 2, lift: 'Deadlift', order: 1 },
    { ...ROW, week, offset: 2, lift: 'Bench Press', order: 2 },
    { ...ROW, week, offset: 2, lift: 'Barbell Row', order: 3 },
  ];
  const SPECS = [...day0(1), ...day2(1), ...day0(2), ...day2(2)];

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
    const created = await inject('POST', '/programs/custom', { name: 'Day groups', specs: SPECS });
    expect(created.statusCode).toBe(201);
    const base = `/programs/${created.json().id}`;
    expect((await inject('POST', `${base}/switch`)).statusCode).toBe(200);
    const workout = async (workoutNum = 1) => {
      const res = await inject('GET', `${base}/workouts/${workoutNum}`);
      expect(res.statusCode).toBe(200);
      return res.json() as WorkoutResponse;
    };
    sent.macrocycleId = (await workout()).macrocycleId;
    const overrides = (workoutNum: number) => `${base}/macrocycles/1/workouts/${workoutNum}/lift-overrides`;
    const save = async (body: Record<string, unknown>, workoutNum = 1) => {
      const res = await inject('POST', overrides(workoutNum), body);
      expect(res.statusCode).toBe(201);
    };
    const dayGroup = async (offset: number, lifts: { lift: string; occurrence?: number }[]) => {
      const res = await inject('POST', `${base}/day-groups`, { offset, lifts });
      expect(res.statusCode).toBe(201);
      return res.json() as ProgramDayGroupResponse;
    };
    return { inject, overrides, save, workout, dayGroup };
  };

  /** Each listed lift with its group and the program-day group it comes from, or none. */
  const groups = (w: WorkoutResponse) => w.lifts.map((l) => [l.lift, l.group, l.dayGroupId]);

  it('groups the members on every workout of its day, with a letter the row group leaves, and no other day', async () => {
    const user = await as('day-groups-every-day');
    const { id } = await user.dayGroup(0, [{ lift: 'Bench Press' }, { lift: 'Barbell Row' }]);
    const day0Grouped = [
      ['Squat', 'A', undefined],
      ['Leg Curl', 'A', undefined],
      ['Bench Press', 'B', id],
      ['Barbell Row', 'B', id],
      ['Dips', undefined, undefined],
    ];
    expect(groups(await user.workout(1))).toEqual(day0Grouped);
    expect(groups(await user.workout(3))).toEqual(day0Grouped);
    // Offset 2 has the same two lifts, but the group is for offset 0.
    expect(groups(await user.workout(2))).toEqual([
      ['Deadlift', undefined, undefined],
      ['Bench Press', undefined, undefined],
      ['Barbell Row', undefined, undefined],
    ]);
  });

  it('leaves a lift in its row group, and drops a group left with one member', async () => {
    const user = await as('day-groups-row-group');
    await user.dayGroup(0, [{ lift: 'Squat' }, { lift: 'Dips' }]);
    const w = await user.workout(1);
    expect(groups(w)).toEqual([
      ['Squat', 'A', undefined],
      ['Leg Curl', 'A', undefined],
      ['Bench Press', undefined, undefined],
      ['Barbell Row', undefined, undefined],
      ['Dips', undefined, undefined],
    ]);
    expect(w.lifts[4]).not.toHaveProperty('group');
    expect(w.lifts[4]).not.toHaveProperty('dayGroupId');
  });

  it('does not group a member swapped for another lift, and drops the group when that leaves one', async () => {
    const user = await as('day-groups-swap');
    await user.dayGroup(0, [{ lift: 'Bench Press' }, { lift: 'Barbell Row' }]);
    await user.save({ action: 'replace', lift: 'Barbell Row', replacedBy: 'Pull-up' });
    expect(groups(await user.workout(1))).toEqual([
      ['Squat', 'A', undefined],
      ['Leg Curl', 'A', undefined],
      ['Bench Press', undefined, undefined],
      ['Pull-up', undefined, undefined],
      ['Dips', undefined, undefined],
    ]);
    // Week 2's workout on the day has no swap, so it is grouped.
    expect(groups(await user.workout(3)).map(([, group]) => group)).toEqual(['A', 'A', 'B', 'B', undefined]);
  });

  it('groups the members a remove leaves, when there are still two', async () => {
    const user = await as('day-groups-remove');
    const { id } = await user.dayGroup(0, [{ lift: 'Bench Press' }, { lift: 'Barbell Row' }, { lift: 'Dips' }]);
    await user.save({ action: 'remove', lift: 'Barbell Row' });
    expect(groups(await user.workout(1))).toEqual([
      ['Squat', 'A', undefined],
      ['Leg Curl', 'A', undefined],
      ['Bench Press', 'B', id],
      ['Dips', 'B', id],
    ]);
    await user.save({ action: 'remove', lift: 'Dips' });
    expect(groups(await user.workout(1)).map(([, group]) => group)).toEqual(['A', 'A', undefined]);
  });

  it('lets one workout opt out of the group, and undoing the opt-out groups it again', async () => {
    const user = await as('day-groups-opt-out');
    const { id } = await user.dayGroup(0, [{ lift: 'Bench Press' }, { lift: 'Barbell Row' }]);
    await user.save({ action: 'ungroup', lift: id });
    const ungrouped = groups(await user.workout(1));
    expect(ungrouped.map(([, group, dayGroupId]) => [group, dayGroupId])).toEqual([
      ['A', undefined],
      ['A', undefined],
      [undefined, undefined],
      [undefined, undefined],
      [undefined, undefined],
    ]);
    // Only that workout: week 2's workout on the day is still grouped.
    expect(groups(await user.workout(3))[2]).toEqual(['Bench Press', 'B', id]);

    const undo = await user.inject('DELETE', `${user.overrides(1)}/${encodeURIComponent(id)}`);
    expect(undo.statusCode).toBe(204);
    expect(groups(await user.workout(1))[2]).toEqual(['Bench Press', 'B', id]);
  });

  it("refuses an opt-out of an unknown group (404) or another day's (400)", async () => {
    const user = await as('day-groups-opt-out-invalid');
    const day2Group = await user.dayGroup(2, [{ lift: 'Bench Press' }, { lift: 'Barbell Row' }]);
    const unknown = await user.inject('POST', user.overrides(1), {
      action: 'ungroup',
      lift: '00000000-0000-4000-8000-000000000000',
    });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toMatchObject({ code: 'program-day-group-not-found' });
    const otherDay = await user.inject('POST', user.overrides(1), { action: 'ungroup', lift: day2Group.id });
    expect(otherDay.statusCode).toBe(400);
    expect(groups(await user.workout(2)).map(([, group]) => group)).toEqual([undefined, 'A', 'A']);
  });
});
