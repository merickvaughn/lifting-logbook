// Response validation on the logging path (#1695): each covered route reports a response with a
// missing or mistyped field as an ApiResponseError naming the route and the field, and passes a
// response shaped like the server's. A read throws it; a write, whose change the server has
// already saved, reports it and returns the body. apps/api/src/testing/programs-contract.ts checks the same
// schemas against the real server's responses.
import type {
  ComplianceResponse,
  LiftRecordResponse,
  TrainingMaxHistoryResponse,
  TrainingMaxResponse,
  WorkoutResponse,
} from '@lifting-logbook/types';
import { ApiResponseError, createApiClient } from './index';

const mockFetch = jest.fn<Promise<Response>, [string, RequestInit?]>();
const onInvalidResponse = jest.fn<void, [ApiResponseError]>();

beforeEach(() => {
  mockFetch.mockReset();
  onInvalidResponse.mockReset();
  global.fetch = mockFetch as unknown as typeof fetch;
});

const client = createApiClient({
  baseUrl: 'http://api.test',
  getAuthHeaders: async () => ({}),
  onInvalidResponse,
});

const liftRecord: LiftRecordResponse = {
  id: 'rec-1',
  program: '5-3-1',
  macrocycleNum: 1,
  workoutNum: 2,
  date: '2026-12-01',
  lift: 'Squat',
  setNum: 1,
  weight: 225,
  reps: 5,
  notes: 'private note',
  modifications: [{ id: 'mod-1', name: 'Paused' }],
  holdsMax: true,
};

const trainingMax: TrainingMaxResponse = { dateUpdated: '2026-12-01T00:00:00.000Z', lift: 'Squat', weight: 300, unit: 'lbs' };

const history: TrainingMaxHistoryResponse = {
  entries: [
    { id: 'h-1', lift: 'Squat', weight: 300, date: '2026-12-01', isPR: false, source: 'program', goalMet: true, unit: 'lbs' },
  ],
};

const workout: WorkoutResponse = {
  program: '5-3-1',
  macrocycleNum: 1,
  macrocycleId: 'mc-1',
  workoutNum: 2,
  week: 1,
  offset: null,
  date: '2026-12-01',
  skipped: false,
  lifts: [
    {
      lift: 'Squat',
      planned: false,
      sets: [{ id: 'rec-1', setNum: 1, weight: 225, reps: 5, amrap: false, notes: 'private note' }],
      lastSession: { date: '2026-11-24', reps: [5, 5, 5] },
    },
  ],
  bodyWeightEntry: { weight: 180, unit: 'lbs' },
};

// spec: rule-331
const compliance: ComplianceResponse = {
  windowStart: '2026-10-02',
  windowEnd: '2026-12-31',
  due: 14,
  done: 12,
  missed: 2,
  legitimateMisses: 1,
  percent: 86,
  goal: 90,
  reasons: [
    { reason: 'illness', count: 2, macrocycles: 2, recurring: true },
    { reason: null, count: 1, macrocycles: 1, recurring: false },
  ],
};

/** Returns a deep copy of `body` with the value at `path` replaced, or deleted when `value` is omitted. */
function withField(body: unknown, path: (string | number)[], ...value: [unknown?]): unknown {
  const copy = JSON.parse(JSON.stringify(body)) as Record<string | number, unknown>;
  let target = copy;
  for (const key of path.slice(0, -1)) target = target[key] as Record<string | number, unknown>;
  const last = path[path.length - 1];
  if (last === undefined) throw new Error('withField needs a path');
  if (value.length === 0) delete target[last];
  else target[last] = value[0];
  return copy;
}

interface Case {
  route: string;
  call: () => Promise<unknown>;
  body: unknown;
  /** A required field, by path into `body`, and how it's named in the error. */
  field: (string | number)[];
  fieldName: string;
  /** A POST or PATCH: a mismatch is reported, not thrown. */
  write: boolean;
}

