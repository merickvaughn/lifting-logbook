// Real-Postgres E2E suite. Postgres is provisioned by jest.global-setup.js:
//   - Local: an ephemeral container via @testcontainers/postgresql (Docker required).
//   - CI:    passthrough of the DATABASE_URL already exported by the
//            db-integration job's postgres service container.
// globalSetup provisions the `lifting_app` role's login password and exposes two
// connection strings (issue #646): LIFTING_TC_DATABASE_URL (the restricted lifting_app
// role) and LIFTING_TC_OWNER_DATABASE_URL (the superuser/owner opt-in). This spec uses
// both, deliberately for different things:
//   - `app` (the NestJS instance under test) restores DATABASE_URL from
//     LIFTING_TC_DATABASE_URL before boot, so every one of this file's HTTP-driven
//     assertions genuinely exercises the restricted role end to end — real RLS
//     enforcement on the same path production traffic takes.
//   - `prisma` (this file's own seeding/cleanup/DB-assertion client) connects via
//     LIFTING_TC_OWNER_DATABASE_URL explicitly, because this suite acts as a harness
//     across many synthetic users rather than as one authenticated request — exactly
//     the legitimate owner-opt-in case.
// (jest.env.setup.js force-blanks DATABASE_URL in every worker so the in-memory e2e
// suite keeps wiring InMemoryRepositoryFactory; its Proxy allows restoring DATABASE_URL
// from either of the two sentinels above.)
//
// The file has two parts (#1668). The programs contract (src/testing/programs-contract.ts)
// runs first, the same cases programs.e2e.spec.ts runs against the in-memory repositories.
// "Postgres only" then holds the cases that apply to this backend alone; each block says why.
import 'reflect-metadata';
import { AsyncLocalStorage } from 'async_hooks';
import * as fs from 'fs';
import * as path from 'path';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PrismaClient } from '@prisma/client';
import { ClsService } from 'nestjs-cls';
import { Client } from 'pg';
import type { ImportLiftRecordsResponse } from '@lifting-logbook/types';
import { IMPORT_LIST_LIMIT } from '@lifting-logbook/types/values';
import {
  SEED_PROGRAM,
  seedMacrocycleDashboard,
  seedLiftRecords,
  seedTrainingMaxes,
} from '../adapters/in-memory/fixtures';
import { PrismaLiftRecordRepository, rowToLiftRecord } from '../adapters/prisma/lift-record.repository';
import { PrismaRepositoryFactory } from '../adapters/prisma/prisma-repository-factory';
import { PrismaService } from '../adapters/prisma/prisma.service';
import { injectPage } from '../testing/macrocycle-id';
import { createTestApp } from '../testing/create-test-app';
import { deleteUserRows } from '../testing/db-cleanup';
import { describeProgramsContract } from '../testing/programs-contract';
import {
  addDaysUTC,
  findWeighInsInNotes,
  getBodyweightComponentLifts,
  LIFT_CATALOG,
  setStructureProblem,
  toIsoDate,
} from '@lifting-logbook/core';
import { MAX_BODY_WEIGHTS_PER_BATCH } from '../body-weight/record-body-weights.dto';

// Each part's beforeAll connects Prisma, seeds tables, AND bootstraps a full Nest app.
// In isolation that finishes well under Jest's 5s default hook timeout, but under a
// full-suite Windows `turbo run test` it contends with the CSV-fixture-heavy web/core
// suites and intermittently trips the deadline (an isolation-only flake —
// apps/api/jest.config.js does not extend the win32-capped base config). 30s gives ample
// headroom while still failing fast on a genuine hang (Testcontainers readiness is
// already bounded in jest.global-setup.js). See #567.
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;

const APP_ROLE_URL = process.env.LIFTING_TC_DATABASE_URL;
const OWNER_DATABASE_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
// Skip only when globalSetup did not provision a DB (e.g. Docker unavailable
// and not running in CI). Normal local / CI runs always have both sentinels set.
const describeOrSkip = APP_ROLE_URL && OWNER_DATABASE_URL ? describe : describe.skip;

/** The contract's users. Other db e2e specs use other `db-e2e-` prefixes. */
const CONTRACT_PREFIX = 'db-e2e-programs-contract-';
/** The Postgres-only part's users. */
const ONLY_PREFIX = 'db-e2e-programs-only-';

/** The fixtures InMemoryRepositoryFactory seeds for its dev user, stored for `userId`. */
async function seedFixtures(prisma: PrismaClient, userId: string): Promise<void> {
  const dashboard = seedMacrocycleDashboard();
  await prisma.macrocycleDashboard.create({
    data: {
      userId,
      program: SEED_PROGRAM,
      macrocycleUnit: dashboard.macrocycleUnit,
      macrocycleNum: dashboard.macrocycleNum,
      macrocycleDate: dashboard.macrocycleDate,
      sheetName: dashboard.sheetName,
      macrocycleStartWeekday: dashboard.macrocycleStartWeekday,
      programType: dashboard.programType ?? null,
    },
  });
  await prisma.trainingMax.createMany({
    data: seedTrainingMaxes().map((m) => ({
      userId,
      program: SEED_PROGRAM,
      lift: m.lift,
      weight: m.weight,
      dateUpdated: m.dateUpdated,
    })),
  });
  await prisma.liftRecord.createMany({
    data: seedLiftRecords().map((r) => ({
      userId,
      program: r.program,
      macrocycleNum: r.macrocycleNum,
      workoutNum: r.workoutNum,
      date: r.date,
      lift: r.lift,
      setNum: r.setNum,
      weight: r.weight,
      reps: r.reps,
      notes: r.notes,
    })),
  });
}

