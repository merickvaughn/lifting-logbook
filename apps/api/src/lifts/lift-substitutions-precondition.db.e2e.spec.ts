// Real-Postgres E2E for a save of a lift's `substitutions` that names the list it replaces (#2536):
// the check and the write run under the user's substitutions lock, in the request's transaction, so
// two saves of the same shown list sent together can't both pass. Every request runs as the
// restricted lifting_app role, so row-level security applies as in production; the owner connection
// only cleans up.
import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PrismaClient } from '@prisma/client';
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

  it('lets one of two saves over the same shown list through, and refuses the other', async () => {
    const user = `${PREFIX}alice`;
    expect((await patch(user, { substitutions: ['Front Squat'] })).statusCode).toBe(200);

    const answers = await Promise.all(
      ['Goblet Squat', 'Leg Press'].map((swap) =>
        patch(user, { substitutions: [swap, 'Front Squat'], expectedSubstitutions: ['Front Squat'] }),
      ),
    );
    expect(answers.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    const winner = answers.find((r) => r.statusCode === 200)?.json() as { substitutions: string[] };
    const row = await owner.liftMetadata.findFirst({ where: { userId: user, lift: 'Squat' } });
    expect(row?.substitutions).toEqual(winner.substitutions);
  });
});
