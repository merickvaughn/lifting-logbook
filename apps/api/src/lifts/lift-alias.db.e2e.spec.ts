// Real-Postgres E2E suite for lift aliases (#1574). Postgres is provisioned by jest.global-setup.js.
// As in barbell-complex.db.e2e.spec.ts:
//   - `app` boots against the restricted lifting_app role, so every HTTP assertion below runs
//     through RlsInterceptor and forced row-level security, as production does;
//   - `owner` is the owner connection, used only to check stored rows and clean up.
// The row-level-security policy itself is proven in rls.db.e2e.spec.ts.
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { PrismaClient } from '@prisma/client';
import multipart from '@fastify/multipart';
import type { ImportBreakdown, LiftAliasResponse } from '@lifting-logbook/types';
import { AppModule } from '../app.module';
import { DomainConflictFilter } from '../programs/conflict.filter';
import { DomainNotFoundFilter } from '../programs/not-found.filter';
import { VALIDATION_PIPE_OPTIONS } from '../validation-pipe.config';

// See programs.db.e2e.spec.ts (#567): headroom for a contended full-suite Windows run.
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;

const USER_ALICE = 'db-e2e-lift-alias-alice';
const USER_BOB = 'db-e2e-lift-alias-bob';
const USERS = [USER_ALICE, USER_BOB];
const PROGRAM = 'rpt';

const APP_ROLE_URL = process.env.LIFTING_TC_DATABASE_URL;
const OWNER_DATABASE_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = APP_ROLE_URL && OWNER_DATABASE_URL ? describe : describe.skip;
// Only read inside the guarded describe, so the '' fallbacks never run (as in rls.db.e2e.spec.ts).
const OWNER_URL = OWNER_DATABASE_URL ?? '';

const INCLINE = [
  'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes',
  `${PROGRAM},1,1,2026-01-05,Incl. Bench,1,135,8,`,
].join('\n');
const REMEMBER_INCLINE = {
  liftOverrides: JSON.stringify({ '1': 'Incline Bench Press' }),
  rememberLifts: JSON.stringify({ 'Incl. Bench': 'Incline Bench Press' }),
};

async function cleanUsers(prisma: PrismaClient): Promise<void> {
  const where = { userId: { in: USERS } };
  await prisma.liftAlias.deleteMany({ where });
  await prisma.liftRecord.deleteMany({ where });
  await prisma.importBatch.deleteMany({ where });
  await prisma.macrocycle.deleteMany({ where });
  await prisma.macrocycleDashboard.deleteMany({ where });
  await prisma.userSettings.deleteMany({ where });
  await prisma.customLift.deleteMany({ where });
}

