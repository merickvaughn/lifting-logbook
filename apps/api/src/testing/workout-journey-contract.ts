import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { complexSetKey } from '@lifting-logbook/core';
import type {
  BarbellComplexResponse,
  BodyWeightResponse,
  CustomLiftResponse,
  LiftRecordResponse,
  MacrocycleDashboardResponse,
  SavedGroupResponse,
  TrainingMaxResponse,
  WorkoutResponse,
} from '@lifting-logbook/types';
import { MACROCYCLE_ID_HEADER } from '@lifting-logbook/types/values';

/**
 * One backend the workout journey runs against (#2119). `workout-journey.e2e.spec.ts` supplies the
 * in-memory repositories and `workout-journey.db.e2e.spec.ts` supplies Postgres as the restricted
 * `lifting_app` role, so the journey is written once and holds for both.
 */
export interface JourneyBackend {
  /** Names the backend in the suite's title. */
  name: string;
  createApp(): Promise<NestFastifyApplication>;
  /** Closes the app and removes what the suite stored. */
  close(app: NestFastifyApplication | undefined): Promise<void>;
  /** A user that starts with no data. */
  user: string;
  /** Timeout for creating and closing the app, when Jest's default is too short (#567). */
  hookTimeoutMs?: number;
}

// Leangains, because its first day plans a bodyweight lift: Weighted Pull-ups, the catalog's
// Pull-up, 3 × 6 reverse pyramid with the top set first (packages/core/src/presets/index.ts).
const PROGRAM = 'leangains';
const BASE = `/programs/${PROGRAM}`;
/** The day the lifter sets the training maxes, before the program starts. */
const MAXES_SET = '2026-01-01';
/** Every timer Jest can fake except `Date`, which the journey sets back for one request. */
const TIMERS_LEFT_REAL: NonNullable<Parameters<typeof jest.useFakeTimers>[0]>['doNotFake'] = [
  'hrtime',
  'nextTick',
  'performance',
  'queueMicrotask',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'requestIdleCallback',
  'cancelIdleCallback',
  'setImmediate',
  'clearImmediate',
  'setInterval',
  'clearInterval',
  'setTimeout',
  'clearTimeout',
];
/** Workout 1's day: a Monday, in the past so a weigh-in for it is accepted. */
const DAY_1 = '2026-01-05';
/** A week later, the day of the second weigh-in. */
const DAY_8 = '2026-01-12';
const BODY_WEIGHT_1 = 180;
const BODY_WEIGHT_2 = 200;
const PULL_UP = 'Weighted Pull-ups';
const BENCH = 'Bench Press';
const CUSTOM_LIFT = 'Journey Sled Drag';
const COMPLEX = 'Journey Bear';
const SAVED_GROUP = 'Journey Pair';

/**
 * The workout workflow from start to finish, through the HTTP API, with what each feature hands
 * the next (#2119). Each narrow spec checks its own feature; this one checks the hand-offs: a set
 * logged in the workout reaches History and the dashboard's counts, the training max progresses
 * from what was logged, and a later weigh-in changes nothing already logged.
 *
 * The cases run in order and share one lifter: each is a step of the journey, named for what the
 * lifter does, and a failure stops the later steps from meaning anything.
 */
