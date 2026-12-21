// Real-Postgres E2E for the custom-program week type (#1187): a value outside WeekType is
// refused on write, a valid or omitted one is accepted, and a row already stored with another
// value still reads back through GET. Postgres comes from jest.global-setup.js; seeding and
// cleanup use the owner, requests run as lifting_app.
import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PrismaClient } from '@prisma/client';
import { createTestApp } from '../testing/create-test-app';

const APP_ROLE_URL = process.env.LIFTING_TC_DATABASE_URL;
const OWNER_TC_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = APP_ROLE_URL && OWNER_TC_URL ? describe : describe.skip;
const OWNER_URL = OWNER_TC_URL ?? '';
const APP_DB_URL = APP_ROLE_URL ?? '';

// See #567: full-suite Windows runs can push a seeding hook past Jest's 5s default.
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;
jest.setTimeout(DB_E2E_HOOK_TIMEOUT_MS);

const USER = 'custom-programs-week-type-db';

const SPEC_ROW = {
  week: 1,
  offset: 0,
  lift: 'Bench Press',
  increment: 5,
  order: 1,
  sets: 3,
  reps: 5,
  amrap: false,
  warmUpPct: '0.4,0.5,0.6',
  wtDecrementPct: 0.1,
  activation: 'none',
};

describeOrSkip('Custom program weekType (#1187, DB e2e)', () => {
  let app: NestFastifyApplication;
  let owner: PrismaClient;

  beforeAll(async () => {
    owner = new PrismaClient({ datasources: { db: { url: OWNER_URL } } });
    await owner.customProgram.deleteMany({ where: { userId: USER } });
    process.env.DATABASE_URL = APP_DB_URL;
    app = await createTestApp();
  }, DB_E2E_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    // The #1552 case switches to a program, which writes a macrocycle and the user's settings.
    await owner?.liftRecord.deleteMany({ where: { userId: USER } }).catch(() => undefined);
    await owner?.macrocycleDashboard.deleteMany({ where: { userId: USER } }).catch(() => undefined);
    await owner?.macrocycle.deleteMany({ where: { userId: USER } }).catch(() => undefined);
    await owner?.userSettings.deleteMany({ where: { userId: USER } }).catch(() => undefined);
    await owner?.customProgram.deleteMany({ where: { userId: USER } }).catch(() => undefined);
    await app?.close().catch(() => undefined);
    await owner?.$disconnect().catch(() => undefined);
  }, DB_E2E_HOOK_TIMEOUT_MS);

  const server = () => app.getHttpAdapter().getInstance();
  const post = (name: string, row: Record<string, unknown>) =>
    server().inject({
      method: 'POST',
      url: '/programs/custom',
      headers: { authorization: `Bearer ${USER}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ name, specs: [{ ...SPEC_ROW, ...row }] }),
    });

  it('returns 400 for a weekType outside WeekType', async () => {
    const res = await post('bad week type', { weekType: '=HYPERLINK("x")' });
    expect(res.statusCode).toBe(400);
    expect((res.json() as { message: string[] }).message).toEqual([
      'specs.0.weekType must be one of the following values: training, test, deload',
    ]);
    expect(await owner.customProgram.count({ where: { userId: USER, name: 'bad week type' } })).toBe(0);
  });

  it.each(['training', 'test', 'deload'])('accepts weekType %s', async (weekType) => {
    const res = await post(`week type ${weekType}`, { weekType });
    expect(res.statusCode).toBe(201);
    expect((res.json() as { specs: Array<{ weekType?: string }> }).specs[0]?.weekType).toBe(weekType);
  });

  it('accepts an omitted weekType', async () => {
    const res = await post('no week type', {});
    expect(res.statusCode).toBe(201);
  });

  // #1526: a row's load percentage is stored, read back by the editor and by planning, and
  // cleared by a save that sends null.
  it('stores a load percentage, returns it to the editor and the plan, and clears it on null', async () => {
    const created = await post('load percentage', { loadPct: 0.7 });
    expect(created.statusCode).toBe(201);
    const { id } = created.json() as { id: string };
    const auth = { authorization: `Bearer ${USER}` };

    const read = await server().inject({ method: 'GET', url: `/programs/custom/${id}`, headers: auth });
    expect((read.json() as { specs: Array<{ loadPct?: number }> }).specs[0]?.loadPct).toBe(0.7);
    const plan = await server().inject({ method: 'GET', url: `/programs/${id}/spec`, headers: auth });
    expect(plan.statusCode).toBe(200);
    expect((plan.json() as Array<{ loadPct?: number }>)[0]?.loadPct).toBe(0.7);

    const put = (row: Record<string, unknown>) =>
      server().inject({
        method: 'PUT',
        url: `/programs/custom/${id}`,
        headers: { ...auth, 'content-type': 'application/json' },
        payload: JSON.stringify({ specs: [{ ...SPEC_ROW, ...row }] }),
      });
    // A save that leaves it out, as a client predating the field would, keeps it.
    const kept = await put({});
    expect(kept.statusCode).toBe(200);
    expect((kept.json() as { specs: Array<{ loadPct?: number }> }).specs[0]?.loadPct).toBe(0.7);

    const cleared = await put({ loadPct: null });
    expect(cleared.statusCode).toBe(200);
    expect((cleared.json() as { specs: Array<Record<string, unknown>> }).specs[0]).not.toHaveProperty('loadPct');
    expect((await owner.customProgramSpec.findFirst({ where: { programId: id } }))?.loadPct).toBeNull();
  });

  // #1527: a row's holds-max setting is stored, read back by the editor and by planning, kept by a
  // save that leaves it out, and cleared by one that sends null.
  it('stores a holds-max setting, returns it to the editor and the spec, and clears it on null', async () => {
    const created = await post('holds max', { holdsMax: true });
    expect(created.statusCode).toBe(201);
    const { id } = created.json() as { id: string };
    const auth = { authorization: `Bearer ${USER}` };

    const read = await server().inject({ method: 'GET', url: `/programs/custom/${id}`, headers: auth });
    expect((read.json() as { specs: Array<{ holdsMax?: boolean }> }).specs[0]?.holdsMax).toBe(true);
    const plan = await server().inject({ method: 'GET', url: `/programs/${id}/spec`, headers: auth });
    expect(plan.statusCode).toBe(200);
    expect((plan.json() as Array<{ holdsMax?: boolean }>)[0]?.holdsMax).toBe(true);

    const put = (row: Record<string, unknown>) =>
      server().inject({
        method: 'PUT',
        url: `/programs/custom/${id}`,
        headers: { ...auth, 'content-type': 'application/json' },
        payload: JSON.stringify({ specs: [{ ...SPEC_ROW, ...row }] }),
      });
    const kept = await put({});
    expect(kept.statusCode).toBe(200);
    expect((kept.json() as { specs: Array<{ holdsMax?: boolean }> }).specs[0]?.holdsMax).toBe(true);

    const cleared = await put({ holdsMax: null });
    expect(cleared.statusCode).toBe(200);
    expect((cleared.json() as { specs: Array<Record<string, unknown>> }).specs[0]).not.toHaveProperty('holdsMax');
    expect((await owner.customProgramSpec.findFirst({ where: { programId: id } }))?.holdsMax).toBeNull();
  });

  // #2697: what a program's warm-ups are of is stored, read back by the editor and by planning, kept
  // by a save that leaves it out, and cleared by one that sends the top set.
  it('stores a warm-up basis and a readable warm-up, returns them, and clears the basis on top_set', async () => {
    const created = await post('warm-up basis', { warmUpBasis: 'training_max', warmUpPct: '40x5, 50x4, 60x3' });
    expect(created.statusCode).toBe(201);
    const { id } = created.json() as { id: string };
    const auth = { authorization: `Bearer ${USER}` };

    const read = await server().inject({ method: 'GET', url: `/programs/custom/${id}`, headers: auth });
    expect((read.json() as { specs: Array<{ warmUpBasis?: string; warmUpPct: string }> }).specs[0]).toMatchObject({
      warmUpBasis: 'training_max',
      warmUpPct: '40x5, 50x4, 60x3',
    });
    const plan = await server().inject({ method: 'GET', url: `/programs/${id}/spec`, headers: auth });
    expect(plan.statusCode).toBe(200);
    expect((plan.json() as Array<{ warmUpBasis?: string }>)[0]?.warmUpBasis).toBe('training_max');

    const put = (row: Record<string, unknown>) =>
      server().inject({
        method: 'PUT',
        url: `/programs/custom/${id}`,
        headers: { ...auth, 'content-type': 'application/json' },
        payload: JSON.stringify({ specs: [{ ...SPEC_ROW, ...row }] }),
      });
    const kept = await put({});
    expect(kept.statusCode).toBe(200);
    expect((kept.json() as { specs: Array<{ warmUpBasis?: string }> }).specs[0]?.warmUpBasis).toBe('training_max');

    const cleared = await put({ warmUpBasis: 'top_set' });
    expect(cleared.statusCode).toBe(200);
    expect((cleared.json() as { specs: Array<Record<string, unknown>> }).specs[0]).not.toHaveProperty('warmUpBasis');
    expect((await owner.customProgramSpec.findFirst({ where: { programId: id } }))?.warmUpBasis).toBeNull();
  });

  // #1819: a row's set order and per-set reps are stored, read back by the editor and by planning,
  // kept by a save that leaves them out, and cleared by one that sends null.
  it('stores an ascending row and its per-set reps, returns them, and clears them on null', async () => {
    const created = await post('ascending', { ascending: true, setReps: [5, 3, 1] });
    expect(created.statusCode).toBe(201);
    const { id } = created.json() as { id: string };
    const auth = { authorization: `Bearer ${USER}` };
    type Row = { ascending?: boolean; setReps?: number[] };

    const read = await server().inject({ method: 'GET', url: `/programs/custom/${id}`, headers: auth });
    expect((read.json() as { specs: Row[] }).specs[0]).toMatchObject({ ascending: true, setReps: [5, 3, 1] });
    const plan = await server().inject({ method: 'GET', url: `/programs/${id}/spec`, headers: auth });
    expect(plan.statusCode).toBe(200);
    expect((plan.json() as Row[])[0]).toMatchObject({ ascending: true, setReps: [5, 3, 1] });

    const put = (row: Record<string, unknown>) =>
      server().inject({
        method: 'PUT',
        url: `/programs/custom/${id}`,
        headers: { ...auth, 'content-type': 'application/json' },
        payload: JSON.stringify({ specs: [{ ...SPEC_ROW, ...row }] }),
      });
    const kept = await put({});
    expect(kept.statusCode).toBe(200);
    expect((kept.json() as { specs: Row[] }).specs[0]).toMatchObject({ ascending: true, setReps: [5, 3, 1] });

    // A changed set count drops kept targets that no longer give one per set.
    const resized = await put({ sets: 4 });
    expect(resized.statusCode).toBe(200);
    expect((resized.json() as { specs: Row[] }).specs[0]).not.toHaveProperty('setReps');
    // [] is none, as a response and the store give it.
    const restored = await put({ setReps: [5, 3, 1] });
    expect((restored.json() as { specs: Row[] }).specs[0]).toMatchObject({ setReps: [5, 3, 1] });
    const emptied = await put({ setReps: [] });
    expect(emptied.statusCode).toBe(200);
    expect((emptied.json() as { specs: Row[] }).specs[0]).not.toHaveProperty('setReps');

    const cleared = await put({ ascending: null, setReps: null });
    expect(cleared.statusCode).toBe(200);
    const clearedRow = (cleared.json() as { specs: Array<Record<string, unknown>> }).specs[0];
    expect(clearedRow).not.toHaveProperty('ascending');
    expect(clearedRow).not.toHaveProperty('setReps');
    const stored = await owner.customProgramSpec.findFirst({ where: { programId: id } });
    expect([stored?.ascending, stored?.setReps]).toEqual([null, []]);
  });

  it('returns 400 for a holds-max setting that is not a boolean', async () => {
    const res = await post('holds max text', { holdsMax: 'yes' });
    expect(res.statusCode).toBe(400);
    expect((res.json() as { message: string[] }).message).toEqual(['specs.0.holdsMax must be a boolean value']);
  });

  // #1739: a superset's group letter is stored, read back by the editor and by planning, kept by a
  // save that leaves it out, and cleared by one that sends null for every member.
  describe('groups (#1739)', () => {
    const auth = { authorization: `Bearer ${USER}` };
    const superset = [
      { ...SPEC_ROW, group: 'A' },
      { ...SPEC_ROW, lift: 'Barbell Row', order: 2, group: 'A' },
    ];
    const send = (method: 'POST' | 'PUT', url: string, body: Record<string, unknown>) =>
      server().inject({
        method,
        url,
        headers: { ...auth, 'content-type': 'application/json' },
        payload: JSON.stringify(body),
      });
    const groups = (rows: Array<{ group?: string }>) => rows.map((r) => r.group);

    it('stores a group, returns it to the editor and the spec, and clears it on null', async () => {
      const created = await send('POST', '/programs/custom', { name: 'superset', specs: superset });
      expect(created.statusCode).toBe(201);
      const { id } = created.json() as { id: string };
      expect((await owner.customProgramSpec.findMany({ where: { programId: id }, orderBy: { order: 'asc' } })).map((r) => r.group))
        .toEqual(['A', 'A']);

      const read = await server().inject({ method: 'GET', url: `/programs/custom/${id}`, headers: auth });
      expect(groups((read.json() as { specs: Array<{ group?: string }> }).specs)).toEqual(['A', 'A']);
      const plan = await server().inject({ method: 'GET', url: `/programs/${id}/spec`, headers: auth });
      expect(plan.statusCode).toBe(200);
      expect(groups(plan.json() as Array<{ group?: string }>)).toEqual(['A', 'A']);

      const kept = await send('PUT', `/programs/custom/${id}`, { specs: superset.map(({ group: _g, ...row }) => row) });
      expect(kept.statusCode).toBe(200);
      expect(groups((kept.json() as { specs: Array<{ group?: string }> }).specs)).toEqual(['A', 'A']);

      const cleared = await send('PUT', `/programs/custom/${id}`, { specs: superset.map((row) => ({ ...row, group: null })) });
      expect(cleared.statusCode).toBe(200);
      expect((cleared.json() as { specs: Array<Record<string, unknown>> }).specs[0]).not.toHaveProperty('group');
      expect((await owner.customProgramSpec.findMany({ where: { programId: id } })).map((r) => r.group)).toEqual([null, null]);
    });

    it('returns 400 naming the day for a group with one row on it, and stores nothing', async () => {
      const res = await send('POST', '/programs/custom', { name: 'lone group', specs: [{ ...SPEC_ROW, group: 'A' }] });
      expect(res.statusCode).toBe(400);
      expect((res.json() as { message: string }).message).toBe(
        'Week 1, offset 0: group A has only one lift. A group needs two or more: two make a superset, three or more a circuit.',
      );
      expect(await owner.customProgram.count({ where: { userId: USER, name: 'lone group' } })).toBe(0);
    });

    // #2064: a group's timing is stored as core formatGroupTiming's text, read back as a timing by
    // the editor and by planning, kept while the row stays in its group, and cleared with the group.
    it('stores a group timing as text, returns it, and clears it with the group', async () => {
      const CAP = { kind: 'cap', seconds: 900 };
      const timed = superset.map((row) => ({ ...row, groupTiming: CAP }));
      const created = await send('POST', '/programs/custom', { name: 'timed superset', specs: timed });
      expect(created.statusCode).toBe(201);
      const { id } = created.json() as { id: string };
      const stored = () => owner.customProgramSpec.findMany({ where: { programId: id }, orderBy: { order: 'asc' } });
      expect((await stored()).map((r) => r.groupTiming)).toEqual(['cap 15m', 'cap 15m']);

      const read = await server().inject({ method: 'GET', url: `/programs/custom/${id}`, headers: auth });
      expect((read.json() as { specs: Array<{ groupTiming?: unknown }> }).specs.map((s) => s.groupTiming)).toEqual([CAP, CAP]);
      const plan = await server().inject({ method: 'GET', url: `/programs/${id}/spec`, headers: auth });
      expect((plan.json() as Array<{ groupTiming?: unknown }>).map((s) => s.groupTiming)).toEqual([CAP, CAP]);

      const kept = await send('PUT', `/programs/custom/${id}`, { specs: superset });
      expect(kept.statusCode).toBe(200);
      expect((await stored()).map((r) => r.groupTiming)).toEqual(['cap 15m', 'cap 15m']);

      const ungrouped = await send('PUT', `/programs/custom/${id}`, { specs: superset.map((row) => ({ ...row, group: null })) });
      expect(ungrouped.statusCode).toBe(200);
      expect((await stored()).map((r) => r.groupTiming)).toEqual([null, null]);
    });

    it('returns 400 for group rows that disagree on their timing, and stores nothing', async () => {
      const specs = [
        { ...superset[0], groupTiming: { kind: 'cap', seconds: 900 } },
        { ...superset[1], groupTiming: { kind: 'interval', seconds: 60, rounds: 10 } },
      ];
      const res = await send('POST', '/programs/custom', { name: 'timing mismatch', specs });
      expect(res.statusCode).toBe(400);
      expect((res.json() as { message: string }).message).toBe(
        "Week 1, offset 0: group A's rows give different timings. Every row of a group gives the same Group Timing.",
      );
      expect(await owner.customProgram.count({ where: { userId: USER, name: 'timing mismatch' } })).toBe(0);
    });

    it('returns 400 for a group that is not one capital letter', async () => {
      const res = await post('group text', { group: 'AB' });
      expect(res.statusCode).toBe(400);
      expect((res.json() as { message: string[] }).message).toEqual(['specs.0.group must be one letter, A to Z']);
    });
  });

  // #1740: a row's last-set plan is stored in the JSONB column, read back by the editor and by
  // planning, kept by a save that leaves it out, and cleared to SQL NULL by one that sends null.
  it('stores a last-set plan, returns it to the editor and the spec, and clears it on null', async () => {
    const PLAN = { style: 'drop', stages: 2, reps: null, dropPct: 20, rule: 'all' };
    const created = await post('last set', { lastSet: PLAN });
    expect(created.statusCode).toBe(201);
    const { id } = created.json() as { id: string };
    const auth = { authorization: `Bearer ${USER}` };
    expect((await owner.customProgramSpec.findFirst({ where: { programId: id } }))?.lastSet).toEqual(PLAN);

    const read = await server().inject({ method: 'GET', url: `/programs/custom/${id}`, headers: auth });
    expect((read.json() as { specs: Array<{ lastSet?: unknown }> }).specs[0]?.lastSet).toEqual(PLAN);
    const plan = await server().inject({ method: 'GET', url: `/programs/${id}/spec`, headers: auth });
    expect(plan.statusCode).toBe(200);
    expect((plan.json() as Array<{ lastSet?: unknown }>)[0]?.lastSet).toEqual(PLAN);

    const put = (row: Record<string, unknown>) =>
      server().inject({
        method: 'PUT',
        url: `/programs/custom/${id}`,
        headers: { ...auth, 'content-type': 'application/json' },
        payload: JSON.stringify({ specs: [{ ...SPEC_ROW, ...row }] }),
      });
    const kept = await put({});
    expect(kept.statusCode).toBe(200);
    expect((kept.json() as { specs: Array<{ lastSet?: unknown }> }).specs[0]?.lastSet).toEqual(PLAN);

    const cleared = await put({ lastSet: null });
    expect(cleared.statusCode).toBe(200);
    expect((cleared.json() as { specs: Array<Record<string, unknown>> }).specs[0]).not.toHaveProperty('lastSet');
    expect((await owner.customProgramSpec.findFirst({ where: { programId: id } }))?.lastSet).toBeNull();
  });

  it('returns 400 naming the field for a last-set plan that does not hold together', async () => {
    const res = await post('last set rest', { lastSet: { style: 'drop', stages: 2, reps: null, dropPct: 20, restSeconds: 15, rule: 'first' } });
    expect(res.statusCode).toBe(400);
    expect((res.json() as { message: string[] }).message).toEqual([
      'specs.0.lastSet: A drop set has no Stage Rest: its drops follow with no rest.',
    ]);
  });

  it('returns 400 for a load percentage above the whole max', async () => {
    const res = await post('load percentage too high', { loadPct: 85 });
    expect(res.statusCode).toBe(400);
    expect((res.json() as { message: string[] }).message).toEqual(['specs.0.loadPct must not be greater than 1']);
  });

  // #1552: the macrocycle length is stored, kept by a save that leaves it out, cleared by null, and
  // tiles a 1-week block across that many weeks when the program's macrocycle is generated.
  it('stores a macrocycle length and generates a macrocycle that long', async () => {
    const auth = { authorization: `Bearer ${USER}` };
    const created = await server().inject({
      method: 'POST',
      url: '/programs/custom',
      headers: { ...auth, 'content-type': 'application/json' },
      payload: JSON.stringify({ name: 'twelve weeks', lengthWeeks: 12, specs: [SPEC_ROW] }),
    });
    expect(created.statusCode).toBe(201);
    const { id, lengthWeeks } = created.json() as { id: string; lengthWeeks: number | null };
    expect(lengthWeeks).toBe(12);

    const spec = await server().inject({ method: 'GET', url: `/programs/${id}/spec`, headers: auth });
    expect((spec.json() as Array<{ lengthWeeks?: number }>).map((r) => r.lengthWeeks)).toEqual([12]);

    // Switching generates the first macrocycle: one workout a week for 12 weeks.
    const switched = await server().inject({ method: 'POST', url: `/programs/${id}/switch`, headers: auth });
    expect(switched.statusCode).toBe(200);
    const last = await server().inject({ method: 'GET', url: `/programs/${id}/workouts/12`, headers: auth });
    expect(last.statusCode).toBe(200);
    expect((last.json() as { week: number }).week).toBe(12);
    const past = await server().inject({ method: 'GET', url: `/programs/${id}/workouts/13`, headers: auth });
    expect(past.statusCode).toBe(400);
    expect((past.json() as { message: string }).message).toContain('12-week schedule');

    const put = (body: Record<string, unknown>) =>
      server().inject({
        method: 'PUT',
        url: `/programs/custom/${id}`,
        headers: { ...auth, 'content-type': 'application/json' },
        payload: JSON.stringify(body),
      });
    expect((((await put({ name: 'renamed' })).json()) as { lengthWeeks: number | null }).lengthWeeks).toBe(12);

    // A logged workout 5 in the current macrocycle refuses a length that ends it sooner.
    const { macrocycleNum } = await owner.macrocycleDashboard.findUniqueOrThrow({
      where: { userId_program: { userId: USER, program: id } },
    });
    await owner.liftRecord.create({
      data: {
        userId: USER,
        program: id,
        macrocycleNum,
        workoutNum: 5,
        date: new Date('2026-12-01'),
        lift: 'Bench Press',
        setNum: 1,
        weight: 100,
        reps: 5,
      },
    });
    for (const shorter of [4, null]) {
      const refused = await put({ lengthWeeks: shorter });
      expect(refused.statusCode).toBe(400);
      expect((refused.json() as { message: string }).message).toContain('workout 5 is already logged or skipped');
    }
    expect((await put({ lengthWeeks: 5 })).statusCode).toBe(200);
    await owner.liftRecord.deleteMany({ where: { userId: USER } });

    expect((((await put({ lengthWeeks: null })).json()) as { lengthWeeks: number | null }).lengthWeeks).toBeNull();
    const oneWeek = await server().inject({ method: 'GET', url: `/programs/${id}/workouts/2`, headers: auth });
    expect(oneWeek.statusCode).toBe(400);
    expect((oneWeek.json() as { message: string }).message).toContain('1-week schedule');
  });

  it('returns 400 for a macrocycle length shorter than the block, on create and update', async () => {
    const headers = { authorization: `Bearer ${USER}`, 'content-type': 'application/json' };
    const threeWeeks = [SPEC_ROW, { ...SPEC_ROW, week: 3 }];
    const short = await server().inject({
      method: 'POST',
      url: '/programs/custom',
      headers,
      payload: JSON.stringify({ name: 'short', lengthWeeks: 2, specs: threeWeeks }),
    });
    expect(short.statusCode).toBe(400);
    expect((short.json() as { message: string }).message).toContain("shorter than the program's 3-week block");

    const created = await server().inject({
      method: 'POST',
      url: '/programs/custom',
      headers,
      payload: JSON.stringify({ name: 'three weeks', specs: threeWeeks }),
    });
    expect(created.statusCode).toBe(201);
    const { id } = created.json() as { id: string };
    const shortened = await server().inject({
      method: 'PUT',
      url: `/programs/custom/${id}`,
      headers,
      payload: JSON.stringify({ lengthWeeks: 2 }),
    });
    expect(shortened.statusCode).toBe(400);
  });

  it.each([0, 53, 2.5, '12'])('returns 400 for a macrocycle length of %j', async (lengthWeeks) => {
    const res = await server().inject({
      method: 'POST',
      url: '/programs/custom',
      headers: { authorization: `Bearer ${USER}`, 'content-type': 'application/json' },
      payload: JSON.stringify({ name: `bad length ${lengthWeeks}`, lengthWeeks, specs: [SPEC_ROW] }),
    });
    expect(res.statusCode).toBe(400);
  });

  it('still reads back a stored row whose weekType is outside WeekType', async () => {
    const program = await owner.customProgram.create({
      data: { userId: USER, name: 'legacy', specs: { create: [{ ...SPEC_ROW, weekType: 'legacy-value' }] } },
    });
    const res = await server().inject({
      method: 'GET',
      url: `/programs/custom/${program.id}`,
      headers: { authorization: `Bearer ${USER}` },
    });
    expect(res.statusCode).toBe(200);
    expect((res.json() as { specs: Array<{ weekType?: string }> }).specs[0]?.weekType).toBe('legacy-value');
  });
});
