import { Prisma, PrismaClient } from '@prisma/client';
import { LiftingProgramSpec, PRESET_BASE_SPECS } from '@lifting-logbook/core';
import { LastSetPlan } from '@lifting-logbook/types';
import { InvalidRequestError } from '../../ports/errors';
import { HybridLiftingProgramSpecRepository } from './hybrid-program-spec.repository';

const CUSTOM_PROGRAM_ID = '11111111-1111-4111-8111-111111111111';

/** A custom program read resolves to `program`: null for one the user doesn't own. */
function makePrisma(program: Record<string, unknown> | null = null): PrismaClient {
  return {
    customProgram: {
      findFirst: jest.fn().mockResolvedValue(program),
    },
  } as unknown as PrismaClient;
}

/** A stored custom spec row, as Prisma returns it. */
const storedRow = (week: number) => ({
  week,
  offset: 0,
  lift: 'Squat',
  increment: 5,
  order: 1,
  sets: 3,
  reps: 5,
  amrap: false,
  warmUpPct: '0.65',
  wtDecrementPct: 0.1,
  activation: 'main',
  weekType: null,
  progression: null,
  repsLow: null,
  loadPct: null,
  holdsMax: null,
  group: null,
  lastSet: null,
  ascending: null,
  setReps: [],
  modifications: [],
});

const spec = (lift: string, sets: number): LiftingProgramSpec => ({
  week: 1,
  offset: 0,
  lift,
  order: 1,
  increment: 5,
  sets,
  reps: 5,
  amrap: false,
  warmUpPct: '0.65',
  wtDecrementPct: 0,
  activation: 'main',
});

/**
 * Mock whose `$transaction` runs the callback against a stub tx client so the
 * owner check, the single snapshot `findMany`, and the per-row `upsert` all run on
 * it. `existing` seeds the snapshot read; `ownerExists` toggles the owner guard.
 */
function makeSavePrisma(
  existing: Array<Record<string, unknown>> = [],
  ownerExists = true,
  upsert: jest.Mock = jest.fn().mockResolvedValue({}),
) {
  const findFirst = jest.fn().mockResolvedValue(ownerExists ? { id: CUSTOM_PROGRAM_ID } : null);
  // Prisma always returns the #1819 columns, so a stored row that leaves them out gets their defaults.
  const findMany = jest.fn().mockResolvedValue(existing.map((row) => ({ ascending: null, setReps: [], ...row })));
  const tx = {
    customProgram: { findFirst },
    customProgramSpec: { findMany, upsert },
  };
  const $transaction = jest.fn((cb: (t: typeof tx) => unknown) => cb(tx));
  const prisma = { $transaction } as unknown as PrismaClient;
  return { prisma, findFirst, findMany, upsert, $transaction };
}

