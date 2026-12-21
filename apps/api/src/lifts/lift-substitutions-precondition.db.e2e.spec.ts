// Real-Postgres E2E for a save of a lift's `substitutions` that names the list it replaces (#2536):
// the check and the write run under the user's substitutions lock, in the request's transaction, so
// no other save lands between them. Every request runs as the restricted lifting_app role, so
// row-level security applies as in production; the owner connection holds the lock from outside
// and cleans up.
import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PrismaClient } from '@prisma/client';
import { LIFT_SUBSTITUTIONS_LOCK_NAMESPACE } from '../adapters/prisma/lift-metadata.repository';
import { createTestApp } from '../testing/create-test-app';
import { deleteUserRows } from '../testing/db-cleanup';

const APP_ROLE_URL = process.env.LIFTING_TC_DATABASE_URL;
const OWNER_TC_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = APP_ROLE_URL && OWNER_TC_URL ? describe : describe.skip;
// Only read inside the guarded describe block, where both are set.
const OWNER_URL = OWNER_TC_URL ?? '';

const DB_E2E_HOOK_TIMEOUT_MS = 30_000;
const PREFIX = 'lift-substitutions-db-';

describeOrSkip('Lift substitutions precondition (full app, lifting_app role, #2536)', () => {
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

  const patch = (user: string, body: unknown) =>
    app.getHttpAdapter().getInstance().inject({
      method: 'PATCH',
      url: '/lifts/Squat/metadata',
      headers: { authorization: `Bearer ${user}`, 'content-type': 'application/json' },
      payload: JSON.stringify(body),
    });

  // Two requests sent together ran one after the other here, so a race between them passed with the
  // lock removed. Instead another transaction holds the user's lock and saves a list while the
  // checked save waits on it: the save must then compare against that list. Without the lock it
  // reads the list as it was, passes, and answers 200.
  it('checks the list saved while it waited on the lock, refusing it', async () => {
    const user = `${PREFIX}alice`;
    expect((await patch(user, { substitutions: ['Front Squat'] })).statusCode).toBe(200);

    let checked: ReturnType<typeof patch> | undefined;
    await owner.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT pg_advisory_xact_lock(hashtextextended(${user}, ${LIFT_SUBSTITUTIONS_LOCK_NAMESPACE}))::text`;
      checked = patch(user, { substitutions: ['Goblet Squat', 'Front Squat'], expectedSubstitutions: ['Front Squat'] });
      // Long enough for the save to reach the lock, or, without it, to finish.
      await new Promise((resolve) => setTimeout(resolve, 1000));
      await tx.liftMetadata.updateMany({ where: { userId: user, lift: 'Squat' }, data: { substitutions: ['Leg Press'] } });
    }, { timeout: 15_000 });

    const res = await checked;
    expect(res?.statusCode).toBe(409);
    expect(res?.json()).toMatchObject({ code: 'lift-substitutions-changed' });
    const row = await owner.liftMetadata.findFirst({ where: { userId: user, lift: 'Squat' } });
    expect(row?.substitutions).toEqual(['Leg Press']);
  });
});
