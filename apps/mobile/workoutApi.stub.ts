import { complexSetKey, localToday } from '@lifting-logbook/core';
import type {
  AttachableWorkoutResponse,
  BarbellComplexResponse,
  FocusDayPlanResponse,
  LiftingProgramSpecResponse,
  LiftModificationResponse,
  MissingTrainingMaxResponse,
  WorkoutLiftResponse,
  WorkoutResponse,
} from '@lifting-logbook/types';

import { MACROCYCLE_CHANGES, type MacrocycleChange } from './lib/macrocycleChanged';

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
 * and a Pull-up in a group with a time cap, which the phone sends to the web. Day 2 two days later.
 */
export const SPECS: LiftingProgramSpecResponse[] = [
  row('Squat', 0, { amrap: true }),
  row('Pull-up', 0, { order: 2 }),
  row('Deadlift', 2),
];

export interface WorkoutApi {
  /** Each Log's request, its body parsed, and the idempotency key and macrocycle id it carried. */
  logs: { body: Record<string, unknown>; key: string | null; macrocycleId: string | null }[];
  /**
   * How the next Logs answer: stored, a lost connection, refused with the API's words, an uncoded
   * 400 for a modification that isn't the lifter's any more, a 409 for
   * the set already stored, a 409 for its key still in use, or a 409 for a busy macrocycle.
   */
  logAnswer: 'ok' | 'offline' | 'refused' | 'no-such-modification' | 'conflict' | 'in-use' | 'busy' | MacrocycleChange;
  /** When set, each Log waits for it before answering, for a Log still on its way during a read. */
  logGate: Promise<void> | null;
  /** Makes the workout read fail, for the screen's read-again path. */
  readFails: boolean;
  /** Makes the dashboard read answer 404, as for a lifter who hasn't started a program. */
  noMacrocycle: boolean;
  /** Makes the program spec read fail. */
  specFails: boolean;
  /** The id the workout read gives its macrocycle. */
  macrocycleId: string | undefined;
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
  /** Whether workout 1 plans the Pull-up in a capped group the phone sends to the web; true by default. */
  pullUp: boolean;
  /** Workout 2's lifts; a Deadlift by default. */
  nextLifts: WorkoutLiftResponse[];
  /** Makes the lift-settings read fail, which plans by the row and the catalog. */
  metadataFails: boolean;
  /** The lifter's lift settings, as `/lifts/metadata` returns them. */
  metadata: unknown[];
  /** The workout day's weigh-in in lbs, or none; `'fails'` makes the read fail. */
  weighIn: number | null | 'fails';
  /** Each workout ended (`PUT …/end`), by number, with the macrocycle id it carried (#3108). */
  ends: { workoutNum: number; macrocycleId: string | null }[];
  /**
   * How the next end answers: stored (the workout then reads ended and logged), a lost connection,
   * refused with the API's words, or refused because the macrocycle changed.
   */
  endAnswer: 'ok' | 'offline' | 'refused' | MacrocycleChange;
  /** Each edit (`PATCH …/lift-records/:id`), its id and parsed body (#3109). */
  edits: { id: string; body: Record<string, unknown> }[];
  /** Each removal (`DELETE …/lift-records/:id`), by id (#3109). */
  deletes: string[];
  /**
   * How the next edits and removals answer: stored, a lost connection, refused with the API's words,
   * the set already removed (a 404 with no code), or refused because the macrocycle changed.
   */
  changeAnswer: 'ok' | 'offline' | 'refused' | 'gone' | MacrocycleChange;
  /** When set, each edit and removal waits for it before answering, for one still on its way during a read. */
  changeGate: Promise<void> | null;
  /** Each lift's modifications by name (#3107); a lift not listed has none. */
  modifications: Record<string, LiftModificationResponse[]>;
  /** Makes the modifications read fail, which hides the toggles. */
  modificationsFail: boolean;
  /** Lifts the modifications read leaves out of its answer, which reads as failed for them. */
  modificationsLeftOut: string[];
  /** Modifications' own maxes (#1153). */
  ownMaxes: { modificationId: string; weight: number }[];
  /** Each modification added (`POST /lifts/modifications`), its parsed body. */
  created: Record<string, unknown>[];
  /** The lifter's complexes (#1496), as `/lifts/complexes` returns them. */
  complexes: BarbellComplexResponse[];
  /** Makes the complexes read fail, which leaves each complex slot unknown. */
  complexesFail: boolean;
  /** The lifts with a training max of 300 lbs; Squat, Pull-up, Deadlift and Bench Press by default. */
  maxes: string[];
  /** Each training-max write (`PATCH …/training-maxes`), its parsed body (#3169). */
  maxWrites: Record<string, unknown>[];
  /** The lifter's custom programs, by id and name; `null` makes the read fail. */
  programs: { id: string; name: string }[] | null;
  /** A workout's date by number, where it isn't today. */
  dates: Record<number, string>;
  /**
   * What Finish's missing-max read (`…/training-maxes/missing`) answers (#3543): these rows for the
   * lifts asked about, `'fails'` for a failed read, or `'hangs'` for one that never answers.
   */
  missing: MissingTrainingMaxResponse[] | 'fails' | 'hangs';
  /** The lifts each missing-max read asked about. */
  missingReads: string[][];
  /** Each complex's max write (`PATCH /lifts/complexes/:id`), its id and parsed body (#3543). */
  complexWrites: { id: string; body: Record<string, unknown> }[];
  /**
   * The day's focus plan (`…/workouts/:n/focus`, #3438): this plan, none active (`null`, an empty
   * plan), `'fails'` for a failed read, or `'hangs'` for one that never answers.
   */
  focusPlan: FocusDayPlanResponse | null | 'fails' | 'hangs';
  /** The logged workouts that could move into an empty one (#3438), or `'fails'` for a failed read. */
  attachable: AttachableWorkoutResponse[] | 'fails';
}