describeOrSkip('Lift aliases (e2e, lifting_app role, #1574)', () => {
  let app: NestFastifyApplication;
  let owner: PrismaClient;
  const FLAG = 'IMPORT_ASSIGN_ENABLED';
  const savedFlag = process.env[FLAG];

  beforeAll(async () => {
    owner = new PrismaClient({ datasources: { db: { url: OWNER_URL } } });
    await cleanUsers(owner);
    // Allowed by jest.env.setup.js Proxy because value === LIFTING_TC_DATABASE_URL.
    process.env.DATABASE_URL = APP_ROLE_URL;
    app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter(), { logger: false });
    await app.register(multipart as never, { limits: { fileSize: 5 * 1024 * 1024, files: 1 } });
    app.useGlobalFilters(new DomainNotFoundFilter(), new DomainConflictFilter());
    app.useGlobalPipes(new ValidationPipe(VALIDATION_PIPE_OPTIONS));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  }, DB_E2E_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app?.close().catch(() => undefined);
    await cleanUsers(owner).catch(() => undefined);
    await owner?.$disconnect().catch(() => undefined);
    if (savedFlag === undefined) delete process.env[FLAG];
    else process.env[FLAG] = savedFlag;
  }, DB_E2E_HOOK_TIMEOUT_MS);

  beforeEach(async () => {
    await cleanUsers(owner);
    delete process.env[FLAG];
  }, DB_E2E_HOOK_TIMEOUT_MS);

  const commit = (user: string, csv: string, fields: Record<string, string> = {}) => {
    const boundary = '----LiftAliasDbBoundary';
    return app.getHttpAdapter().getInstance().inject({
      method: 'POST',
      url: `/programs/${PROGRAM}/import?mode=commit&destination=lift-records`,
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, authorization: `Bearer ${user}` },
      payload: [
        ...Object.entries(fields).flatMap(([name, value]) => [
          `--${boundary}`,
          `Content-Disposition: form-data; name="${name}"`,
          '',
          value,
        ]),
        `--${boundary}`,
        'Content-Disposition: form-data; name="file"; filename="upload.csv"',
        'Content-Type: text/csv',
        '',
        csv,
        `--${boundary}--`,
      ].join('\r\n'),
    });
  };

  const send = (user: string, method: 'GET' | 'POST' | 'DELETE', url: string, body?: unknown) =>
    app.getHttpAdapter().getInstance().inject({
      method,
      url,
      headers: { authorization: `Bearer ${user}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
    });

  it('runs as the restricted role, not the owner', async () => {
    const appDb = new PrismaClient({ datasources: { db: { url: APP_ROLE_URL ?? '' } } });
    try {
      const rows = await appDb.$queryRaw<{ role: string; rolbypassrls: boolean }[]>`
        SELECT current_user::text AS role, rolbypassrls FROM pg_roles WHERE rolname = current_user`;
      expect(rows).toEqual([{ role: 'lifting_app', rolbypassrls: false }]);
    } finally {
      await appDb.$disconnect();
    }
  });

  it("saves an alias for its lifter only: another can't read, remove or resolve it", async () => {
    const first = await commit(USER_ALICE, INCLINE, REMEMBER_INCLINE);
    expect(first.statusCode).toBe(200);
    expect(await owner.liftAlias.findMany({ where: { userId: { in: USERS } }, select: { userId: true, name: true, liftId: true } }))
      .toEqual([{ userId: USER_ALICE, name: 'Incl. Bench', liftId: 'incline-bench-press' }]);

    const alices = (await send(USER_ALICE, 'GET', '/lifts/aliases')).json() as LiftAliasResponse[];
    expect(alices.map((a) => [a.name, a.lift])).toEqual([['Incl. Bench', 'Incline Bench Press']]);
    expect((await send(USER_BOB, 'GET', '/lifts/aliases')).json()).toEqual([]);
    expect((await send(USER_BOB, 'DELETE', `/lifts/aliases/${alices[0]?.id}`)).statusCode).toBe(404);

    // Bob's import of the same spelling still needs mapping; Alice's resolves on its own.
    expect((await commit(USER_BOB, INCLINE)).statusCode).toBe(400);
    const again = await commit(USER_ALICE, INCLINE);
    expect(again.statusCode).toBe(200);
    expect(again.json()).toMatchObject({ created: 0, skipped: 1 });
    expect((await owner.liftRecord.findMany({ where: { userId: USER_ALICE }, select: { lift: true } })).map((r) => r.lift))
      .toEqual(['Incline Bench Press']);
  });

  it('removes an alias, leaving the rows imported through it', async () => {
    await commit(USER_ALICE, INCLINE, REMEMBER_INCLINE);
    const [alias] = (await send(USER_ALICE, 'GET', '/lifts/aliases')).json() as LiftAliasResponse[];
    expect((await send(USER_ALICE, 'DELETE', `/lifts/aliases/${alias?.id}`)).statusCode).toBe(204);
    expect(await owner.liftAlias.count({ where: { userId: USER_ALICE } })).toBe(0);
    expect((await owner.liftRecord.findMany({ where: { userId: USER_ALICE }, select: { lift: true } })).map((r) => r.lift))
      .toEqual(['Incline Bench Press']);
  });

  // The repository's batched save and its cleanup, under the restricted role (#1590 review).
  it('re-points a saved spelling, and drops aliases a custom lift ends', async () => {
    await commit(USER_ALICE, INCLINE, REMEMBER_INCLINE);
    await commit(USER_BOB, INCLINE, REMEMBER_INCLINE);
    await commit(USER_ALICE, INCLINE.replace('2026-01-05', '2026-01-12'), {
      liftOverrides: JSON.stringify({ '1': 'Incline Dumbbell Press' }),
      rememberLifts: JSON.stringify({ 'Incl. Bench': 'Incline Dumbbell Press' }),
    });
    expect(await owner.liftAlias.findMany({ where: { userId: USER_ALICE }, select: { name: true, liftId: true } }))
      .toEqual([{ name: 'Incl. Bench', liftId: 'incline-db-press' }]);

    // A custom lift taking the name ends Alice's alias, and leaves Bob's.
    const created = await send(USER_ALICE, 'POST', '/lifts/custom', { name: 'Incl. Bench', classification: 'accessory' });
    expect(created.statusCode).toBe(201);
    expect(await owner.liftAlias.count({ where: { userId: USER_ALICE } })).toBe(0);
    expect(await owner.liftAlias.count({ where: { userId: USER_BOB } })).toBe(1);

    // Deleting a custom lift ends the aliases meaning it.
    const belt = (await send(USER_ALICE, 'POST', '/lifts/custom', { name: 'Belt Squat', classification: 'accessory' })).json() as { id: string };
    const csv = INCLINE.replace('Incl. Bench', 'BSq');
    expect((await commit(USER_ALICE, csv, {
      liftOverrides: JSON.stringify({ '1': belt.id }),
      rememberLifts: JSON.stringify({ BSq: belt.id }),
    })).statusCode).toBe(200);
    expect(await owner.liftAlias.count({ where: { userId: USER_ALICE, liftId: belt.id } })).toBe(1);
    await owner.liftRecord.deleteMany({ where: { userId: USER_ALICE, lift: belt.id } });
    expect((await send(USER_ALICE, 'DELETE', `/lifts/custom/${belt.id}`)).statusCode).toBe(204);
    expect(await owner.liftAlias.count({ where: { userId: USER_ALICE } })).toBe(0);
  });

  it('saves an alias from a commit through the Assign step', async () => {
    process.env[FLAG] = 'true';
    const csv = ['Date,Lift,Set #,Weight,Reps,Notes', '2026-01-05,Incl. Bench,1,135,8,'].join('\n');
    const breakdown: ImportBreakdown = {
      stretches: [{ program: PROGRAM, dates: ['2026-01-05'], status: 'completed', statusChosen: false }],
      excludedDates: [],
      nonCycleDates: [],
    };
    const res = await commit(USER_ALICE, csv, { ...REMEMBER_INCLINE, breakdown: JSON.stringify(breakdown) });
    expect(res.statusCode).toBe(200);
    expect(await owner.liftAlias.findMany({ where: { userId: USER_ALICE }, select: { name: true, liftId: true } }))
      .toEqual([{ name: 'Incl. Bench', liftId: 'incline-bench-press' }]);
  });
});
