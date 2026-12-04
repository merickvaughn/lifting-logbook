// Real-Postgres E2E suite for barbell complex definitions (#1495). Postgres is provisioned by
// jest.global-setup.js. As in lift-modification.db.e2e.spec.ts:
//   - `app` boots against the restricted lifting_app role, so every HTTP assertion below runs
//     through RlsInterceptor and forced row-level security, as production does;
//   - `prisma` is the owner connection, used only to clean up across synthetic users.
// The row-level-security policy itself is proven in rls.db.e2e.spec.ts.
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { PrismaClient } from '@prisma/client';
import { MAX_SET_OCCURRENCE, complexLift } from '@lifting-logbook/core';
import { BarbellComplexResponse, LiftRecordResponse, WorkoutResponse } from '@lifting-logbook/types';
import { AppModule } from '../app.module';
import { DomainConflictFilter } from '../programs/conflict.filter';
import { DomainNotFoundFilter } from '../programs/not-found.filter';
import { VALIDATION_PIPE_OPTIONS } from '../validation-pipe.config';
import { injectPage } from '../testing/macrocycle-id';

// See programs.db.e2e.spec.ts (#567): headroom for a contended full-suite Windows run.
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;

const USER_OWNER = 'db-e2e-complexes';
const USER_OTHER = 'db-e2e-complexes-other';
const USERS = [USER_OWNER, USER_OTHER];

const APP_ROLE_URL = process.env.LIFTING_TC_DATABASE_URL;
const OWNER_DATABASE_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = APP_ROLE_URL && OWNER_DATABASE_URL ? describe : describe.skip;
// Only read inside the guarded describe, so the '' fallbacks never run (as in rls.db.e2e.spec.ts).
const OWNER_URL = OWNER_DATABASE_URL ?? '';

const BEAR = [
  { lift: 'Deadlift', reps: 5 },
  { lift: 'Front Squat', reps: 5 },
  { lift: 'Push Press', reps: 5 },
];

const SPEC_ROW = {
  week: 1,
  offset: 0,
  increment: 5,
  sets: 3,
  reps: 5,
  amrap: false,
  warmUpPct: '0.4,0.5,0.6',
  wtDecrementPct: 0.1,
  activation: 'none',
};

async function cleanUsers(prisma: PrismaClient): Promise<void> {
  const where = { userId: { in: USERS } };
  await prisma.liftRecord.deleteMany({ where });
  await prisma.barbellComplex.deleteMany({ where });
  await prisma.customLift.deleteMany({ where });
  // Specs cascade from their program.
  await prisma.customProgram.deleteMany({ where });
  await prisma.macrocycle.deleteMany({ where });
  await prisma.macrocycleDashboard.deleteMany({ where });
  await prisma.userSettings.deleteMany({ where });
}

