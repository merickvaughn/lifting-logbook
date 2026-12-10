import { PrismaClient } from '@prisma/client';
import { PrismaClientKnownRequestError } from '@prisma/client/runtime/library';
import { LiftOverrideConflictError } from '../../ports/errors';
import { LIFT_OVERRIDE_LOCK_NAMESPACE, PrismaWorkoutLiftOverrideRepository } from './workout-lift-override.repository';

const USER = 'user-1';

function makePrisma(rows: Array<{ lift: string; action: string; replacedBy: string | null }>) {
  const findMany = jest.fn().mockResolvedValue(rows);
  const prisma = { workoutLiftOverride: { findMany } } as unknown as PrismaClient;
  return { prisma, findMany };
}

describe('PrismaWorkoutLiftOverrideRepository.getOverrides', () => {
  it('reads the workout’s overrides in the order each was last written (issue #1014)', async () => {
    // applyLiftOverrides resolves a chain of swaps only when applied in sequence.
    // Without an ORDER BY, Postgres may return rows in index order — alphabetical
    // by `lift` — which would apply Front Squat → Box Squat before the swap that
    // put Front Squat in the workout, silently dropping it. `createdAt` is the
    // last write because upsertOverride re-creates a re-saved row (below).
    const { prisma, findMany } = makePrisma([]);

    await new PrismaWorkoutLiftOverrideRepository(prisma, USER).getOverrides('5-3-1', 2, 7);

    expect(findMany).toHaveBeenCalledWith({
      where: { userId: USER, program: '5-3-1', macrocycleNum: 2, workoutNum: 7 },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  });

  it('maps each row, dropping a null replacedBy', async () => {
    const { prisma } = makePrisma([
      { lift: 'Squat', action: 'replace', replacedBy: 'Front Squat' },
      { lift: 'Front Squat', action: 'replace', replacedBy: 'Box Squat' },
      { lift: 'Chin-up', action: 'add', replacedBy: null },
    ]);

    const overrides = await new PrismaWorkoutLiftOverrideRepository(prisma, USER).getOverrides('5-3-1', 2, 7);

    expect(overrides).toEqual([
      { lift: 'Squat', action: 'replace', replacedBy: 'Front Squat' },
      { lift: 'Front Squat', action: 'replace', replacedBy: 'Box Squat' },
      { lift: 'Chin-up', action: 'add' },
    ]);
    expect(overrides[2]).not.toHaveProperty('replacedBy');
  });

  it('keeps a replace’s stored replacedByOccurrence, 0 included, and drops a null one (#1637)', async () => {
    const { prisma } = makePrisma([
      { lift: 'Squat', action: 'replace', replacedBy: 'Front Squat', occurrence: 0, replacedByOccurrence: 0 },
      { lift: 'Bench Press', action: 'replace', replacedBy: 'Squat', occurrence: 0, replacedByOccurrence: 2 },
      { lift: 'Row', action: 'replace', replacedBy: 'Pull-up', occurrence: 0, replacedByOccurrence: null },
    ]);

    const overrides = await new PrismaWorkoutLiftOverrideRepository(prisma, USER).getOverrides('5-3-1', 2, 7);

    expect(overrides[0]).toEqual({ lift: 'Squat', action: 'replace', replacedBy: 'Front Squat', replacedByOccurrence: 0 });
    expect(overrides[1]?.replacedByOccurrence).toBe(2);
    expect(overrides[2]).not.toHaveProperty('replacedByOccurrence');
  });
});

describe('PrismaWorkoutLiftOverrideRepository.getOverridesForMacrocycle', () => {
  it("groups the macrocycle's overrides by workout, each in the order getOverrides reads (issue #1028)", async () => {
    const findMany = jest.fn().mockResolvedValue([
      { workoutNum: 3, lift: 'Squat', action: 'replace', replacedBy: 'Front Squat' },
      { workoutNum: 1, lift: 'Chin-up', action: 'add', replacedBy: null },
      { workoutNum: 3, lift: 'Front Squat', action: 'replace', replacedBy: 'Box Squat' },
    ]);
    const prisma = { workoutLiftOverride: { findMany } } as unknown as PrismaClient;

    const byWorkout = await new PrismaWorkoutLiftOverrideRepository(prisma, USER).getOverridesForMacrocycle('5-3-1', 2);

    expect(findMany).toHaveBeenCalledWith({
      where: { userId: USER, program: '5-3-1', macrocycleNum: 2 },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    expect([...byWorkout]).toEqual([
      [3, [
        { lift: 'Squat', action: 'replace', replacedBy: 'Front Squat' },
        { lift: 'Front Squat', action: 'replace', replacedBy: 'Box Squat' },
      ]],
      [1, [{ lift: 'Chin-up', action: 'add' }]],
    ]);
  });
});

describe('PrismaWorkoutLiftOverrideRepository.upsertOverride', () => {
  function makeWritablePrisma() {
    const deleteMany = jest.fn().mockReturnValue('delete-op');
    const create = jest.fn().mockReturnValue('create-op');
    const $transaction = jest.fn().mockResolvedValue([]);
    const prisma = { workoutLiftOverride: { deleteMany, create }, $transaction } as unknown as PrismaClient;
    return { prisma, deleteMany, create, $transaction };
  }

  it('saves a later add as a new row of its occurrence, deleting only that occurrence’s remove (#1109, #1637)', async () => {
    const { prisma, deleteMany, create, $transaction } = makeWritablePrisma();

    await new PrismaWorkoutLiftOverrideRepository(prisma, USER).upsertOverride('5-3-1', 2, 7, {
      lift: 'Squat',
      action: 'add',
      occurrence: 1,
    });

    // The lift's earlier adds stay; a remove of this occurrence is what the add restores.
    expect(deleteMany).toHaveBeenCalledWith({
      where: {
        userId: USER,
        program: '5-3-1',
        macrocycleNum: 2,
        workoutNum: 7,
        lift: 'Squat',
        action: { in: ['remove'] },
        occurrence: 1,
      },
    });
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: 'add', occurrence: 1 }) });
    expect($transaction).toHaveBeenCalledWith(['delete-op', 'create-op']);
  });

  it('removes one occurrence of a lift, deleting that occurrence’s add only (#1637)', async () => {
    const { prisma, deleteMany, create } = makeWritablePrisma();

    await new PrismaWorkoutLiftOverrideRepository(prisma, USER).upsertOverride('5-3-1', 2, 7, {
      lift: 'Chin-up',
      action: 'remove',
      occurrence: 1,
    });

    // The add of the first Chin-up (occurrence 0) survives.
    expect(deleteMany).toHaveBeenCalledWith({
      where: {
        userId: USER,
        program: '5-3-1',
        macrocycleNum: 2,
        workoutNum: 7,
        lift: 'Chin-up',
        action: { in: ['add', 'remove'] },
        occurrence: 1,
      },
    });
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: 'remove', occurrence: 1 }) });
  });

  it('reports a racing add of the same occurrence as a conflict rather than overwriting it (#1109)', async () => {
    const { prisma, $transaction } = makeWritablePrisma();
    $transaction.mockRejectedValue(
      new PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' }),
    );

    await expect(
      new PrismaWorkoutLiftOverrideRepository(prisma, USER).upsertOverride('5-3-1', 2, 7, {
        lift: 'Squat',
        action: 'add',
        occurrence: 1,
      }),
    ).rejects.toBeInstanceOf(LiftOverrideConflictError);
  });

  it('re-creates the lift’s row in one transaction, so a re-saved override sorts last (issue #1014)', async () => {
    // An in-place update would keep the row's original createdAt: redoing a swap
    // after undoing it would then sort before the undo and change nothing.
    const { prisma, deleteMany, create, $transaction } = makeWritablePrisma();

    await new PrismaWorkoutLiftOverrideRepository(prisma, USER).upsertOverride('5-3-1', 2, 7, {
      lift: 'Squat',
      action: 'replace',
      replacedBy: 'Front Squat',
      replacedByOccurrence: 1,
    });

    // Only the lift occurrence's replace: a replace keeps the lift's add (#1026), and another
    // occurrence's replace (#1637).
    expect(deleteMany).toHaveBeenCalledWith({
      where: {
        userId: USER,
        program: '5-3-1',
        macrocycleNum: 2,
        workoutNum: 7,
        lift: 'Squat',
        action: { in: ['replace'] },
        occurrence: 0,
      },
    });
    expect(create).toHaveBeenCalledWith({
      data: {
        userId: USER,
        program: '5-3-1',
        macrocycleNum: 2,
        workoutNum: 7,
        lift: 'Squat',
        action: 'replace',
        replacedBy: 'Front Squat',
        occurrence: 0,
        // The occurrence the slot became, stored so replay can't renumber it (#1637).
        replacedByOccurrence: 1,
      },
    });
    // Both writes go through one batch transaction, delete first.
    expect($transaction).toHaveBeenCalledWith(['delete-op', 'create-op']);
  });

  it('replaces a lift’s add or remove, which are one kind, and leaves its replace (#1026)', async () => {
    const { prisma, deleteMany } = makeWritablePrisma();
    const repo = new PrismaWorkoutLiftOverrideRepository(prisma, USER);

    await repo.upsertOverride('5-3-1', 2, 7, { lift: 'Chin-up', action: 'add' });
    await repo.upsertOverride('5-3-1', 2, 7, { lift: 'Chin-up', action: 'remove' });

    const kind = { in: ['add', 'remove'] };
    const where = { userId: USER, program: '5-3-1', macrocycleNum: 2, workoutNum: 7, lift: 'Chin-up', action: kind, occurrence: 0 };
    expect(deleteMany).toHaveBeenNthCalledWith(1, { where });
    expect(deleteMany).toHaveBeenNthCalledWith(2, { where });
  });
});

