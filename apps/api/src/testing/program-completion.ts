import { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { LightMyRequestResponse } from 'fastify';
import {
  MROUND,
  atLeastEmptyBar,
  isBarbellLift,
  rowWorkPcts,
  setRepsTarget,
  complexIdOf,
  complexSetKey,
  plannedStages,
  specRowsForWorkoutDay,
} from '@lifting-logbook/core';
import type {
  BarbellComplexResponse,
  LiftRecordResponse,
  LiftingProgramSpecResponse,
  MacrocycleDashboardResponse,
  TrainingMaxResponse,
  WorkoutLiftResponse,
  WorkoutResponse,
} from '@lifting-logbook/types';
import {
  MACROCYCLE_ID_HEADER,
} from '@lifting-logbook/types/values';

/**
 * Helpers for the suites that complete a whole program through the API (#1825): one user acting
 * on one program, sending its macrocycle's id with every write as a workout page does.
 */
export interface ProgramClient {
  /** The program's route prefix, `/programs/<id>`. */
  readonly base: string;
  inject(method: string, url: string, body?: unknown): Promise<LightMyRequestResponse>;
  /** Reads workout `n`; fails the test on anything but a 200. */
  workout(n: number): Promise<WorkoutResponse>;
  /** Reads workout 1 and keeps its macrocycle id for the writes that follow. */
  holdMacrocycleId(): Promise<void>;
  /** Writes the program's training maxes, by lift. */
  setMaxes(maxes: Record<string, number>): Promise<void>;
  /** The program's training maxes, by lift as stored. */
  maxes(): Promise<Record<string, number>>;
  /** The program's spec rows, as the workout page reads them. */
  spec(): Promise<LiftingProgramSpecResponse[]>;
  /** Workouts 1 to `count`, in order; fails unless workout `count + 1` is past the program's last day. */
  workouts(count: number): Promise<WorkoutResponse[]>;
  /** Starts the next macrocycle, which runs the end-of-macrocycle max pass. */
  startNextMacrocycle(): Promise<MacrocycleDashboardResponse>;
}

/**
 * Starts built-in `program` for `user`: its first macrocycle on Monday 2026-01-05, switched to,
 * its macrocycle id held and `maxes` written.
 */
export async function startBuiltInProgram(
  app: NestFastifyApplication,
  user: string,
  program: string,
  maxes: Record<string, number>,
): Promise<ProgramClient> {
  const client = programClient(app, user, program);
  const init = await client.inject('POST', `${client.base}/macrocycles/initialize`, { macrocycleDate: '2026-01-05' });
  if (init.statusCode !== 201) throw new Error(`POST macrocycles/initialize: ${init.statusCode} ${init.body}`);
  const switched = await client.inject('POST', `${client.base}/switch`);
  if (switched.statusCode !== 200) throw new Error(`POST switch: ${switched.statusCode} ${switched.body}`);
  await client.holdMacrocycleId();
  await client.setMaxes(maxes);
  return client;
}

/**
 * Logs every one of the program's `count` workouts in order with {@link logWorkout}, passes each
 * one's read-back to `check`, then starts the next macrocycle. Resolves with the spec, the
 * workouts, the new macrocycle's number and the maxes after it.
 */
export async function completeProgram(
  client: ProgramClient,
  maxes: Readonly<Record<string, number>>,
  count: number,
  check: (spec: readonly LiftingProgramSpecResponse[], read: WorkoutResponse) => void,
  options: LogWorkoutOptions = {},
): Promise<{
  spec: LiftingProgramSpecResponse[];
  workouts: WorkoutResponse[];
  macrocycleNum: number;
  maxes: Record<string, number>;
}> {
  const spec = await client.spec();
  const workouts = await client.workouts(count);
  for (const w of workouts) {
    await logWorkout(client, spec, w, maxes, options);
    check(spec, await client.workout(w.workoutNum));
  }
  const next = await client.startNextMacrocycle();
  return { spec, workouts, macrocycleNum: next.macrocycleNum, maxes: await client.maxes() };
}

export function programClient(app: NestFastifyApplication, user: string, program: string): ProgramClient {
  const base = `/programs/${program}`;
  const held: { macrocycleId?: string } = {};
  const inject = (method: string, url: string, body?: unknown) =>
    app
      .getHttpAdapter()
      .getInstance()
      .inject({
        method: method as 'GET',
        url,
        headers: {
          authorization: `Bearer ${user}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(held.macrocycleId === undefined ? {} : { [MACROCYCLE_ID_HEADER]: held.macrocycleId }),
        },
        ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
      });
  const expectStatus = (res: LightMyRequestResponse, status: number, what: string) => {
    if (res.statusCode !== status) throw new Error(`${what}: ${res.statusCode} ${res.body}`);
  };

  const workout = async (n: number) => {
    const res = await inject('GET', `${base}/workouts/${n}`);
    expectStatus(res, 200, `GET workouts/${n}`);
    return res.json() as WorkoutResponse;
  };

  return {
    base,
    inject,
    workout,
    holdMacrocycleId: async () => {
      const id = (await workout(1)).macrocycleId;
      if (typeof id !== 'string') throw new Error('the workout read returned no macrocycle id');
      held.macrocycleId = id;
    },
    setMaxes: async (maxes) => {
      const res = await inject('PATCH', `${base}/training-maxes`, {
        maxes: Object.entries(maxes).map(([lift, weight]) => ({ lift, weight, unit: 'lbs' })),
      });
      expectStatus(res, 200, 'PATCH training-maxes');
    },
    maxes: async () => {
      const res = await inject('GET', `${base}/training-maxes`);
      expectStatus(res, 200, 'GET training-maxes');
      return Object.fromEntries((res.json() as TrainingMaxResponse[]).map((m) => [m.lift, m.weight]));
    },
    spec: async () => {
      const res = await inject('GET', `${base}/spec`);
      expectStatus(res, 200, 'GET spec');
      return res.json() as LiftingProgramSpecResponse[];
    },
    workouts: async (count) => {
      const all: WorkoutResponse[] = [];
      for (let n = 1; n <= count; n++) {
        const w = await workout(n);
        if (w.offset === null || w.offset === undefined) throw new Error(`workout ${n} has no program day`);
        all.push(w);
      }
      // Past the program's last day the read is a 400.
      expectStatus(await inject('GET', `${base}/workouts/${count + 1}`), 400, `GET workouts/${count + 1}`);
      return all;
    },
    startNextMacrocycle: async () => {
      const res = await inject('POST', `${base}/macrocycles`);
      expectStatus(res, 201, 'POST macrocycles');
      return res.json() as MacrocycleDashboardResponse;
    },
  };
}

/** The spec row of each lift the workout plans, in the workout's order, checked against its lift. */
export function slotsOf(
  spec: readonly LiftingProgramSpecResponse[],
  workout: WorkoutResponse,
): { lift: WorkoutLiftResponse; row: LiftingProgramSpecResponse }[] {
  if (workout.offset === null || workout.offset === undefined) throw new Error(`workout ${workout.workoutNum} has no day`);
  const rows = specRowsForWorkoutDay(spec, workout.week, workout.offset);
  if (rows.length !== workout.lifts.length) {
    throw new Error(`workout ${workout.workoutNum} lists ${workout.lifts.length} lifts, its day plans ${rows.length}`);
  }
  return workout.lifts.map((lift, i) => {
    const row = rows[i];
    if (!row || row.lift !== lift.lift) throw new Error(`workout ${workout.workoutNum} slot ${i} is ${lift.lift}, not ${row?.lift}`);
    return { lift, row };
  });
}

/**
 * A row's working sets planned from `max`, as the workout page plans them (`computePlannedSets` in
 * view-models): `MROUND(max × loadPct × (1 − i × wtDecrementPct), increment)`, at the row's reps, in
 * the order done (an ascending row's lightest first) and at each set's own target (#1819). A barbell
 * row's sets are no lighter than a 45 lb bar (#2094), as the page plans them for a lifter in lbs.
 */
export function plannedWorkSets(row: LiftingProgramSpecResponse, max: number): { setNum: number; weight: number; reps: number }[] {
  const barbell = isBarbellLift(row.lift);
  return rowWorkPcts(row).map((pct: number, i: number) => {
    const weight = MROUND(max * (row.loadPct ?? 1) * pct, row.increment);
    return { setNum: i + 1, weight: barbell ? atLeastEmptyBar(weight, 'lbs') : weight, reps: setRepsTarget(row, i + 1) };
  });
}

/** Workout `n`'s date, `YYYY-MM-DD`: one day apart, from tomorrow, so every set is newer than a max written today. */
function workoutDate(n: number): string {
  return new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
}

/**
 * The timeout for a test that completes a built-in program through the API. On CI's Linux runner
 * Jest's 5 s default applies (the win32-only 15 s testTimeout doesn't), and Boring But Big's
 * 12-week test passed it, failing the merge queue (#1861, #1933). Measured 2026-12-09: that test
 * takes 966 ms locally, its file's other whole-program tests 204–529 ms and the 10×10's 6-week
 * test 714 ms. CI prints no per-test time: there the BBB file took 16.0–16.6 s and the grouped file
 * 7.9–13.1 s, each including app boot, so 30 s is 1.8 times the slowest whole file seen.
 */
export const WHOLE_PROGRAM_TIMEOUT_MS = 30_000;

/** The reps a stage the plan leaves open (as many as possible) is logged at. */
export const OPEN_STAGE_REPS = 6;

export interface LogWorkoutOptions {
  /** The lifter's complexes by id, for a day that plans one. */
  complexes?: ReadonlyMap<string, BarbellComplexResponse>;
  /** Whether a slot is logged; every slot when left out. */
  logs?: (lift: WorkoutLiftResponse, row: LiftingProgramSpecResponse) => boolean;
  /** Whether a planned drop or rest-pause last set is logged with its stages; always when left out. */
  withStages?: (lift: WorkoutLiftResponse) => boolean;
}

/**
 * Logs every planned working set of `workout`'s slots at its planned weight and reps, as the
 * workout page sends them: in its slot's occurrence and group, with its planned weight, and a
 * planned drop or rest-pause last set with the stages `plannedStages` gives it. A complex slot logs
 * each round's sets of each component, where `complexSetKey` places them, at the weight its weakest
 * component's max plans. Resolves with each write's response, in order.
 */
export async function logWorkout(
  client: ProgramClient,
  spec: readonly LiftingProgramSpecResponse[],
  workout: WorkoutResponse,
  maxes: Readonly<Record<string, number>>,
  options: LogWorkoutOptions = {},
): Promise<LiftRecordResponse[]> {
  const written: LiftRecordResponse[] = [];
  const post = async (body: Record<string, unknown>) => {
    const res = await client.inject('POST', `${client.base}/lift-records`, {
      macrocycleNum: workout.macrocycleNum,
      workoutNum: workout.workoutNum,
      date: workoutDate(workout.workoutNum),
      ...body,
    });
    if (res.statusCode !== 201) throw new Error(`POST lift-records ${JSON.stringify(body)}: ${res.statusCode} ${res.body}`);
    written.push(res.json() as LiftRecordResponse);
  };
  const maxOf = (lift: string) => {
    const max = maxes[lift];
    if (max === undefined) throw new Error(`no training max for ${lift}`);
    return max;
  };

  let complexSlot = 0;
  for (const { lift, row } of slotsOf(spec, workout)) {
    const complexId = complexIdOf(row.lift);
    if (options.logs && !options.logs(lift, row)) {
      if (complexId !== undefined) complexSlot++;
      continue;
    }
    if (complexId !== undefined) {
      const complex = options.complexes?.get(complexId);
      if (!complex) throw new Error(`no complex ${complexId}`);
      const { components } = complex;
      const weakest = Math.min(...components.map((c) => maxOf(c.lift)));
      for (const { setNum: round, weight } of plannedWorkSets(row, weakest)) {
        for (const [j, component] of components.entries()) {
          const key = complexSetKey(complexSlot, round, j, components.length);
          if (!key) throw new Error(`complex round ${round} has no set key`);
          await post({
            lift: component.lift,
            ...key,
            weight,
            reps: component.reps,
            plannedWeight: weight,
            complex: complex.name,
            complexRound: round,
          });
        }
      }
      complexSlot++;
      continue;
    }
    const sets = plannedWorkSets(row, maxOf(lift.lift));
    for (const { setNum, weight, reps } of sets) {
      const last = setNum === sets.length;
      const plan = last && lift.lastSet && (options.withStages?.(lift) ?? true) ? lift.lastSet : undefined;
      await post({
        lift: lift.lift,
        ...(lift.occurrence === undefined ? {} : { occurrence: lift.occurrence }),
        setNum,
        weight,
        reps,
        plannedWeight: weight,
        ...(lift.group === undefined ? {} : { setGroup: lift.group }),
        ...(plan
          ? {
              setStyle: plan.style,
              stages: plannedStages(plan, weight, row.increment).map((s) => ({
                weight: s.weight,
                reps: s.reps ?? OPEN_STAGE_REPS,
                ...(s.restSeconds === undefined ? {} : { restSeconds: s.restSeconds }),
              })),
            }
          : {}),
      });
    }
  }
  return written;
}
