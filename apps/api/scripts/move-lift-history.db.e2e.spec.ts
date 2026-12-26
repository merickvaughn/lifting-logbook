// Real-Postgres suite for the #2845 move script. Postgres is provisioned by ../jest.global-setup.js;
// the script connects as the migrator/owner role, so this suite does too.
import { PrismaClient } from '@prisma/client';
import { MoveBackup, MovePlan, PlanMismatchError, parseBackup, parsePlan, runMove, runRestore } from './move-lift-history';

const OWNER_DATABASE_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = OWNER_DATABASE_URL ? describe : describe.skip;
jest.setTimeout(30_000);

const USER = 'move-lift-history-e2e-user';
const OTHER = 'move-lift-history-e2e-other';
const PROGRAM = 'move-lift-history-e2e-program';

async function clean(prisma: PrismaClient): Promise<void> {
  for (const userId of [USER, OTHER]) {
    await prisma.liftRecord.deleteMany({ where: { userId } });
    await prisma.trainingMax.deleteMany({ where: { userId } });
    await prisma.trainingMaxHistory.deleteMany({ where: { userId } });
  }
}

function set(id: string, setNum: number, lift = 'lateral-raise', userId = USER) {
  return {
    id, userId, program: PROGRAM, macrocycleNum: 1, workoutNum: 1, date: new Date('2026-02-06'),
    lift, setNum, weight: 12.5, reps: 12, notes: 'L14;R12',
  };
}

/** Every row the suite owns, in a form that compares across a move and a restore. */
async function snapshot(prisma: PrismaClient) {
  const userId = { in: [USER, OTHER] };
  return {
    sets: await prisma.liftRecord.findMany({ where: { userId }, orderBy: { id: 'asc' } }),
    maxes: await prisma.trainingMax.findMany({ where: { userId }, orderBy: { id: 'asc' } }),
    history: await prisma.trainingMaxHistory.findMany({ where: { userId }, orderBy: { id: 'asc' } }),
  };
}

describe('parsePlan', () => {
  const plan = { userId: USER, from: 'lateral-raise', to: 'cable-lateral-raise', rows: { liftRecord: ['a'] } };

  it('accepts a plan naming rows by table', () => {
    expect(parsePlan(plan)).toEqual(plan);
  });

  it.each([
    ['no user', { ...plan, userId: '' }],
    ['the same lift both ways', { ...plan, to: 'lateral-raise' }],
    ['an unknown table', { ...plan, rows: { liftRecords: ['a'] } }],
    ['a row twice', { ...plan, rows: { liftRecord: ['a', 'a'] } }],
    ['a max with no date', { ...plan, createFromMaxes: [{ program: PROGRAM, weight: 15, dateUpdated: 'never' }] }],
    ['a max that is not a number', { ...plan, createFromMaxes: [{ program: PROGRAM, weight: NaN, dateUpdated: '2024-06-29' }] }],
    ['a max of zero', { ...plan, createFromMaxes: [{ program: PROGRAM, weight: 0, dateUpdated: '2024-06-29' }] }],
    ['two maxes for one program', {
      ...plan,
      createFromMaxes: [
        { program: PROGRAM, weight: 15, dateUpdated: '2024-06-29' },
        { program: PROGRAM, weight: 10, dateUpdated: '2024-06-29' },
      ],
    }],
  ])('refuses a plan with %s', (_, bad) => {
    expect(() => parsePlan(bad)).toThrow();
  });
});

describe('parseBackup', () => {
  const backup = {
    userId: USER, from: 'lateral-raise', to: 'cable-lateral-raise', capturedAt: '2026-12-23T00:00:00Z',
    moved: { liftRecord: [{ id: 'a', lift: 'lateral-raise' }] }, createdMaxIds: [],
  };

  it('accepts a backup the move wrote', () => {
    expect(parseBackup(backup)).toEqual(backup);
  });

  it.each([
    // Without createdMaxIds the restore's delete would have no id filter.
    ['no createdMaxIds', { ...backup, createdMaxIds: undefined }],
    ['no user', { ...backup, userId: '' }],
    ['no moved rows', { ...backup, moved: undefined }],
    ['an unknown table', { ...backup, moved: { liftRecords: [] } }],
    ['a row with no lift', { ...backup, moved: { liftRecord: [{ id: 'a' }] } }],
  ])('refuses a backup with %s', (_, bad) => {
    expect(() => parseBackup(bad)).toThrow();
  });
});