describeOrSkip('Barbell complexes HTTP (e2e, PrismaRepositoryFactory, #1495)', () => {
  let app: NestFastifyApplication;
  let prisma: PrismaClient;

  const as = (user: string) => (method: string, url: string, body?: unknown) =>
    injectPage(app, {
      method: method as 'GET',
      url,
      headers:
        body === undefined
          ? { authorization: `Bearer ${user}` }
          : { 'content-type': 'application/json', authorization: `Bearer ${user}` },
      ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
    });
  const owner = as(USER_OWNER);
  const other = as(USER_OTHER);

  async function create(name: string, request = owner): Promise<BarbellComplexResponse> {
    const res = await request('POST', '/lifts/complexes', { name, components: BEAR });
    expect(res.statusCode).toBe(201);
    return res.json() as BarbellComplexResponse;
  }

  beforeAll(async () => {
    // Allowed by jest.env.setup.js Proxy because value === LIFTING_TC_DATABASE_URL.
    process.env.DATABASE_URL = APP_ROLE_URL;
    prisma = new PrismaClient({ datasources: { db: { url: OWNER_URL } } });
    await cleanUsers(prisma);

    app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter(), { logger: false });
    app.useGlobalFilters(new DomainNotFoundFilter(), new DomainConflictFilter());
    app.useGlobalPipes(new ValidationPipe(VALIDATION_PIPE_OPTIONS));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  }, DB_E2E_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app?.close();
    await cleanUsers(prisma).catch(() => undefined);
    await prisma?.$disconnect();
  }, DB_E2E_HOOK_TIMEOUT_MS);

  beforeEach(async () => {
    await cleanUsers(prisma);
  }, DB_E2E_HOOK_TIMEOUT_MS);

  it('creates, lists, updates and deletes a complex as the restricted role', async () => {
    const created = await create('Bear');
    const stored = await prisma.barbellComplex.findUniqueOrThrow({ where: { id: created.id } });
    expect(stored).toMatchObject({ userId: USER_OWNER, name: 'Bear', components: BEAR });

    expect((await owner('GET', '/lifts/complexes')).json()).toEqual([created]);

    const components = [BEAR[1], BEAR[0]];
    const updated = await owner('PATCH', `/lifts/complexes/${created.id}`, { name: 'Small bear', components });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({ id: created.id, name: 'Small bear', components });

    expect((await owner('DELETE', `/lifts/complexes/${created.id}`)).statusCode).toBe(204);
    expect(await prisma.barbellComplex.count({ where: { userId: USER_OWNER } })).toBe(0);
  });

  it('stores a complex’s interval timing in its three columns, keeps it and clears it (#1556)', async () => {
    const timing = { workSeconds: 60, restSeconds: 30, rounds: 10 };
    const res = await owner('POST', '/lifts/complexes', { name: 'Row complex', components: BEAR, interval: timing });
    expect(res.statusCode).toBe(201);
    const { id } = res.json() as BarbellComplexResponse;
    expect(await prisma.barbellComplex.findUniqueOrThrow({ where: { id } })).toMatchObject(timing);
    expect(((await owner('GET', '/lifts/complexes')).json() as BarbellComplexResponse[])[0]?.interval).toEqual(timing);

    const renamed = await owner('PATCH', `/lifts/complexes/${id}`, { name: 'Row, Clean, Press, Front Squat' });
    expect(renamed.json()).toMatchObject({ interval: timing });

    const cleared = await owner('PATCH', `/lifts/complexes/${id}`, { interval: null });
    expect((cleared.json() as BarbellComplexResponse).interval).toBeNull();
    expect(await prisma.barbellComplex.findUniqueOrThrow({ where: { id } })).toMatchObject({
      workSeconds: null,
      restSeconds: null,
      rounds: null,
    });
  });

  it('refuses a row with only part of the timing, at the database (#1556)', async () => {
    const created = await create('Half timed');
    await expect(
      prisma.barbellComplex.update({ where: { id: created.id }, data: { workSeconds: 60 } }),
    ).rejects.toThrow(/barbell_complex_interval_check/);
  });

  it('stores a complex’s own training max, keeps it and clears it (#1571)', async () => {
    const res = await owner('POST', '/lifts/complexes', { name: 'Row complex', components: BEAR, trainingMax: 67.5 });
    expect(res.statusCode).toBe(201);
    const { id } = res.json() as BarbellComplexResponse;
    expect(await prisma.barbellComplex.findUniqueOrThrow({ where: { id } })).toMatchObject({ trainingMax: 67.5 });

    const renamed = await owner('PATCH', `/lifts/complexes/${id}`, { name: 'Row, Clean, Press, Front Squat' });
    expect(renamed.json()).toMatchObject({ trainingMax: 67.5 });

    const cleared = await owner('PATCH', `/lifts/complexes/${id}`, { trainingMax: null });
    expect((cleared.json() as BarbellComplexResponse).trainingMax).toBeNull();
    expect(await prisma.barbellComplex.findUniqueOrThrow({ where: { id } })).toMatchObject({ trainingMax: null });
  });

  it('refuses a training max of 0 or below, at the database (#1571)', async () => {
    const created = await create('Weightless');
    await expect(
      prisma.barbellComplex.update({ where: { id: created.id }, data: { trainingMax: 0 } }),
    ).rejects.toThrow(/barbell_complex_training_max_check/);
  });

  it('answers 409 on a taken name and 404 on an unknown id', async () => {
    await create('Bear');
    const second = await create('Clean complex');
    expect((await owner('POST', '/lifts/complexes', { name: 'Bear', components: BEAR })).statusCode).toBe(409);
    expect((await owner('PATCH', `/lifts/complexes/${second.id}`, { name: 'Bear' })).statusCode).toBe(409);
    // The unique index is case-sensitive; the controller refuses another case (#1532).
    expect((await owner('POST', '/lifts/complexes', { name: 'bear', components: BEAR })).statusCode).toBe(409);
    expect((await owner('PATCH', `/lifts/complexes/${second.id}`, { name: 'BEAR' })).statusCode).toBe(409);
    const unknown = '00000000-0000-4000-8000-000000000000';
    expect((await owner('PATCH', `/lifts/complexes/${unknown}`, { name: 'Bear 2' })).statusCode).toBe(404);
    expect((await owner('DELETE', `/lifts/complexes/${unknown}`)).statusCode).toBe(404);
  });

  it("neither lists nor changes another user's complex, and lets both users use one name", async () => {
    const mine = await create('Bear');
    expect((await other('GET', '/lifts/complexes')).json()).toEqual([]);
    expect((await other('PATCH', `/lifts/complexes/${mine.id}`, { name: 'Taken' })).statusCode).toBe(404);
    expect((await other('DELETE', `/lifts/complexes/${mine.id}`)).statusCode).toBe(404);
    await create('Bear', other);
    expect(await prisma.barbellComplex.findUniqueOrThrow({ where: { id: mine.id } })).toMatchObject({ name: 'Bear' });
  });

  it('accepts a program row that names a complex, and lists it among the workout lifts', async () => {
    const bear = await create('Bear');
    const program = await owner('POST', '/programs/custom', {
      name: 'Complex day',
      specs: [
        { ...SPEC_ROW, lift: 'Bench Press', order: 1 },
        { ...SPEC_ROW, lift: complexLift(bear.id), order: 2 },
      ],
    });
    expect(program.statusCode).toBe(201);
    const { id } = program.json() as { id: string };

    expect((await owner('POST', `/programs/${id}/macrocycles/initialize`, {})).statusCode).toBeLessThan(300);
    const workout = await owner('GET', `/programs/${id}/workouts/1`);
    expect(workout.statusCode).toBe(200);
    expect((workout.json() as WorkoutResponse).lifts.map((l) => l.lift)).toEqual(['Bench Press', complexLift(bear.id)]);
  });

  it('logs a complex’s rounds beside its lift’s own sets, lists them under the complex, and deletes one (#1496)', async () => {
    const press = await owner('POST', '/lifts/complexes', {
      name: 'Press complex',
      components: [
        { lift: 'Bench Press', reps: 3 },
        { lift: 'Push Press', reps: 2 },
      ],
    });
    const complex = press.json() as BarbellComplexResponse;
    const program = await owner('POST', '/programs/custom', {
      name: 'Press day',
      specs: [
        { ...SPEC_ROW, lift: 'Bench Press', order: 1 },
        { ...SPEC_ROW, lift: complexLift(complex.id), order: 2 },
      ],
    });
    const { id } = program.json() as { id: string };
    await owner('POST', `/programs/${id}/macrocycles/initialize`, {});
    const set = { program: id, macrocycleNum: 1, workoutNum: 1, date: '2026-11-27', weight: 135 };

    // The lift's own set 1, and the complex's Bench Press set 1 in its own occurrence: no clash.
    const own = await owner('POST', `/programs/${id}/lift-records`, { ...set, lift: 'Bench Press', setNum: 1, reps: 5 });
    expect(own.statusCode).toBe(201);
    const logged: LiftRecordResponse[] = [];
    for (const [setNum, lift, reps, round] of [
      [1, 'Bench Press', 3, 1],
      [2, 'Push Press', 2, 1],
      [3, 'Bench Press', 3, 2],
      [4, 'Push Press', 1, 2],
    ] as const) {
      const res = await owner('POST', `/programs/${id}/lift-records`, {
        ...set,
        lift,
        occurrence: MAX_SET_OCCURRENCE,
        setNum,
        reps,
        complex: 'Press complex',
        complexRound: round,
      });
      expect(res.statusCode).toBe(201);
      logged.push(res.json() as LiftRecordResponse);
    }
    expect(logged[0]).toMatchObject({ complex: 'Press complex', complexRound: 1 });
    const roundAlone = await owner('POST', `/programs/${id}/lift-records`, { ...set, lift: 'Push Press', setNum: 9, reps: 1, complexRound: 1 });
    expect(roundAlone.statusCode).toBe(400);

    const read = async () => ((await owner('GET', `/programs/${id}/workouts/1`)).json() as WorkoutResponse).lifts;
    const [bench, slot] = await read();
    expect(bench?.sets.map((s) => [s.setNum, s.reps])).toEqual([[1, 5]]);
    expect(slot?.lift).toBe(complexLift(complex.id));
    expect(slot?.planned).toBe(false);
    expect(slot?.sets.map((s) => [s.complexRound, s.lift, s.reps, s.weight])).toEqual([
      [1, 'Bench Press', 3, 135],
      [1, 'Push Press', 2, 135],
      [2, 'Bench Press', 3, 135],
      [2, 'Push Press', 1, 135],
    ]);

    for (const record of logged.slice(2)) {
      expect((await owner('DELETE', `/programs/${id}/lift-records/${encodeURIComponent(record.id)}`)).statusCode).toBe(204);
    }
    expect((await read())[1]?.sets.map((s) => s.complexRound)).toEqual([1, 1]);
    const again = await owner('DELETE', `/programs/${id}/lift-records/${encodeURIComponent(logged[3]?.id ?? '')}`);
    expect(again.statusCode).toBe(404);
  });

  it('keeps a complex’s sets of a lift removed from the day under the complex (#1496)', async () => {
    const bear = await create('Bear');
    const program = await owner('POST', '/programs/custom', {
      name: 'Bear day',
      specs: [
        { ...SPEC_ROW, lift: 'Deadlift', order: 1 },
        { ...SPEC_ROW, lift: complexLift(bear.id), order: 2 },
      ],
    });
    const { id } = program.json() as { id: string };
    await owner('POST', `/programs/${id}/macrocycles/initialize`, {});
    const set = { program: id, macrocycleNum: 1, workoutNum: 1, date: '2026-11-27', lift: 'Deadlift', weight: 135, reps: 5 };
    expect((await owner('POST', `/programs/${id}/lift-records`, { ...set, setNum: 1 })).statusCode).toBe(201);
    const tagged = { ...set, occurrence: MAX_SET_OCCURRENCE, setNum: 1, complex: 'Bear', complexRound: 1 };
    expect((await owner('POST', `/programs/${id}/lift-records`, tagged)).statusCode).toBe(201);

    const removed = await owner('POST', `/programs/${id}/macrocycles/1/workouts/1/lift-overrides`, { action: 'remove', lift: 'Deadlift' });
    expect(removed.statusCode).toBe(201);

    // The lift's own set goes with it; the complex's stays on the complex.
    const { lifts } = (await owner('GET', `/programs/${id}/workouts/1`)).json() as WorkoutResponse;
    expect(lifts.map((l) => [l.lift, l.sets.map((s) => [s.lift, s.complexRound])])).toEqual([
      [complexLift(bear.id), [['Deadlift', 1]]],
    ]);
  });

  // #1555: a custom lift named like a catalog lift before the guard refused it, as the owner's Power
  // Clean was. It stays editable, a new one is refused, and renaming it moves a complex onto the
  // catalog lift: while it holds the name, `Power Clean` resolves to it and stores its id.
  it('keeps a catalog-named custom lift editable, refuses a new one, and moves a complex onto the catalog lift', async () => {
    const legacy = await prisma.customLift.create({
      data: { userId: USER_OWNER, name: 'Power Clean', classification: 'compound', patterns: [], jointActions: [] },
    });
    const refused = await owner('POST', '/lifts/custom', { name: 'Power Clean', classification: 'compound' });
    expect(refused.statusCode).toBe(409);
    expect((refused.json() as { message: string }).message).toMatch(/reserved lift name/i);

    const kept = await owner('PATCH', `/lifts/custom/${legacy.id}`, { name: 'Power Clean', classification: 'accessory' });
    expect(kept.statusCode).toBe(200);

    const clean = [{ lift: 'Power Clean', reps: 3 }, { lift: 'Front Squat', reps: 2 }];
    const res = await owner('POST', '/lifts/complexes', { name: 'Clean complex', components: clean });
    const complex = res.json() as BarbellComplexResponse;
    expect(complex.components[0]).toEqual({ lift: legacy.id, reps: 3, name: 'Power Clean' });

    const renamed = await owner('PATCH', `/lifts/custom/${legacy.id}`, { name: 'Power Clean (old custom)' });
    expect(renamed.statusCode).toBe(200);
    const moved = await owner('PATCH', `/lifts/complexes/${complex.id}`, { components: clean });
    expect(moved.statusCode).toBe(200);
    expect((moved.json() as BarbellComplexResponse).components).toEqual([
      { lift: 'Power Clean', reps: 3, name: 'Power Clean' },
      { lift: 'Front Squat', reps: 2, name: 'Front Squat' },
    ]);
    expect((await owner('DELETE', `/lifts/custom/${legacy.id}`)).statusCode).toBe(204);
    expect((await owner('GET', '/lifts/custom')).json()).toEqual([]);
  });
});
