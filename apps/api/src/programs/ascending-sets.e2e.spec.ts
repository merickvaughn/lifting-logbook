import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { CustomProgramResponse } from '@lifting-logbook/types';
import { createTestApp } from '../testing/create-test-app';
import { logWorkout, plannedWorkSets, programClient, type ProgramClient } from '../testing/program-completion';

/**
 * A custom program row whose working sets climb, with a rep target per set (#1819): 5/3/1's 5/3/1+
 * week, 75/85/95% of the max for 5, 3 and 1+ reps. The API stores and returns both fields, the
 * spec lists the sets lightest first as the workout page plans them, and the max moves by the top
 * set (the last) alone. Through the API and the in-memory repositories.
 */
describe('Ascending sets and per-set reps (e2e, in-memory adapters, #1819)', () => {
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
    lift: 'Squat',
    increment: 5,
    order: 1,
    sets: 3,
    reps: 1,
    amrap: true,
    warmUpPct: '',
    wtDecrementPct: 0.1 / 0.95,
    activation: 'none',
    loadPct: 0.95,
    progression: 'amrap_gated' as const,
    ascending: true,
    setReps: [5, 3, 1],
  };

  /** `user`'s own copy of the one-row program: created, started on 2026-01-05 and switched to, its Squat max 200. */
  const start = async (
    user: string,
    row: Partial<typeof ROW> = {},
  ): Promise<{ client: ProgramClient; created: CustomProgramResponse }> => {
    const res = await programClient(app, user, 'custom').inject('POST', '/programs/custom', {
      name: '5/3/1 week',
      specs: [{ ...ROW, ...row }],
    });
    expect(res.statusCode).toBe(201);
    const created = res.json() as CustomProgramResponse;
    const client = programClient(app, user, created.id);
    expect((await client.inject('POST', `${client.base}/macrocycles/initialize`, { macrocycleDate: '2026-01-05' })).statusCode).toBe(201);
    expect((await client.inject('POST', `${client.base}/switch`)).statusCode).toBe(200);
    await client.holdMacrocycleId();
    await client.setMaxes({ Squat: 200 });
    return { client, created };
  };

  it('stores and returns the set order and per-set reps, and plans the sets lightest first', async () => {
    const { client, created } = await start('ascending-plan');
    expect(created.specs[0]).toMatchObject({ ascending: true, setReps: [5, 3, 1] });
    const [row] = await client.spec();
    expect(row).toMatchObject({ ascending: true, setReps: [5, 3, 1] });
    expect(row && plannedWorkSets(row, 200)).toEqual([
      { setNum: 1, weight: 150, reps: 5 },
      { setNum: 2, weight: 170, reps: 3 },
      { setNum: 3, weight: 190, reps: 1 },
    ]);
  });

  it('moves the max when the top set, the last, reaches its own target', async () => {
    const { client } = await start('ascending-top-set');
    const spec = await client.spec();
    await logWorkout(client, spec, await client.workout(1), { Squat: 200 });
    await client.startNextMacrocycle();
    // 190 is 95% of the next max: the smallest one whose 95% rounds to 195 is 205.
    expect((await client.maxes()).Squat).toBe(205);
  });

  it('moves nothing when the top set misses its target, though set 1 made its own', async () => {
    // The 3×5 week's targets, 5 on every set: the top set's 4 falls short.
    const { client } = await start('ascending-missed', { reps: 5, setReps: [5, 5, 5] });
    const w = await client.workout(1);
    for (const [setNum, weight, reps] of [[1, 150, 5], [2, 170, 5], [3, 190, 4]]) {
      const res = await client.inject('POST', `${client.base}/lift-records`, {
        macrocycleNum: w.macrocycleNum,
        workoutNum: 1,
        date: '2026-01-05',
        lift: 'Squat',
        setNum,
        weight,
        reps,
      });
      expect(res.statusCode).toBe(201);
    }
    await client.startNextMacrocycle();
    expect((await client.maxes()).Squat).toBe(200);
  });

  it('refuses per-set reps that give a target for fewer sets than the row has', async () => {
    const res = await programClient(app, 'ascending-refused', 'custom').inject('POST', '/programs/custom', {
      name: 'Too few targets',
      specs: [{ ...ROW, setReps: [5, 3] }],
    });
    expect(res.statusCode).toBe(400);
    expect(res.body).toContain('setReps must give one target per set (3)');
  });
});