describeOrSkip('move-lift-history against Postgres (#2845)', () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    if (!OWNER_DATABASE_URL) throw new Error('OWNER_DATABASE_URL must be set here');
    prisma = new PrismaClient({ datasources: { db: { url: OWNER_DATABASE_URL } } });
  });

  beforeEach(async () => {
    await clean(prisma);
    await prisma.liftRecord.createMany({
      data: [set('cable-1', 1), set('cable-2', 2), set('plain-1', 3), set('other-1', 1, 'lateral-raise', OTHER)],
    });
    await prisma.trainingMax.create({
      data: { id: 'tm-cable', userId: USER, program: PROGRAM, lift: 'lateral-raise', weight: 20, dateUpdated: new Date('2026-03-30') },
    });
    await prisma.trainingMaxHistory.create({
      data: { id: 'tmh-cable', userId: USER, program: PROGRAM, lift: 'lateral-raise', weight: 20, date: new Date('2026-03-30'), source: 'test' },
    });
  });

  afterAll(async () => {
    await clean(prisma);
    await prisma.$disconnect();
  });

  const plan: MovePlan = {
    userId: USER,
    from: 'lateral-raise',
    to: 'cable-lateral-raise',
    rows: { liftRecord: ['cable-1', 'cable-2'], trainingMax: ['tm-cable'], trainingMaxHistory: ['tmh-cable'] },
    createFromMaxes: [{ program: PROGRAM, weight: 15, dateUpdated: '2024-06-29' }],
  };

  it('a dry run counts the rows and changes nothing', async () => {
    const before = await snapshot(prisma);
    const { counts } = await runMove(prisma, plan, { dryRun: true });
    expect(counts).toEqual({ liftRecord: 2, trainingMax: 1, trainingMaxHistory: 1, customProgramSpec: 0, createdMaxes: 1 });
    expect(await snapshot(prisma)).toEqual(before);
  });

  it('moves exactly the named rows, then restore returns every row as it was', async () => {
    const before = await snapshot(prisma);
    let saved: MoveBackup | undefined;
    await runMove(prisma, plan, { dryRun: false, writeBackup: (b) => (saved = JSON.parse(JSON.stringify(b))) });

    const lifts = Object.fromEntries((await prisma.liftRecord.findMany({ where: { userId: { in: [USER, OTHER] } } })).map((r) => [r.id, r.lift]));
    expect(lifts).toEqual({ 'cable-1': 'cable-lateral-raise', 'cable-2': 'cable-lateral-raise', 'plain-1': 'lateral-raise', 'other-1': 'lateral-raise' });
    const maxes = await prisma.trainingMax.findMany({ where: { userId: USER }, orderBy: { lift: 'asc' } });
    expect(maxes.map((m) => [m.lift, m.weight])).toEqual([['cable-lateral-raise', 20], ['lateral-raise', 15]]);
    expect((await prisma.trainingMaxHistory.findUniqueOrThrow({ where: { id: 'tmh-cable' } })).lift).toBe('cable-lateral-raise');

    if (!saved) throw new Error('no backup was written');
    await runRestore(prisma, saved);
    expect(await snapshot(prisma)).toEqual(before);
    // Restoring again changes nothing.
    await runRestore(prisma, saved);
    expect(await snapshot(prisma)).toEqual(before);
  });

  it('writes nothing when the backup cannot be saved', async () => {
    const before = await snapshot(prisma);
    await expect(
      runMove(prisma, plan, { dryRun: false, writeBackup: () => { throw new Error('disk full'); } }),
    ).rejects.toThrow('disk full');
    expect(await snapshot(prisma)).toEqual(before);
  });

  it.each([
    ['a row on another lift', { ...plan, rows: { liftRecord: ['cable-1'], trainingMax: [] }, from: 'face-pull' }],
    ['another user’s row', { ...plan, rows: { liftRecord: ['other-1'] }, createFromMaxes: [] }],
    ['a missing row', { ...plan, rows: { liftRecord: ['nope'] }, createFromMaxes: [] }],
  ])('refuses a plan naming %s, and writes nothing', async (_, bad) => {
    const before = await snapshot(prisma);
    await expect(runMove(prisma, bad, { dryRun: false, writeBackup: () => undefined })).rejects.toThrow(PlanMismatchError);
    expect(await snapshot(prisma)).toEqual(before);
  });

  it('refuses a move that would collide with a set already on the new lift', async () => {
    await prisma.liftRecord.create({ data: set('already-cable', 1, 'cable-lateral-raise') });
    await expect(runMove(prisma, plan, { dryRun: true })).rejects.toThrow(/would collide/);
  });

  it('refuses to create a max for a program that keeps one on the old lift', async () => {
    await expect(
      runMove(prisma, { ...plan, rows: { liftRecord: ['cable-1'] } }, { dryRun: true }),
    ).rejects.toThrow(/already has a lateral-raise max/);
  });
});
