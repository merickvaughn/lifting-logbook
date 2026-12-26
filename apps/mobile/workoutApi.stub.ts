import { localToday } from '@lifting-logbook/core';
import type { LiftingProgramSpecResponse, WorkoutLiftResponse, WorkoutResponse } from '@lifting-logbook/types';

// A stubbed API for the workout screen's tests (#3054): `install()` replaces `global.fetch` with a
// router over the reads the screen makes and the Log it sends, as physique.test.tsx stubs its own.

/** A custom program (addressed by id) runs the weeks its spec has, so the plan is easy to follow. */
export const PROGRAM = '0b9f6a4e-3c1d-4f7a-9e2b-1a2b3c4d5e6f';

/** A week-1 program row: three sets of 5 with warm-ups at 40% and 50%. */
export const row = (lift: string, offset: number, extra: Partial<LiftingProgramSpecResponse> = {}): LiftingProgramSpecResponse => ({
  week: 1,
  lift,
  order: 1,
  offset,
  increment: 5,
  sets: 3,
  reps: 5,
  amrap: false,
  warmUpPct: '0.4,0.5',
  wtDecrementPct: 0,
  activation: '',
  ...extra,
});

/**
 * Day 1 (today): Squat at 300, three sets of 5 with the last AMRAP, after warm-ups at 120 and 150,
 * and a Pull-up in a superset, which the phone sends to the web. Day 2 two days later.
 */
export const SPECS: LiftingProgramSpecResponse[] = [
  row('Squat', 0, { amrap: true }),
  row('Pull-up', 0, { order: 2 }),
  row('Deadlift', 2),
];

export interface WorkoutApi {
  /** Each Log's request, its body parsed, and the idempotency key it carried. */
  logs: { body: Record<string, unknown>; key: string | null }[];
  /**
   * How the next Logs answer: stored, a lost connection, refused with the API's words, or 409, the
   * set already stored.
   */
  logAnswer: 'ok' | 'offline' | 'refused' | 'conflict';
  /** Makes the workout read fail, for the screen's read-again path. */
  readFails: boolean;
  /** Which workouts are logged, as the dashboard lists them. */
  completed: number[];
  /** Which workouts the lifter ended (#2850); a logged one not listed is under way. */
  ended: number[];
  /** Squat's sets as the workout read returns them; none logged by default. */
  squatSets: WorkoutLiftResponse['sets'];
  /** The program's rows; {@link SPECS} by default. */
  specs: LiftingProgramSpecResponse[];
  /** More lifts on workout 1, after Squat and Pull-up. */
  extraLifts: WorkoutLiftResponse[];
  /** Makes the lift-settings read fail, which plans by the row and the catalog. */
  metadataFails: boolean;
  /** The lifter's lift settings, as `/lifts/metadata` returns them. */
  metadata: unknown[];
  /** The workout day's weigh-in in lbs, or none; `'fails'` makes the read fail. */
  weighIn: number | null | 'fails';
}

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

/** Replaces `global.fetch` with the stub; returns its state, which a test changes as it goes. */
export function install(): WorkoutApi {
  const api: WorkoutApi = {
    logs: [],
    logAnswer: 'ok',
    readFails: false,
    completed: [],
    ended: [],
    squatSets: [],
    specs: SPECS,
    extraLifts: [],
    metadataFails: false,
    metadata: [],
    weighIn: null,
  };
  const today = localToday();
  global.fetch = jest.fn((input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/users/me/settings')) return json({ activeProgram: PROGRAM, unit: 'lbs', defaultProgression: null, defaultWeightIncrement: null });
    if (url.endsWith(`/programs/${PROGRAM}/macrocycles/current`)) {
      return json({
        program: PROGRAM,
        macrocycleNum: 1,
        macrocycleStartDate: today,
        weeks: [],
        dateOverrides: {},
        loggedDates: {},
        skippedWorkoutNums: [],
        completedWorkoutNums: api.completed,
      });
    }
    if (url.endsWith(`/programs/${PROGRAM}/spec`)) return json(api.specs);
    if (url.endsWith(`/programs/${PROGRAM}/training-maxes`)) {
      return json(['Squat', 'Pull-up', 'Deadlift'].map((lift) => ({ lift, weight: 300, dateUpdated: '2026-12-01', unit: 'lbs' })));
    }
    if (url.includes(`/programs/${PROGRAM}/workouts/`)) {
      if (api.readFails) return json({ code: 'internal-error', message: 'x' }, 500);
      const workoutNum = Number(url.split('/').pop());
      const workout: WorkoutResponse = {
        program: PROGRAM,
        macrocycleNum: 1,
        macrocycleId: 'mc-1',
        workoutNum,
        week: 1,
        offset: workoutNum === 1 ? 0 : 2,
        date: today,
        skipped: false,
        ended: api.ended.includes(workoutNum),
        lifts:
          workoutNum === 1
            ? [
                { lift: 'Squat', sets: api.squatSets, planned: api.squatSets.length === 0 },
                { lift: 'Pull-up', sets: [], planned: true, group: 'A' },
                ...api.extraLifts,
              ]
            : [{ lift: 'Deadlift', sets: [], planned: true }],
      };
      return json(workout);
    }
    if (url.includes('/lifts/custom')) return json([]);
    if (url.endsWith('/lifts/metadata')) return api.metadataFails ? json({ code: 'internal-error', message: 'x' }, 500) : json(api.metadata);
    if (url.includes('/body-weight?')) {
      if (api.weighIn === 'fails') return json({ code: 'internal-error', message: 'x' }, 500);
      return json(api.weighIn === null ? [] : [{ date: today, weight: api.weighIn, unit: 'lbs' }]);
    }
    if (url.endsWith(`/programs/${PROGRAM}/lift-records`) && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      const key = new Headers(init.headers).get('Idempotency-Key');
      api.logs.push({ body, key });
      if (api.logAnswer === 'offline') return Promise.reject(new TypeError('Network request failed'));
      if (api.logAnswer === 'refused') {
        return json({ statusCode: 400, error: 'Bad Request', code: 'invalid-input', message: 'Reps must be at most 100.' }, 400);
      }
      if (api.logAnswer === 'conflict') {
        return json({ statusCode: 409, error: 'Conflict', code: 'conflict', message: 'This set is already logged.' }, 409);
      }
      return json({ id: `rec-${api.logs.length}`, notes: '', ...body });
    }
    return Promise.reject(new Error(`No stub for ${url}`));
  }) as typeof fetch;
  return api;
}
