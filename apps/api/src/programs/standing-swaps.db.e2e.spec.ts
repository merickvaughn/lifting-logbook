// Real-Postgres E2E for standing swaps (#2288): a workout's first logged set stores them, in the
// request's own transaction and under the user's override lock. Every request runs as the
// restricted lifting_app role, so row-level security applies as in production; the owner
// connection only reads the stored rows and cleans up.
import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PrismaClient } from '@prisma/client';
import { createTestApp } from '../testing/create-test-app';
import { deleteUserRows } from '../testing/db-cleanup';
import { programClient } from '../testing/program-completion';

const APP_ROLE_URL = process.env.LIFTING_TC_DATABASE_URL;
const OWNER_TC_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = APP_ROLE_URL && OWNER_TC_URL ? describe : describe.skip;
// Only read inside the guarded describe block, where both are set.
const OWNER_URL = OWNER_TC_URL ?? '';

const DB_E2E_HOOK_TIMEOUT_MS = 30_000;
const PREFIX = 'standing-swaps-db-';
const SWAP = 'Goblet Squat';

describeOrSkip('Standing swaps (full app, lifting_app role, #2288)', () => {
  let app: NestFastifyApplication;
  let owner: PrismaClient;

  beforeAll(async () => {
    process.env.DATABASE_URL = APP_ROLE_URL;
    owner = new PrismaClient({ datasources: { db: { url: OWNER_URL } } });
    await deleteUserRows(owner, PREFIX);
    app = await createTestApp();
  }, DB_E2E_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app?.close();
    await deleteUserRows(owner, PREFIX);
    await owner?.$disconnect();
  }, DB_E2E_HOOK_TIMEOUT_MS);

  const start = async (user: string) => {
    const client = programClient(app, user, '5-3-1');
    const ok = async (method: string, url: string, body: unknown) => {
      const res = await client.inject(method, url, body);
      if (res.statusCode >= 300) throw new Error(`${method} ${url}: ${res.statusCode} ${res.body}`);
    };
    await ok('POST', `${client.base}/macrocycles/initialize`, { macrocycleDate: '2026-01-05' });
    await client.holdMacrocycleId();
    const squat = (await client.workout(1)).lifts.some((l) => l.lift === 'Squat') ? 1 : 2;
    return {
      ...client,
      squat,
      equip: (equipment: string[]) => ok('PUT', '/equipment', { equipment }),
      swap: () => ok('PATCH', '/lifts/Squat/metadata', { substitutions: [SWAP] }),
      log: (setNum: number) =>
        ok('POST', `${client.base}/lift-records`, {
          macrocycleNum: 1,
          workoutNum: squat,
          lift: SWAP,
          setNum,
          weight: 50,
          reps: 5,
          date: '2026-01-05',
        }),
      lifts: async () => (await client.workout(squat)).lifts.map((l) => l.lift),
    };
  };
  const stored = (userId: string) =>
    owner.workoutLiftOverride.findMany({
      where: { userId },
      select: { lift: true, action: true, replacedBy: true, occurrence: true, replacedByOccurrence: true },
    });

  it("stores the swap with the workout's first set, once though two are sent together, and keeps it", async () => {
    const user = `${PREFIX}alice`;
    const alice = await start(user);
    await alice.equip(['dumbbells']);
    await alice.swap();
    expect(await alice.lifts()).toContain(SWAP);
    // Planned, not stored: the lift comes back if the equipment does.
    expect(await stored(user)).toEqual([]);

    await Promise.all([alice.log(1), alice.log(2)]);
    expect(await stored(user)).toEqual([
      { lift: 'Squat', action: 'replace', replacedBy: SWAP, occurrence: 0, replacedByOccurrence: 0 },
    ]);

    await alice.equip(['barbell', 'rack']);
    expect(await alice.lifts()).toContain(SWAP);
  });

  it("plans nothing from another lifter's equipment and swaps", async () => {
    // Carol has saved equipment and a swap here, so this test needs nothing from the one above.
    const carol = await start(`${PREFIX}carol`);
    await carol.equip(['dumbbells']);
    await carol.swap();
    expect(await carol.lifts()).toContain(SWAP);
    const bob = await start(`${PREFIX}bob`);
    expect(await bob.lifts()).toContain('Squat');
    // Bob's own equipment, with no swap of his own: Carol's isn't used for him.
    await bob.equip(['dumbbells']);
    expect(await bob.lifts()).toContain('Squat');
  });
});
