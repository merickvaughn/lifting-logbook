import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { CustomProgramResponse, CustomProgramSpecRow, WorkoutResponse } from '@lifting-logbook/types';
import { MACROCYCLE_ID_HEADER, rowGroupOptOut } from '@lifting-logbook/types/values';
import { createTestApp } from '../testing/create-test-app';

/**
 * A custom program's group timing (#2064): the program stores and returns it, refuses one its group's
 * rows disagree on or that sits on a row with no group, and the workout response names each group's
 * timing on its members. Through the API and the in-memory repositories.
 */
describe('Group timing (e2e, in-memory adapters, #2064)', () => {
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
  const CAP = { kind: 'cap', seconds: 900 } as const;
  const EVERY = { kind: 'interval', seconds: 60, rounds: 10 } as const;
  // Day 1: Bench Press and Barbell Row capped at 15 minutes as group A, Squat and Deadlift a round
  // every 60 seconds for 10 rounds as group B, then Curl on its own.
  const SPECS: CustomProgramSpecRow[] = [
    { ...ROW, lift: 'Bench Press', order: 1, group: 'A', groupTiming: CAP },
    { ...ROW, lift: 'Barbell Row', order: 2, group: 'A', groupTiming: CAP },
    { ...ROW, lift: 'Squat', order: 3, group: 'B', groupTiming: EVERY },
    { ...ROW, lift: 'Deadlift', order: 4, group: 'B', groupTiming: EVERY },
    { ...ROW, lift: 'Curl', order: 5 },
  ];

  /** Each test acts as its own user. */
  const as = (user: string) => {
    const sent: { macrocycleId?: string } = {};
    return (method: string, url: string, body?: unknown) =>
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
  };

  it('stores and returns each row its group timing, and keeps it through an update that leaves it out', async () => {
    const inject = as('timing-stored');
    const created = await inject('POST', '/programs/custom', { name: 'Timed', specs: SPECS });
    expect(created.statusCode).toBe(201);
    const program = created.json() as CustomProgramResponse;
    expect(program.specs.map((s) => [s.lift, s.groupTiming])).toEqual([
      ['Bench Press', CAP],
      ['Barbell Row', CAP],
      ['Squat', EVERY],
      ['Deadlift', EVERY],
      ['Curl', undefined],
    ]);

    // An older client that sends no timing keeps the stored one while the row stays in its group.
    const untouched = SPECS.map(({ groupTiming: _t, ...row }) => row);
    const updated = await inject('PUT',`/programs/custom/${program.id}`, { specs: untouched });
    expect(updated.statusCode).toBe(200);
    expect((updated.json() as CustomProgramResponse).specs.map((s) => s.groupTiming)).toEqual([CAP, CAP, EVERY, EVERY, undefined]);
  });

  it('refuses a group whose rows disagree, a timing on a row with no group, and one out of bounds', async () => {
    const inject = as('timing-refused');
    const post = (specs: unknown[]) => inject('POST', '/programs/custom', { name: 'Timed', specs });

    const mismatch = await post([SPECS[0], { ...SPECS[1], groupTiming: EVERY }, ...SPECS.slice(2)]);
    expect(mismatch.statusCode).toBe(400);
    expect(mismatch.json().message).toContain("group A's rows give different timings");

    const ungrouped = await post([...SPECS.slice(0, 4), { ...SPECS[4], groupTiming: CAP }]);
    expect(ungrouped.statusCode).toBe(400);
    expect(ungrouped.json().message).toContain('needs a Group');

    const tooLong = await post(SPECS.map((s) => (s.group === 'A' ? { ...s, groupTiming: { kind: 'cap', seconds: 3660 } } : s)));
    expect(tooLong.statusCode).toBe(400);
    expect(JSON.stringify(tooLong.json())).toContain('1 to 60 minutes');
  });

  it("names each group's timing on its members in the workout response, and drops it with a split group", async () => {
    const inject = as('timing-workout');
    const created = await inject('POST', '/programs/custom', { name: 'Timed', specs: SPECS });
    const base = `/programs/${created.json().id}`;
    expect((await inject('POST', `${base}/switch`)).statusCode).toBe(200);
    const workout = async () => {
      const res = await inject('GET', `${base}/workouts/1`);
      expect(res.statusCode).toBe(200);
      return res.json() as WorkoutResponse;
    };
    const first = await workout();
    expect(first.lifts.map((l) => [l.lift, l.group, l.groupTiming])).toEqual([
      ['Bench Press', 'A', CAP],
      ['Barbell Row', 'A', CAP],
      ['Squat', 'B', EVERY],
      ['Deadlift', 'B', EVERY],
      ['Curl', undefined, undefined],
    ]);

    // Splitting group B on this workout takes its timing with it.
    const split = await app.getHttpAdapter().getInstance().inject({
      method: 'POST',
      url: `${base}/macrocycles/1/workouts/1/lift-overrides`,
      headers: {
        authorization: 'Bearer timing-workout',
        'content-type': 'application/json',
        [MACROCYCLE_ID_HEADER]: first.macrocycleId,
      },
      payload: JSON.stringify({ action: 'ungroup', lift: rowGroupOptOut('B') }),
    });
    expect(split.statusCode).toBe(201);
    const after = await workout();
    expect(after.lifts.map((l) => [l.lift, l.group, l.groupTiming])).toEqual([
      ['Bench Press', 'A', CAP],
      ['Barbell Row', 'A', CAP],
      ['Squat', undefined, undefined],
      ['Deadlift', undefined, undefined],
      ['Curl', undefined, undefined],
    ]);
  });

  // #2150: a work/rest timing times one lift on its own, Tabata-style; a cap or an interval can't.
  describe('a work/rest timing (#2150)', () => {
    const TABATA = { kind: 'workrest', workSeconds: 20, restSeconds: 10, rounds: 8 } as const;
    const LONE: CustomProgramSpecRow[] = [
      { ...ROW, lift: 'Thruster', order: 1, group: 'A', groupTiming: TABATA },
      { ...ROW, lift: 'Curl', order: 2 },
    ];

    it('keeps a lone lift timed work/rest as a group, and refuses a lone cap or interval', async () => {
      const inject = as('workrest-lone');
      const created = await inject('POST', '/programs/custom', { name: 'Tabata', specs: LONE });
      expect(created.statusCode).toBe(201);
      expect((created.json() as CustomProgramResponse).specs.map((s) => [s.lift, s.group, s.groupTiming])).toEqual([
        ['Thruster', 'A', TABATA],
        ['Curl', undefined, undefined],
      ]);

      for (const timing of [CAP, EVERY]) {
        const lone = await inject('POST', '/programs/custom', { name: 'Lone', specs: [{ ...LONE[0], groupTiming: timing }] });
        expect(lone.statusCode).toBe(400);
        expect(lone.json().message).toContain('group A has only one lift');
      }
      const zeroRest = await inject('POST', '/programs/custom', {
        name: 'Zero',
        specs: [{ ...LONE[0], groupTiming: { ...TABATA, restSeconds: 0 } }],
      });
      expect(zeroRest.statusCode).toBe(400);
      expect(JSON.stringify(zeroRest.json())).toContain("work/rest timing's rest runs from 1 to 600 seconds");
    });

    it('names the timing on the workout, and stores the rounds as ordinary sets at one weight', async () => {
      const user = 'workrest-log';
      const inject = as(user);
      const created = await inject('POST', '/programs/custom', { name: 'Tabata', specs: LONE });
      const base = `/programs/${created.json().id}`;
      expect((await inject('POST', `${base}/switch`)).statusCode).toBe(200);
      const first = (await inject('GET', `${base}/workouts/1`)).json() as WorkoutResponse;
      expect(first.lifts.map((l) => [l.lift, l.group, l.groupTiming])).toEqual([
        ['Thruster', 'A', TABATA],
        ['Curl', undefined, undefined],
      ]);

      const reps = [10, 10, 9, 9, 8, 8, 8, 7];
      for (const [i, r] of reps.entries()) {
        const logged = await app.getHttpAdapter().getInstance().inject({
          method: 'POST',
          url: `${base}/lift-records`,
          headers: {
            authorization: `Bearer ${user}`,
            'content-type': 'application/json',
            [MACROCYCLE_ID_HEADER]: first.macrocycleId,
          },
          payload: JSON.stringify({
            macrocycleNum: 1,
            workoutNum: 1,
            date: first.date,
            lift: 'Thruster',
            setNum: i + 1,
            weight: 65,
            reps: r,
            setGroup: 'A',
          }),
        });
        expect(logged.statusCode).toBe(201);
      }
      const after = (await inject('GET', `${base}/workouts/1`)).json() as WorkoutResponse;
      const thruster = after.lifts.find((l) => l.lift === 'Thruster');
      expect(thruster?.sets.map((s) => [s.setNum, s.weight, s.reps])).toEqual(reps.map((r, i) => [i + 1, 65, r]));
    });
  });
});
