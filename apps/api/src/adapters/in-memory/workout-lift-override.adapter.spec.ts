import { LiftOverrideConflictError } from '../../ports/errors';
import { InMemoryWorkoutLiftOverrideRepository } from './workout-lift-override.adapter';

const W = ['5-3-1', 2, 7] as const;

describe('InMemoryWorkoutLiftOverrideRepository', () => {
  it('keeps the first add when the lift is added again, as a later occurrence (#1109)', async () => {
    const repo = new InMemoryWorkoutLiftOverrideRepository();
    await repo.upsertOverride(...W, { lift: 'Chin-up', action: 'add' });
    await repo.upsertOverride(...W, { lift: 'Chin-up', action: 'replace', replacedBy: 'Pull-up' });
    await repo.upsertOverride(...W, { lift: 'Chin-up', action: 'add', occurrence: 1 });

    expect(await repo.getOverrides(...W)).toEqual([
      { lift: 'Chin-up', action: 'add' },
      { lift: 'Chin-up', action: 'replace', replacedBy: 'Pull-up' },
      { lift: 'Chin-up', action: 'add', occurrence: 1 },
    ]);
  });

  it('a replace or remove of the second occurrence keeps the first occurrence’s rows (#1637)', async () => {
    const repo = new InMemoryWorkoutLiftOverrideRepository();
    await repo.upsertOverride(...W, { lift: 'Chin-up', action: 'add' });
    await repo.upsertOverride(...W, { lift: 'Chin-up', action: 'replace', replacedBy: 'Pull-up' });
    await repo.upsertOverride(...W, { lift: 'Chin-up', action: 'add', occurrence: 1 });
    await repo.upsertOverride(...W, { lift: 'Chin-up', action: 'replace', replacedBy: 'Face Pulls', occurrence: 1 });
    await repo.upsertOverride(...W, { lift: 'Chin-up', action: 'remove', occurrence: 1 });

    expect(await repo.getOverrides(...W)).toEqual([
      { lift: 'Chin-up', action: 'add' },
      { lift: 'Chin-up', action: 'replace', replacedBy: 'Pull-up' },
      { lift: 'Chin-up', action: 'replace', replacedBy: 'Face Pulls', occurrence: 1 },
      { lift: 'Chin-up', action: 'remove', occurrence: 1 },
    ]);
  });

  it('rejects an add of an occurrence already stored, rather than overwriting it (#1109)', async () => {
    const repo = new InMemoryWorkoutLiftOverrideRepository();
    await repo.upsertOverride(...W, { lift: 'Squat', action: 'add', occurrence: 1 });

    await expect(repo.upsertOverride(...W, { lift: 'Squat', action: 'add', occurrence: 1 })).rejects.toBeInstanceOf(
      LiftOverrideConflictError,
    );
    expect(await repo.getOverrides(...W)).toEqual([{ lift: 'Squat', action: 'add', occurrence: 1 }]);
  });

  it('restores each add occurrence, and a row from before #1109 as occurrence 0 (#1109)', async () => {
    const repo = new InMemoryWorkoutLiftOverrideRepository();
    const row = (fields: Record<string, unknown>) => ({ program: '5-3-1', macrocycleNum: 2, workoutNum: 7, ...fields });

    const added = repo.restoreTraining([
      row({ lift: 'Chin-up', action: 'add' }),
      row({ lift: 'Chin-up', action: 'add', occurrence: 0 }),
      row({ lift: 'Chin-up', action: 'add', occurrence: 1 }),
    ]);

    expect(added).toBe(2);
    expect(await repo.getOverrides(...W)).toEqual([
      { lift: 'Chin-up', action: 'add' },
      { lift: 'Chin-up', action: 'add', occurrence: 1 },
    ]);
  });

  it('keeps one answer to a duplicate: the later of combine and keep (#1109)', async () => {
    const repo = new InMemoryWorkoutLiftOverrideRepository();
    await repo.upsertOverride(...W, { lift: 'Squat', action: 'combine' });
    await repo.upsertOverride(...W, { lift: 'Squat', action: 'keep' });

    expect(await repo.getOverrides(...W)).toEqual([{ lift: 'Squat', action: 'keep' }]);
  });

  it('keeps a lift’s add when the lift is replaced (#1026)', async () => {
    // Replacing an added lift used to overwrite its add, leaving the replace
    // with no lift to swap: neither lift was planned.
    const repo = new InMemoryWorkoutLiftOverrideRepository();
    await repo.upsertOverride(...W, { lift: 'Chin-up', action: 'add' });
    await repo.upsertOverride(...W, { lift: 'Chin-up', action: 'replace', replacedBy: 'Pull-up' });

    expect(await repo.getOverrides(...W)).toEqual([
      { lift: 'Chin-up', action: 'add' },
      { lift: 'Chin-up', action: 'replace', replacedBy: 'Pull-up' },
    ]);
  });

  it('keeps a lift’s replace when the lift is then added', async () => {
    // Squat swapped for Front Squat, then Squat added back: the add used to
    // overwrite the replace, undoing the swap.
    const repo = new InMemoryWorkoutLiftOverrideRepository();
    await repo.upsertOverride(...W, { lift: 'Squat', action: 'replace', replacedBy: 'Front Squat' });
    await repo.upsertOverride(...W, { lift: 'Squat', action: 'add' });

    expect(await repo.getOverrides(...W)).toEqual([
      { lift: 'Squat', action: 'replace', replacedBy: 'Front Squat' },
      { lift: 'Squat', action: 'add' },
    ]);
  });

  it('replaces the lift’s override of the same kind, moving it to the end (#1014)', async () => {
    const repo = new InMemoryWorkoutLiftOverrideRepository();
    await repo.upsertOverride(...W, { lift: 'Chin-up', action: 'add' });
    await repo.upsertOverride(...W, { lift: 'Squat', action: 'replace', replacedBy: 'Front Squat' });
    await repo.upsertOverride(...W, { lift: 'Chin-up', action: 'replace', replacedBy: 'Pull-up' });
    // A remove and an add are one kind: whether the workout has the lift.
    await repo.upsertOverride(...W, { lift: 'Chin-up', action: 'remove' });
    // A lift keeps one replace.
    await repo.upsertOverride(...W, { lift: 'Squat', action: 'replace', replacedBy: 'Box Squat' });

    expect(await repo.getOverrides(...W)).toEqual([
      { lift: 'Chin-up', action: 'replace', replacedBy: 'Pull-up' },
      { lift: 'Chin-up', action: 'remove' },
      { lift: 'Squat', action: 'replace', replacedBy: 'Box Squat' },
    ]);
  });

  it('restores one occurrence by deleting only its remove (#1637)', async () => {
    const repo = new InMemoryWorkoutLiftOverrideRepository();
    await repo.upsertOverride(...W, { lift: 'Chin-up', action: 'remove', occurrence: 1 });
    await repo.upsertOverride(...W, { lift: 'Chin-up', action: 'remove' });
    await repo.upsertOverride(...W, { lift: 'Chin-up', action: 'replace', replacedBy: 'Pull-up', occurrence: 1 });

    await repo.restoreOccurrence(...W, 'Chin-up', 1);

    expect(await repo.getOverrides(...W)).toEqual([
      { lift: 'Chin-up', action: 'remove' },
      { lift: 'Chin-up', action: 'replace', replacedBy: 'Pull-up', occurrence: 1 },
    ]);
  });

  it('drops only the rows named, matched by lift, action and occurrence (#1788)', async () => {
    const repo = new InMemoryWorkoutLiftOverrideRepository();
    await repo.upsertOverride(...W, { lift: 'Dips', action: 'add' });
    await repo.upsertOverride(...W, { lift: 'Dips', action: 'add', occurrence: 1 });
    await repo.upsertOverride(...W, { lift: 'Dips', action: 'replace', replacedBy: 'Chin-up', replacedByOccurrence: 0 });

    await repo.dropOverrides(...W, [
      { lift: 'Dips', action: 'add' },
      { lift: 'Dips', action: 'replace', replacedBy: 'Chin-up' },
    ]);

    expect(await repo.getOverrides(...W)).toEqual([{ lift: 'Dips', action: 'add', occurrence: 1 }]);
  });

  it('deletes every override of one occurrence of a lift, of either kind, leaving its other occurrences (#1778)', async () => {
    const repo = new InMemoryWorkoutLiftOverrideRepository();
    await repo.upsertOverride(...W, { lift: 'Chin-up', action: 'add' });
    await repo.upsertOverride(...W, { lift: 'Chin-up', action: 'replace', replacedBy: 'Pull-up' });
    await repo.upsertOverride(...W, { lift: 'Chin-up', action: 'add', occurrence: 1 });
    await repo.upsertOverride(...W, { lift: 'Face Pulls', action: 'add' });

    await repo.deleteOverride(...W, 'Chin-up', 0);

    expect(await repo.getOverrides(...W)).toEqual([
      { lift: 'Chin-up', action: 'add', occurrence: 1 },
      { lift: 'Face Pulls', action: 'add' },
    ]);
  });

  it("reads one macrocycle's overrides by workout, leaving other macrocycles, programs and emptied workouts out (#1028)", async () => {
    const repo = new InMemoryWorkoutLiftOverrideRepository();
    await repo.upsertOverride('5-3-1', 2, 7, { lift: 'Squat', action: 'replace', replacedBy: 'Front Squat' });
    await repo.upsertOverride('5-3-1', 2, 7, { lift: 'Front Squat', action: 'replace', replacedBy: 'Box Squat' });
    await repo.upsertOverride('5-3-1', 2, 8, { lift: 'Dips', action: 'add' });
    await repo.deleteOverride('5-3-1', 2, 8, 'Dips', 0);
    await repo.upsertOverride('5-3-1', 3, 7, { lift: 'Dips', action: 'add' });
    await repo.upsertOverride('leangains', 2, 7, { lift: 'Dips', action: 'add' });

    expect([...(await repo.getOverridesForMacrocycle('5-3-1', 2))]).toEqual([
      [7, await repo.getOverrides('5-3-1', 2, 7)],
    ]);
  });
});
