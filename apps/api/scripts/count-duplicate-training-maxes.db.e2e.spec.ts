// Real-Postgres check of the query the #3526 count reads, run as the migrator/owner role, as the
// header's psql command is, inside a transaction that is always rolled back. Postgres is
// provisioned by ../jest.global-setup.js.
import { PrismaClient } from '@prisma/client';
import { countDuplicateTrainingMaxes, TRAINING_MAX_LIFTS_QUERY, TrainingMaxLiftRow } from './count-duplicate-training-maxes';

const OWNER_DATABASE_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = OWNER_DATABASE_URL ? describe : describe.skip;
jest.setTimeout(30_000);

class RolledBack extends Error {}

describeOrSkip('TRAINING_MAX_LIFTS_QUERY on Postgres', () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    if (!OWNER_DATABASE_URL) throw new Error('OWNER_DATABASE_URL must be set here');
    prisma = new PrismaClient({ datasources: { db: { url: OWNER_DATABASE_URL } } });
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('numbers accounts and programs, and its rows count a spelling pair', async () => {
    let rows: TrainingMaxLiftRow[] = [];
    await prisma
      .$transaction(async (tx) => {
        await tx.$executeRawUnsafe('ALTER TABLE training_max NO FORCE ROW LEVEL SECURITY');
        await tx.$executeRawUnsafe('DELETE FROM training_max');
        const max = (userId: string, program: string, lift: string) => ({ userId, program, lift, weight: 100, dateUpdated: new Date('2026-12-01') });
        await tx.trainingMax.createMany({
          data: [
            max('user-a', 'prog-1', 'Squat'),
            max('user-a', 'prog-1', 'Back Squat'),
            max('user-a', 'prog-2', 'Squat'),
            max('user-b', 'prog-1', 'Bench Press'),
          ],
        });
        const result = await tx.$queryRawUnsafe<{ account: bigint; program: bigint; lift: string }[]>(TRAINING_MAX_LIFTS_QUERY);
        rows = result.map((r) => ({ account: String(r.account), program: String(r.program), lift: r.lift }));
        throw new RolledBack();
      })
      .catch((e: unknown) => {
        if (!(e instanceof RolledBack)) throw e;
      });

    expect(rows.map((r) => r.account).sort()).toEqual(['1', '1', '1', '2']);
    expect(new Set(rows.map((r) => r.program))).toEqual(new Set(['1', '2', '3']));
    expect(rows.some((r) => /user|prog/.test(r.account + r.program))).toBe(false);
    expect(countDuplicateTrainingMaxes(rows)).toMatchObject({ accounts: 1, programs: 1, groupsByLift: { 'back-squat': 1 } });
  });
});