const cases: Case[] = [
  {
    route: 'GET /programs/:program/lift-records',
    call: () => client.fetchLiftRecords('5-3-1'),
    body: [liftRecord, liftRecord],
    field: [1, 'weight'],
    fieldName: '[1].weight',
    write: false,
  },
  {
    route: 'POST /programs/:program/lift-records',
    call: () =>
      client.createLiftRecord('5-3-1', { program: '5-3-1', macrocycleNum: 1, workoutNum: 2, lift: 'Squat', setNum: 1, weight: 225, reps: 5 }),
    body: liftRecord,
    field: ['reps'],
    fieldName: 'reps',
    write: true,
  },
  {
    route: 'PATCH /programs/:program/lift-records/:id',
    call: () => client.updateLiftRecord('5-3-1', 'rec-1', { reps: 6 }),
    body: liftRecord,
    field: ['id'],
    fieldName: 'id',
    write: true,
  },
  {
    route: 'GET /programs/:program/workouts/:workoutNum',
    call: () => client.fetchWorkout('5-3-1', 2),
    body: workout,
    field: ['lifts', 0, 'sets', 0, 'reps'],
    fieldName: 'lifts[0].sets[0].reps',
    write: false,
  },
  {
    route: 'GET /programs/:program/training-maxes',
    call: () => client.fetchTrainingMaxes('5-3-1'),
    body: [trainingMax],
    field: [0, 'weight'],
    fieldName: '[0].weight',
    write: false,
  },
  {
    route: 'PATCH /programs/:program/training-maxes',
    call: () => client.updateTrainingMaxes('5-3-1', { maxes: [{ lift: 'Squat', weight: 305, unit: 'lbs' }] }),
    body: [trainingMax],
    field: [0, 'lift'],
    fieldName: '[0].lift',
    write: true,
  },
  {
    route: 'GET /programs/:program/training-maxes/history',
    call: () => client.fetchTrainingMaxHistory('5-3-1'),
    body: history,
    field: ['entries', 0, 'isPR'],
    fieldName: 'entries[0].isPR',
    write: false,
  },
  {
    route: 'PATCH /programs/:program/training-maxes/history/:id',
    call: () => client.updateTrainingMaxHistoryEntry('5-3-1', 'h-1', { isPR: true }),
    body: history.entries[0],
    field: ['goalMet'],
    fieldName: 'goalMet',
    write: true,
  },
  {
    route: 'GET /compliance',
    call: () => client.fetchCompliance('2026-12-31'),
    body: compliance,
    field: ['reasons', 0, 'recurring'],
    fieldName: 'reasons[0].recurring',
    write: false,
  },
];

function respond(body: unknown): void {
  mockFetch.mockImplementation(async () => new Response(JSON.stringify(body), { status: 200 }));
}

async function rejection(call: () => Promise<unknown>): Promise<ApiResponseError> {
  const error = await call().then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ApiResponseError);
  return error as ApiResponseError;
}

/**
 * The error a mismatched response produces: thrown by a read, reported by a write, which returns
 * the body as sent. Either way the reporter sees it exactly once.
 */
async function mismatchError(call: () => Promise<unknown>, write: boolean, sent: unknown): Promise<ApiResponseError> {
  if (write) await expect(call()).resolves.toEqual(sent);
  const error = write ? onInvalidResponse.mock.calls[0]?.[0] : await rejection(call);
  expect(error).toBeInstanceOf(ApiResponseError);
  expect(onInvalidResponse).toHaveBeenCalledTimes(1);
  expect(onInvalidResponse).toHaveBeenCalledWith(error);
  return error as ApiResponseError;
}