describe('PrismaWorkoutLiftOverrideRepository.restoreOccurrence', () => {
  it('deletes only that occurrence’s remove (#1637)', async () => {
    const deleteMany = jest.fn().mockResolvedValue({ count: 1 });
    const prisma = { workoutLiftOverride: { deleteMany } } as unknown as PrismaClient;

    await new PrismaWorkoutLiftOverrideRepository(prisma, USER).restoreOccurrence('5-3-1', 2, 7, 'Chin-up', 1);

    expect(deleteMany).toHaveBeenCalledWith({
      where: { userId: USER, program: '5-3-1', macrocycleNum: 2, workoutNum: 7, lift: 'Chin-up', action: 'remove', occurrence: 1 },
    });
  });
});

describe('PrismaWorkoutLiftOverrideRepository.dropOverrides', () => {
  it('deletes the rows named, matched by lift, action and occurrence (#1788)', async () => {
    const deleteMany = jest.fn().mockResolvedValue({ count: 2 });
    const prisma = { workoutLiftOverride: { deleteMany } } as unknown as PrismaClient;

    await new PrismaWorkoutLiftOverrideRepository(prisma, USER).dropOverrides('5-3-1', 2, 7, [
      { lift: 'Dips', action: 'add' },
      { lift: 'Dips', action: 'replace', replacedBy: 'Chin-up', occurrence: 1 },
    ]);

    expect(deleteMany).toHaveBeenCalledWith({
      where: {
        userId: USER, program: '5-3-1', macrocycleNum: 2, workoutNum: 7,
        OR: [
          { lift: 'Dips', action: 'add', occurrence: 0 },
          { lift: 'Dips', action: 'replace', occurrence: 1 },
        ],
      },
    });
  });

  it('deletes nothing for no rows', async () => {
    const deleteMany = jest.fn();
    const prisma = { workoutLiftOverride: { deleteMany } } as unknown as PrismaClient;

    await new PrismaWorkoutLiftOverrideRepository(prisma, USER).dropOverrides('5-3-1', 2, 7, []);

    expect(deleteMany).not.toHaveBeenCalled();
  });
});

describe('PrismaWorkoutLiftOverrideRepository.lockOverrides', () => {
  it('takes the user’s transaction-scoped override lock (#1637)', async () => {
    const $queryRaw = jest.fn().mockResolvedValue([{}]);
    // A request-scoped transaction client: no $transaction of its own.
    const prisma = { $queryRaw } as unknown as PrismaClient;

    await new PrismaWorkoutLiftOverrideRepository(prisma, USER).lockOverrides();

    const [strings, ...values] = $queryRaw.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
    expect(strings.join('?')).toContain('pg_advisory_xact_lock(hashtextextended(?, ?))');
    expect(values).toEqual([USER, LIFT_OVERRIDE_LOCK_NAMESPACE]);
  });
});
