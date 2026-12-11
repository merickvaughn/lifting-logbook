// Real-Postgres E2E suite for Row-Level Security (issue #511).
//
// Postgres is provisioned by jest.global-setup.js (Testcontainers locally; CI passthrough),
// which also provisions the `lifting_app` role's login password and exposes both connection
// strings directly (issue #646): LIFTING_TC_DATABASE_URL (the restricted lifting_app role — the
// default every DB E2E suite now uses) and LIFTING_TC_OWNER_DATABASE_URL (the superuser/owner
// opt-in). This suite:
//   1. connects a second Prisma client AS lifting_app to prove the policies actually constrain a
//      non-superuser caller — the enforcement tests below assert the policies themselves hold,
//      which merely connecting as the (now-default) restricted role elsewhere cannot substitute for.
//
// Seeding and cleanup use the owner client (superuser → bypasses RLS, so it can write any user's
// rows). Enforcement assertions use the lifting_app client.
import 'reflect-metadata';
import { ExecutionContext, CallHandler } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PrismaClient } from '@prisma/client';
import { ClsModule, ClsService } from 'nestjs-cls';
import { lastValueFrom, from } from 'rxjs';
import { PrismaService } from './prisma.service';
import { PrismaRepositoryFactory } from './prisma-repository-factory';
import { RlsInterceptor } from './rls.interceptor';
import { RLS_TX_CLIENT } from './rls-context';
import { runBatch } from './prisma-tx.util';
import { injectPage } from '../../testing/macrocycle-id';
import { createTestApp } from '../../testing/create-test-app';

const APP_ROLE_URL = process.env.LIFTING_TC_DATABASE_URL;
const OWNER_TC_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = APP_ROLE_URL && OWNER_TC_URL ? describe : describe.skip;
// Guaranteed-string forms for use inside the guarded describe blocks (they only run when
// both sentinels are set, so the '' fallback is never exercised — it just avoids a non-null
// assertion and keeps Prisma's `url: string` type satisfied).
const OWNER_URL = OWNER_TC_URL ?? '';
const APP_DB_URL = APP_ROLE_URL ?? '';

// The beforeAll below connects an owner PrismaClient and seeds fixtures. In isolation it
// finishes in ~2s, but under a full-suite Windows `turbo run test` it contends with the
// CSV-fixture-heavy web/core suites and intermittently blows past Jest's 5s default hook
// timeout (an isolation-only flake — apps/api/jest.config.js does not extend the win32-capped
// base config). 30s gives ample headroom over the contended case while still failing fast on a
// genuine hang (Testcontainers readiness is already bounded in jest.global-setup.js). See #567.
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;

const USER_ALICE = 'rls-e2e-alice';
const USER_BOB = 'rls-e2e-bob';
const PROGRAM = 'rls-e2e-program';

/** Runs `body` inside a transaction with app.current_user_id set to `userId` (or unset if null). */
async function asUser<T>(
  client: PrismaClient,
  userId: string | null,
  body: (tx: PrismaClient) => Promise<T>,
): Promise<T> {
  return client.$transaction(async (tx) => {
    if (userId !== null) {
      await tx.$executeRaw`SELECT set_config('app.current_user_id', ${userId}, true)`;
    }
    return body(tx as unknown as PrismaClient);
  });
}