describe('HybridLiftingProgramSpecRepository', () => {
  it('routes built-in (non-UUID) program names to the in-memory adapter', async () => {
    const prisma = makePrisma();
    const repo = new HybridLiftingProgramSpecRepository(prisma, 'user-1');

    const spec = await repo.getProgramSpec('5-3-1');

    // In-memory built-in program resolves without touching the DB.
    expect(spec.length).toBeGreaterThan(0);
    expect(prisma.customProgram.findFirst).not.toHaveBeenCalled();
  });

  it('resolves leangains spec from the in-memory adapter', async () => {
    const prisma = makePrisma();
    const repo = new HybridLiftingProgramSpecRepository(prisma, 'user-1');

    const leangainsSpec = await repo.getProgramSpec('leangains');

    expect(leangainsSpec.length).toBeGreaterThan(0);
    expect(prisma.customProgram.findFirst).not.toHaveBeenCalled();
  });

  // Regression guard for issue #739. The Hybrid repo delegates every built-in
  // (non-UUID) program to the shared in-memory adapter — the exact path
  // production traffic uses, in both the in-memory and Prisma factories. That
  // adapter must serve EVERY PRESET_BASE_SPECS entry, not a hardcoded subset:
  // `rpt` was added to PRESET_BASE_SPECS in #596 but never seeded, so
  // getProgramSpec('rpt') silently returned []. Iterating the registry means a
  // future preset cannot regress the same way without failing here.
  it.each(Object.entries(PRESET_BASE_SPECS))(
    'serves the full built-in %s spec from the in-memory adapter (issue #739)',
    async (program, expectedSpec) => {
      const prisma = makePrisma();
      const repo = new HybridLiftingProgramSpecRepository(prisma, 'user-1');

      const result = await repo.getProgramSpec(program);

      expect(result.length).toBeGreaterThan(0);
      expect(result).toHaveLength(expectedSpec.length);
      expect(prisma.customProgram.findFirst).not.toHaveBeenCalled();
    },
  );

  it('scopes custom-program lookups to the requesting user (isolation guard)', async () => {
    const prisma = makePrisma();
    const repo = new HybridLiftingProgramSpecRepository(prisma, 'user-1');

    await repo.getProgramSpec(CUSTOM_PROGRAM_ID);

    expect(prisma.customProgram.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: CUSTOM_PROGRAM_ID, userId: 'user-1' },
      }),
    );
  });

  it("returns [] when another user's id yields no owned rows", async () => {
    // findFirst resolves to null for a non-owner because of the userId guard.
    const prisma = makePrisma(null);
    const repo = new HybridLiftingProgramSpecRepository(prisma, 'attacker');

    const spec = await repo.getProgramSpec(CUSTOM_PROGRAM_ID);

    expect(spec).toEqual([]);
    expect(prisma.customProgram.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: CUSTOM_PROGRAM_ID, userId: 'attacker' },
      }),
    );
  });

  // #1552: the program's length rides on every row, so readers tile the block to it.
  it("puts the program's length on every row of a custom spec", async () => {
    const prisma = makePrisma({ lengthWeeks: 12, specs: [storedRow(1), storedRow(2)] });
    const repo = new HybridLiftingProgramSpecRepository(prisma, 'user-1');

    const spec = await repo.getProgramSpec(CUSTOM_PROGRAM_ID);

    expect(spec.map((s) => s.lengthWeeks)).toEqual([12, 12]);
  });

  it('leaves the length off the rows when the program has none', async () => {
    const prisma = makePrisma({ lengthWeeks: null, specs: [storedRow(1)] });
    const repo = new HybridLiftingProgramSpecRepository(prisma, 'user-1');

    const [row] = await repo.getProgramSpec(CUSTOM_PROGRAM_ID);

    expect(row).not.toHaveProperty('lengthWeeks');
  });
});

