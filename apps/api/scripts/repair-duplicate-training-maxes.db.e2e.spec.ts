// Real-Postgres suite for the #3558 repair script. Postgres is provisioned by ../jest.global-setup.js;
// the script connects as the migrator/owner role, so this suite does too.
import { PrismaClient } from '@prisma/client';
import { PlanMismatchError, RepairBackup, RepairPlan, makePlan, runRepair, runRestore } from './repair-duplicate-training-maxes';

const OWNER_DATABASE_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = OWNER_DATABASE_URL ? describe : describe.skip;
jest.setTimeout(30_000);

const USER = 'repair-duplicate-maxes-e2e-user';
const OTHER = 'repair-duplicate-maxes-e2e-other';
const PROGRAM = 'repair-duplicate-maxes-e2e-program';

describeOrSkip('repair-duplicate-training-maxes against Postgres (#3558)', () => {
  let prisma: PrismaClient;

  const maxes = () => prisma.trainingMax.findMany({ where: { userId: { in: [USER, OTHER] } }, orderBy: { id: 'asc' } });

  beforeAll(() => {
    if (!OWNER_DATABASE_URL) throw new Error('LIFTING_TC_OWNER_DATABASE_URL is unset');
    prisma = new PrismaClient({ datasources: { db: { url: OWNER_DATABASE_URL } } });
  });

  beforeEach(async () => {
    await prisma.trainingMax.deleteMany({ where: { userId: { in: [USER, OTHER] } } });
    await prisma.trainingMax.createMany({
      data: [
        { id: 'rdm-squat', userId: USER, program: PROGRAM, lift: 'Squat', weight: 325, dateUpdated: new Date('2026-10-01') },
        { id: 'rdm-back-squat', userId: USER, program: PROGRAM, lift: 'Back Squat', weight: 305, dateUpdated: new Date('2026-11-02') },
        { id: 'rdm-bench', userId: USER, program: PROGRAM, lift: 'Bench Press', weight: 225, dateUpdated: new Date('2026-10-01') },
        // Another user's pair: never in this user's plan, never touched.
        { id: 'rdm-other-squat', userId: OTHER, program: PROGRAM, lift: 'Squat', weight: 200, dateUpdated: new Date('2026-10-01') },
        { id: 'rdm-other-back-squat', userId: OTHER, program: PROGRAM, lift: 'Back Squat', weight: 210, dateUpdated: new Date('2026-10-01') },
      ],
    });
  });

  afterAll(async () => {
    await prisma.trainingMax.deleteMany({ where: { userId: { in: [USER, OTHER] } } });
    await prisma.$disconnect();
  });

  async function filledPlan(keep: string): Promise<RepairPlan> {
    const plan = await makePlan(prisma, USER);
    return { ...plan, pairs: plan.pairs.map((p) => ({ ...p, keep })) };
  }

  it('makes a plan listing the pair, with both weights and dates and an empty keep', async () => {
    const plan = await makePlan(prisma, USER);
    expect(plan.userId).toBe(USER);
    expect(plan.pairs).toEqual([
      {
        program: PROGRAM,
        catalogLift: 'back-squat',
        keep: '',
        maxes: [
          { id: 'rdm-squat', lift: 'Squat', weight: 325, dateUpdated: '2026-10-01T00:00:00.000Z' },
          { id: 'rdm-back-squat', lift: 'Back Squat', weight: 305, dateUpdated: '2026-11-02T00:00:00.000Z' },
        ],
      },
    ]);
  });

  it('dry-runs the deletion and leaves the database unchanged', async () => {
    const before = await maxes();
    const result = await runRepair(prisma, await filledPlan('rdm-squat'), { dryRun: true });
    expect(result).toMatchObject({ deleted: 1, kept: 1 });
    expect(await maxes()).toEqual(before);
  });

  it('backs up and deletes only the max not kept, then restores it, twice safely', async () => {
    const before = await maxes();
    let saved: RepairBackup | undefined;
    const result = await runRepair(prisma, await filledPlan('rdm-back-squat'), {
      dryRun: false,
      writeBackup: (b) => {
        saved = b;
        // The backup is written before the first delete.
        expect(b.deleted.map((r) => r.id)).toEqual(['rdm-squat']);
      },
    });
    expect(result.deleted).toBe(1);
    expect(saved?.deleted).toEqual([
      { id: 'rdm-squat', userId: USER, program: PROGRAM, lift: 'Squat', weight: 325, dateUpdated: '2026-10-01T00:00:00.000Z' },
    ]);
    expect((await maxes()).map((m) => m.id)).toEqual(['rdm-back-squat', 'rdm-bench', 'rdm-other-back-squat', 'rdm-other-squat']);

    if (!saved) throw new Error('no backup was written');
    expect(await runRestore(prisma, saved)).toBe(1);
    expect(await maxes()).toEqual(before);
    expect(await runRestore(prisma, saved)).toBe(0);
    expect(await maxes()).toEqual(before);
  });

  it('refuses a plan whose max changed after it was made, writing nothing', async () => {
    const plan = await filledPlan('rdm-squat');
    await prisma.trainingMax.update({ where: { id: 'rdm-back-squat' }, data: { weight: 315 } });
    const before = await maxes();
    const writeBackup = jest.fn();
    await expect(runRepair(prisma, plan, { dryRun: false, writeBackup })).rejects.toThrow(PlanMismatchError);
    await expect(runRepair(prisma, plan, { dryRun: false, writeBackup })).rejects.toThrow('rdm-back-squat changed since the plan was made');
    expect(writeBackup).not.toHaveBeenCalled();
    expect(await maxes()).toEqual(before);
  });

  it('refuses a plan naming another user’s max', async () => {
    const plan = await filledPlan('rdm-squat');
    const pair = plan.pairs[0];
    if (!pair) throw new Error('no pair');
    const foreign = { ...plan, pairs: [{ ...pair, maxes: [...pair.maxes, { id: 'rdm-other-squat', lift: 'Squat', weight: 200, dateUpdated: '2026-10-01T00:00:00.000Z' }] }] };
    const before = await maxes();
    await expect(runRepair(prisma, foreign, { dryRun: false })).rejects.toThrow(/rdm-other-squat (not found|belongs to another user)/);
    expect(await maxes()).toEqual(before);
  });
});