describe.each(cases)('$route', ({ route, call, body, field, fieldName, write }) => {
  it('returns a response that matches its schema, as sent', async () => {
    respond(body);
    await expect(call()).resolves.toEqual(body);
    expect(onInvalidResponse).not.toHaveBeenCalled();
  });

  it('keeps a field the schema does not name', async () => {
    const extended = Array.isArray(body) ? body.map((item) => ({ ...item, addedLater: 1 })) : { ...(body as object), addedLater: 1 };
    respond(extended);
    await expect(call()).resolves.toEqual(extended);
  });

  it(`${write ? 'reports' : 'throws'} an ApiResponseError naming the route and a missing field`, async () => {
    const sent = withField(body, field);
    respond(sent);
    const error = await mismatchError(call, write, sent);
    expect(error.route).toBe(route);
    expect(error.field).toBe(fieldName);
    expect(error.problem).toMatch(/^is missing \(expected \w+\)$/);
    expect(error.message).toBe(`Unexpected response from ${route}: ${fieldName} ${error.problem}`);
  });

  it(`${write ? 'reports' : 'throws'} an ApiResponseError naming the route and a mistyped field`, async () => {
    const sent = withField(body, field, { nested: 'private note' });
    respond(sent);
    const error = await mismatchError(call, write, sent);
    expect(error.route).toBe(route);
    expect(error.field).toBe(fieldName);
    expect(error.problem).toMatch(/^expected \w+, got object$/);
  });
});

describe('response validation', () => {
  it('names types, never the response’s values, in the error', async () => {
    respond([withField(liftRecord, ['notes'], 42)]);
    const error = await rejection(() => client.fetchLiftRecords('5-3-1'));
    expect(error.message).toBe('Unexpected response from GET /programs/:program/lift-records: [0].notes expected string, got number');
    expect(error.message).not.toContain('42');
    expect(error.message).not.toContain('private note');
  });

  it('rejects a value outside an enum', async () => {
    respond([withField(trainingMax, ['unit'], 'stone')]);
    const error = await rejection(() => client.fetchTrainingMaxes('5-3-1'));
    expect(error.field).toBe('[0].unit');
    expect(error.problem).toBe('is not one of the allowed values');
    expect(error.message).not.toContain('stone');
  });

  // A planned lift's group (#1739): a superset's letter is checked like the slot's other fields.
  it('checks a planned lift’s group', async () => {
    const grouped = withField(workout, ['lifts', 0, 'group'], 'A');
    respond(grouped);
    await expect(client.fetchWorkout('5-3-1', 2)).resolves.toEqual(grouped);

    respond(withField(workout, ['lifts', 0, 'group'], 1));
    const error = await rejection(() => client.fetchWorkout('5-3-1', 2));
    expect(error.field).toBe('lifts[0].group');
    expect(error.problem).toBe('expected string, got number');
  });

  // The program-day group a lift's group comes from (#1743).
  it('checks a planned lift’s program-day group id', async () => {
    const grouped = withField(withField(workout, ['lifts', 0, 'group'], 'B'), ['lifts', 0, 'dayGroupId'], 'g1');
    respond(grouped);
    await expect(client.fetchWorkout('5-3-1', 2)).resolves.toEqual(grouped);

    respond(withField(workout, ['lifts', 0, 'dayGroupId'], 1));
    const error = await rejection(() => client.fetchWorkout('5-3-1', 2));
    expect(error.field).toBe('lifts[0].dayGroupId');
    expect(error.problem).toBe('expected string, got number');
  });

  it('rejects a body of the wrong shape altogether', async () => {
    respond({ records: [] });
    const error = await rejection(() => client.fetchLiftRecords('5-3-1'));
    expect(error.field).toBe('(response)');
    expect(error.problem).toBe('expected array, got object');
  });

  it('still returns null for a missing workout without checking a body', async () => {
    mockFetch.mockResolvedValue(new Response(null, { status: 404 }));
    await expect(client.fetchWorkout('5-3-1', 99)).resolves.toBeNull();
  });

  it('throws on a read without a reporter configured', async () => {
    const plain = createApiClient({ baseUrl: 'http://api.test', getAuthHeaders: async () => ({}) });
    respond([withField(trainingMax, ['weight'])]);
    await expect(plain.fetchTrainingMaxes('5-3-1')).rejects.toBeInstanceOf(ApiResponseError);
  });
});
