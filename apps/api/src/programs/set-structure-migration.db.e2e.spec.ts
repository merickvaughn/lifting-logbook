// Real-Postgres test of 20261206120000_lift_record_set_structure's constraints (#1738). Postgres is
// provisioned by jest.global-setup.js and the migration already ran on the test database. Each case
// writes as the tables' owner in its own transaction, which always rolls back.
import 'reflect-metadata';
import { Prisma, PrismaClient } from '@prisma/client';

// See programs.db.e2e.spec.ts (#567): headroom for a contended full-suite Windows run.
const DB_E2E_HOOK_TIMEOUT_MS = 30_000;

const USER = 'db-e2e-set-structure';

const OWNER_DATABASE_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = OWNER_DATABASE_URL ? describe : describe.skip;

class Rollback extends Error {}

describeOrSkip('20261206120000_lift_record_set_structure constraints (#1738)', () => {
  let owner: PrismaClient;

  beforeAll(() => {
    owner = new PrismaClient({ datasources: { db: { url: OWNER_DATABASE_URL ?? '' } } });
  }, DB_E2E_HOOK_TIMEOUT_MS);
  afterAll(async () => {
    await owner.$disconnect();
  }, DB_E2E_HOOK_TIMEOUT_MS);

  /** Stores one set with `fields`, then rolls back. Resolves when the row was stored. */
  const store = async (fields: Partial<Prisma.LiftRecordUncheckedCreateInput>): Promise<void> => {
    try {
      await owner.$transaction(async (tx) => {
        await tx.liftRecord.create({
          data: {
            userId: USER,
            program: 'rpt',
            macrocycleNum: 1,
            workoutNum: 1,
            date: new Date('2026-12-06T00:00:00.000Z'),
            lift: 'Bench Press',
            setNum: 1,
            weight: 185,
            reps: 6,
            ...fields,
          },
        });
        throw new Rollback();
      });
    } catch (err) {
      if (err instanceof Rollback) return;
      throw err;
    }
  };

  it('stores an ordinary set, a grouped set, and a style with its stages', async () => {
    await expect(store({})).resolves.toBeUndefined();
    await expect(store({ setGroup: 'A' })).resolves.toBeUndefined();
    await expect(store({ setStyle: 'drop', stages: [{ weight: 135, reps: 8 }] })).resolves.toBeUndefined();
  });

  it.each<[string, Partial<Prisma.LiftRecordUncheckedCreateInput>, string]>([
    ['a style the app does not know', { setStyle: 'cluster', stages: [{ weight: 185, reps: 2 }] }, 'lift_record_set_style_check'],
    ['a style without stages', { setStyle: 'drop' }, 'lift_record_set_style_stages_check'],
    ['stages without a style', { stages: [{ weight: 135, reps: 8 }] }, 'lift_record_set_style_stages_check'],
    ['an empty stage list', { setStyle: 'drop', stages: [] }, 'lift_record_stages_list_check'],
    ['stages that are not a list', { setStyle: 'drop', stages: { weight: 135, reps: 8 } }, 'lift_record_stages_list_check'],
  ])('refuses %s', async (_name, fields, constraint) => {
    await expect(store(fields)).rejects.toThrow(constraint);
  });
});