describeOrSkip('Postgres backend', () => {
  let owner: PrismaClient | undefined;

  describeProgramsContract({
    name: 'PrismaRepositoryFactory',
    seededUser: `${CONTRACT_PREFIX}seeded`,
    user: (name) => `${CONTRACT_PREFIX}${name}`,
    hookTimeoutMs: DB_E2E_HOOK_TIMEOUT_MS,
    createApp: async () => {
      // Allowed by jest.env.setup.js Proxy because value === LIFTING_TC_DATABASE_URL.
      process.env.DATABASE_URL = APP_ROLE_URL;
      owner = new PrismaClient({ datasources: { db: { url: OWNER_DATABASE_URL } } });
      await deleteUserRows(owner, CONTRACT_PREFIX);
      await seedFixtures(owner, `${CONTRACT_PREFIX}seeded`);
      // DATABASE_URL is set, so RepositoryFactoryModule selects PrismaRepositoryFactory.
      return createTestApp();
    },
    close: async (app) => {
      await app?.close();
      if (owner) {
        try {
          await deleteUserRows(owner, CONTRACT_PREFIX);
        } finally {
          await owner.$disconnect();
        }
      }
    },
    // The repositories the app builds, on the owner connection. Outside a request the
    // factory uses the client it was given, so these read and write without RLS; each
    // repository still scopes its queries to `userId` itself.
    repositories: async (_app, userId) => {
      if (!owner) throw new Error('repositories: the app has not been created');
      // The factory only calls PrismaClient methods on its PrismaService.
      const factory = new PrismaRepositoryFactory(owner as PrismaService, new ClsService(new AsyncLocalStorage()));
      return factory.forUser({ id: userId, email: '', provider: 'dev' });
    },
  });

  // ---------------------------------------------------------------------------
  // Postgres only. Each block below says why it doesn't run against the in-memory
  // repositories. They use users of their own, outside the contract's prefix.
  // ---------------------------------------------------------------------------

  describe('Programs HTTP (e2e, Postgres only)', () => {
    const TEST_USER = `${ONLY_PREFIX}primary`;
    const USER_CUST = `${ONLY_PREFIX}custom`;
    const USER_CUST_OTHER = `${ONLY_PREFIX}custom-other`;
    const USER_CLIFT = `${ONLY_PREFIX}custom-lift`;
    const USER_CLIFT_OTHER = `${ONLY_PREFIX}custom-lift-other`;
    const USER_BW = `${ONLY_PREFIX}body-weight`;
    const USER_SW = `${ONLY_PREFIX}switch`;

    let app: NestFastifyApplication;
    let prisma: PrismaClient;

    const AUTH = { authorization: `Bearer ${TEST_USER}` };

    const get = (url: string) =>
      injectPage(app, { method: 'GET', url, headers: AUTH });

    const postJson = (url: string, body: unknown) =>
      injectPage(app, {
        method: 'POST',
        url,
        headers: { 'content-type': 'application/json', ...AUTH },
        payload: JSON.stringify(body),
      });

    const patchJson = (url: string, body: unknown) =>
      injectPage(app, {
        method: 'PATCH',
        url,
        headers: { 'content-type': 'application/json', ...AUTH },
        payload: JSON.stringify(body),
      });

    const postCsv = (url: string, csvContent: string) => {
      const boundary = '----LiftRecordImportBoundary';
      const body = [
        `--${boundary}`,
        'Content-Disposition: form-data; name="file"; filename="records.csv"',
        'Content-Type: text/csv',
        '',
        csvContent,
        `--${boundary}--`,
      ].join('\r\n');
      return injectPage(app, {
        method: 'POST',
        url,
        headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, ...AUTH },
        payload: body,
      });
    };

    beforeAll(async () => {
      process.env.DATABASE_URL = APP_ROLE_URL;
      // Owner/superuser connection, explicit and deliberate (issue #646): seeding and
      // asserting across synthetic users bypasses RLS on purpose. `app` boots against the
      // restricted lifting_app role.
      prisma = new PrismaClient({ datasources: { db: { url: OWNER_DATABASE_URL } } });
      await deleteUserRows(prisma, ONLY_PREFIX);
      await seedFixtures(prisma, TEST_USER);
      app = await createTestApp();
    }, DB_E2E_HOOK_TIMEOUT_MS);

    afterAll(async () => {
      await app?.close();
      if (prisma) {
        try {
          await deleteUserRows(prisma, ONLY_PREFIX);
        } finally {
          await prisma.$disconnect();
        }
      }
    }, DB_E2E_HOOK_TIMEOUT_MS);

    // Inserts its override rows straight into the table, with createdAt opposite to insertion
    // order, so only Postgres's ORDER BY "createdAt" resolves the chain. The in-memory
    // repository keeps one list in write order and has no rows to misorder.
    describe('workout lift overrides: stored order', () => {
      it('applies a chain of swaps in the order each was written, not the order rows sit in (issue #1014)', async () => {
        const dashRes = await get(`/programs/${SEED_PROGRAM}/macrocycles/current`);
        const { macrocycleNum } = dashRes.json() as { macrocycleNum: number };
        const base = { userId: TEST_USER, program: SEED_PROGRAM, macrocycleNum, workoutNum: 1 };
        try {
          // Inserted second swap first, with createdAt saying the opposite. A read in
          // insertion order (a sequential scan) or lift-name order (the unique index)
          // would both apply Front Squat → Box Squat before Front Squat exists; only
          // the ORDER BY on createdAt resolves the chain.
          await prisma.workoutLiftOverride.create({
            data: { ...base, lift: 'Front Squat', action: 'replace', replacedBy: 'Box Squat', createdAt: new Date('2026-01-02T00:00:00Z') },
          });
          await prisma.workoutLiftOverride.create({
            data: { ...base, lift: 'Squat', action: 'replace', replacedBy: 'Front Squat', createdAt: new Date('2026-01-01T00:00:00Z') },
          });

          const res = await get(`/programs/${SEED_PROGRAM}/workouts/1`);
          expect(res.statusCode).toBe(200);
          const lifts = (res.json() as { lifts: { lift: string; replaces?: string }[] }).lifts;
          expect(lifts.find((l) => l.lift === 'Box Squat')?.replaces).toBe('Squat');
          expect(lifts.some((l) => l.lift === 'Squat' || l.lift === 'Front Squat')).toBe(false);
        } finally {
          await prisma.workoutLiftOverride.deleteMany({ where: base });
        }
      });
    });

    // A null array column is a Postgres state no route can write; the in-memory repository
    // stores arrays only.
    describe('lift metadata: a null column', () => {
      // The column is nullable, as Prisma generates scalar lists; the repository reads null as [].
      it('a null secondaryMuscleGroups reads as empty', async () => {
        await prisma.$executeRaw`INSERT INTO "lift_metadata" ("id", "userId", "lift", "muscleGroups", "secondaryMuscleGroups", "substitutions") VALUES (gen_random_uuid()::text, ${TEST_USER}, 'Calf Raise', ARRAY['Calves'], NULL, ARRAY[]::text[])`;
        const res = await get('/lifts/Calf%20Raise/metadata');
        expect(res.json()).toMatchObject({ muscleGroups: ['Calves'], secondaryMuscleGroups: [] });
      });
    });

    // #1779: two PATCHes to one set, each valid alone, that together store a set the API refuses.
    // Only Postgres runs two requests on two connections that can interleave. A row lock held
    // from outside the app makes both requests reach their write before either finishes, so the
    // outcome doesn't depend on timing: without the atomic check, both pass against the old set.
    describe('PATCH lift-records: overlapping updates', () => {
      /**
       * Waits until `count` sessions in this database are blocked by another. Asked on the owner
       * client, a statement at a time: inside a transaction, such as the lock holder's,
       * `pg_stat_activity` keeps the snapshot it took first and never sees the waiters arrive.
       */
      async function waitForLockWaiters(count: number): Promise<void> {
        const deadline = Date.now() + 10_000;
        for (;;) {
          const [row] = await prisma.$queryRaw<{ n: number }[]>`
            SELECT count(*)::int AS n FROM pg_stat_activity
            WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0`;
          if ((row?.n ?? 0) >= count) return;
          if (Date.now() > deadline) throw new Error(`fewer than ${count} sessions waited on the lock`);
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
      }

      it('two overlapping PATCHes that together would break a drop set leave it valid', async () => {
        const { macrocycleNum } = (await get(`/programs/${SEED_PROGRAM}/macrocycles/current`)).json() as {
          macrocycleNum: number;
        };
        const logged = await postJson(`/programs/${SEED_PROGRAM}/lift-records`, {
          macrocycleNum,
          workoutNum: 1,
          date: '2026-05-09',
          lift: 'Bench Press',
          setNum: 1,
          weight: 200,
          reps: 5,
          setStyle: 'drop',
          stages: [{ weight: 150, reps: 5 }],
        });
        expect(logged.statusCode).toBe(201);
        const url = `/programs/${SEED_PROGRAM}/lift-records/${logged.json().id}`;
        const { id } = await prisma.liftRecord.findFirstOrThrow({
          where: { userId: TEST_USER, program: SEED_PROGRAM, date: new Date('2026-05-09'), setStyle: 'drop' },
        });

        const holder = new Client({ connectionString: OWNER_DATABASE_URL });
        await holder.connect();
        let responses: Array<{ statusCode: number; body: string }>;
        try {
          await holder.query('BEGIN');
          await holder.query('SELECT 1 FROM "lift_record" WHERE "id" = $1 FOR UPDATE', [id]);
          // Each alone keeps the drop set valid: 150 < 160, and 170 < 200. Together, 170 < 160 fails.
          const pending = Promise.all([
            patchJson(url, { weight: 160 }),
            patchJson(url, { stages: [{ weight: 170, reps: 5 }] }),
          ]);
          await waitForLockWaiters(2);
          await holder.query('COMMIT');
          responses = await pending;
        } finally {
          // Ending the connection rolls back a transaction a failure left open.
          await holder.end();
        }

        expect(responses.map((res) => res.statusCode).sort()).toEqual([200, 400]);
        // Refused by the drop-set rule against what the other PATCH stored, not for another reason.
        const refused = responses.find((res) => res.statusCode === 400);
        expect(refused?.body).toContain('must be lighter than the weight before it');
        const stored = rowToLiftRecord(await prisma.liftRecord.findUniqueOrThrow({ where: { id } }));
        expect(setStructureProblem(stored)).toBeUndefined();
      }, DB_E2E_HOOK_TIMEOUT_MS);
    });

    // CSV import, asserting the columns Postgres stores: canonical lift ids, the complex and
    // holdsMax columns, and the date in the lift-record unique key (#884). The in-memory
    // import's HTTP behaviour is covered by import.e2e.spec.ts.
    describe('POST /programs/:program/lift-records/import', () => {
      const IMPORT_URL = `/programs/${SEED_PROGRAM}/lift-records/import`;

      // Resolve fixture path relative to the monorepo root (packages/core/tests/fixtures)
      const FIXTURE_PATH = path.resolve(
        __dirname,
        '../../../../packages/core/tests/fixtures/lift_records.csv',
      );
      // The fixture is real Sheet data, and 7 of its rows carry the `12/31/1969 19:00:00`
      // blank-date artefact. Import rejects those as row errors (#1316), so these whole-file
      // tests read the fixture without them.
      const readFixture = (): string =>
        fs
          .readFileSync(FIXTURE_PATH, 'utf8')
          .split('\n')
          .filter((line) => !line.includes(',12/31/1969 '))
          .join('\n');

      beforeEach(async () => {
        // Start each import test with a clean slate for this user's lift records
        await prisma.liftRecord.deleteMany({ where: { userId: TEST_USER, program: SEED_PROGRAM } });
      });

      it('happy path — imports the full fixture CSV and returns a written count', async () => {
        const csvContent = readFixture();

        const res = await postCsv(IMPORT_URL, csvContent);
        expect(res.statusCode).toBe(201);

        const body = res.json() as { written: number; skipped: { row: number; naturalKey: string }[] };
        expect(body.written).toBeGreaterThan(0);
        expect(Array.isArray(body.skipped)).toBe(true);

        // Verify rows actually landed in the DB
        const dbCount = await prisma.liftRecord.count({ where: { userId: TEST_USER, program: SEED_PROGRAM } });
        expect(dbCount).toBe(body.written);
      });

      // Regression for issue #884, against real fixture data rather than a synthetic
      // case: this CSV contains a genuine same-key-different-date collision — macrocycle
      // 37 / workout 2 / "BB Row" (canonical: "barbell-row") / set 1 exists on both
      // 12/16/2025 (175x7) and 1/12/2024 (202.5x8), the exact numbers cited in the
      // issue. Before the fix, the database's own unique constraint made it
      // physically impossible to store both; this test fails on the pre-fix schema
      // and passes once `date` joins the constraint.
      it('imports both sides of a real same-key-different-date collision', async () => {
        const csvContent = readFixture();

        const res = await postCsv(IMPORT_URL, csvContent);
        expect(res.statusCode).toBe(201);

        // The file's 37 only groups its rows (#1199), so they're found by date, not by that number.
        const rows = await prisma.liftRecord.findMany({
          where: {
            userId: TEST_USER,
            program: SEED_PROGRAM,
            workoutNum: 2,
            lift: 'barbell-row',
            setNum: 1,
            date: { in: [new Date('2024-01-12T00:00:00.000Z'), new Date('2025-12-16T00:00:00.000Z')] },
          },
          orderBy: { date: 'asc' },
        });

        expect(rows).toHaveLength(2);
        expect(rows.map((r) => [r.date.toISOString().slice(0, 10), r.weight, r.reps])).toEqual([
          ['2024-01-12', 202.5, 8],
          ['2025-12-16', 175, 7],
        ]);
        // One file group, so one macrocycle.
        expect(rows[0]?.macrocycleNum).toBe(rows[1]?.macrocycleNum);
      });

      // #1494: a file's Complex and Round columns are stored on each set; a set without them stays plain.
      it('stores the complex and round a file names, and leaves an ordinary set without them', async () => {
        const csvContent = [
          'Program,Macrocycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes,Complex,Round',
          `${SEED_PROGRAM},1,1,10/7/2020,Squat,1,185,5,,,`,
          `${SEED_PROGRAM},1,1,10/7/2020,Deadlift,1,95,5,,Complex 1A,1`,
          `${SEED_PROGRAM},1,1,10/7/2020,Deadlift,2,95,5,,Complex 1A,2`,
        ].join('\n');

        const res = await postCsv(IMPORT_URL, csvContent);
        expect(res.statusCode).toBe(201);

        const rows = await prisma.liftRecord.findMany({
          where: { userId: TEST_USER, program: SEED_PROGRAM },
          orderBy: [{ lift: 'asc' }, { setNum: 'asc' }],
        });
        expect(rows.map((r) => [r.lift, r.setNum, r.complex, r.complexRound])).toEqual([
          ['back-squat', 1, null, null],
          ['deadlift', 1, 'Complex 1A', 1],
          ['deadlift', 2, 'Complex 1A', 2],
        ]);
      });

      // #1578: a held set never moves a training max. A file's Holds Max? column stores it, and a
      // logged set's flag can be changed later, as Finish workout does.
      it('stores holdsMax from a file and from a logged set, and changes it on PATCH', async () => {
        const csvContent = [
          'Program,Macrocycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes,Holds Max?',
          `${SEED_PROGRAM},1,1,10/7/2020,Squat,1,185,5,,`,
          `${SEED_PROGRAM},1,1,10/7/2020,Squat,2,185,5,,TRUE`,
        ].join('\n');
        expect((await postCsv(IMPORT_URL, csvContent)).statusCode).toBe(201);
        const imported = await prisma.liftRecord.findMany({
          where: { userId: TEST_USER, program: SEED_PROGRAM },
          orderBy: { setNum: 'asc' },
        });
        expect(imported.map((r) => [r.setNum, r.holdsMax])).toEqual([
          [1, false],
          [2, true],
        ]);

        const { macrocycleNum } = (await get(`/programs/${SEED_PROGRAM}/macrocycles/current`)).json() as {
          macrocycleNum: number;
        };
        const logged = await postJson(`/programs/${SEED_PROGRAM}/lift-records`, {
          macrocycleNum,
          workoutNum: 1,
          date: '2026-05-01',
          lift: 'Bench Press',
          setNum: 4,
          weight: 180,
          reps: 5,
          holdsMax: true,
        });
        expect(logged.statusCode).toBe(201);
        expect(logged.json().holdsMax).toBe(true);
        const cleared = await patchJson(`/programs/${SEED_PROGRAM}/lift-records/${logged.json().id}`, { holdsMax: false });
        expect(cleared.statusCode).toBe(200);
        const rows = await prisma.liftRecord.findMany({
          where: { userId: TEST_USER, program: SEED_PROGRAM, setNum: 4, weight: 180 },
        });
        expect(rows.map((r) => r.holdsMax)).toEqual([false]);
      });

      // #2066: a set logged after its group's time cap ran out is stored as over time, and the
      // workout returns the flag; a set inside the zone carries none.
      it('stores overTime from a logged set and returns it on the workout', async () => {
        const { macrocycleNum } = (await get(`/programs/${SEED_PROGRAM}/macrocycles/current`)).json() as {
          macrocycleNum: number;
        };
        const set = (setNum: number, extra: Record<string, unknown> = {}) =>
          postJson(`/programs/${SEED_PROGRAM}/lift-records`, {
            macrocycleNum,
            workoutNum: 1,
            date: '2026-05-01',
            lift: 'Bench Press',
            setNum,
            weight: 175,
            reps: 5,
            ...extra,
          });
        const late = await set(6, { overTime: true });
        expect(late.statusCode).toBe(201);
        expect(late.json().overTime).toBe(true);
        const inZone = await set(5);
        expect(inZone.json()).not.toHaveProperty('overTime');
        const rows = await prisma.liftRecord.findMany({
          where: { userId: TEST_USER, program: SEED_PROGRAM, weight: 175 },
          orderBy: { setNum: 'asc' },
        });
        expect(rows.map((r) => [r.setNum, r.overTime])).toEqual([
          [5, false],
          [6, true],
        ]);
        const workout = (await get(`/programs/${SEED_PROGRAM}/workouts/1`)).json() as {
          lifts: { sets: { id: string; overTime?: true }[] }[];
        };
        const sets = workout.lifts.flatMap((l) => l.sets);
        expect(sets.find((s) => s.id === late.json().id)?.overTime).toBe(true);
        expect(sets.find((s) => s.id === inZone.json().id)).not.toHaveProperty('overTime');
      });

      // #1609: a planned set stores the weight it was offered at; the workout returns it.
      it('stores plannedWeight from a logged set and returns it on the workout', async () => {
        const { macrocycleNum } = (await get(`/programs/${SEED_PROGRAM}/macrocycles/current`)).json() as {
          macrocycleNum: number;
        };
        const logged = await postJson(`/programs/${SEED_PROGRAM}/lift-records`, {
          macrocycleNum,
          workoutNum: 1,
          date: '2026-05-01',
          lift: 'Bench Press',
          setNum: 4,
          weight: 185,
          reps: 5,
          plannedWeight: 182.5,
        });
        expect(logged.statusCode).toBe(201);
        const rows = await prisma.liftRecord.findMany({
          where: { userId: TEST_USER, program: SEED_PROGRAM, setNum: 4, weight: 185 },
        });
        expect(rows.map((r) => r.plannedWeight)).toEqual([182.5]);

        const workout = (await get(`/programs/${SEED_PROGRAM}/workouts/1`)).json() as {
          lifts: { sets: { id: string; plannedWeight?: number }[] }[];
        };
        const set = workout.lifts.flatMap((l) => l.sets).find((s) => s.id === logged.json().id);
        expect(set?.plannedWeight).toBe(182.5);
      });

      // #1613: a set logged as added load stores the body weight subtracted; one without stores none.
      it('stores loggedBodyWeight from a logged set, and null on one that leaves it out', async () => {
        const { macrocycleNum } = (await get(`/programs/${SEED_PROGRAM}/macrocycles/current`)).json() as {
          macrocycleNum: number;
        };
        const log = (setNum: number, loggedBodyWeight?: number) =>
          postJson(`/programs/${SEED_PROGRAM}/lift-records`, {
            macrocycleNum,
            workoutNum: 1,
            date: '2026-05-02',
            lift: 'Dips',
            setNum,
            weight: 30,
            reps: 8,
            ...(loggedBodyWeight !== undefined && { loggedBodyWeight }),
          });
        expect((await log(1, 180)).statusCode).toBe(201);
        expect((await log(2)).statusCode).toBe(201);
        const rows = await prisma.liftRecord.findMany({
          where: { userId: TEST_USER, program: SEED_PROGRAM, lift: 'Dips', date: new Date('2026-05-02') },
          orderBy: { setNum: 'asc' },
        });
        expect(rows.map((r) => r.loggedBodyWeight)).toEqual([180, null]);
      });

      it('re-import returns written=0 and skipped=all rows from first import', async () => {
        const csvContent = readFixture();

        // First import
        const first = await postCsv(IMPORT_URL, csvContent);
        expect(first.statusCode).toBe(201);
        const firstBody = first.json() as { written: number; skipped: { row: number; naturalKey: string }[] };

        // Second import of the same file
        const second = await postCsv(IMPORT_URL, csvContent);
        expect(second.statusCode).toBe(201);
        const secondBody = second.json() as ImportLiftRecordsResponse;

        expect(secondBody.written).toBe(0);
        // Core invariant: nothing new is written. The exact skipped count
        // includes seed-record collisions and is implementation-dependent;
        // assert only that every row that succeeded on first pass is now
        // accounted for as a skip on second pass.
        expect(secondBody.skippedTotal).toBeGreaterThanOrEqual(firstBody.written);
        // The server sends the first skipped rows with their total (#928).
        expect(secondBody.skipped).toHaveLength(Math.min(secondBody.skippedTotal, IMPORT_LIST_LIMIT));
      });

      it('rejects a file with validation errors and writes nothing', async () => {
        // Build a minimal CSV with two bad rows:
        //   row 1: weight is not a number
        //   row 2: unknown lift abbreviation
        const badCsv = [
          'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes',
          'RPT,38,1,12/29/2025,Squat,1,not-a-number,8,',
          'RPT,38,1,12/29/2025,UnknownLift,2,180,8,',
        ].join('\n');

        const before = await prisma.liftRecord.count({
          where: { userId: TEST_USER, program: SEED_PROGRAM },
        });

        const res = await postCsv(IMPORT_URL, badCsv);
        expect(res.statusCode).toBe(400);

        const body = res.json() as { message: string; errors: { row: number; field?: string; message: string }[] };
        expect(body.errors.length).toBeGreaterThanOrEqual(2);
        // Errors should cover distinct field types
        const fields = body.errors.map((e) => e.field).filter(Boolean);
        expect(fields).toContain('weight');
        expect(fields).toContain('lift');

        // Nothing written
        const after = await prisma.liftRecord.count({
          where: { userId: TEST_USER, program: SEED_PROGRAM },
        });
        expect(after).toBe(before);
      });

      // Regression for issue #884's in-batch-duplicate fix: a second row within the
      // SAME file repeating an earlier row exactly must be reported as skipped rather
      // than vanishing with no trace and no count anywhere. (Since #1199 a row with a
      // different weight or reps on the same slot is a second set and is kept.)
      it('reports an in-batch duplicate row as skipped rather than silently dropping it', async () => {
        const csv = [
          'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes',
          'RPT,90,1,6/1/2026,Squat,1,225,5,',
          'RPT,90,1,6/1/2026,Squat,1,225,5,', // exact repeat of the row above
        ].join('\n');

        const res = await postCsv(IMPORT_URL, csv);
        expect(res.statusCode).toBe(201);

        const body = res.json() as { written: number; skipped: { row: number; naturalKey: string }[] };
        expect(body.written).toBe(1);
        expect(body.skipped).toHaveLength(1);
        expect(body.skipped[0]?.row).toBe(2);

        const rows = await prisma.liftRecord.findMany({
          where: { userId: TEST_USER, program: SEED_PROGRAM, date: new Date('2026-06-01T00:00:00.000Z'), workoutNum: 1, lift: 'back-squat', setNum: 1 },
        });
        expect(rows).toHaveLength(1);
        expect(rows[0]?.weight).toBe(225);
      });
    });

    // Body weight: PrismaBodyWeightRepository's stored rows and isolation under RLS, and the
    // #1627 migration run against a scratch table. body-weight/body-weight.e2e.spec.ts covers
    // the routes against the in-memory repository.
    describe('body-weight endpoints', () => {
      const as = (user: string) => (method: 'GET' | 'PUT' | 'POST' | 'DELETE', url: string, body?: unknown) =>
        app.getHttpAdapter().getInstance().inject({
          method,
          url,
          headers: { authorization: `Bearer ${user}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
          ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
        });
      // A new lifter per test, so each test starts with no weigh-ins and passes on its own.
      const BW_PREFIX = `${USER_BW}-`;
      let lifters = 0;
      const newLifter = () => {
        const id = `${BW_PREFIX}${++lifters}`;
        return { id, call: as(id) };
      };
      const dates = (res: { json: () => unknown }) => (res.json() as { date: string }[]).map((e) => e.date);
      const cleanLifters = () =>
        Promise.all([
          prisma.bodyMeasurement.deleteMany({ where: { userId: { startsWith: BW_PREFIX } } }),
          prisma.liftRecord.deleteMany({ where: { userId: { startsWith: BW_PREFIX } } }),
        ]);
      beforeAll(cleanLifters);
      afterAll(cleanLifters);

      it('GET /body-weight/latest returns 404 when nothing has been recorded', async () => {
        expect((await newLifter().call('GET', '/body-weight/latest')).statusCode).toBe(404);
      });

      it('records a weigh-in per lifter: read back with no program in the route, persisted without one', async () => {
        const { id, call: bw } = newLifter();
        expect((await bw('PUT', '/body-weight/2026-03-02', { weight: 180, unit: 'lbs' })).statusCode).toBe(204);
        expect((await bw('GET', '/body-weight')).json()).toEqual([{ date: '2026-03-02', weight: 180, unit: 'lbs' }]);
        const row = await prisma.bodyMeasurement.findFirst({ where: { userId: id } });
        expect(row).toMatchObject({ kind: 'weight', side: 'none', value: 180, unit: 'lbs' });
        expect(row).not.toHaveProperty('program');
      });

      it('a second user gets nothing back', async () => {
        await newLifter().call('PUT', '/body-weight/2026-03-02', { weight: 180, unit: 'lbs' });
        const bob = newLifter().call;
        expect((await bob('GET', '/body-weight')).json()).toEqual([]);
        expect((await bob('GET', '/body-weight/latest')).statusCode).toBe(404);
      });

      it('recording a date that has a weigh-in replaces it: 180 then 181.2 lists one weigh-in, 181.2', async () => {
        const { id, call: bw } = newLifter();
        expect((await bw('PUT', '/body-weight/2026-03-02', { weight: 180, unit: 'lbs' })).statusCode).toBe(204);
        expect((await bw('PUT', '/body-weight/2026-03-02', { weight: 181.2, unit: 'lbs' })).statusCode).toBe(204);
        expect((await bw('GET', '/body-weight')).json()).toEqual([{ date: '2026-03-02', weight: 181.2, unit: 'lbs' }]);
        expect(await prisma.bodyMeasurement.count({ where: { userId: id } })).toBe(1);
      });

      it('latest means latest date: 2026-03-01 recorded after 2026-03-02 leaves 2026-03-02 latest', async () => {
        const bw = newLifter().call;
        await bw('PUT', '/body-weight/2026-03-02', { weight: 181.2, unit: 'lbs' });
        await bw('PUT', '/body-weight/2026-03-01', { weight: 179, unit: 'lbs' });
        expect((await bw('GET', '/body-weight/latest')).json()).toEqual({ date: '2026-03-02', weight: 181.2, unit: 'lbs' });
      });

      it('lists in date order and honours from/to', async () => {
        const bw = newLifter().call;
        await bw('PUT', '/body-weight/2026-03-02', { weight: 181.2, unit: 'lbs' });
        await bw('PUT', '/body-weight/2026-03-01', { weight: 179, unit: 'lbs' });
        expect(dates(await bw('GET', '/body-weight'))).toEqual(['2026-03-01', '2026-03-02']);
        expect(dates(await bw('GET', '/body-weight?from=2026-03-02'))).toEqual(['2026-03-02']);
        expect(dates(await bw('GET', '/body-weight?to=2026-03-01'))).toEqual(['2026-03-01']);
      });

      it('DELETE /body-weight/:date removes it from GET /body-weight', async () => {
        const bw = newLifter().call;
        await bw('PUT', '/body-weight/2026-03-01', { weight: 179, unit: 'lbs' });
        await bw('PUT', '/body-weight/2026-03-02', { weight: 181.2, unit: 'lbs' });
        expect((await bw('DELETE', '/body-weight/2026-03-01')).statusCode).toBe(204);
        expect(dates(await bw('GET', '/body-weight'))).toEqual(['2026-03-02']);
      });

      it('finds weigh-ins in the lifter’s own notes, then saves them in one batch (#1630)', async () => {
        const alice = newLifter();
        const bob = newLifter();
        const set = (userId: string, date: string, lift: string, notes: string) => ({
          userId,
          program: 'Imported',
          macrocycleNum: 1,
          workoutNum: 1,
          date: new Date(`${date}T00:00:00Z`),
          lift,
          setNum: 1,
          weight: 200,
          reps: 8,
          notes,
        });
        await prisma.liftRecord.createMany({
          data: [
            set(alice.id, '2025-12-18', 'Chin-up', '178.6'),
            set(alice.id, '2025-12-18', 'Dip', '178.6'),
            set(alice.id, '2025-12-19', 'Squat', '180'),
            set(bob.id, '2025-12-20', 'Chin-up', '200'),
          ],
        });
        await alice.call('PUT', '/body-weight/2025-12-01', { weight: 176, unit: 'lbs' });
        // Another measurement on a date the batch replaces, which the batch's delete must leave (#2365).
        await prisma.bodyMeasurement.create({
          data: { userId: alice.id, date: new Date('2025-12-01T00:00:00Z'), kind: 'waist', side: 'none', value: 32, unit: 'in' },
        });

        const candidates = (await alice.call('GET', '/body-weight/note-candidates')).json() as { date: string; weight: number }[];
        expect(candidates.map(({ date, weight }) => [date, weight])).toEqual([['2025-12-18', 178.6]]);

        const entries = [
          { date: '2025-12-18', weight: 178.6, unit: 'lbs' },
          { date: '2025-12-01', weight: 175.5, unit: 'lbs' },
        ];
        expect((await alice.call('POST', '/body-weight/batch', { entries })).statusCode).toBe(204);
        expect((await alice.call('GET', '/body-weight')).json()).toEqual([
          { date: '2025-12-01', weight: 175.5, unit: 'lbs' },
          { date: '2025-12-18', weight: 178.6, unit: 'lbs' },
        ]);
        expect(await prisma.bodyMeasurement.count({ where: { userId: alice.id, kind: 'weight' } })).toBe(2);
        expect(await prisma.bodyMeasurement.count({ where: { userId: alice.id, kind: 'waist' } })).toBe(1);
        expect(await prisma.bodyMeasurement.count({ where: { userId: bob.id } })).toBe(0);
      });

      it('getNotedSets reads only the date, lift and note of the lifter’s noted sets of the lifts asked for (#1722)', async () => {
        const alice = newLifter();
        const bob = newLifter();
        const set = (userId: string, date: string, lift: string, notes: string, setNum = 1) => ({
          userId,
          program: 'Imported',
          macrocycleNum: 1,
          workoutNum: 1,
          date: new Date(`${date}T00:00:00Z`),
          lift,
          setNum,
          weight: 200,
          reps: 8,
          notes,
        });
        await prisma.liftRecord.createMany({
          data: [
            set(alice.id, '2025-12-18', 'Chin-up', '178.6'),
            set(alice.id, '2025-12-18', 'Chin-up', '', 2),
            set(alice.id, '2025-12-19', 'chin-up', '179, felt strong'),
            set(alice.id, '2025-12-19', 'Dip', '  ', 1),
            set(alice.id, '2025-12-20', 'Squat', '180'),
            set(bob.id, '2025-12-20', 'Chin-up', '200'),
          ],
        });
        const repository = new PrismaLiftRecordRepository(prisma, alice.id);
        const lifts = getBodyweightComponentLifts(LIFT_CATALOG).map((lift) => lift.id);

        const noted = await repository.getNotedSets(lifts);
        // Exactly these three keys: no other column is read.
        expect(noted.map((s) => Object.keys(s).sort())).toEqual(noted.map(() => ['date', 'lift', 'notes']));
        expect(noted.map((s) => [toIsoDate(s.date), s.lift, s.notes]).sort()).toEqual([
          ['2025-12-18', 'Chin-up', '178.6'],
          ['2025-12-19', 'Dip', '  '],
          ['2025-12-19', 'chin-up', '179, felt strong'],
        ]);

        // The scan finds the same weigh-ins as it did over every set (getRecordsForLifts, #1717).
        const options = { unit: 'lbs' as const, customLifts: [], recorded: [] };
        const everySet = await repository.getRecordsForLifts(lifts, new Date(Date.UTC(9999, 11, 31)));
        expect(everySet).toHaveLength(4);
        expect(findWeighInsInNotes(noted, options)).toEqual(findWeighInsInNotes(everySet, options));
        expect(findWeighInsInNotes(noted, options).map(({ date, weight }) => [date, weight])).toEqual([
          ['2025-12-18', 178.6],
          ['2025-12-19', 179],
        ]);
      });

      it('saves a batch at the cap inside the request transaction, and refuses one past it (#1630)', async () => {
        const alice = newLifter();
        const start = new Date(Date.UTC(2023, 0, 1));
        const entries = Array.from({ length: MAX_BODY_WEIGHTS_PER_BATCH + 1 }, (_, i) => ({
          date: toIsoDate(addDaysUTC(start, i)),
          weight: 170 + (i % 20),
          unit: 'lbs',
        }));

        expect((await alice.call('POST', '/body-weight/batch', { entries })).statusCode).toBe(400);
        expect(await prisma.bodyMeasurement.count({ where: { userId: alice.id } })).toBe(0);

        const atCap = entries.slice(0, MAX_BODY_WEIGHTS_PER_BATCH);
        const started = Date.now();
        expect((await alice.call('POST', '/body-weight/batch', { entries: atCap })).statusCode).toBe(204);
        console.log(`[#1630] a batch of ${atCap.length} weigh-ins committed in ${Date.now() - started} ms`);
        expect(await prisma.bodyMeasurement.count({ where: { userId: alice.id } })).toBe(MAX_BODY_WEIGHTS_PER_BATCH);
        // A thousand upserts in one transaction took 1.9 s alone on a desktop and past the request
        // transaction's 15 s in a loaded run, a 503 (#2074, #2365). The batch is now two statements
        // (body-weight.repository.spec.ts); the test keeps the suite's database budget for the rest.
      }, DB_E2E_HOOK_TIMEOUT_MS);

      it('user isolation: another user can neither see nor delete a weigh-in', async () => {
        const alice = newLifter();
        const bob = newLifter();
        await alice.call('PUT', '/body-weight/2026-05-02', { weight: 150, unit: 'lbs' });
        expect((await bob.call('DELETE', '/body-weight/2026-05-02')).statusCode).toBe(404);
        expect(await prisma.bodyMeasurement.findFirst({ where: { userId: alice.id, kind: 'weight', value: 150 } })).not.toBeNull();
        expect(await prisma.bodyMeasurement.findFirst({ where: { userId: bob.id } })).toBeNull();
      });

      it('the program route is gone: POST /programs/rpt/body-weight is 404', async () => {
        const res = await newLifter().call('POST', '/programs/rpt/body-weight', { date: '2026-03-02', weight: 180, unit: 'lbs' });
        expect(res.statusCode).toBe(404);
      });

      // Runs the real migration file against a scratch table in its own schema, shaped as the table
      // was before it, so rows written under the old (userId, program) keying are collapsed. It runs
      // as one query string, as Prisma Migrate sends it, by a table owner that is neither superuser
      // nor BYPASSRLS, as the deploy migrator is (docs/deploy.md). Under FORCE ROW LEVEL SECURITY that
      // owner's DELETE would see no rows, and the unique index would then fail on the duplicates, so
      // this also shows the migration's RLS handling is needed. Everything happens inside a
      // transaction that is rolled back, so the role and the schema never persist.
      it('the migration keeps the later-created row of two for one user and date under different programs', async () => {
        const migration = fs.readFileSync(
          path.join(__dirname, '../../prisma/migrations/20261205100000_body_weight_per_lifter/migration.sql'),
          'utf8',
        );
        const client = new Client({ connectionString: OWNER_DATABASE_URL });
        await client.connect();
        let rows: Record<string, unknown>[] = [];
        try {
          await client.query('BEGIN');
          await client.query('CREATE SCHEMA mig_1627');
          await client.query('SET LOCAL search_path TO mig_1627');
          // The table as 20260819010947_add_body_weight created it, RLS policy included.
          await client.query(
            `CREATE TABLE "body_weight" ("id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL, "program" TEXT NOT NULL,
               "date" DATE NOT NULL, "weight" DOUBLE PRECISION NOT NULL, "unit" TEXT NOT NULL,
               "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
          );
          await client.query('CREATE INDEX "body_weight_userId_program_idx" ON "body_weight"("userId", "program")');
          await client.query(
            `INSERT INTO "body_weight" VALUES
               ('older', 'u1', '5-3-1', '2026-03-02', 180, 'lbs', '2026-03-02 08:00'),
               ('newer', 'u1', 'rpt',   '2026-03-02', 181.2, 'lbs', '2026-03-02 09:00'),
               ('other-day', 'u1', 'rpt', '2026-03-03', 181, 'lbs', '2026-03-03 08:00'),
               ('other-user', 'u2', '5-3-1', '2026-03-02', 150, 'lbs', '2026-03-02 07:00')`,
          );
          await client.query('ALTER TABLE "body_weight" ENABLE ROW LEVEL SECURITY');
          await client.query('ALTER TABLE "body_weight" FORCE ROW LEVEL SECURITY');
          await client.query(
            `CREATE POLICY "body_weight_user_isolation" ON "body_weight"
               USING ("userId" = current_setting('app.current_user_id', true))
               WITH CHECK ("userId" = current_setting('app.current_user_id', true))`,
          );
          await client.query('CREATE ROLE "body_weight_migration_owner" NOSUPERUSER NOBYPASSRLS');
          await client.query('GRANT USAGE, CREATE ON SCHEMA mig_1627 TO "body_weight_migration_owner"');
          await client.query('ALTER TABLE "body_weight" OWNER TO "body_weight_migration_owner"');
          await client.query('SET LOCAL ROLE "body_weight_migration_owner"');
          await client.query(migration);
          await client.query('RESET ROLE');
          ({ rows } = await client.query<Record<string, unknown>>('SELECT * FROM "body_weight" ORDER BY "id"'));
        } finally {
          await client.query('ROLLBACK');
          await client.end();
        }

        expect(rows.map((r) => r.id)).toEqual(['newer', 'other-day', 'other-user']);
        expect(rows.every((r) => !('program' in r))).toBe(true);
      });
    });

    // Custom programs are stored only in Postgres: CustomProgramsController answers 503
    // without a database (docs/domain-model.md D17).
    describe('custom programs (DB)', () => {
      const AS_CUST = { authorization: `Bearer ${USER_CUST}` };

      const MINIMAL_SPEC = {
        week: 1,
        offset: 0,
        lift: 'Squat',
        increment: 5,
        order: 1,
        sets: 3,
        reps: 5,
        amrap: false,
        // A readable warm-up (#2697): the DTO refuses text it can't read, such as `40/50/60`.
        warmUpPct: '40x5, 50x4, 60x3',
        // 0.1 per-set drop over 3 sets → work %s [1, 0.9, 0.8], all positive. (A prior
        // value of 0.9 produced a negative final set; it survived only because this
        // block never generates a plan. The cross-field DTO guard now rejects it.)
        wtDecrementPct: 0.1,
        activation: 'standard',
      };

      it('GET /programs/custom returns empty array for a new user', async () => {
        const injectRaw = app.getHttpAdapter().getInstance().inject.bind(app.getHttpAdapter().getInstance());
        const res = await injectRaw({ method: 'GET', url: '/programs/custom', headers: AS_CUST });
        expect(res.statusCode).toBe(200);
        expect(res.json()).toEqual([]);
      });

      it('POST /programs/custom creates a program and GET lists it', async () => {
        const injectRaw = app.getHttpAdapter().getInstance().inject.bind(app.getHttpAdapter().getInstance());

        const createRes = await injectRaw({
          method: 'POST',
          url: '/programs/custom',
          headers: { 'content-type': 'application/json', ...AS_CUST },
          payload: JSON.stringify({ name: 'My Test Program', description: 'A test', specs: [MINIMAL_SPEC] }),
        });
        expect(createRes.statusCode).toBe(201);
        const created = createRes.json() as { id: string; name: string };
        expect(created.name).toBe('My Test Program');

        const listRes = await injectRaw({ method: 'GET', url: '/programs/custom', headers: AS_CUST });
        expect(listRes.statusCode).toBe(200);
        const list = listRes.json() as { id: string; name: string }[];
        expect(list.some((p) => p.id === created.id && p.name === 'My Test Program')).toBe(true);

        const row = await prisma.customProgram.findFirst({ where: { userId: USER_CUST, name: 'My Test Program' } });
        expect(row).not.toBeNull();
      });

      it('user isolation — custom programs are scoped to userId', async () => {
        const injectRaw = app.getHttpAdapter().getInstance().inject.bind(app.getHttpAdapter().getInstance());
        const AS_OTHER = { authorization: `Bearer ${USER_CUST_OTHER}` };

        const res = await injectRaw({ method: 'GET', url: '/programs/custom', headers: AS_OTHER });
        expect(res.statusCode).toBe(200);
        expect(res.json()).toEqual([]);
      });

      it('user isolation — another user cannot read the owner\'s custom program SPEC', async () => {
        // Regression guard for the cross-user spec leak (#434): GET /programs/:uuid/spec
        // resolves through HybridLiftingProgramSpecRepository.getCustomSpec, which must
        // scope by the owning program's userId. A bare where:{ programId } would return
        // the owner's rows to any caller who knows the UUID. This asserts the fix at the
        // real Postgres layer (the unit spec only checks the query shape).
        const injectRaw = app.getHttpAdapter().getInstance().inject.bind(app.getHttpAdapter().getInstance());

        // Owner creates a program with a spec row.
        const createRes = await injectRaw({
          method: 'POST',
          url: '/programs/custom',
          headers: { 'content-type': 'application/json', ...AS_CUST },
          payload: JSON.stringify({ name: 'Spec Isolation Program', specs: [MINIMAL_SPEC] }),
        });
        expect(createRes.statusCode).toBe(201);
        const programId = (createRes.json() as { id: string }).id;

        // Owner sees the spec.
        const ownerSpec = await injectRaw({
          method: 'GET',
          url: `/programs/${programId}/spec`,
          headers: AS_CUST,
        });
        expect(ownerSpec.statusCode).toBe(200);
        expect((ownerSpec.json() as unknown[]).length).toBeGreaterThan(0);

        // A different user requesting the same UUID gets an empty spec, not the owner's rows.
        const otherSpec = await injectRaw({
          method: 'GET',
          url: `/programs/${programId}/spec`,
          headers: { authorization: `Bearer ${USER_CUST_OTHER}` },
        });
        expect(otherSpec.statusCode).toBe(200);
        expect(otherSpec.json()).toEqual([]);
      });

      it('enforces the customProgramSpec natural-key unique constraint (#488)', async () => {
        // The migration adds @@unique([programId, week, offset, lift, order]); a second
        // row on the same natural key must be rejected at the DB layer (P2002). That
        // constraint is what makes saveProgramSpec's upsert race-safe against two
        // concurrent imports both passing find-then-create.
        const program = await prisma.customProgram.create({
          data: { userId: USER_CUST, name: 'Dup Guard Program' },
        });
        const specRow = {
          programId: program.id,
          week: MINIMAL_SPEC.week,
          offset: MINIMAL_SPEC.offset,
          lift: MINIMAL_SPEC.lift,
          increment: MINIMAL_SPEC.increment,
          order: MINIMAL_SPEC.order,
          sets: MINIMAL_SPEC.sets,
          reps: MINIMAL_SPEC.reps,
          amrap: MINIMAL_SPEC.amrap,
          warmUpPct: MINIMAL_SPEC.warmUpPct,
          wtDecrementPct: MINIMAL_SPEC.wtDecrementPct,
          activation: MINIMAL_SPEC.activation,
        };
        await prisma.customProgramSpec.create({ data: specRow });
        // Same natural key, different config → unique violation, not a duplicate row.
        await expect(
          prisma.customProgramSpec.create({ data: { ...specRow, increment: 99 } }),
        ).rejects.toMatchObject({ code: 'P2002' });
      });
    });

    // Custom lifts: the Prisma adapter's P2002 -> 409 path and the userId guard its
    // update and delete need, since the table's key is `id` alone. lifts/custom-lift.e2e.spec.ts
    // covers the routes against the in-memory repository.
    describe('custom lifts (DB)', () => {
      const AS_OWNER = { authorization: `Bearer ${USER_CLIFT}` };
      const AS_OTHER = { authorization: `Bearer ${USER_CLIFT_OTHER}` };
      const injectRaw = () =>
        app.getHttpAdapter().getInstance().inject.bind(app.getHttpAdapter().getInstance());

      let liftId = '';

      it('POST /lifts/custom creates a row (uuid id, isCustom) and persists to DB', async () => {
        const res = await injectRaw()({
          method: 'POST',
          url: '/lifts/custom',
          headers: { 'content-type': 'application/json', ...AS_OWNER },
          payload: JSON.stringify({
            name: 'Zercher Squat',
            classification: 'compound',
            movementProfile: { patterns: ['squat'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
          }),
        });
        expect(res.statusCode).toBe(201);
        const body = res.json() as {
          id: string; name: string; isCustom: boolean; createdAt: string; userId?: string;
        };
        expect(body.id).toMatch(/^[0-9a-f-]{36}$/);
        expect(body.name).toBe('Zercher Squat');
        expect(body.isCustom).toBe(true);
        expect(body.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
        expect(body).not.toHaveProperty('userId');
        liftId = body.id;

        const row = await prisma.customLift.findFirst({ where: { id: liftId } });
        expect(row).not.toBeNull();
        expect(row?.userId).toBe(USER_CLIFT);
        expect(row?.classification).toBe('compound');
        expect(row?.patterns).toEqual(['squat']);
        expect(row?.jointActions).toEqual(['flexion', 'extension']);
        expect(row?.complexity).toBe('compound');
      });

      it('GET /lifts/custom lists the created lift for the owner', async () => {
        const res = await injectRaw()({ method: 'GET', url: '/lifts/custom', headers: AS_OWNER });
        expect(res.statusCode).toBe(200);
        const list = res.json() as { id: string; name: string }[];
        expect(list.some((l) => l.id === liftId && l.name === 'Zercher Squat')).toBe(true);
      });

      it('POST duplicate name for same user returns 409 (Prisma P2002 -> conflict)', async () => {
        const res = await injectRaw()({
          method: 'POST',
          url: '/lifts/custom',
          headers: { 'content-type': 'application/json', ...AS_OWNER },
          payload: JSON.stringify({ name: 'Zercher Squat', classification: 'accessory' }),
        });
        expect(res.statusCode).toBe(409);
      });

      it('PATCH /lifts/custom/:id updates the owner\'s lift and persists', async () => {
        const res = await injectRaw()({
          method: 'PATCH',
          url: `/lifts/custom/${liftId}`,
          headers: { 'content-type': 'application/json', ...AS_OWNER },
          payload: JSON.stringify({ name: 'Zercher Squat (SSB)', classification: 'accessory' }),
        });
        expect(res.statusCode).toBe(200);
        expect(res.json()).toMatchObject({ id: liftId, name: 'Zercher Squat (SSB)', classification: 'accessory' });

        const row = await prisma.customLift.findFirst({ where: { id: liftId } });
        expect(row?.name).toBe('Zercher Squat (SSB)');
        expect(row?.classification).toBe('accessory');
      });

      it('user isolation — another user cannot see, modify, or delete the lift', async () => {
        // OTHER's list must not include OWNER's lift.
        const listRes = await injectRaw()({ method: 'GET', url: '/lifts/custom', headers: AS_OTHER });
        expect(listRes.statusCode).toBe(200);
        expect((listRes.json() as { id: string }[]).some((l) => l.id === liftId)).toBe(false);

        // OTHER's PATCH on OWNER's id -> 404 (userId guard, not a bare where:{id}).
        const patchRes = await injectRaw()({
          method: 'PATCH',
          url: `/lifts/custom/${liftId}`,
          headers: { 'content-type': 'application/json', ...AS_OTHER },
          payload: JSON.stringify({ name: 'HACKED' }),
        });
        expect(patchRes.statusCode).toBe(404);

        // OTHER's DELETE on OWNER's id -> 404.
        const delRes = await injectRaw()({ method: 'DELETE', url: `/lifts/custom/${liftId}`, headers: AS_OTHER });
        expect(delRes.statusCode).toBe(404);

        // DB layer — the row is untouched: still owned by OWNER with the pre-attack name.
        const row = await prisma.customLift.findFirst({ where: { id: liftId } });
        expect(row).not.toBeNull();
        expect(row?.userId).toBe(USER_CLIFT);
        expect(row?.name).toBe('Zercher Squat (SSB)');
      });

      it('PATCH unknown id returns 404', async () => {
        const res = await injectRaw()({
          method: 'PATCH',
          url: '/lifts/custom/00000000-0000-0000-0000-000000000000',
          headers: { 'content-type': 'application/json', ...AS_OWNER },
          payload: JSON.stringify({ name: 'nope' }),
        });
        expect(res.statusCode).toBe(404);
      });

      it('DELETE /lifts/custom/:id archives the owner\'s row (#1137)', async () => {
        const res = await injectRaw()({ method: 'DELETE', url: `/lifts/custom/${liftId}`, headers: AS_OWNER });
        expect(res.statusCode).toBe(204);

        // The row stays, so the lift's sets keep its name (#1293).
        const row = await prisma.customLift.findFirst({ where: { id: liftId } });
        expect(row?.archivedAt).toBeInstanceOf(Date);
      });

      it('DELETE unknown id returns 404', async () => {
        const res = await injectRaw()({ method: 'DELETE', url: `/lifts/custom/${liftId}`, headers: AS_OWNER });
        expect(res.statusCode).toBe(404);
      });
    });

    // Switching to a custom (UUID) program checks its owner in Postgres, which only the
    // Prisma path has (D17). The built-in switch is in the contract.
    describe('POST /programs/:program/switch, custom program', () => {
      const AS_SW = { authorization: `Bearer ${USER_SW}` };

      it('returns 403 when switching to a UUID-format program not owned by the user', async () => {
        const injectRaw = app.getHttpAdapter().getInstance().inject.bind(app.getHttpAdapter().getInstance());
        const fakeUuid = '00000000-0000-0000-0000-000000000000';

        const res = await injectRaw({ method: 'POST', url: `/programs/${fakeUuid}/switch`, headers: AS_SW });
        expect(res.statusCode).toBe(403);
      });
    });
  });
});