/** A day with no focus block active: the API's plan with no groups. */
const EMPTY_FOCUS_PLAN: FocusDayPlanResponse = {
  program: PROGRAM,
  macrocycleNum: 1,
  workoutNum: 1,
  today: '',
  plannedLifts: [],
  budget: { sets: 9, minutes: 20 },
  dayState: { modes: {}, picks: {}, trims: {}, placement: 'after', order: null, dismissed: false },
  groups: [],
  sets: 0,
  seconds: 0,
  over: false,
  suggestion: null,
};

/** A modification of `lift`, with no amount and no max of its own unless given. */
export const modification = (id: string, name: string, lift: string, extra: Partial<LiftModificationResponse> = {}): LiftModificationResponse => ({
  id,
  lift,
  name,
  description: '',
  maxMode: 'none',
  takesAmount: false,
  defaultAmount: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  ...extra,
});

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

/** Replaces `global.fetch` with the stub; returns its state, which a test changes as it goes. */
export function install(): WorkoutApi {
  const api: WorkoutApi = {
    logs: [],
    logAnswer: 'ok',
    logGate: null,
    readFails: false,
    noMacrocycle: false,
    specFails: false,
    macrocycleId: 'mc-1',
    completed: [],
    ended: [],
    squatSets: [],
    specs: SPECS,
    extraLifts: [],
    pullUp: true,
    nextLifts: [{ lift: 'Deadlift', sets: [], planned: true }],
    metadataFails: false,
    metadata: [],
    weighIn: null,
    ends: [],
    endAnswer: 'ok',
    edits: [],
    deletes: [],
    changeAnswer: 'ok',
    changeGate: null,
    modifications: {},
    modificationsFail: false,
    modificationsLeftOut: [],
    ownMaxes: [],
    created: [],
    complexes: [],
    complexesFail: false,
    maxes: ['Squat', 'Pull-up', 'Deadlift', 'Bench Press'],
    maxWrites: [],
    focusPlan: null,
    attachable: [],
    programs: [{ id: PROGRAM, name: 'My Strength Program' }],
    dates: {},
    missing: [],
    missingReads: [],
    complexWrites: [],
  };
  const today = localToday();
  const written = new Map<string, number>();
  global.fetch = jest.fn((input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/users/me/settings')) return json({ activeProgram: PROGRAM, unit: 'lbs', defaultProgression: null, defaultWeightIncrement: null });
    if (url.endsWith(`/programs/${PROGRAM}/macrocycles/current`)) {
      if (api.noMacrocycle) return json({ statusCode: 404, message: 'Not Found' }, 404);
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
    if (url.endsWith(`/programs/${PROGRAM}/spec`)) {
      return api.specFails ? json({ code: 'internal-error', message: 'x' }, 500) : json(api.specs);
    }
    // Every max is 300, except one written here, which reads back as written (#3544).
    const maxOf = (lift: string) => ({ lift, weight: written.get(lift) ?? 300, dateUpdated: '2026-12-01', unit: 'lbs' });
    if (url.endsWith(`/programs/${PROGRAM}/training-maxes`) && init?.method === 'PATCH') {
      const body = JSON.parse(String(init.body)) as { maxes: { lift: string; weight: number }[] };
      api.maxWrites.push(body);
      for (const m of body.maxes) written.set(m.lift, m.weight);
      api.maxes = [...api.maxes, ...body.maxes.map((m) => m.lift)];
      return json(api.maxes.map(maxOf));
    }
    if (url.endsWith(`/programs/${PROGRAM}/training-maxes`)) {
      return json(api.maxes.map(maxOf));
    }
    if (url.includes(`/programs/${PROGRAM}/training-maxes/missing?`)) {
      const lifts = new URL(url).searchParams.getAll('lifts');
      api.missingReads.push(lifts);
      if (api.missing === 'fails') return json({ code: 'internal-error', message: 'x' }, 500);
      if (api.missing === 'hangs') return new Promise<Response>(() => {});
      return json(api.missing.filter((m) => lifts.includes(m.lift)));
    }
    if (url.includes('/lifts/complexes/') && init?.method === 'PATCH') {
      const id = decodeURIComponent(url.split('/').pop() ?? '');
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      api.complexWrites.push({ id, body });
      const complex = api.complexes.find((c) => c.id === id);
      return json({ ...complex, ...body });
    }
    if (url.endsWith('/programs/custom')) {
      if (api.programs === null) return json({ code: 'internal-error', message: 'x' }, 500);
      return json(api.programs.map((p) => ({ ...p, description: null, baseTemplate: null, createdAt: '2026-12-01T00:00:00.000Z' })));
    }
    if (url.includes(`/programs/${PROGRAM}/macrocycles/1/workouts/`) && url.endsWith('/end') && init?.method === 'PUT') {
      const workoutNum = Number(url.split('/').slice(-2)[0]);
      api.ends.push({ workoutNum, macrocycleId: new Headers(init.headers).get('X-Macrocycle-Id') });
      if (api.endAnswer === 'offline') return Promise.reject(new TypeError('Network request failed'));
      if (api.endAnswer === 'refused') return json({ statusCode: 400, code: 'invalid-input', message: 'This workout can’t be ended yet.' }, 400);
      if (api.endAnswer !== 'ok') return macrocycleRefusal(api.endAnswer);
      api.ended = [...api.ended, workoutNum];
      api.completed = [...api.completed, workoutNum];
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    if (url.includes(`/programs/${PROGRAM}/lift-records/`) && (init?.method === 'PATCH' || init?.method === 'DELETE')) {
      const id = decodeURIComponent(url.split('/').pop() ?? '');
      if (init.method === 'PATCH') api.edits.push({ id, body: JSON.parse(String(init.body)) as Record<string, unknown> });
      else api.deletes.push(id);
      // A complex's sets are kept on its slot, so the read after a removal shows it gone.
      if (init.method === 'DELETE' && api.changeAnswer === 'ok') {
        api.extraLifts = api.extraLifts.map((l) => ({ ...l, sets: l.sets.filter((s) => s.id !== id || s.complexRound === undefined) }));
      }
      if (api.changeGate) {
        const method = init.method;
        return api.changeGate.then(() => changeResponse(api, id, method));
      }
      return changeResponse(api, id, init.method);
    }
    if (url.includes(`/programs/${PROGRAM}/workouts/`) && url.includes('/focus?')) {
      if (api.focusPlan === 'fails') return json({ code: 'internal-error', message: 'x' }, 500);
      if (api.focusPlan === 'hangs') return new Promise<Response>(() => {});
      return json(api.focusPlan ?? { ...EMPTY_FOCUS_PLAN, today });
    }
    if (url.endsWith(`/programs/${PROGRAM}/macrocycles/1/attachable-workouts`)) {
      return api.attachable === 'fails' ? json({ code: 'internal-error', message: 'x' }, 500) : json(api.attachable);
    }
    if (url.includes(`/programs/${PROGRAM}/workouts/`)) {
      if (api.readFails) return json({ code: 'internal-error', message: 'x' }, 500);
      const workoutNum = Number(url.split('/').pop());
      const workout: WorkoutResponse = {
        program: PROGRAM,
        macrocycleNum: 1,
        ...(api.macrocycleId !== undefined && { macrocycleId: api.macrocycleId }),
        workoutNum,
        week: 1,
        offset: workoutNum === 1 ? 0 : 2,
        date: api.dates[workoutNum] ?? today,
        skipped: false,
        ended: api.ended.includes(workoutNum),
        lifts:
          workoutNum === 1
            ? [
                { lift: 'Squat', sets: api.squatSets, planned: api.squatSets.length === 0 },
                ...(api.pullUp ? [{ lift: 'Pull-up', sets: [], planned: true, group: 'A', groupTiming: { kind: 'cap' as const, seconds: 600 } }] : []),
                ...api.extraLifts,
              ]
            : api.nextLifts,
      };
      return json(workout);
    }
    if (url.includes('/lifts/modifications/by-lift?')) {
      if (api.modificationsFail) return json({ code: 'internal-error', message: 'x' }, 500);
      const lifts = new URL(url).searchParams.getAll('lift').filter((lift) => !api.modificationsLeftOut.includes(lift));
      return json(Object.fromEntries(lifts.map((lift) => [lift, api.modifications[lift] ?? []])));
    }
    if (url.endsWith('/lifts/modifications') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { lift: string; name: string };
      api.created.push(body);
      const made = modification(`new-${api.created.length}`, body.name, body.lift);
      api.modifications = { ...api.modifications, [body.lift]: [...(api.modifications[body.lift] ?? []), made] };
      return json(made, 201);
    }
    if (url.endsWith(`/programs/${PROGRAM}/modification-maxes`)) return json(api.ownMaxes.map((m) => ({ ...m, unit: 'lbs', dateUpdated: '2026-12-01' })));
    if (url.endsWith('/lifts/complexes')) return api.complexesFail ? json({ code: 'internal-error', message: 'x' }, 500) : json(api.complexes);
    if (url.includes('/lifts/custom')) return json([]);
    if (url.endsWith('/lifts/metadata')) return api.metadataFails ? json({ code: 'internal-error', message: 'x' }, 500) : json(api.metadata);
    if (url.includes('/body-weight?')) {
      if (api.weighIn === 'fails') return json({ code: 'internal-error', message: 'x' }, 500);
      return json(api.weighIn === null ? [] : [{ date: today, weight: api.weighIn, unit: 'lbs' }]);
    }
    if (url.endsWith(`/programs/${PROGRAM}/lift-records`) && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      const headers = new Headers(init.headers);
      api.logs.push({ body, key: headers.get('Idempotency-Key'), macrocycleId: headers.get('X-Macrocycle-Id') });
      // A complex's set is kept on its slot (#1496), the one its occurrence is in, so the read
      // after a save shows the round.
      if (typeof body.complex === 'string' && api.logAnswer === 'ok') {
        const set = { id: `rec-${api.logs.length}`, amrap: false, notes: '', ...(body as { setNum: number; weight: number; reps: number }) };
        let place = 0;
        api.extraLifts = api.extraLifts.map((l) => {
          if (!l.lift.startsWith('complex:')) return l;
          const slot = l.complexSlot ?? place++;
          return complexSetKey(slot, 1, 0, 1)?.occurrence === body.occurrence ? { ...l, sets: [...l.sets, set] } : l;
        });
      }
      const answer = api.logAnswer;
      const stored = withRefs(api, body);
      if (api.logGate) return api.logGate.then(() => logResponse(answer, stored, api.logs.length));
      return logResponse(answer, stored, api.logs.length);
    }
    // The Today tab's compliance line (#3489): nothing due, so no line.
    if (url.includes('/compliance?today=')) {
      const today = new URL(url).searchParams.get('today');
      return json({ windowStart: today, windowEnd: today, due: 0, done: 0, missed: 0, legitimateMisses: 0, percent: null, goal: 90, reasons: [] });
    }
    return Promise.reject(new Error(`No stub for ${url}`));
  }) as typeof fetch;
  return api;
}

/** The answer to an edit (`PATCH`) or removal (`DELETE`) of the record `id`, as `changeAnswer` says. */
function changeResponse(api: WorkoutApi, id: string, method: string): Promise<Response> {
  if (api.changeAnswer === 'offline') return Promise.reject(new TypeError('Network request failed'));
  if (api.changeAnswer === 'refused') {
    return json({ statusCode: 400, error: 'Bad Request', code: 'invalid-input', message: 'Reps must be at most 100.' }, 400);
  }
  if (api.changeAnswer === 'gone') return json({ statusCode: 404, error: 'Not Found', message: 'Lift record not found.' }, 404);
  if (api.changeAnswer !== 'ok') return macrocycleRefusal(api.changeAnswer);
  if (method === 'DELETE') return Promise.resolve(new Response(null, { status: 204 }));
  return json({ id, notes: '', lift: 'Squat', setNum: 1, ...withRefs(api, api.edits[api.edits.length - 1]?.body ?? {}) });
}

/**
 * A write's body as the API stores it: its modification ids as references with their names and
 * amounts (#1152, #2157), a stage list cleared with `null` left off (#1741).
 */
function withRefs(api: WorkoutApi, body: Record<string, unknown>): Record<string, unknown> {
  const { modifications, modificationAmounts, setStyle, stages, ...rest } = body;
  const amounts = (modificationAmounts ?? {}) as Record<string, number>;
  const all = Object.values(api.modifications).flat();
  return {
    ...rest,
    ...(Array.isArray(modifications) && {
      modifications: (modifications as string[]).map((id) => ({
        id,
        name: all.find((m) => m.id === id)?.name ?? id,
        ...(amounts[id] !== undefined && { amount: amounts[id] }),
      })),
    }),
    ...(setStyle !== null && setStyle !== undefined && { setStyle, stages }),
  };
}

/** The answer to the `n`th Log, as the API gives it. */
function logResponse(answer: WorkoutApi['logAnswer'], body: Record<string, unknown>, n: number): Promise<Response> {
  switch (answer) {
    case 'offline':
      return Promise.reject(new TypeError('Network request failed'));
    case 'refused':
      return json({ statusCode: 400, error: 'Bad Request', code: 'invalid-input', message: 'Reps must be at most 100.' }, 400);
    case 'no-such-modification':
      // The API's uncoded 400 for a modification that isn't the lifter's any more (#1152).
      return json({ statusCode: 400, error: 'Bad Request', message: 'Unknown lift modification.' }, 400);
    case 'conflict':
      // The controller's own 409 for a set stored with other values: Nest's, with no code.
      return json({ statusCode: 409, error: 'Conflict', message: 'A lift record already exists for Squat.' }, 409);
    case 'in-use':
      return json({ statusCode: 409, code: 'idempotency-key-in-use', message: 'A request with this key is in progress.' }, 409);
    case 'busy':
      return json({ statusCode: 409, code: 'macrocycle-busy', message: 'This macrocycle is busy. Try again in a moment.' }, 409);
    case 'ok':
      return json({ id: `rec-${n}`, notes: '', ...body });
    default:
      return macrocycleRefusal(answer);
  }
}

/** `checkMacrocycleId`'s refusals, each asking for a reload. */
function macrocycleRefusal(code: MacrocycleChange): Promise<Response> {
  const status = code === 'macrocycle-id-required' ? 400 : code === 'macrocycle-not-found' ? 404 : 409;
  return json({ statusCode: status, code, message: 'Reload the page.' }, status);
}

/** The refusals that say a workout's macrocycle changed since it was read, for the tests to loop over. */
export { MACROCYCLE_CHANGES };
