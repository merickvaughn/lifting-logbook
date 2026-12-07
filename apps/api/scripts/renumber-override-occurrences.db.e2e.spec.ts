// Real-Postgres suite for the #1637 renumber migration: apply, read back, restore, restore again.
// Like seed-tm-history.db.e2e.spec.ts it connects as the owner role, as the script does in
// production. Postgres comes from ../jest.global-setup.js.
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { readBackup, restore, run } from './renumber-override-occurrences';
import { HybridLiftingProgramSpecRepository } from '../src/adapters/prisma/hybrid-program-spec.repository';
import { workoutDayRows } from '../src/programs/workout-day.util';

const OWNER_DATABASE_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = OWNER_DATABASE_URL ? describe : describe.skip;
jest.setTimeout(30_000);

const USER = 'renumber-override-occurrences-e2e-user';
const WORKOUT = { userId: USER, program: 'leangains', macrocycleNum: 1, workoutNum: 1 };
const DEPLOYED_ON = new Date('2026-12-08T00:00:00Z');

describeOrSkip('renumber-override-occurrences (e2e, real Postgres, owner connection)', () => {
  let prisma: PrismaClient;
  let backupDir: string;

  const clean = async () => {
    await prisma.liftRecord.deleteMany({ where: { userId: USER } });
    await prisma.workoutLiftOverride.deleteMany({ where: { userId: USER } });
  };
  const state = async () => ({
    overrides: (await prisma.workoutLiftOverride.findMany({ where: { userId: USER }, orderBy: { id: 'asc' } })).map((o) => ({
      id: o.id,
      replacedByOccurrence: o.replacedByOccurrence,
    })),
    records: (await prisma.liftRecord.findMany({ where: { userId: USER }, orderBy: { id: 'asc' } })).map((r) => ({
      id: r.id,
      occurrence: r.occurrence,
    })),
  });

  beforeAll(() => {
    if (!OWNER_DATABASE_URL) throw new Error('OWNER_DATABASE_URL must be set here — describeOrSkip should have skipped this suite');
    prisma = new PrismaClient({ datasources: { db: { url: OWNER_DATABASE_URL } } });
  });
  beforeEach(async () => {
    await clean();
    backupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'renumber-override-occurrences-e2e-'));
  });
  afterEach(() => fs.rmSync(backupDir, { recursive: true, force: true }));
  afterAll(async () => {
    await clean();
    await prisma.$disconnect();
  });

  it('backfills a swap ahead of its lift, trades the two slots’ sets, and restores both ways', async () => {
    const spec = await new HybridLiftingProgramSpecRepository(prisma, USER).getProgramSpec(WORKOUT.program);
    const day = workoutDayRows(WORKOUT.program, WORKOUT.workoutNum, spec).dayRows.map((r) => r.lift);
    // A swap of the day's first lift to its second: before #1637 the swap was the second lift's
    // occurrence 0 and its own row 1; now its own row is 0 and the swap 1.
    const [first, second] = day;
    if (!first || !second) throw new Error(`expected ${WORKOUT.program} workout ${WORKOUT.workoutNum} to plan two lifts`);
    expect(day.filter((l) => l === second)).toHaveLength(1);
    expect(first).not.toBe(second);

    const swap = await prisma.workoutLiftOverride.create({ data: { ...WORKOUT, lift: first, action: 'replace', replacedBy: second } });
    const set = (occurrence: number) =>
      prisma.liftRecord.create({
        data: { ...WORKOUT, date: new Date('2026-12-01'), lift: second, occurrence, setNum: 1, weight: 100, reps: 5 },
      });
    const swapped = await set(0);
    const own = await set(1);
    const before = await state();

    const dry = await run(prisma, { dryRun: true, backupDir, deployedOn: DEPLOYED_ON, userId: USER });
    expect(dry).toMatchObject({ workouts: 1, backfilled: 1, moved: 2, skipped: [] });
    expect(dry.backupFile).toBeUndefined();
    expect(await state()).toEqual(before);

    const applied = await run(prisma, { dryRun: false, backupDir, deployedOn: DEPLOYED_ON, userId: USER });
    expect(applied).toMatchObject({ workouts: 1, backfilled: 1, moved: 2 });
    const after = await state();
    expect(after.overrides).toEqual([{ id: swap.id, replacedByOccurrence: 1 }]);
    expect(new Map(after.records.map((r) => [r.id, r.occurrence]))).toEqual(
      new Map([
        [swapped.id, 1],
        [own.id, 0],
      ]),
    );

    // The backup holds exactly the prior values, and a second run finds nothing left to do.
    if (!applied.backupFile) throw new Error('expected a backup file');
    const backup = readBackup(applied.backupFile);
    expect([...backup.overrides].sort((a, b) => a.id.localeCompare(b.id))).toEqual(before.overrides);
    expect([...backup.records].sort((a, b) => a.id.localeCompare(b.id))).toEqual(before.records);
    expect(await run(prisma, { dryRun: false, backupDir, deployedOn: DEPLOYED_ON, userId: USER })).toMatchObject({
      workouts: 0,
      backfilled: 0,
      moved: 0,
    });

    await restore(prisma, backup);
    expect(await state()).toEqual(before);
    await restore(prisma, backup);
    expect(await state()).toEqual(before);
  });
});