describeOrSkip('Row-Level Security (e2e, lifting_app role)', () => {
  let owner: PrismaClient;
  let appDb: PrismaClient;
  let aliceProgramId: string;

  const cleanup = async () => {
    await owner.customProgram.deleteMany({ where: { userId: { in: [USER_ALICE, USER_BOB] } } });
    await owner.trainingMax.deleteMany({ where: { userId: { in: [USER_ALICE, USER_BOB] } } });
    await owner.focusBlock.deleteMany({ where: { userId: { in: [USER_ALICE, USER_BOB] } } });
    await owner.focusDayState.deleteMany({ where: { userId: { in: [USER_ALICE, USER_BOB] } } });
    await owner.liftModification.deleteMany({ where: { userId: { in: [USER_ALICE, USER_BOB] } } });
    await owner.barbellComplex.deleteMany({ where: { userId: { in: [USER_ALICE, USER_BOB] } } });
    await owner.savedGroup.deleteMany({ where: { userId: { in: [USER_ALICE, USER_BOB] } } });
    await owner.bodyMeasurement.deleteMany({ where: { userId: { in: [USER_ALICE, USER_BOB] } } });
    await owner.programDayGroup.deleteMany({ where: { userId: { in: [USER_ALICE, USER_BOB] } } });
    await owner.phaseStretch.deleteMany({ where: { userId: { in: [USER_ALICE, USER_BOB] } } });
    await owner.liftAlias.deleteMany({ where: { userId: { in: [USER_ALICE, USER_BOB] } } });
    await owner.liftMetadata.deleteMany({ where: { userId: { in: [USER_ALICE, USER_BOB] } } });
    await owner.missingMaxDismissal.deleteMany({ where: { userId: { in: [USER_ALICE, USER_BOB] } } });
    await owner.importSuggestionUsage.deleteMany({ where: { userId: { in: [USER_ALICE, USER_BOB] } } });
    // Doses and mix parts cascade from their item.
    await owner.supplementItem.deleteMany({ where: { userId: { in: [USER_ALICE, USER_BOB] } } });
    await owner.supplementDayType.deleteMany({ where: { userId: { in: [USER_ALICE, USER_BOB] } } });
    await owner.supplementChange.deleteMany({ where: { userId: { in: [USER_ALICE, USER_BOB] } } });
    await owner.medication.deleteMany({ where: { userId: { in: [USER_ALICE, USER_BOB] } } });
  };

  beforeAll(async () => {
    owner = new PrismaClient({ datasources: { db: { url: OWNER_URL } } });

    // jest.global-setup.js already provisioned lifting_app's login password (issue #646),
    // so the app-role client can connect directly against the sentinel it exposed.
    appDb = new PrismaClient({ datasources: { db: { url: APP_DB_URL } } });

    await cleanup();

    // Seed both users' training maxes via the owner (RLS-bypassing) connection.
    await owner.trainingMax.createMany({
      data: [
        { userId: USER_ALICE, program: PROGRAM, lift: 'squat', weight: 300, dateUpdated: new Date() },
        { userId: USER_BOB, program: PROGRAM, lift: 'squat', weight: 200, dateUpdated: new Date() },
      ],
    });

    // Seed both users' focus blocks and focus day states (#1056).
    await owner.focusBlock.createMany({
      data: [USER_ALICE, USER_BOB].map((userId) => ({
        userId,
        series: `${userId}-series`,
        area: 'Biceps',
        period: 'monthly',
        align: 'calendar',
        start: new Date('2026-10-01'),
        selection: 'rules',
        overlap: 'reduce',
        progression: 'double',
        priority: 1,
        timer: { prep: 10, set: 40, rest: 60 },
        onEnd: 'prompt',
        pool: [],
      })),
    });
    await owner.focusDayState.createMany({
      data: [USER_ALICE, USER_BOB].map((userId) => ({
        userId,
        program: PROGRAM,
        macrocycleNum: 1,
        workoutNum: 1,
        state: { modes: {}, picks: {}, trims: {}, placement: 'after', order: null, dismissed: false },
      })),
    });

    // Seed a row of every supplement table for both users (#1374).
    for (const userId of [USER_ALICE, USER_BOB]) {
      await owner.supplementDayType.create({ data: { userId, id: 'lift', name: 'Lift', position: 0 } });
      await owner.supplementItem.create({
        data: {
          id: `${userId}-mix`,
          userId,
          name: 'Mix',
          keyCompound: '',
          timing: '',
          shortNote: '',
          longNote: '',
          status: 'active',
          unverified: false,
          links: [],
          ingredients: [],
          isMix: true,
          position: 0,
        },
      });
      await owner.supplementDose.create({
        data: { userId, itemId: `${userId}-mix`, position: 0, slot: 'pre', amount: '1', servings: 1, dayTypes: ['lift'] },
      });
      await owner.supplementMixPart.create({
        data: { userId, mixId: `${userId}-mix`, position: 0, partItemId: `${userId}-part`, name: 'Part', ingredients: [] },
      });
      await owner.supplementChange.create({
        data: { userId, seq: 1, date: new Date('2026-11-20'), type: 'mix_split', payload: { mixId: `${userId}-mix` } },
      });
    }

    // Seed a medication for both users (#1382).
    for (const userId of [USER_ALICE, USER_BOB]) {
      await owner.medication.create({ data: { userId, name: 'Example', drugClass: 'other' } });
    }

    // Seed both users' lift modifications (#1151).
    await owner.liftModification.createMany({
      data: [USER_ALICE, USER_BOB].map((userId) => ({ userId, lift: 'bench-press', name: 'Paused' })),
    });

    // Seed both users' barbell complexes (#1495).
    await owner.barbellComplex.createMany({
      data: [USER_ALICE, USER_BOB].map((userId) => ({ userId, name: 'Bear', components: [{ lift: 'Squat', reps: 5 }] })),
    });

    // Seed both users' saved groups (#1742).
    await owner.savedGroup.createMany({
      data: [USER_ALICE, USER_BOB].map((userId) => ({ userId, name: 'Push Pull', lifts: ['Bench Press', 'Barbell Row'] })),
    });

    // Seed both users' body measurements (#1864).
    await owner.bodyMeasurement.createMany({
      data: [USER_ALICE, USER_BOB].map((userId) => ({
        userId,
        date: new Date('2026-04-20T00:00:00.000Z'),
        kind: 'upper_arm',
        side: 'left',
        value: 15,
        unit: 'in',
      })),
    });

    // Seed both users' program-day groups (#1743).
    await owner.programDayGroup.createMany({
      data: [USER_ALICE, USER_BOB].map((userId) => ({
        userId,
        program: PROGRAM,
        offset: 0,
        lifts: [{ lift: 'Bench Press' }, { lift: 'Barbell Row' }],
      })),
    });

    // Seed both users' diet phase stretches (#1562).
    await owner.phaseStretch.createMany({
      data: [USER_ALICE, USER_BOB].map((userId) => ({
        userId,
        setting: 'diet',
        phase: 'cut',
        startDate: new Date('2026-01-05T00:00:00.000Z'),
      })),
    });

    // Seed both users' lift aliases (#1574).
    await owner.liftAlias.createMany({
      data: [USER_ALICE, USER_BOB].map((userId) => ({ userId, name: 'Sqaut', liftId: 'back-squat' })),
    });

    // Seed both users' own progression on one lift (#1210).
    await owner.liftMetadata.createMany({
      data: [
        { userId: USER_ALICE, lift: 'Cable Curl', progression: 'double', progressionIncrement: 2.5, repsLow: 8, repsHigh: 12 },
        { userId: USER_BOB, lift: 'Cable Curl', progression: 'linear', progressionIncrement: 5, repsLow: 5, repsHigh: 5 },
      ].map((row) => ({ ...row, muscleGroups: [], substitutions: [] })),
    });

    // Seed a custom program + spec for Alice (custom_program_spec has no userId — it is isolated
    // through its parent program's userId).
    const aliceProgram = await owner.customProgram.create({
      data: { userId: USER_ALICE, name: 'Alice RLS Program' },
    });
    aliceProgramId = aliceProgram.id;
    await owner.customProgramSpec.create({
      data: {
        programId: aliceProgramId,
        week: 1,
        offset: 0,
        lift: 'squat',
        increment: 5,
        order: 1,
        sets: 3,
        reps: 5,
        warmUpPct: '40/50/60',
        wtDecrementPct: 10,
        activation: 'standard',
      },
    });
  }, DB_E2E_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await cleanup().catch(() => undefined);
    await appDb?.$disconnect().catch(() => undefined);
    await owner?.$disconnect().catch(() => undefined);
  }, DB_E2E_HOOK_TIMEOUT_MS);

  it('the app-role connection is NOT a superuser and does NOT bypass RLS', async () => {
    // Guards against a future regression where this suite silently reconnects as a superuser
    // (which would make every assertion below pass without proving anything).
    const rows = await appDb.$queryRaw<Array<{ rolsuper: boolean; rolbypassrls: boolean }>>`
      SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`;
    expect(rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });
  });

  it('isolates reads by GUC even on an unscoped findMany (proves RLS, not app filtering)', async () => {
    const rows = await asUser(appDb, USER_ALICE, (tx) =>
      // Deliberately NO where: { userId } — only RLS stands between Alice and Bob's rows.
      tx.trainingMax.findMany({ where: { program: PROGRAM } }),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.userId).toBe(USER_ALICE);
  });

  it('is fail-closed: with the GUC unset, queries return zero rows', async () => {
    const rows = await asUser(appDb, null, (tx) =>
      tx.trainingMax.findMany({ where: { program: PROGRAM } }),
    );
    expect(rows).toHaveLength(0);
  });

  it('rejects an INSERT whose userId does not match the GUC (WITH CHECK)', async () => {
    await expect(
      asUser(appDb, USER_ALICE, (tx) =>
        tx.trainingMax.create({
          data: { userId: USER_BOB, program: PROGRAM, lift: 'bench', weight: 1, dateUpdated: new Date() },
        }),
      ),
    ).rejects.toThrow();
  });

  it('isolates focus_block and focus_day_state reads by GUC on unscoped queries (#1056)', async () => {
    const blocks = await asUser(appDb, USER_ALICE, (tx) => tx.focusBlock.findMany());
    expect(blocks.map((row) => row.userId)).toEqual([USER_ALICE]);
    const states = await asUser(appDb, USER_ALICE, (tx) => tx.focusDayState.findMany());
    expect(states.map((row) => row.userId)).toEqual([USER_ALICE]);
    expect(await asUser(appDb, null, (tx) => tx.focusBlock.count())).toBe(0);
  });

  it("cannot write another user's focus rows (#1056)", async () => {
    await expect(
      asUser(appDb, USER_ALICE, (tx) =>
        tx.focusDayState.create({
          data: { userId: USER_BOB, program: PROGRAM, macrocycleNum: 1, workoutNum: 2, state: {} },
        }),
      ),
    ).rejects.toThrow();
    // An unscoped update or delete reaches only Alice's own rows.
    const updated = await asUser(appDb, USER_ALICE, (tx) => tx.focusBlock.updateMany({ data: { priority: 7 } }));
    expect(updated.count).toBe(1);
    const deleted = await asUser(appDb, USER_ALICE, (tx) => tx.focusDayState.deleteMany());
    expect(deleted.count).toBe(1);
    const bobBlock = await owner.focusBlock.findFirst({ where: { userId: USER_BOB } });
    expect(bobBlock?.priority).toBe(1);
    expect(await owner.focusDayState.count({ where: { userId: USER_BOB } })).toBe(1);
  });

  // Every supplement table (#1374), reached by name so a table left out of this list is noticed.
  // The change log is append-only for lifting_app (ADR-046), so it has its own test below.
  const SUPPLEMENT_TABLES = [
    // [delegate, an update, the key a new row of Bob's needs so only WITH CHECK can stop it]
    ['supplementDayType', { name: 'Changed' }, { id: 'new' }],
    ['supplementItem', { name: 'Changed' }, { id: `${USER_BOB}-new` }],
    ['supplementDose', { amount: 'Changed' }, { id: `${USER_BOB}-new-dose` }],
    ['supplementMixPart', { name: 'Changed' }, { id: `${USER_BOB}-new-part` }],
  ] as const;
  type SupplementDelegate = {
    findMany(): Promise<{ userId: string }[]>;
    count(): Promise<number>;
    updateMany(args: { data: Record<string, string> }): Promise<{ count: number }>;
    create(args: { data: Record<string, unknown> }): Promise<unknown>;
  };
  // The delegates differ only in their row types, which these checks don't read.
  const supplementTable = (db: PrismaClient, name: string) =>
    (db as unknown as Record<string, SupplementDelegate>)[name] as SupplementDelegate;

  it.each(SUPPLEMENT_TABLES)("cannot read or write another user's %s rows, and fails closed (#1374)", async (table, data, key) => {
    const rows = await asUser(appDb, USER_ALICE, (tx) => supplementTable(tx, table).findMany());
    expect(rows.map((row) => row.userId)).toEqual([USER_ALICE]);
    expect(await asUser(appDb, null, (tx) => supplementTable(tx, table).count())).toBe(0);

    // An unscoped update reaches only Alice's own row.
    const updated = await asUser(appDb, USER_ALICE, (tx) => supplementTable(tx, table).updateMany({ data }));
    expect(updated.count).toBe(1);
    const bobRows = (await supplementTable(owner, table).findMany()).filter((row) => row.userId === USER_BOB);
    expect(bobRows).toEqual([expect.not.objectContaining(data)]);

    // A copy of Bob's row under a new key: only WITH CHECK stops Alice writing it.
    await expect(
      asUser(appDb, USER_ALICE, (tx) => supplementTable(tx, table).create({ data: { ...bobRows[0], ...key } })),
    ).rejects.toThrow(/row-level security/);
  });

  it("cannot read or write another user's medication rows, and fails closed (#1382)", async () => {
    const rows = await asUser(appDb, USER_ALICE, (tx) => tx.medication.findMany());
    expect(rows.map((row) => row.userId)).toEqual([USER_ALICE]);
    expect(await asUser(appDb, null, (tx) => tx.medication.count())).toBe(0);

    // An unscoped update or delete reaches only Alice's own row.
    const updated = await asUser(appDb, USER_ALICE, (tx) => tx.medication.updateMany({ data: { name: 'Changed' } }));
    expect(updated.count).toBe(1);
    const bob = await owner.medication.findMany({ where: { userId: USER_BOB } });
    expect(bob.map((row) => row.name)).toEqual(['Example']);

    // A row under Bob's id: only WITH CHECK stops Alice writing it.
    await expect(
      asUser(appDb, USER_ALICE, (tx) => tx.medication.create({ data: { userId: USER_BOB, name: 'Planted', drugClass: 'other' } })),
    ).rejects.toThrow(/row-level security/);

    const deleted = await asUser(appDb, USER_ALICE, (tx) => tx.medication.deleteMany());
    expect(deleted.count).toBe(1);
    expect(await owner.medication.count({ where: { userId: USER_BOB } })).toBe(1);
  });

  it("isolates supplement_change reads and inserts, and lifting_app can't update or delete a change (#1374)", async () => {
    const rows = await asUser(appDb, USER_ALICE, (tx) => tx.supplementChange.findMany());
    expect(rows.map((row) => row.userId)).toEqual([USER_ALICE]);
    expect(await asUser(appDb, null, (tx) => tx.supplementChange.count())).toBe(0);

    // Append-only: UPDATE and DELETE are revoked, even on the user's own rows.
    await expect(
      asUser(appDb, USER_ALICE, (tx) => tx.supplementChange.updateMany({ data: { type: 'restored' } })),
    ).rejects.toThrow(/permission denied for table supplement_change/);
    await expect(asUser(appDb, USER_ALICE, (tx) => tx.supplementChange.deleteMany())).rejects.toThrow(
      /permission denied for table supplement_change/,
    );
    expect(await owner.supplementChange.count({ where: { userId: USER_ALICE, type: 'mix_split' } })).toBe(1);

    // Alice may append her own change, but WITH CHECK stops her appending one of Bob's.
    const appended = await asUser(appDb, USER_ALICE, (tx) =>
      tx.supplementChange.create({ data: { userId: USER_ALICE, seq: 2, date: new Date('2026-11-20'), type: 'mix_split', payload: { mixId: 'm' } } }),
    );
    expect(appended.seq).toBe(2);
    const bobRow = await owner.supplementChange.findFirstOrThrow({ where: { userId: USER_BOB } });
    await expect(
      asUser(appDb, USER_ALICE, (tx) =>
        tx.supplementChange.create({ data: { ...bobRow, seq: 2, payload: { mixId: bobRow.userId } } }),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it('isolates lift_modification reads by GUC on an unscoped query, and fails closed (#1151)', async () => {
    const rows = await asUser(appDb, USER_ALICE, (tx) => tx.liftModification.findMany());
    expect(rows.map((row) => row.userId)).toEqual([USER_ALICE]);
    expect(await asUser(appDb, null, (tx) => tx.liftModification.count())).toBe(0);
  });

  it("cannot write another user's lift_modification rows (#1151)", async () => {
    await expect(
      asUser(appDb, USER_ALICE, (tx) =>
        tx.liftModification.create({ data: { userId: USER_BOB, lift: 'squat', name: 'Paused' } }),
      ),
    ).rejects.toThrow();
    // An unscoped update or delete reaches only Alice's own row.
    const updated = await asUser(appDb, USER_ALICE, (tx) =>
      tx.liftModification.updateMany({ data: { description: 'Alice was here' } }),
    );
    expect(updated.count).toBe(1);
    const deleted = await asUser(appDb, USER_ALICE, (tx) => tx.liftModification.deleteMany());
    expect(deleted.count).toBe(1);
    const bobRow = await owner.liftModification.findFirstOrThrow({ where: { userId: USER_BOB } });
    expect(bobRow.description).toBe('');
  });

  it('isolates barbell_complex reads by GUC on an unscoped query, and fails closed (#1495)', async () => {
    const rows = await asUser(appDb, USER_ALICE, (tx) => tx.barbellComplex.findMany());
    expect(rows.map((row) => row.userId)).toEqual([USER_ALICE]);
    expect(await asUser(appDb, null, (tx) => tx.barbellComplex.count())).toBe(0);
  });

  it("cannot write another user's barbell_complex rows (#1495)", async () => {
    await expect(
      asUser(appDb, USER_ALICE, (tx) =>
        tx.barbellComplex.create({ data: { userId: USER_BOB, name: 'Snatch complex', components: [] } }),
      ),
    ).rejects.toThrow();
    // An unscoped update or delete reaches only Alice's own row.
    const updated = await asUser(appDb, USER_ALICE, (tx) => tx.barbellComplex.updateMany({ data: { name: 'Alice was here' } }));
    expect(updated.count).toBe(1);
    const deleted = await asUser(appDb, USER_ALICE, (tx) => tx.barbellComplex.deleteMany());
    expect(deleted.count).toBe(1);
    const bobRow = await owner.barbellComplex.findFirstOrThrow({ where: { userId: USER_BOB } });
    expect(bobRow.name).toBe('Bear');
  });

  it('isolates saved_group reads by GUC on an unscoped query, and fails closed (#1742)', async () => {
    const rows = await asUser(appDb, USER_ALICE, (tx) => tx.savedGroup.findMany());
    expect(rows.map((row) => row.userId)).toEqual([USER_ALICE]);
    expect(await asUser(appDb, null, (tx) => tx.savedGroup.count())).toBe(0);
  });

  it("cannot write another user's saved_group rows (#1742)", async () => {
    await expect(
      asUser(appDb, USER_ALICE, (tx) =>
        tx.savedGroup.create({ data: { userId: USER_BOB, name: 'Arm Circuit', lifts: ['Dip', 'Face Pull'] } }),
      ),
    ).rejects.toThrow();
    // An unscoped update or delete reaches only Alice's own row.
    const updated = await asUser(appDb, USER_ALICE, (tx) => tx.savedGroup.updateMany({ data: { name: 'Alice was here' } }));
    expect(updated.count).toBe(1);
    const deleted = await asUser(appDb, USER_ALICE, (tx) => tx.savedGroup.deleteMany());
    expect(deleted.count).toBe(1);
    const bobRow = await owner.savedGroup.findFirstOrThrow({ where: { userId: USER_BOB } });
    expect(bobRow.name).toBe('Push Pull');
  });

  it('isolates body_measurement reads by GUC on an unscoped query, and fails closed (#1864)', async () => {
    const rows = await asUser(appDb, USER_ALICE, (tx) => tx.bodyMeasurement.findMany());
    expect(rows.map((row) => row.userId)).toEqual([USER_ALICE]);
    expect(await asUser(appDb, null, (tx) => tx.bodyMeasurement.count())).toBe(0);
  });

  it("cannot write another user's body_measurement rows (#1864)", async () => {
    await expect(
      asUser(appDb, USER_ALICE, (tx) =>
        tx.bodyMeasurement.create({
          data: { userId: USER_BOB, date: new Date('2026-04-21T00:00:00.000Z'), kind: 'calf', side: 'left', value: 15, unit: 'in' },
        }),
      ),
    ).rejects.toThrow();
    // An unscoped update or delete reaches only Alice's own row.
    const updated = await asUser(appDb, USER_ALICE, (tx) => tx.bodyMeasurement.updateMany({ data: { value: 16 } }));
    expect(updated.count).toBe(1);
    const deleted = await asUser(appDb, USER_ALICE, (tx) => tx.bodyMeasurement.deleteMany());
    expect(deleted.count).toBe(1);
    const bobRow = await owner.bodyMeasurement.findFirstOrThrow({ where: { userId: USER_BOB } });
    expect(bobRow.value).toBe(15);
  });

  it('isolates program_day_group reads by GUC on an unscoped query, and fails closed (#1743)', async () => {
    const rows = await asUser(appDb, USER_ALICE, (tx) => tx.programDayGroup.findMany());
    expect(rows.map((row) => row.userId)).toEqual([USER_ALICE]);
    expect(await asUser(appDb, null, (tx) => tx.programDayGroup.count())).toBe(0);
  });

  it("cannot write another user's program_day_group rows (#1743)", async () => {
    await expect(
      asUser(appDb, USER_ALICE, (tx) =>
        tx.programDayGroup.create({
          data: { userId: USER_BOB, program: PROGRAM, offset: 2, lifts: [{ lift: 'Dip' }, { lift: 'Face Pull' }] },
        }),
      ),
    ).rejects.toThrow();
    // An unscoped update or delete reaches only Alice's own row.
    const updated = await asUser(appDb, USER_ALICE, (tx) => tx.programDayGroup.updateMany({ data: { offset: 4 } }));
    expect(updated.count).toBe(1);
    const deleted = await asUser(appDb, USER_ALICE, (tx) => tx.programDayGroup.deleteMany());
    expect(deleted.count).toBe(1);
    const bobRow = await owner.programDayGroup.findFirstOrThrow({ where: { userId: USER_BOB } });
    expect(bobRow.offset).toBe(0);
  });

  it('isolates phase_stretch reads by GUC on an unscoped query, and fails closed (#1562)', async () => {
    const rows = await asUser(appDb, USER_ALICE, (tx) => tx.phaseStretch.findMany());
    expect(rows.map((row) => row.userId)).toEqual([USER_ALICE]);
    expect(await asUser(appDb, null, (tx) => tx.phaseStretch.count())).toBe(0);
  });

  it("cannot write another user's phase_stretch rows (#1562)", async () => {
    await expect(
      asUser(appDb, USER_ALICE, (tx) =>
        tx.phaseStretch.create({
          data: { userId: USER_BOB, setting: 'training', phase: 'strength', startDate: new Date('2026-02-01T00:00:00.000Z') },
        }),
      ),
    ).rejects.toThrow();
    // An unscoped update or delete reaches only Alice's own row.
    const updated = await asUser(appDb, USER_ALICE, (tx) => tx.phaseStretch.updateMany({ data: { phase: 'bulk' } }));
    expect(updated.count).toBe(1);
    const deleted = await asUser(appDb, USER_ALICE, (tx) => tx.phaseStretch.deleteMany());
    expect(deleted.count).toBe(1);
    const bobRow = await owner.phaseStretch.findFirstOrThrow({ where: { userId: USER_BOB } });
    expect(bobRow.phase).toBe('cut');
  });

  it('isolates lift_alias reads by GUC on an unscoped query, and fails closed (#1574)', async () => {
    const rows = await asUser(appDb, USER_ALICE, (tx) => tx.liftAlias.findMany());
    expect(rows.map((row) => row.userId)).toEqual([USER_ALICE]);
    expect(await asUser(appDb, null, (tx) => tx.liftAlias.count())).toBe(0);
  });

  it("cannot write another user's lift_alias rows (#1574)", async () => {
    await expect(
      asUser(appDb, USER_ALICE, (tx) => tx.liftAlias.create({ data: { userId: USER_BOB, name: 'Dedlift', liftId: 'deadlift' } })),
    ).rejects.toThrow();
    // An unscoped update or delete reaches only Alice's own row.
    const updated = await asUser(appDb, USER_ALICE, (tx) => tx.liftAlias.updateMany({ data: { liftId: 'deadlift' } }));
    expect(updated.count).toBe(1);
    const deleted = await asUser(appDb, USER_ALICE, (tx) => tx.liftAlias.deleteMany());
    expect(deleted.count).toBe(1);
    const bobRow = await owner.liftAlias.findFirstOrThrow({ where: { userId: USER_BOB } });
    expect(bobRow.liftId).toBe('back-squat');
  });

  it("cannot read or write another user's lift_modification_max rows, and fails closed (#1153)", async () => {
    const wideGrip = (userId: string) =>
      owner.liftModification.create({ data: { userId, lift: 'cable-curl', name: 'Wide grip', maxMode: 'own' } });
    const alice = await wideGrip(USER_ALICE);
    const bob = await wideGrip(USER_BOB);
    await owner.liftModificationMax.createMany({
      data: [alice, bob].map((m) => ({
        userId: m.userId,
        program: PROGRAM,
        modificationId: m.id,
        weight: 65,
        dateUpdated: new Date(),
      })),
    });

    // Deliberately unscoped: only RLS keeps Bob's own max from Alice.
    const rows = await asUser(appDb, USER_ALICE, (tx) => tx.liftModificationMax.findMany());
    expect(rows.map((row) => [row.userId, row.modificationId])).toEqual([[USER_ALICE, alice.id]]);
    expect(await asUser(appDb, null, (tx) => tx.liftModificationMax.count())).toBe(0);

    await expect(
      asUser(appDb, USER_ALICE, (tx) =>
        tx.liftModificationMax.create({
          data: { userId: USER_BOB, program: 'elsewhere', modificationId: bob.id, weight: 1, dateUpdated: new Date() },
        }),
      ),
    ).rejects.toThrow();
    const updated = await asUser(appDb, USER_ALICE, (tx) => tx.liftModificationMax.updateMany({ data: { weight: 70 } }));
    expect(updated.count).toBe(1);
    const bobMax = await owner.liftModificationMax.findFirstOrThrow({ where: { userId: USER_BOB } });
    expect(bobMax.weight).toBe(65);
  });

  it("cannot read or write another user's missing_max_dismissal rows, and fails closed (#1270)", async () => {
    await owner.missingMaxDismissal.createMany({
      data: [USER_ALICE, USER_BOB].map((userId) => ({ userId, program: PROGRAM, liftId: 'romanian-deadlift' })),
    });

    // Deliberately unscoped: only RLS keeps Bob's dismissal from Alice.
    const rows = await asUser(appDb, USER_ALICE, (tx) => tx.missingMaxDismissal.findMany());
    expect(rows.map((row) => row.userId)).toEqual([USER_ALICE]);
    expect(await asUser(appDb, null, (tx) => tx.missingMaxDismissal.count())).toBe(0);

    await expect(
      asUser(appDb, USER_ALICE, (tx) =>
        tx.missingMaxDismissal.create({ data: { userId: USER_BOB, program: 'elsewhere', liftId: 'cable-curl' } }),
      ),
    ).rejects.toThrow();
    const deleted = await asUser(appDb, USER_ALICE, (tx) => tx.missingMaxDismissal.deleteMany());
    expect(deleted.count).toBe(1);
    expect(await owner.missingMaxDismissal.count({ where: { userId: USER_BOB } })).toBe(1);
  });

  it("cannot read or write another user's import_suggestion_usage rows, and fails closed (#1174)", async () => {
    await owner.importSuggestionUsage.createMany({
      data: [USER_ALICE, USER_BOB].map((userId) => ({ userId, usedAt: new Date() })),
    });

    // Deliberately unscoped: only RLS keeps Bob's count from Alice.
    const rows = await asUser(appDb, USER_ALICE, (tx) => tx.importSuggestionUsage.findMany());
    expect(rows.map((row) => row.userId)).toEqual([USER_ALICE]);
    expect(await asUser(appDb, null, (tx) => tx.importSuggestionUsage.count())).toBe(0);

    await expect(
      asUser(appDb, USER_ALICE, (tx) => tx.importSuggestionUsage.create({ data: { userId: USER_BOB, usedAt: new Date() } })),
    ).rejects.toThrow();
    const deleted = await asUser(appDb, USER_ALICE, (tx) => tx.importSuggestionUsage.deleteMany());
    expect(deleted.count).toBe(1);
    expect(await owner.importSuggestionUsage.count({ where: { userId: USER_BOB } })).toBe(1);
  });

  it("cannot read another user's lift_metadata progression, and fails closed (#1210)", async () => {
    // Deliberately unscoped: only RLS stands between Alice and Bob's row for the same lift.
    const rows = await asUser(appDb, USER_ALICE, (tx) =>
      tx.liftMetadata.findMany({
        where: { lift: 'Cable Curl' },
        select: { userId: true, progression: true, progressionIncrement: true, repsLow: true, repsHigh: true },
      }),
    );
    expect(rows).toEqual([
      { userId: USER_ALICE, progression: 'double', progressionIncrement: 2.5, repsLow: 8, repsHigh: 12 },
    ]);
    // Asking for Bob's row by name finds nothing, and neither does a caller with no user.
    expect(await asUser(appDb, USER_ALICE, (tx) => tx.liftMetadata.count({ where: { userId: USER_BOB } }))).toBe(0);
    expect(await asUser(appDb, null, (tx) => tx.liftMetadata.count({ where: { lift: 'Cable Curl' } }))).toBe(0);
    // And an unscoped write can't reach it.
    const updated = await asUser(appDb, USER_ALICE, (tx) =>
      tx.liftMetadata.updateMany({ where: { lift: 'Cable Curl' }, data: { progression: 'manual' } }),
    );
    expect(updated.count).toBe(1);
    const bob = await owner.liftMetadata.findUniqueOrThrow({
      where: { userId_lift: { userId: USER_BOB, lift: 'Cable Curl' } },
    });
    expect(bob.progression).toBe('linear');
  });

  it('isolates custom_program_spec through its parent program FK policy', async () => {
    const asBob = await asUser(appDb, USER_BOB, (tx) =>
      tx.customProgramSpec.findMany({ where: { programId: aliceProgramId } }),
    );
    expect(asBob).toHaveLength(0);

    const asAlice = await asUser(appDb, USER_ALICE, (tx) =>
      tx.customProgramSpec.findMany({ where: { programId: aliceProgramId } }),
    );
    expect(asAlice).toHaveLength(1);
  });

  it('every table with a userId column has FORCE RLS enabled and at least one policy', async () => {
    // Generic coverage guard: catches the "added a userId table, forgot the policy" regression
    // class that the targeted tests above cannot — they only assert the specific tables they name.
    // Metadata views are role-independent, so the owner connection is fine here.
    const tables = await owner.$queryRaw<
      Array<{
        relname: string;
        relrowsecurity: boolean;
        relforcerowsecurity: boolean;
        policy_count: number;
      }>
    >`
      SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity,
             (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = c.oid) AS policy_count
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r'
        AND EXISTS (
          SELECT 1 FROM pg_attribute a
          WHERE a.attrelid = c.oid AND a.attname = 'userId' AND NOT a.attisdropped
        )`;

    expect(tables.length).toBeGreaterThan(0);
    for (const t of tables) {
      expect({ table: t.relname, rls: t.relrowsecurity, force: t.relforcerowsecurity }).toEqual({
        table: t.relname,
        rls: true,
        force: true,
      });
      expect({ table: t.relname, policies: t.policy_count }).toEqual({
        table: t.relname,
        policies: expect.any(Number),
      });
      expect(t.policy_count).toBeGreaterThanOrEqual(1);
    }

    // custom_program_spec has no userId (isolated via its parent program FK) so the query above
    // excludes it — assert it explicitly.
    const spec = await owner.$queryRaw<
      Array<{ relrowsecurity: boolean; relforcerowsecurity: boolean; policy_count: number }>
    >`
      SELECT c.relrowsecurity, c.relforcerowsecurity,
             (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = c.oid) AS policy_count
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = 'custom_program_spec'`;
    expect(spec[0]?.relrowsecurity).toBe(true);
    expect(spec[0]?.relforcerowsecurity).toBe(true);
    expect(spec[0]?.policy_count).toBeGreaterThanOrEqual(1);
  });

  it('runBatch stays isolated and atomic inside a request transaction (helper sequential path)', async () => {
    // Mirrors PrismaWorkoutRepository.saveWorkout / saveScheduledWorkouts under a request tx:
    // the injected client is a TransactionClient (no $transaction), so runBatch runs the ops
    // sequentially on the existing transaction — which carries Alice's GUC.
    await asUser(appDb, USER_ALICE, async (tx) => {
      await runBatch(tx, (db) => [
        db.trainingMax.deleteMany({ where: { program: PROGRAM, lift: 'squat' } }),
        db.trainingMax.create({
          data: { userId: USER_ALICE, program: PROGRAM, lift: 'squat', weight: 305, dateUpdated: new Date() },
        }),
      ]);
      return undefined;
    });

    // Bob's squat row must survive (Alice's deleteMany could not see it).
    const bobRow = await owner.trainingMax.findFirst({
      where: { userId: USER_BOB, program: PROGRAM, lift: 'squat' },
    });
    expect(bobRow?.weight).toBe(200);
    const aliceRow = await owner.trainingMax.findFirst({
      where: { userId: USER_ALICE, program: PROGRAM, lift: 'squat' },
    });
    expect(aliceRow?.weight).toBe(305);
  });
});

// Proves the request-path wiring end to end: RlsInterceptor opens a transaction, sets
// app.current_user_id to the request user, and exposes the transaction client via CLS so
// PrismaRepositoryFactory routes every repository query through it. Uses the owner connection
// (the GUC is observable regardless of superuser bypass — bypass only affects POLICY enforcement,
// which the suite above already covers).
describeOrSkip('RLS request wiring (interceptor + factory)', () => {
  let cls: ClsService;
  let prisma: PrismaService;
  let factory: PrismaRepositoryFactory;
  let interceptor: RlsInterceptor;

  beforeAll(async () => {
    process.env.DATABASE_URL = OWNER_URL; // allowed by jest.env.setup.js Proxy (== LIFTING_TC_OWNER_DATABASE_URL sentinel)
    const moduleRef = await Test.createTestingModule({
      imports: [ClsModule.forRoot({ global: true })],
      providers: [
        Reflector,
        {
          provide: PrismaService,
          useFactory: () => new PrismaService(),
        },
      ],
    }).compile();
    await moduleRef.init();
    cls = moduleRef.get(ClsService);
    prisma = moduleRef.get(PrismaService);
    await prisma.$connect();
    factory = new PrismaRepositoryFactory(prisma, cls);
    // RlsInterceptor resolves PrismaService lazily via ModuleRef (see rls.interceptor.ts) rather
    // than constructor injection, so the test module itself — which implements ModuleRef and
    // already has PrismaService registered above — stands in for the real one.
    interceptor = new RlsInterceptor(cls, moduleRef.get(Reflector), moduleRef);
  });

  afterAll(async () => {
    await prisma?.$disconnect().catch(() => undefined);
  });

  // Reflector.getAllAndOverride reads metadata off the handler/class, so they must be real
  // reflection targets (a function and a class), not undefined.
  const dummyHandler = function handler() {};
  class DummyController {}

  function httpContextFor(userId: string): ExecutionContext {
    return {
      getType: () => 'http',
      switchToHttp: () => ({ getRequest: () => ({ user: { id: userId } }) }),
      getHandler: () => dummyHandler,
      getClass: () => DummyController,
    } as unknown as ExecutionContext;
  }

  it('sets app.current_user_id from request.user and routes the factory client through the tx', async () => {
    const observed: { uid: string | null } = { uid: 'unset' };

    const handler: CallHandler = {
      handle: () =>
        from(
          (async () => {
            // The factory must resolve the request transaction client out of CLS...
            await factory.forUser({ id: USER_ALICE, email: '', displayName: '', provider: 'dev' });
            const tx = cls.get(RLS_TX_CLIENT) as PrismaClient;
            const rows = await tx.$queryRaw<Array<{ uid: string | null }>>`
              SELECT current_setting('app.current_user_id', true) AS uid`;
            const first = rows[0];
            observed.uid = first ? first.uid : null;
            return 'ok';
          })(),
        ),
    };

    const result = await lastValueFrom(interceptor.intercept(httpContextFor(USER_ALICE), handler));
    expect(result).toBe('ok');
    expect(observed.uid).toBe(USER_ALICE);
  });
});

// Proves the FULL request path — real AppModule, real AuthGuard, real RlsInterceptor, real
// PrismaRepositoryFactory — against the actual restricted lifting_app role. Neither block above
// covers this exact combination: the enforcement block above calls raw Prisma directly (no
// interceptor/factory/guard involved), and the wiring block above connects as the OWNER
// (superuser bypasses policy enforcement, so it can prove the GUC is *set* but not that a real
// write actually clears the policy). That gap is exactly what let issue #644 ship silently:
// RlsInterceptor's constructor-injected `@Optional() PrismaService` was permanently null (Nest
// instantiates APP_INTERCEPTOR-bound providers before this module's PrismaService factory is
// guaranteed to have run), so no request ever set app.current_user_id — reads on genuinely
// existing data silently returned "not found" (fail-closed), and every first-time INSERT was
// rejected with a 42501 row-level security violation. Every other DB E2E suite in this repo
// connects as the bootstrap superuser and could not have caught this.
describeOrSkip('RLS request wiring (interceptor + factory, full app boot)', () => {
  let app: NestFastifyApplication;
  let owner: PrismaClient;

  beforeAll(async () => {
    owner = new PrismaClient({ datasources: { db: { url: OWNER_URL } } });

    // jest.global-setup.js already provisioned lifting_app's login password (issue #646).
    // This matches the LIFTING_TC_DATABASE_URL sentinel exactly, so jest.env.setup.js's Proxy
    // allows the write — PrismaService's env("DATABASE_URL") read resolves to a real,
    // RLS-enforcing connection instead of the owner/superuser one.
    process.env.DATABASE_URL = APP_DB_URL;

    app = await createTestApp();
  }, DB_E2E_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app?.close().catch(() => undefined);
    await owner?.$disconnect().catch(() => undefined);
  }, DB_E2E_HOOK_TIMEOUT_MS);

  const inject = (opts: {
    method: string;
    url: string;
    headers: Record<string, string>;
    payload?: string;
  }) => injectPage(app, opts);

  it('creates a first-time row for a brand-new user (regression test for #644)', async () => {
    const userId = `rls-e2e-fullapp-init-${Date.now()}`;
    const res = await inject({
      method: 'POST',
      url: '/programs/leangains/macrocycles/initialize',
      headers: { authorization: `Bearer ${userId}`, 'content-type': 'application/json' },
      payload: '{}',
    });

    expect(res.statusCode).toBe(201);
    await owner.macrocycleDashboard.deleteMany({ where: { userId } });
    await owner.macrocycle.deleteMany({ where: { userId } });
  });

  it('reads back data that genuinely exists instead of failing closed (regression test for #644)', async () => {
    const userId = `rls-e2e-fullapp-read-${Date.now()}`;
    await owner.macrocycleDashboard.create({
      data: {
        userId,
        program: 'leangains',
        macrocycleUnit: 'week',
        macrocycleNum: 1,
        macrocycleDate: new Date(),
        sheetName: 'leangains_Cycle_1_seed',
        macrocycleStartWeekday: 'Friday',
        programType: 'leangains',
      },
    });

    const res = await inject({
      method: 'GET',
      url: '/programs/leangains/macrocycles/current',
      headers: { authorization: `Bearer ${userId}` },
    });

    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).program).toBe('leangains');
    await owner.macrocycleDashboard.deleteMany({ where: { userId } });
    await owner.macrocycle.deleteMany({ where: { userId } });
  });

  // switchProgram (SwitchProgramController) exercises a second HTTP entry point into the same
  // factory-routed macrocycle-init + settings-write path as macrocycles/initialize above (both now resolve
  // their repositories via PrismaRepositoryFactory — the settings write used to bypass it via a
  // directly-constructed repository, fixed by #1029/#1030). It keeps its own coverage here
  // because #650 (the onboarding activeProgram fix) made this the primary path onboarding now
  // depends on, so it needs the same full-app-boot-under-lifting_app coverage macrocycles/initialize
  // got in #645 — otherwise this endpoint carries the same class of blind spot that let #644 ship
  // undetected. It has an existing create-new-macrocycle test in programs.db.e2e.spec.ts, but that
  // suite (like every DB E2E suite except this file) connects as the bootstrap superuser, which
  // bypasses RLS. (The custom-program ownership check, which reads repos.customProgram through the
  // same factory, only runs for UUID program ids; 'leangains' below isn't one.)
  it('switchProgram creates a first-time macrocycle and sets activeProgram under the restricted role', async () => {
    const userId = `rls-e2e-fullapp-switch-${Date.now()}`;
    const res = await inject({
      method: 'POST',
      url: '/programs/leangains/switch',
      headers: { authorization: `Bearer ${userId}` },
    });

    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ activeProgram: 'leangains', macrocycleNum: 1 });

    await owner.macrocycleDashboard.deleteMany({ where: { userId } });
    await owner.macrocycle.deleteMany({ where: { userId } });
    await owner.userSettings.deleteMany({ where: { userId } });
  });

  // Regression coverage for #647: the new DELETE macrocycles/current endpoint (added to
  // support a self-cleaning staging Playwright test) deletes through the same
  // factory/repos path as every other request. Proves the deleteMany calls are
  // genuinely RLS-scoped under the restricted lifting_app role — not merely
  // filtered by an application-level WHERE clause that happens to look correct —
  // exactly the risk class that let #644 ship silently.
  it('deletes a macrocycle scoped to the requesting user only, under real RLS (regression coverage for #647)', async () => {
    // deleteCurrentMacrocycle issues ten scoped deletes (MacrocycleDashboard, LiftRecord,
    // TrainingMax, TrainingMaxHistory, MacrocycleScheduledWorkout, the three workout
    // override tables, FocusDayState (#1084) and LiftModificationMax (#1153)). Seeding all ten
    // for both users — not just the dashboard — matters because #644 was a
    // per-repository DI-wiring failure, not a missing-policy failure: a future
    // regression where one specific repository fails to route through the
    // request-scoped RLS transaction would not be caught if this test only ever
    // exercised an empty table for that repository.
    const userId = `rls-e2e-fullapp-delete-${Date.now()}`;
    const otherUserId = `rls-e2e-fullapp-delete-other-${Date.now()}`;
    const PROGRAM = 'leangains';

    const seedAllTables = async (uid: string) => {
      await owner.macrocycleDashboard.create({
        data: {
          userId: uid,
          program: PROGRAM,
          macrocycleUnit: 'week',
          macrocycleNum: 1,
          macrocycleDate: new Date(),
          sheetName: `leangains_Cycle_1_${uid}`,
          macrocycleStartWeekday: 'Friday',
          programType: PROGRAM,
        },
      });
      await owner.liftRecord.create({
        data: {
          userId: uid,
          program: PROGRAM,
          macrocycleNum: 1,
          workoutNum: 1,
          date: new Date(),
          lift: 'Squat',
          setNum: 1,
          weight: 135,
          reps: 5,
        },
      });
      await owner.trainingMax.create({
        data: { userId: uid, program: PROGRAM, lift: 'Squat', weight: 225, dateUpdated: new Date() },
      });
      await owner.trainingMaxHistory.create({
        data: {
          userId: uid,
          program: PROGRAM,
          lift: 'Squat',
          weight: 225,
          reps: 1,
          date: new Date(),
          isPR: false,
          source: 'program',
          goalMet: false,
        },
      });
      await owner.macrocycleScheduledWorkout.create({
        data: { userId: uid, program: PROGRAM, macrocycleNum: 1, workoutNum: 1, weekNum: 1, scheduledDate: new Date() },
      });
      await owner.workoutDateOverride.create({
        data: { userId: uid, program: PROGRAM, macrocycleNum: 1, workoutNum: 1, newDate: new Date() },
      });
      await owner.workoutSkipOverride.create({
        data: { userId: uid, program: PROGRAM, macrocycleNum: 1, workoutNum: 2 },
      });
      await owner.workoutLiftOverride.create({
        data: { userId: uid, program: PROGRAM, macrocycleNum: 1, workoutNum: 1, lift: 'Dips', action: 'add' },
      });
      await owner.focusDayState.create({
        data: { userId: uid, program: PROGRAM, macrocycleNum: 1, workoutNum: 1, state: {} },
      });
      // A modification's own max and its history go with the program's maxes; the modification
      // stays, since it belongs to the user (#1153).
      const modification = await owner.liftModification.create({
        data: { userId: uid, lift: 'squat', name: 'Wide stance', maxMode: 'own' },
      });
      await owner.liftModificationMax.create({
        data: { userId: uid, program: PROGRAM, modificationId: modification.id, weight: 185, dateUpdated: new Date() },
      });
      await owner.trainingMaxHistory.create({
        data: {
          userId: uid,
          program: PROGRAM,
          lift: 'squat',
          weight: 185,
          date: new Date(),
          source: 'program',
          modificationId: modification.id,
        },
      });
    };
    await seedAllTables(userId);
    await seedAllTables(otherUserId);

    const delRes = await inject({
      method: 'DELETE',
      url: `/programs/${PROGRAM}/macrocycles/current`,
      headers: { authorization: `Bearer ${userId}` },
    });
    expect(delRes.statusCode).toBe(204);

    const findAllFor = (uid: string) =>
      Promise.all([
        owner.macrocycleDashboard.findFirst({ where: { userId: uid, program: PROGRAM } }),
        owner.liftRecord.findFirst({ where: { userId: uid, program: PROGRAM } }),
        owner.trainingMax.findFirst({ where: { userId: uid, program: PROGRAM } }),
        owner.trainingMaxHistory.findFirst({ where: { userId: uid, program: PROGRAM } }),
        owner.macrocycleScheduledWorkout.findFirst({ where: { userId: uid, program: PROGRAM } }),
        owner.workoutDateOverride.findFirst({ where: { userId: uid, program: PROGRAM } }),
        owner.workoutSkipOverride.findFirst({ where: { userId: uid, program: PROGRAM } }),
        owner.workoutLiftOverride.findFirst({ where: { userId: uid, program: PROGRAM } }),
        owner.focusDayState.findFirst({ where: { userId: uid, program: PROGRAM } }),
        owner.liftModificationMax.findFirst({ where: { userId: uid, program: PROGRAM } }),
        owner.trainingMaxHistory.findFirst({ where: { userId: uid, program: PROGRAM, modificationId: { not: null } } }),
      ]);

    // The requesting user's rows are gone from every affected table...
    const mine = await findAllFor(userId);
    expect(mine).toEqual([null, null, null, null, null, null, null, null, null, null, null]);
    // ...and the modification itself stays, own max mode and all.
    expect(await owner.liftModification.findMany({ where: { userId }, select: { name: true, maxMode: true } })).toEqual([
      { name: 'Wide stance', maxMode: 'own' },
    ]);

    // ...but the other user's rows in every table survive — proves each of the
    // ten deletes was RLS-scoped to the requesting user, not a bug that deleted
    // every row matching the program regardless of owner.
    const others = await findAllFor(otherUserId);
    for (const row of others) expect(row).not.toBeNull();

    await Promise.all([
      owner.macrocycleDashboard.deleteMany({ where: { userId: { in: [userId, otherUserId] } } }),
      owner.macrocycle.deleteMany({ where: { userId: { in: [userId, otherUserId] } } }),
      owner.liftRecord.deleteMany({ where: { userId: { in: [userId, otherUserId] } } }),
      owner.trainingMax.deleteMany({ where: { userId: { in: [userId, otherUserId] } } }),
      owner.trainingMaxHistory.deleteMany({ where: { userId: { in: [userId, otherUserId] } } }),
      owner.macrocycleScheduledWorkout.deleteMany({ where: { userId: { in: [userId, otherUserId] } } }),
      owner.workoutDateOverride.deleteMany({ where: { userId: { in: [userId, otherUserId] } } }),
      owner.workoutSkipOverride.deleteMany({ where: { userId: { in: [userId, otherUserId] } } }),
      owner.workoutLiftOverride.deleteMany({ where: { userId: { in: [userId, otherUserId] } } }),
      owner.focusDayState.deleteMany({ where: { userId: { in: [userId, otherUserId] } } }),
      // Takes the own maxes with it, through the foreign key.
      owner.liftModification.deleteMany({ where: { userId: { in: [userId, otherUserId] } } }),
    ]);
  });

  // Regression coverage for #1084: re-initializing after a delete always starts again at
  // macrocycle 1, so overrides the user made on that macrocycle number came back on a cycle
  // they never edited. Drives the whole repro through HTTP under the restricted role.
  it('re-initializing after a delete brings back no workout overrides (regression coverage for #1084)', async () => {
    const userId = `rls-e2e-fullapp-delete-overrides-${Date.now()}`;
    const PROGRAM = 'leangains';
    const AS_USER = { authorization: `Bearer ${userId}`, 'content-type': 'application/json' };
    const initialize = () =>
      inject({ method: 'POST', url: `/programs/${PROGRAM}/macrocycles/initialize`, headers: AS_USER, payload: '{}' });

    expect((await initialize()).statusCode).toBe(201);
    const overrideRequests = [
      { method: 'PATCH', url: `/programs/${PROGRAM}/macrocycles/1/workouts/1/reschedule`, payload: JSON.stringify({ newDate: '2026-09-01' }) },
      { method: 'POST', url: `/programs/${PROGRAM}/macrocycles/1/workouts/2/skip`, payload: '{}' },
      { method: 'POST', url: `/programs/${PROGRAM}/macrocycles/1/workouts/1/lift-overrides`, payload: JSON.stringify({ action: 'add', lift: 'Dips' }) },
    ];
    for (const req of overrideRequests) {
      const res = await inject({ ...req, headers: AS_USER });
      expect(res.statusCode).toBeLessThan(300);
    }
    const countOverrides = () =>
      Promise.all([
        owner.workoutDateOverride.count({ where: { userId, program: PROGRAM } }),
        owner.workoutSkipOverride.count({ where: { userId, program: PROGRAM } }),
        owner.workoutLiftOverride.count({ where: { userId, program: PROGRAM } }),
      ]);
    expect(await countOverrides()).toEqual([1, 1, 1]);

    const delRes = await inject({
      method: 'DELETE',
      url: `/programs/${PROGRAM}/macrocycles/current`,
      headers: { authorization: `Bearer ${userId}` },
    });
    expect(delRes.statusCode).toBe(204);
    expect((await initialize()).statusCode).toBe(201);

    expect(await countOverrides()).toEqual([0, 0, 0]);
    const workoutRes = await inject({
      method: 'GET',
      url: `/programs/${PROGRAM}/workouts/1`,
      headers: { authorization: `Bearer ${userId}` },
    });
    expect(workoutRes.statusCode).toBe(200);
    expect(workoutRes.json().overrideDate).toBeUndefined();

    await Promise.all([
      owner.macrocycleDashboard.deleteMany({ where: { userId } }),
      owner.macrocycle.deleteMany({ where: { userId } }),
      owner.macrocycleScheduledWorkout.deleteMany({ where: { userId } }),
      owner.workoutDateOverride.deleteMany({ where: { userId } }),
      owner.workoutSkipOverride.deleteMany({ where: { userId } }),
      owner.workoutLiftOverride.deleteMany({ where: { userId } }),
    ]);
  });

  // #1637: a swap's stored occurrence is numbered from the overrides read in the same request, so
  // two swaps of different slots to one lift, sent at once, must not both read before either
  // saves. The override lock serializes them, under the restricted role, through HTTP.
  it('numbers two concurrent swaps to one lift apart (#1637)', async () => {
    const userId = `rls-e2e-fullapp-override-race-${Date.now()}`;
    const PROGRAM = 'leangains';
    const AS_USER = { authorization: `Bearer ${userId}`, 'content-type': 'application/json' };
    const override = (body: object) =>
      inject({ method: 'POST', url: `/programs/${PROGRAM}/macrocycles/1/workouts/1/lift-overrides`, headers: AS_USER, payload: JSON.stringify(body) });

    const init = await inject({ method: 'POST', url: `/programs/${PROGRAM}/macrocycles/initialize`, headers: AS_USER, payload: '{}' });
    expect(init.statusCode).toBe(201);
    expect((await override({ action: 'add', lift: 'Dips' })).statusCode).toBe(201);
    expect((await override({ action: 'add', lift: 'Chin-up' })).statusCode).toBe(201);

    const swaps = await Promise.all([
      override({ action: 'replace', lift: 'Dips', replacedBy: 'Pull-up' }),
      override({ action: 'replace', lift: 'Chin-up', replacedBy: 'Pull-up' }),
    ]);
    expect(swaps.map((res) => res.statusCode)).toEqual([201, 201]);

    const rows = await owner.workoutLiftOverride.findMany({ where: { userId, action: 'replace' }, select: { replacedByOccurrence: true } });
    expect(rows.map((r) => r.replacedByOccurrence).sort()).toEqual([0, 1]);

    await Promise.all([
      owner.macrocycleDashboard.deleteMany({ where: { userId } }),
      owner.macrocycle.deleteMany({ where: { userId } }),
      owner.macrocycleScheduledWorkout.deleteMany({ where: { userId } }),
      owner.workoutLiftOverride.deleteMany({ where: { userId } }),
    ]);
  });
});
