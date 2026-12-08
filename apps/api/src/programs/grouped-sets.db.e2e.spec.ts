// Real-Postgres E2E suite for a grouped and staged workout (#1825): a custom program day with a
// superset, a drop set and a rest-pause set, every planned set logged through the API, then read
// back with its group and stages, from the workout and from the stored rows.
//
// Postgres comes from jest.global-setup.js, which exposes LIFTING_TC_DATABASE_URL (the restricted
// lifting_app role) and LIFTING_TC_OWNER_DATABASE_URL (the owner). Every request runs as
// lifting_app, under row-level security; the owner only cleans up and reads the stored rows.
import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PrismaClient } from '@prisma/client';
import type { LastSetPlan } from '@lifting-logbook/types';
import { createTestApp } from '../testing/create-test-app';
import { logWorkout, programClient } from '../testing/program-completion';

const APP_ROLE_URL = process.env.LIFTING_TC_DATABASE_URL;
const OWNER_TC_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = APP_ROLE_URL && OWNER_TC_URL ? describe : describe.skip;
// Only read inside the guarded describe block, where both are set.
const OWNER_URL = OWNER_TC_URL ?? '';
const APP_DB_URL = APP_ROLE_URL ?? '';

// See #567: full-suite Windows runs can push a seeding hook past Jest's 5s default.
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;

/** This suite's users. Other db e2e specs use other `db-e2e-` prefixes. */
const PREFIX = 'db-e2e-grouped-sets-';
const USER = `${PREFIX}alice`;

/**
 * Deletes the rows of every user whose id starts with `prefix`, from each table with a `userId`
 * column, as programs.db.e2e.spec.ts does. Every relation cascades on delete.
 */
async function deleteUserRows(prisma: PrismaClient, prefix: string): Promise<void> {
  const tables = await prisma.$queryRaw<{ table_name: string }[]>`
    SELECT c.table_name FROM information_schema.columns c
    JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
    WHERE c.table_schema = current_schema() AND c.column_name = 'userId' AND t.table_type = 'BASE TABLE'`;
  for (const { table_name: table } of tables) {
    // The table name comes from the catalog, not from input.
    await prisma.$executeRawUnsafe(`DELETE FROM "${table}" WHERE starts_with("userId", $1)`, prefix);
  }
}

describeOrSkip('a grouped and staged workout (full app, lifting_app role, #1825)', () => {
  let app: NestFastifyApplication;
  let owner: PrismaClient;

  const DROP: LastSetPlan = { style: 'drop', stages: 2, reps: null, dropPct: 20, rule: 'all' };
  const REST_PAUSE: LastSetPlan = { style: 'rest_pause', stages: 2, reps: 3, restSeconds: 15, rule: 'all' };
  const ROW = {
    week: 1,
    offset: 0,
    increment: 5,
    sets: 3,
    reps: 5,
    amrap: false,
    warmUpPct: '',
    wtDecrementPct: 0,
    activation: 'compound',
    progression: 'linear',
  };
  // One day: Bench Press and Barbell Row as superset A, Squat ending in a drop set, Overhead
  // Press in a rest-pause set.
  const SPECS = [
    { ...ROW, lift: 'Bench Press', order: 1, group: 'A' },
    { ...ROW, lift: 'Barbell Row', order: 2, group: 'A' },
    { ...ROW, lift: 'Squat', order: 3, reps: 8, lastSet: DROP },
    { ...ROW, lift: 'Overhead Press', order: 4, reps: 8, lastSet: REST_PAUSE },
  ];
  const MAXES = { 'Bench Press': 200, 'Barbell Row': 150, Squat: 250, 'Overhead Press': 100 };

  beforeAll(async () => {
    owner = new PrismaClient({ datasources: { db: { url: OWNER_URL } } });
    await deleteUserRows(owner, PREFIX);
    process.env.DATABASE_URL = APP_DB_URL;
    app = await createTestApp();
  }, DB_E2E_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app?.close();
    await deleteUserRows(owner, PREFIX);
    await owner.$disconnect();
  }, DB_E2E_HOOK_TIMEOUT_MS);

  it('stores every set with its group and stages, and reads them back on the workout', async () => {
    const created = await programClient(app, USER, 'custom').inject('POST', '/programs/custom', {
      name: 'Grouped and staged',
      specs: SPECS,
    });
    expect(created.statusCode).toBe(201);
    const client = programClient(app, USER, (created.json() as { id: string }).id);
    expect((await client.inject('POST', `${client.base}/switch`)).statusCode).toBe(200);
    await client.holdMacrocycleId();
    await client.setMaxes(MAXES);
    const spec = await client.spec();

    const written = await logWorkout(client, spec, await client.workout(1), MAXES);
    expect(written).toHaveLength(12);

    // The stages each last set was logged with: a drop 20% lighter each time, rounded to 5 lb; a
    // rest-pause at the set's weight with its rest; the open drop reps logged at 6.
    const SQUAT_STAGES = [
      { weight: 200, reps: 6 },
      { weight: 160, reps: 6 },
    ];
    const PRESS_STAGES = [
      { weight: 100, reps: 3, restSeconds: 15 },
      { weight: 100, reps: 3, restSeconds: 15 },
    ];
    const read = await client.workout(1);
    expect(
      read.lifts.map((l) => [l.lift, l.planned, l.sets.map((s) => [s.setNum, s.weight, s.reps, s.setGroup, s.setStyle, s.stages])]),
    ).toEqual([
      ['Bench Press', false, [1, 2, 3].map((n) => [n, 200, 5, 'A', undefined, undefined])],
      ['Barbell Row', false, [1, 2, 3].map((n) => [n, 150, 5, 'A', undefined, undefined])],
      [
        'Squat',
        false,
        [
          [1, 250, 8, undefined, undefined, undefined],
          [2, 250, 8, undefined, undefined, undefined],
          [3, 250, 8, undefined, 'drop', SQUAT_STAGES],
        ],
      ],
      [
        'Overhead Press',
        false,
        [
          [1, 100, 8, undefined, undefined, undefined],
          [2, 100, 8, undefined, undefined, undefined],
          [3, 100, 8, undefined, 'rest_pause', PRESS_STAGES],
        ],
      ],
    ]);

    // The stored rows, as Postgres holds them.
    const rows = await owner.liftRecord.findMany({
      where: { userId: USER, setNum: 3 },
      orderBy: { lift: 'asc' },
      select: { lift: true, setGroup: true, setStyle: true, stages: true },
    });
    expect(rows).toEqual([
      { lift: 'Barbell Row', setGroup: 'A', setStyle: null, stages: null },
      { lift: 'Bench Press', setGroup: 'A', setStyle: null, stages: null },
      { lift: 'Overhead Press', setGroup: null, setStyle: 'rest_pause', stages: PRESS_STAGES },
      { lift: 'Squat', setGroup: null, setStyle: 'drop', stages: SQUAT_STAGES },
    ]);
  });
});