export function describeWorkoutJourney(backend: JourneyBackend): void {
  describe(`Workout journey (e2e, ${backend.name}, #2119)`, () => {
    let app: NestFastifyApplication | undefined;
    let macrocycleId: string | undefined;

    beforeAll(async () => {
      app = await backend.createApp();
    }, backend.hookTimeoutMs);

    afterAll(async () => {
      await backend.close(app);
    }, backend.hookTimeoutMs);

    const inject = async (method: string, url: string, body?: unknown) => {
      if (!app) throw new Error('The app did not start');
      return app.getHttpAdapter().getInstance().inject({
        method: method as 'GET',
        url,
        headers: {
          authorization: `Bearer ${backend.user}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(macrocycleId === undefined ? {} : { [MACROCYCLE_ID_HEADER]: macrocycleId }),
        },
        ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
      });
    };
    /** Sends a request, expects `status`, and returns the body. */
    const call = async <T>(status: number, method: string, url: string, body?: unknown): Promise<T> => {
      const res = await inject(method, url, body);
      if (res.statusCode !== status) {
        throw new Error(`${method} ${url}: expected ${status}, got ${res.statusCode}: ${res.body}`);
      }
      return (res.body === '' ? undefined : res.json()) as T;
    };

    const workout = () => call<WorkoutResponse>(200, 'GET', `${BASE}/workouts/1`);
    const records = () => call<LiftRecordResponse[]>(200, 'GET', `${BASE}/lift-records`);
    const dashboard = () => call<MacrocycleDashboardResponse>(200, 'GET', `${BASE}/macrocycles/current`);
    const maxOf = async (lift: string) =>
      (await call<TrainingMaxResponse[]>(200, 'GET', `${BASE}/training-maxes`)).find((m) => m.lift === lift)?.weight;
    const logSet = (fields: Record<string, unknown>) =>
      call<LiftRecordResponse>(201, 'POST', `${BASE}/lift-records`, {
        macrocycleNum: 1,
        workoutNum: 1,
        date: DAY_1,
        ...fields,
      });
    /** The workout's sets as `lift setNum: weight × reps`, the one view every check below reads. */
    const setLines = (w: WorkoutResponse) =>
      w.lifts
        .flatMap((l) => l.sets.map((s) => `${s.lift ?? l.lift} ${s.setNum}: ${s.weight} × ${s.reps}`))
        .sort();

    let complex: BarbellComplexResponse;
    let pullUpSetIds: string[] = [];
    let editedBenchSetId: string;
    let deletedCustomSetId: string;

    it('starts the program with its training maxes', async () => {
      // A max moves only for a set dated after it was set (updateMaxes' `newer`), and the API dates
      // a max by its clock. The lifter sets the maxes before the program starts, so the clock reads
      // that day for this one request; only `Date` is faked, so the app's timers run as usual.
      jest.useFakeTimers({ now: new Date(`${MAXES_SET}T12:00:00Z`), doNotFake: TIMERS_LEFT_REAL });
      try {
        await setMaxes();
      } finally {
        jest.useRealTimers();
      }
      await call(201, 'POST', `${BASE}/macrocycles/initialize`, { macrocycleDate: DAY_1 });
      const first = await workout();
      macrocycleId = first.macrocycleId;
      expect(first.date).toBe(DAY_1);
      expect(first.lifts.map((l) => l.lift)).toEqual(expect.arrayContaining([BENCH, PULL_UP]));
    });

    const setMaxes = () =>
      call(200, 'PATCH', `${BASE}/training-maxes`, {
        maxes: [
          { lift: BENCH, weight: 200, unit: 'lbs' },
          // A bodyweight lift's max is a total load (#1613): 200 is body weight plus 20 added.
          { lift: PULL_UP, weight: 200, unit: 'lbs' },
          { lift: 'Incline DB Press', weight: 60, unit: 'lbs' },
          { lift: 'Cable Row', weight: 150, unit: 'lbs' },
          { lift: 'Deadlift', weight: 300, unit: 'lbs' },
          { lift: 'Squat', weight: 250, unit: 'lbs' },
        ],
      });

    it('records a weigh-in for the workout’s day', async () => {
      await call(204, 'PUT', `/body-weight/${DAY_1}`, { weight: BODY_WEIGHT_1, unit: 'lbs' });
    });

    it('makes a custom lift, a complex and a saved group, and adds them to the workout', async () => {
      const custom = await call<CustomLiftResponse>(201, 'POST', '/lifts/custom', { name: CUSTOM_LIFT, classification: 'accessory' });
      complex = await call<BarbellComplexResponse>(201, 'POST', '/lifts/complexes', {
        name: COMPLEX,
        components: [
          { lift: 'Deadlift', reps: 1 },
          { lift: 'Squat', reps: 2 },
        ],
      });
      await call<SavedGroupResponse>(201, 'POST', '/lifts/groups', { name: SAVED_GROUP, lifts: [BENCH, custom.name] });

      const overrides = `${BASE}/macrocycles/1/workouts/1/lift-overrides`;
      await call(201, 'POST', overrides, { action: 'add', lift: CUSTOM_LIFT });
      await call(201, 'POST', overrides, { action: 'add', lift: `complex:${complex.id}` });

      const lifts = (await workout()).lifts.map((l) => l.lift);
      expect(lifts).toEqual(expect.arrayContaining([BENCH, PULL_UP, CUSTOM_LIFT, `complex:${complex.id}`]));
    });

    it('logs the sets, a bodyweight lift’s with the weigh-in it subtracted', async () => {
      // The saved group pairs the bench press with the custom lift: their sets carry the group's tag,
      // as the logger sends them (WorkingSetRow's `setGroup`).
      const bench = [];
      for (const [setNum, weight] of [[1, 200], [2, 180], [3, 160]] as const) {
        bench.push(await logSet({ lift: BENCH, setNum, weight, reps: 6, setGroup: 'A' }));
      }
      editedBenchSetId = bench[2]!.id;
      const custom = [];
      for (const setNum of [1, 2]) custom.push(await logSet({ lift: CUSTOM_LIFT, setNum, weight: 90, reps: 10, setGroup: 'A' }));
      deletedCustomSetId = custom[1]!.id;

      // The logger sends a bodyweight lift's added load and the day's weigh-in (#1613): 25 + 180 is
      // 205 total, at the 6 reps planned.
      pullUpSetIds = [];
      for (const [setNum, weight] of [[1, 25], [2, 15], [3, 5]] as const) {
        const set = await logSet({ lift: PULL_UP, setNum, weight, reps: 6, loggedBodyWeight: BODY_WEIGHT_1 });
        expect(set.loggedBodyWeight).toBe(BODY_WEIGHT_1);
        pullUpSetIds.push(set.id);
      }

      // One round of the complex: deadlift × 1 then squat × 2 at one weight.
      for (const [component, lift, reps] of [[0, 'Deadlift', 1], [1, 'Squat', 2]] as const) {
        const key = complexSetKey(0, 1, component, 2);
        if (!key) throw new Error('Test setup: no set key for the complex round');
        await logSet({ lift, ...key, weight: 135, reps, complex: COMPLEX, complexRound: 1 });
      }
    });

    it('edits one set and deletes another', async () => {
      await call(200, 'PATCH', `${BASE}/lift-records/${editedBenchSetId}`, { weight: 165, reps: 7 });
      await call(204, 'DELETE', `${BASE}/lift-records/${deletedCustomSetId}`);

      expect(setLines(await workout())).toEqual(
        [
          `${BENCH} 1: 200 × 6`,
          `${BENCH} 2: 180 × 6`,
          `${BENCH} 3: 165 × 7`,
          `${CUSTOM_LIFT} 1: 90 × 10`,
          `${PULL_UP} 1: 25 × 6`,
          `${PULL_UP} 2: 15 × 6`,
          `${PULL_UP} 3: 5 × 6`,
          'Deadlift 1: 135 × 1',
          'Squat 2: 135 × 2',
        ].sort(),
      );
    });

    it('shows the finished workout in History and in the dashboard’s weekly counts', async () => {
      const history = (await records()).filter((r) => r.macrocycleNum === 1 && r.workoutNum === 1);
      expect(history.map((r) => `${r.lift} ${r.setNum}: ${r.weight} × ${r.reps}`).sort()).toEqual(setLines(await workout()));
      expect(history.find((r) => r.id === editedBenchSetId)).toMatchObject({ weight: 165, reps: 7 });
      expect(history.some((r) => r.id === deletedCustomSetId)).toBe(false);

      // The weekly Planned / Done counts the web draws are these per-lift counts (#1019): the edit
      // keeps a set, the delete takes one away, and a complex's sets count under it.
      const board = await dashboard();
      expect(board.completedWorkoutNums).toEqual([1]);
      const counts = Object.fromEntries(
        (board.loggedSetCounts ?? [])
          .filter((c) => c.workoutNum === 1)
          .map((c) => [`${c.lift}${c.inComplex ? ' (complex)' : ''}`, c.sets]),
      );
      expect(counts).toEqual({
        [BENCH]: 3,
        [CUSTOM_LIFT]: 1,
        [PULL_UP]: 3,
        'Deadlift (complex)': 1,
        'Squat (complex)': 1,
      });
    });

    it('records a heavier weigh-in a week later; the logged sets keep the one they were logged with', async () => {
      await call(204, 'PUT', `/body-weight/${DAY_8}`, { weight: BODY_WEIGHT_2, unit: 'lbs' });

      expect(await call<BodyWeightResponse>(200, 'GET', '/body-weight/latest')).toEqual({
        date: DAY_8,
        weight: BODY_WEIGHT_2,
        unit: 'lbs',
      });
      // The calendar's Body weight row and History's Measurements tab read this list.
      expect(await call<BodyWeightResponse[]>(200, 'GET', `/body-weight?from=${DAY_1}&to=${DAY_8}`)).toEqual([
        { date: DAY_1, weight: BODY_WEIGHT_1, unit: 'lbs' },
        { date: DAY_8, weight: BODY_WEIGHT_2, unit: 'lbs' },
      ]);

      const pullUps = (await workout()).lifts.find((l) => l.lift === PULL_UP)?.sets ?? [];
      expect(pullUps.map((s) => [s.id, s.weight, s.loggedBodyWeight])).toEqual([
        [pullUpSetIds[0], 25, BODY_WEIGHT_1],
        [pullUpSetIds[1], 15, BODY_WEIGHT_1],
        [pullUpSetIds[2], 5, BODY_WEIGHT_1],
      ]);
      const history = (await records()).filter((r) => r.lift === PULL_UP);
      expect(history.map((r) => r.loggedBodyWeight)).toEqual([BODY_WEIGHT_1, BODY_WEIGHT_1, BODY_WEIGHT_1]);
    });

    it('starts the next macrocycle with the bodyweight lift’s max progressed from the weigh-in it was logged with', async () => {
      const before = await maxOf(PULL_UP);
      expect(before).toBe(200);
      await call(201, 'POST', `${BASE}/macrocycles`, { expectedMacrocycleNum: 1 });
      macrocycleId = undefined;

      // The top set was 25 added on 180, 205 total at the 6 reps planned: the max moves from 205.
      // 205 plus the 2.5 increment. Read with the newer 200 lb weigh-in it would be 227.5; read as
      // the added load alone, 25 is under the max and would only be flagged.
      expect(await maxOf(PULL_UP)).toBe(207.5);
      // The bench press, logged with no body weight, progresses from its top set: 200 × 6, plus 5.
      expect(await maxOf(BENCH)).toBe(205);
      expect((await dashboard()).macrocycleNum).toBe(2);
    });
  });
}
