// Real-Postgres suite for the #1637 renumber migration: apply, read back, restore, restore again.
// Like seed-tm-history.db.e2e.spec.ts it connects as the owner role, as the script does in
// production. Postgres comes from ../jest.global-setup.js.
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { liftRecordNaturalKey } from '@lifting-logbook/core';
import { readBackup, restore, run } from './renumber-override-occurrences';
import { HybridLiftingProgramSpecRepository } from '../src/adapters/prisma/hybrid-program-spec.repository';
import { workoutDayRows } from '../src/programs/workout-day.util';

const OWNER_DATABASE_URL = process.env.LIFTING_TC_OWNER_DATABASE_URL;
const describeOrSkip = OWNER_DATABASE_URL ? describe : describe.skip;
jest.setTimeout(30_000);

const USER = 'renumber-override-occurrences-e2e-user';
const WORKOUT = { userId: USER, program: 'leangains', macrocycleNum: 1, workoutNum: 1 };
// The #1637 deploy, after every row these tests create: overrides take `createdAt` from the
// database clock, and the script leaves a remove made on or after the deploy alone. A fixed date
// stopped holding once the clock passed it (#1814).
const DEPLOYED_ON = new Date(Date.now() + 24 * 60 * 60 * 1000);

describeOrSkip('renumber-override-occurrences (e2e, real Postgres, owner connection)', () => {
  let prisma: PrismaClient;
  let backupDir: string;

  const clean = async () => {
    await prisma.importBatch.deleteMany({ where: { userId: USER } });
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

  // A swap of the day's first lift to its second: before #1637 the swap was the second lift's
  // occurrence 0 and its own row 1; now its own row is 0 and the swap 1.
  const seed = async () => {
    const spec = await new HybridLiftingProgramSpecRepository(prisma, USER).getProgramSpec(WORKOUT.program);
    const day = workoutDayRows(WORKOUT.program, WORKOUT.workoutNum, spec).dayRows.map((r) => r.lift);
    const [first, second] = day;
    if (!first || !second) throw new Error(`expected ${WORKOUT.program} workout ${WORKOUT.workoutNum} to plan two lifts`);
    expect(day.filter((l) => l === second)).toHaveLength(1);
    expect(first).not.toBe(second);
    const swap = await prisma.workoutLiftOverride.create({ data: { ...WORKOUT, lift: first, action: 'replace', replacedBy: second } });
    const set = (occurrence: number) =>
      prisma.liftRecord.create({
        data: { ...WORKOUT, date: new Date('2026-12-01'), lift: second, occurrence, setNum: 1, weight: 100, reps: 5 },
      });
    return { second, swap, swapped: await set(0), own: await set(1) };
  };

  it('restores what it still can after the app changed rows, and reports the rest', async () => {
    const { second, swap, swapped, own } = await seed();
    const applied = await run(prisma, { dryRun: false, backupDir, deployedOn: DEPLOYED_ON, userId: USER });
    if (!applied.backupFile) throw new Error('expected a backup file');
    // Since the apply: the swap's row was deleted (a re-save makes a new one), the swapped slot's
    // set was deleted, and a new set was logged at 1, the spec slot's set's old occurrence, so
    // that set can't go back.
    await prisma.workoutLiftOverride.delete({ where: { id: swap.id } });
    await prisma.liftRecord.delete({ where: { id: swapped.id } });
    const newcomer = await prisma.liftRecord.create({
      data: { ...WORKOUT, date: new Date('2026-12-01'), lift: second, occurrence: 1, setNum: 1, weight: 90, reps: 5 },
    });

    const restored = await restore(prisma, readBackup(applied.backupFile));

    expect(restored).toEqual({
      overrides: 0,
      retargeted: 0,
      deleted: 0,
      records: 0,
      missing: [`override ${swap.id}`, `lift_record ${swapped.id}`],
      blocked: [`lift_record ${own.id}`],
    });
    const occurrences = new Map((await state()).records.map((r) => [r.id, r.occurrence]));
    expect(occurrences).toEqual(
      new Map([
        [own.id, 0],
        [newcomer.id, 1],
      ]),
    );
  });

  it('leaves sets an import’s undo finds by key where they are', async () => {
    const { swap, own } = await seed();
    await prisma.importBatch.create({
      data: { userId: USER, program: WORKOUT.program, destination: 'lift-records', preImage: { [liftRecordNaturalKey(own)]: { kind: 'created', wrote: {} } } },
    });
    const before = await state();
    const applied = await run(prisma, { dryRun: false, backupDir, deployedOn: DEPLOYED_ON, userId: USER });
    expect(applied).toMatchObject({ backfilled: 1, moved: 0, skipped: [{ reason: 'in-import-batch' }] });
    expect((await state()).records).toEqual(before.records);
    expect((await state()).overrides).toEqual([{ id: swap.id, replacedByOccurrence: 1 }]);
  });

  it('restores a split remove around rows the app changed since, and reports them', async () => {
    // first → second, then remove second: before #1637 the remove dropped both seconds. The apply
    // points the remove at one and adds a row for the other.
    const { swap } = await seed();
    const second = swap.replacedBy ?? '';
    const drop = await prisma.workoutLiftOverride.create({
      data: { ...WORKOUT, lift: second, action: 'remove', createdAt: new Date(swap.createdAt.getTime() + 1000) },
    });
    await prisma.liftRecord.deleteMany({ where: { userId: USER } });
    const applied = await run(prisma, { dryRun: false, backupDir, deployedOn: DEPLOYED_ON, userId: USER });
    if (!applied.backupFile) throw new Error('expected a backup file');
    const backup = readBackup(applied.backupFile);
    expect(backup.retargeted).toEqual([{ id: drop.id, occurrence: 0 }]);
    expect(backup.created).toEqual([`${drop.id}~01`]);

    // Since the apply, the lifter removed the remove (the app deletes its row) …
    await prisma.workoutLiftOverride.delete({ where: { id: drop.id } });
    expect(await restore(prisma, backup)).toMatchObject({ retargeted: 0, deleted: 1, missing: [`override ${drop.id}`], blocked: [] });
  });

  it('leaves a retargeted row where it is when another row has taken its old occurrence', async () => {
    const { swap } = await seed();
    const second = swap.replacedBy ?? '';
    const chained = await prisma.workoutLiftOverride.create({
      data: { ...WORKOUT, lift: second, action: 'replace', replacedBy: 'Pull-up', createdAt: new Date(swap.createdAt.getTime() + 1000) },
    });
    await prisma.liftRecord.deleteMany({ where: { userId: USER } });
    const applied = await run(prisma, { dryRun: false, backupDir, deployedOn: DEPLOYED_ON, userId: USER });
    if (!applied.backupFile) throw new Error('expected a backup file');
    const backup = readBackup(applied.backupFile);
    expect(backup.retargeted).toEqual([{ id: chained.id, occurrence: 0 }]);

    // Since the apply, the added row was replaced by a new swap of that occurrence.
    await prisma.workoutLiftOverride.delete({ where: { id: `${chained.id}~01` } });
    const holder = await prisma.workoutLiftOverride.create({
      data: { ...WORKOUT, lift: second, action: 'replace', replacedBy: 'Row', occurrence: 0, replacedByOccurrence: 0 },
    });

    expect(await restore(prisma, backup)).toMatchObject({ retargeted: 0, deleted: 0, missing: [], blocked: [`override ${chained.id}`] });
    const left = await prisma.workoutLiftOverride.findMany({ where: { userId: USER }, select: { id: true, occurrence: true } });
    expect(new Map(left.map((o) => [o.id, o.occurrence]))).toEqual(
      new Map([
        [swap.id, 0],
        [chained.id, 1],
        [holder.id, 0],
      ]),
    );
  });

  it('leaves sets alone when a batch from before #884 holds one of their keys, which has no date', async () => {
    const { second, swap } = await seed();
    await prisma.importBatch.create({
      data: { userId: USER, program: WORKOUT.program, destination: 'lift-records', preImage: { [`1:1:${second}:1`]: { kind: 'created', wrote: {} } } },
    });
    const before = await state();
    const applied = await run(prisma, { dryRun: false, backupDir, deployedOn: DEPLOYED_ON, userId: USER });
    expect(applied).toMatchObject({ moved: 0, skipped: [{ reason: 'in-import-batch' }] });
    expect((await state()).records).toEqual(before.records);
    expect((await state()).overrides).toEqual([{ id: swap.id, replacedByOccurrence: 1 }]);
  });

  it('writes nothing when it can’t save the backup', async () => {
    await seed();
    const before = await state();
    const notADir = path.join(backupDir, 'a-file');
    fs.writeFileSync(notADir, '');

    await expect(run(prisma, { dryRun: false, backupDir: notADir, deployedOn: DEPLOYED_ON, userId: USER })).rejects.toThrow();
    expect(await state()).toEqual(before);
  });

  it('backfills a swap ahead of its lift, trades the two slots’ sets, and restores both ways', async () => {
    const { swap, swapped, own } = await seed();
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

    const nothing = { retargeted: 0, deleted: 0, missing: [], blocked: [] };
    expect(await restore(prisma, backup)).toEqual({ ...nothing, overrides: 1, records: 2 });
    expect(await state()).toEqual(before);
    expect(await restore(prisma, backup)).toEqual({ ...nothing, overrides: 1, records: 0 });
    expect(await state()).toEqual(before);
  });

  it('splits a swap that acted on two occurrences into a row each, and restores both ways', async () => {
    // first → second, then second → Pull-up: before #1637 the second swap took both seconds, the
    // swapped one and the spec one; now a row takes one, so the script adds a row for the other.
    const { swap, swapped, own } = await seed();
    const chained = await prisma.workoutLiftOverride.create({
      data: { ...WORKOUT, lift: swap.replacedBy ?? '', action: 'replace', replacedBy: 'Pull-up', createdAt: new Date(swap.createdAt.getTime() + 1000) },
    });
    await prisma.liftRecord.deleteMany({ where: { id: { in: [swapped.id, own.id] } } });
    const rows = async () =>
      (await prisma.workoutLiftOverride.findMany({ where: { userId: USER }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })).map((o) => ({
        id: o.id,
        lift: o.lift,
        occurrence: o.occurrence,
        replacedByOccurrence: o.replacedByOccurrence,
      }));
    const before = await rows();

    // The dry run makes the writes it would make: a row already holding the id it would add makes
    // it fail, as the apply would. The row is a keep on another workout, so it changes no plan.
    const clash = await prisma.workoutLiftOverride.create({
      data: { ...WORKOUT, workoutNum: WORKOUT.workoutNum + 1, id: `${chained.id}~01`, lift: 'Row', action: 'keep' },
    });
    await expect(run(prisma, { dryRun: true, backupDir, deployedOn: DEPLOYED_ON, userId: USER })).rejects.toThrow();
    await prisma.workoutLiftOverride.delete({ where: { id: clash.id } });
    expect(await run(prisma, { dryRun: true, backupDir, deployedOn: DEPLOYED_ON, userId: USER })).toMatchObject({ workouts: 1, created: 1 });
    expect(await rows()).toEqual(before);
    expect(fs.readdirSync(backupDir)).toEqual([]);

    const applied = await run(prisma, { dryRun: false, backupDir, deployedOn: DEPLOYED_ON, userId: USER });
    expect(applied).toMatchObject({ workouts: 1, backfilled: 2, retargeted: 1, created: 1, skipped: [] });
    const after = await rows();
    expect(after).toHaveLength(3);
    expect(after.map((r) => r.id)).toEqual([swap.id, chained.id, `${chained.id}~01`]);
    // The chained swap and the row added beside it take one second each, and a Pull-up each.
    expect(new Set(after.slice(1).map((r) => r.occurrence))).toEqual(new Set([0, 1]));
    expect(new Set(after.slice(1).map((r) => r.replacedByOccurrence))).toEqual(new Set([0, 1]));
    expect(await run(prisma, { dryRun: false, backupDir, deployedOn: DEPLOYED_ON, userId: USER })).toMatchObject({ workouts: 0 });

    if (!applied.backupFile) throw new Error('expected a backup file');
    const backup = readBackup(applied.backupFile);
    expect(backup.created).toEqual([`${chained.id}~01`]);
    const first = await restore(prisma, backup);
    expect(first).toMatchObject({ overrides: 2, deleted: 1, missing: [], blocked: [] });
    expect(await rows()).toEqual(before);
    expect(await restore(prisma, backup)).toMatchObject({ overrides: 2, retargeted: 0, deleted: 0, missing: [], blocked: [] });
    expect(await rows()).toEqual(before);
  });
});