describe('HybridLiftingProgramSpecRepository.saveProgramSpec', () => {
  it('rejects a built-in (non-UUID) program before touching the DB', async () => {
    const { prisma, $transaction } = makeSavePrisma();
    const repo = new HybridLiftingProgramSpecRepository(prisma, 'user-1');

    await expect(repo.saveProgramSpec('5-3-1', [spec('Squat', 5)])).rejects.toThrow(
      'requires a custom program',
    );
    expect($transaction).not.toHaveBeenCalled();
  });

  it('throws NotFound when the custom program is not owned by the user', async () => {
    const { prisma, findMany } = makeSavePrisma([], /* ownerExists */ false);
    const repo = new HybridLiftingProgramSpecRepository(prisma, 'user-1');

    await expect(repo.saveProgramSpec(CUSTOM_PROGRAM_ID, [spec('Squat', 5)])).rejects.toThrow(
      `Custom program ${CUSTOM_PROGRAM_ID} not found`,
    );
    // The owner guard short-circuits before the snapshot read.
    expect(findMany).not.toHaveBeenCalled();
  });

  // #1210: an import never writes the progression columns, so the upsert keeps a stored
  // override, except a stored `repsLow` the imported `reps` falls below, which it clears.
  it('clears a stored repsLow on update only when the imported reps falls below it', async () => {
    const stored = (lift: string, repsLow: number) => ({
      ...spec(lift, 5),
      reps: 10,
      weekType: null,
      progression: 'double',
      repsLow,
      modifications: [],
    });
    const { prisma, upsert } = makeSavePrisma([stored('Squat', 8), stored('Bench', 8)]);
    const repo = new HybridLiftingProgramSpecRepository(prisma, 'user-1');

    await repo.saveProgramSpec(CUSTOM_PROGRAM_ID, [
      { ...spec('Squat', 5), reps: 5 }, // below the stored 8 → cleared
      { ...spec('Bench', 5), reps: 8 }, // at the stored 8 → kept
    ]);

    const args = (lift: string) =>
      upsert.mock.calls.map((c) => c[0]).find((a) => a.where.programId_week_offset_lift_order.lift === lift);
    expect(args('Squat').update).toMatchObject({ reps: 5, repsLow: null });
    expect(args('Bench').update).not.toHaveProperty('repsLow');
    expect(args('Squat').update).not.toHaveProperty('progression');
    expect(args('Squat').create).not.toHaveProperty('repsLow');
  });

  // #1526: a file with no `Load %` column leaves `loadPct` out of the upsert, so a stored value
  // survives the update; a file with the column writes what it says, null included.
  it('writes loadPct only when the imported row carries it', async () => {
    const stored = (lift: string) => ({ ...spec(lift, 5), weekType: null, loadPct: 0.85, modifications: [] });
    const { prisma, upsert } = makeSavePrisma([stored('Squat'), stored('Bench'), stored('Deadlift')]);
    const repo = new HybridLiftingProgramSpecRepository(prisma, 'user-1');

    await repo.saveProgramSpec(CUSTOM_PROGRAM_ID, [
      spec('Squat', 4), // no column → kept
      { ...spec('Bench', 5), loadPct: 0.7 }, // changed → written
      { ...spec('Deadlift', 5), loadPct: null }, // blank cell → cleared
    ]);

    const args = (lift: string) =>
      upsert.mock.calls.map((c) => c[0]).find((a) => a.where.programId_week_offset_lift_order.lift === lift);
    expect(args('Squat').update).not.toHaveProperty('loadPct');
    expect(args('Squat').create).not.toHaveProperty('loadPct');
    expect(args('Bench').update).toMatchObject({ loadPct: 0.7 });
    expect(args('Deadlift').update).toMatchObject({ loadPct: null });
  });

  // #1539: the same for the start-on `modifications` and the `Modifications` column. Bench changes
  // only its list, so this also checks that a list alone makes the row an update.
  it('writes modifications only when the imported row carries them', async () => {
    const stored = (lift: string) => ({ ...spec(lift, 5), weekType: null, modifications: ['m1'] });
    const { prisma, upsert } = makeSavePrisma([stored('Squat'), stored('Bench'), stored('Deadlift')]);
    const repo = new HybridLiftingProgramSpecRepository(prisma, 'user-1');

    await repo.saveProgramSpec(CUSTOM_PROGRAM_ID, [
      spec('Squat', 4), // no column → kept
      { ...spec('Bench', 5), modifications: ['m1', 'm2'] }, // changed → written
      { ...spec('Deadlift', 5), modifications: [] }, // blank cell → cleared
    ]);

    const args = (lift: string) =>
      upsert.mock.calls.map((c) => c[0]).find((a) => a.where.programId_week_offset_lift_order.lift === lift);
    expect(args('Squat').update).not.toHaveProperty('modifications');
    expect(args('Squat').create).not.toHaveProperty('modifications');
    expect(args('Bench').update).toMatchObject({ modifications: ['m1', 'm2'] });
    expect(args('Deadlift').update).toMatchObject({ modifications: [] });
  });

  // #1527: the same for `holdsMax` and the `Holds Max?` column.
  it('writes holdsMax only when the imported row carries it', async () => {
    const stored = (lift: string) => ({ ...spec(lift, 5), weekType: null, holdsMax: true, modifications: [] });
    const { prisma, upsert } = makeSavePrisma([stored('Squat'), stored('Bench'), stored('Deadlift')]);
    const repo = new HybridLiftingProgramSpecRepository(prisma, 'user-1');

    await repo.saveProgramSpec(CUSTOM_PROGRAM_ID, [
      spec('Squat', 4), // no column → kept
      { ...spec('Bench', 5), holdsMax: false }, // FALSE → cleared, stored as null
      { ...spec('Deadlift', 5), holdsMax: null }, // blank cell → cleared
    ]);

    const args = (lift: string) =>
      upsert.mock.calls.map((c) => c[0]).find((a) => a.where.programId_week_offset_lift_order.lift === lift);
    expect(args('Squat').update).not.toHaveProperty('holdsMax');
    expect(args('Squat').create).not.toHaveProperty('holdsMax');
    expect(args('Bench').update).toMatchObject({ holdsMax: null });
    expect(args('Deadlift').update).toMatchObject({ holdsMax: null });
  });

  // #1739: the same for `group` and the `Group` column.
  it('writes group only when the imported row carries it', async () => {
    const stored = (lift: string, group: string | null) => ({ ...spec(lift, 5), weekType: null, group, modifications: [] });
    const { prisma, upsert } = makeSavePrisma([
      stored('Squat', 'A'),
      stored('Bench', 'A'),
      stored('Deadlift', 'A'),
      stored('Press', null),
    ]);
    const repo = new HybridLiftingProgramSpecRepository(prisma, 'user-1');

    await repo.saveProgramSpec(CUSTOM_PROGRAM_ID, [
      spec('Squat', 4), // no column → kept
      { ...spec('Press', 5), group: 'A' }, // a letter → set
      { ...spec('Deadlift', 5), group: null }, // blank cell → cleared
    ]);

    const args = (lift: string) =>
      upsert.mock.calls.map((c) => c[0]).find((a) => a.where.programId_week_offset_lift_order.lift === lift);
    expect(args('Squat').update).not.toHaveProperty('group');
    expect(args('Squat').create).not.toHaveProperty('group');
    expect(args('Press').update).toMatchObject({ group: 'A' });
    expect(args('Deadlift').update).toMatchObject({ group: null });
  });

  // #1740: the same for the last-set plan and the `Last Set` column. No plan is `Prisma.DbNull`.
  it('writes lastSet only when the imported row carries it', async () => {
    const plan: LastSetPlan = { style: 'drop', stages: 2, reps: null, dropPct: 20, rule: 'all' };
    const stored = (lift: string) => ({ ...spec(lift, 5), weekType: null, lastSet: plan, modifications: [] });
    const { prisma, upsert } = makeSavePrisma([stored('Squat'), stored('Bench'), stored('Deadlift')]);
    const repo = new HybridLiftingProgramSpecRepository(prisma, 'user-1');
    const restPause: LastSetPlan = { style: 'rest_pause', stages: 3, reps: 3, restSeconds: 15, rule: 'first' };

    await repo.saveProgramSpec(CUSTOM_PROGRAM_ID, [
      spec('Squat', 4), // no column → kept
      { ...spec('Bench', 5), lastSet: restPause }, // a plan → set
      { ...spec('Deadlift', 5), lastSet: null }, // blank cell → cleared
    ]);

    const args = (lift: string) =>
      upsert.mock.calls.map((c) => c[0]).find((a) => a.where.programId_week_offset_lift_order.lift === lift);
    expect(args('Squat').update).not.toHaveProperty('lastSet');
    expect(args('Squat').create).not.toHaveProperty('lastSet');
    expect(args('Bench').update.lastSet).toEqual(restPause);
    expect(args('Deadlift').update.lastSet).toBe(Prisma.DbNull);
  });

  // The file's own groups are whole, but clearing Squat's would leave the stored Bench alone in
  // group A. Refused in the transaction, before any write.
  it('refuses an import that leaves a stored group with one row, writing nothing', async () => {
    const stored = (lift: string) => ({ ...spec(lift, 5), weekType: null, group: 'A', modifications: [] });
    const { prisma, upsert } = makeSavePrisma([stored('Squat'), stored('Bench')]);
    const repo = new HybridLiftingProgramSpecRepository(prisma, 'user-1');

    await expect(repo.saveProgramSpec(CUSTOM_PROGRAM_ID, [{ ...spec('Squat', 4), group: null }])).rejects.toThrow(
      new InvalidRequestError(
        'Week 1, offset 0: group A has only one lift. A group needs two or more: two make a superset, three or more a circuit.',
      ),
    );
    expect(upsert).not.toHaveBeenCalled();
  });

  it('classifies create/update/skip from one snapshot read and counts an in-batch duplicate as skipped', async () => {
    const toRow = (s: LiftingProgramSpec) => ({ ...s, weekType: null, modifications: [] });
    const { prisma, findFirst, findMany, upsert, $transaction } = makeSavePrisma([
      toRow(spec('Squat', 5)),
      toRow(spec('Bench', 5)),
    ]);
    const repo = new HybridLiftingProgramSpecRepository(prisma, 'user-1');

    const result = await repo.saveProgramSpec(CUSTOM_PROGRAM_ID, [
      spec('Squat', 5), // identical → skip
      spec('Bench', 3), // sets differ → update
      spec('Deadlift', 5), // absent → create
      spec('Squat', 9), // duplicate natural key in batch → counted as skip (#884)
    ]);

    // Issue #884: the in-batch duplicate (spec('Squat', 9)) is now counted as
    // skipped (was silently dropped, untallied) — skipped: 2 = the pre-existing
    // "identical to stored" skip + the newly-visible in-batch-duplicate skip.
    expect(result).toEqual({ created: 1, updated: 1, skipped: 2 });
    expect($transaction).toHaveBeenCalledTimes(1);
    expect(findFirst).toHaveBeenCalledTimes(1); // owner guard
    // One up-front snapshot read (not a per-row findFirst), scoped to the program.
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany).toHaveBeenCalledWith({ where: { programId: CUSTOM_PROGRAM_ID } });
    // Only the non-skip, non-duplicate rows are written, via upsert on the natural key.
    expect(upsert).toHaveBeenCalledTimes(2);
  });
});
