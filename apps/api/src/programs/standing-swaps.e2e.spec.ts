import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { specRowsForWorkoutDay } from '@lifting-logbook/core';
import type { FocusDayPlanResponse, MacrocycleDashboardResponse, WorkoutResponse } from '@lifting-logbook/types';
import { createTestApp } from '../testing/create-test-app';
import {
  WHOLE_PROGRAM_TIMEOUT_MS,
  plannedWorkSets,
  programClient,
  type ProgramClient,
} from '../testing/program-completion';

/**
 * A swap the lifter accepts for a lift their equipment can't do is planned everywhere (#2288),
 * through the API and the in-memory repositories. The lifter has dumbbells and a bench, so a
 * program's Squat can't be done; Goblet Squat can.
 */
describe('Standing swaps (e2e, in-memory adapters, #2288)', () => {
  const SWAP = 'Goblet Squat';
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  /** `user` on `program`, started, with the writes these tests make. */
  const start = async (user: string, program = '5-3-1') => {
    const client = programClient(app, user, program);
    const send = async (method: string, url: string, body?: unknown, status = 200) => {
      const res = await client.inject(method, url, body);
      if (res.statusCode !== status) throw new Error(`${method} ${url}: ${res.statusCode} ${res.body}`);
      return res.body ? res.json() : undefined;
    };
    await send('POST', `${client.base}/macrocycles/initialize`, { macrocycleDate: '2026-01-05' }, 201);
    await client.holdMacrocycleId();
    return {
      ...client,
      send,
      equip: (equipment: string[] | null) => send('PUT', '/equipment', { equipment }),
      substitute: (lift: string, substitutions: string[]) =>
        send('PATCH', `/lifts/${encodeURIComponent(lift)}/metadata`, { substitutions }),
      log: (workoutNum: number, lift: string) =>
        send(
          'POST',
          `${client.base}/lift-records`,
          { macrocycleNum: 1, workoutNum, lift, setNum: 1, weight: 50, reps: 5, date: '2026-01-05' },
          201,
        ),
    };
  };
  type Lifter = Awaited<ReturnType<typeof start>>;

  const names = (w: WorkoutResponse) => w.lifts.map((l) => l.lift);

  /** The first two workouts that plan a Squat. */
  const squatDays = async (client: ProgramClient): Promise<{ first: number; second: number }> => {
    const days: number[] = [];
    for (let n = 1; days.length < 2; n++) {
      if (names(await client.workout(n)).includes('Squat')) days.push(n);
    }
    return { first: days[0] as number, second: days[1] as number };
  };

  /** A lifter whose Squat is swapped. */
  const swapped = async (user: string) => {
    const lifter = await start(user);
    const days = await squatDays(lifter);
    await lifter.equip(['dumbbells', 'adjustable-bench']);
    await lifter.substitute('Squat', [SWAP]);
    return { ...lifter, ...days };
  };

  it("plans the swap in every workout with nothing logged, in the lift's slot", async () => {
    const lifter = await swapped('standing-everywhere');
    for (const num of [lifter.first, lifter.second]) {
      const w = await lifter.workout(num);
      expect(names(w)).not.toContain('Squat');
      expect(w.lifts.find((l) => l.lift === SWAP)).toMatchObject({ replaces: 'Squat' });
    }
  });

  it('says which lifts a saved swap reaches, only while nothing is logged and a list is saved', async () => {
    const states = (w: WorkoutResponse) => new Map(w.lifts.map((l) => [l.lift, l.standingSwap]));
    const lifter = await swapped('standing-states');
    const before = states(await lifter.workout(lifter.first));
    expect(before.get(SWAP)).toBe('applied');
    const others = [...before].filter(([lift]) => lift !== SWAP);
    expect(others.length).toBeGreaterThan(0);
    for (const [, state] of others) expect(state).toBe('open');

    // Put back by hand: a saved swap no longer reaches the slot.
    await lifter.send(
      'POST',
      `${lifter.base}/macrocycles/1/workouts/${lifter.first}/lift-overrides`,
      { action: 'replace', lift: SWAP, replacedBy: 'Squat' },
      201,
    );
    expect(states(await lifter.workout(lifter.first)).get('Squat')).toBeUndefined();

    await lifter.log(lifter.second, SWAP);
    expect([...states(await lifter.workout(lifter.second)).values()].every((s) => s === undefined)).toBe(true);

    await lifter.equip(null);
    expect([...states(await lifter.workout(lifter.first)).values()].every((s) => s === undefined)).toBe(true);
  });

  it('plans it in every program', async () => {
    const user = 'standing-other-program';
    await swapped(user);
    const other = await start(user, '531-bbb');
    await other.equip(null);
    const { first } = await squatDays(other);
    await other.equip(['dumbbells']);
    expect(names(await other.workout(first))).toContain(SWAP);
    expect(names(await other.workout(first))).not.toContain('Squat');
  });

  it.each<[string, (lifter: Lifter) => Promise<unknown>]>([
    ['the lifter gets the equipment', (l) => l.equip(['barbell', 'rack', 'dumbbells'])],
    ['the lifter clears their equipment list', (l) => l.equip(null)],
    ['the swap is taken off the lift', (l) => l.substitute('Squat', [])],
  ])('stops when %s', async (name, stop) => {
    const lifter = await swapped(`standing-stop-${name}`);
    expect(names(await lifter.workout(lifter.first))).toContain(SWAP);
    await stop(lifter);
    expect(names(await lifter.workout(lifter.first))).toContain('Squat');
    expect(names(await lifter.workout(lifter.first))).not.toContain(SWAP);
  });

  it('keeps the swap in a workout with a set logged when the equipment changes later', async () => {
    const lifter = await swapped('standing-logged');
    await lifter.log(lifter.first, SWAP);
    await lifter.equip(['barbell', 'rack', 'dumbbells']);

    const done = (await lifter.workout(lifter.first)).lifts.find((l) => l.lift === SWAP);
    expect(done).toMatchObject({ replaces: 'Squat' });
    expect(done?.sets).toHaveLength(1);
    expect(names(await lifter.workout(lifter.second))).toContain('Squat');
  });

  it('leaves a workout alone that had a set logged before the swap', async () => {
    const lifter = await start('standing-before');
    const { first } = await squatDays(lifter);
    await lifter.log(first, 'Squat');
    await lifter.equip(['dumbbells']);
    await lifter.substitute('Squat', [SWAP]);
    expect(names(await lifter.workout(first))).toContain('Squat');
    expect(names(await lifter.workout(first))).not.toContain(SWAP);
  });

  it('keeps a set with the lift it was logged for, from a page loaded before the swap', async () => {
    const lifter = await swapped('standing-stale-page');
    await lifter.log(lifter.first, 'Squat');
    const squat = (await lifter.workout(lifter.first)).lifts.find((l) => l.lift === 'Squat');
    expect(squat?.sets).toHaveLength(1);
  });

  it("stores the swap when the first set is a complex round's, though it names the swapped lift", async () => {
    const lifter = await swapped('standing-complex-first');
    await lifter.send(
      'POST',
      `${lifter.base}/lift-records`,
      {
        macrocycleNum: 1,
        workoutNum: lifter.first,
        lift: 'Squat',
        complex: 'javorek-complex-1',
        complexRound: 1,
        setNum: 1,
        weight: 50,
        reps: 5,
        date: '2026-01-05',
      },
      201,
    );
    expect((await lifter.workout(lifter.first)).lifts.find((l) => l.lift === SWAP)).toMatchObject({ replaces: 'Squat' });
  });

  it('lets one workout put the lift back by hand, leaving the others swapped', async () => {
    const lifter = await swapped('standing-one-off');
    await lifter.send(
      'POST',
      `${lifter.base}/macrocycles/1/workouts/${lifter.first}/lift-overrides`,
      { action: 'replace', lift: SWAP, replacedBy: 'Squat' },
      201,
    );
    expect(names(await lifter.workout(lifter.first))).toContain('Squat');
    expect(names(await lifter.workout(lifter.first))).not.toContain(SWAP);
    expect(names(await lifter.workout(lifter.second))).toContain(SWAP);
  });

  it('counts the swap in the dashboard and the focus plan, as the workout shows it', async () => {
    const lifter = await swapped('standing-readers');
    const dashboard: MacrocycleDashboardResponse = await lifter.send('GET', `${lifter.base}/macrocycles/current`);
    expect(dashboard.liftOverrides[lifter.first]).toEqual([
      expect.objectContaining({ lift: 'Squat', action: 'replace', replacedBy: SWAP }),
    ]);
    const focus: FocusDayPlanResponse = await lifter.send(
      'GET',
      `${lifter.base}/workouts/${lifter.first}/focus?today=2026-01-05`,
    );
    expect(focus.plannedLifts).toContain(SWAP);
    expect(focus.plannedLifts).not.toContain('Squat');
  });

  it(
    "raises the swapped lift's training max by its slot's rules, though the equipment came back before the macrocycle ended",
    async () => {
      const MAX = 200;
      /** Logs every Squat slot's sets as planned, under `lift`, then ends the macrocycle. */
      const finish = async (lifter: Lifter, lift: string) => {
        const spec = await lifter.spec();
        for (const w of await lifter.workouts(48)) {
          const rows = specRowsForWorkoutDay(spec, w.week, w.offset as number);
          for (const [i, row] of rows.entries()) {
            const planned = w.lifts[i];
            if (row.lift !== 'Squat' || !planned) continue;
            expect(planned.lift).toBe(lift);
            const date = new Date(Date.now() + w.workoutNum * 86_400_000).toISOString().slice(0, 10);
            for (const set of plannedWorkSets(row, MAX)) {
              const { occurrence } = planned;
              await lifter.send(
                'POST',
                `${lifter.base}/lift-records`,
                { macrocycleNum: 1, workoutNum: w.workoutNum, date, lift, ...(occurrence && { occurrence }), ...set },
                201,
              );
            }
          }
        }
        await lifter.equip(['barbell', 'rack', 'dumbbells']);
        await lifter.startNextMacrocycle();
        return lifter.maxes();
      };

      const control = await start('standing-max-control', '531-bbb');
      await control.setMaxes({ Squat: MAX });
      const controlMaxes = await finish(control, 'Squat');

      const lifter = await start('standing-max', '531-bbb');
      await lifter.setMaxes({ Squat: MAX, [SWAP]: MAX });
      await lifter.equip(['dumbbells']);
      await lifter.substitute('Squat', [SWAP]);
      const maxes = await finish(lifter, SWAP);

      expect(controlMaxes['Squat']).toBeGreaterThan(MAX);
      expect(maxes[SWAP]).toBe(controlMaxes['Squat']);
      expect(maxes['Squat']).toBe(MAX);
    },
    WHOLE_PROGRAM_TIMEOUT_MS,
  );
});
