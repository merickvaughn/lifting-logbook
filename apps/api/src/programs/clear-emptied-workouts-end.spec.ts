import { liftRecordNaturalKey } from '@lifting-logbook/core';
import { NON_CYCLE_PROGRAM } from '@lifting-logbook/types/values';
import { InMemoryLiftRecordRepository } from '../adapters/in-memory/lift-record.adapter';
import { InMemoryWorkoutEndMarkRepository } from '../adapters/in-memory/workout-end-mark.adapter';
import { clearEmptiedWorkoutsEnd, workoutsImportStarts } from './import-handlers';

// #2850: deleting sets clears the end mark of a workout left with none, in a macrocycle that stays.
describe('clearEmptiedWorkoutsEnd', () => {
  const key = (macrocycleNum: number, workoutNum: number) =>
    liftRecordNaturalKey({ macrocycleNum, workoutNum, date: new Date('2026-12-01T00:00:00Z'), lift: 'Squat', setNum: 1 });

  it('clears the marks of emptied workouts only, keeping a workout that still has sets', async () => {
    const workoutEndMark = new InMemoryWorkoutEndMarkRepository();
    for (const workoutNum of [1, 2, 3]) await workoutEndMark.endWorkout('5-3-1', 2, workoutNum);
    const liftRecord = { getLoggedWorkoutNums: jest.fn().mockResolvedValue(new Set([2])) };

    await clearEmptiedWorkoutsEnd({ liftRecord: liftRecord as never, workoutEndMark }, '5-3-1', [key(2, 1), key(2, 2), 'not-a-key']);

    expect(liftRecord.getLoggedWorkoutNums).toHaveBeenCalledWith('5-3-1', 2);
    // Workout 1 was emptied; 2 still has sets; 3 wasn't touched.
    expect(await workoutEndMark.getEndedForMacrocycle('5-3-1', 2)).toEqual(new Set([2, 3]));
  });
});

// #2850: an import marks ended only the workouts it starts, read before it writes its rows.
describe('workoutsImportStarts', () => {
  const liftRecord = async () => {
    const repo = new InMemoryLiftRecordRepository(new Map());
    await repo.appendLiftRecords('5-3-1', [
      { program: '5-3-1', macrocycleNum: 2, workoutNum: 1, date: new Date('2026-12-01T00:00:00Z'), lift: 'Squat', setNum: 1, weight: 225, reps: 5 },
    ]);
    return repo;
  };
  const row = (macrocycleNum: number, workoutNum: number) => ({ macrocycleNum, workoutNum });

  it('names each workout of the rows once, leaving out those with stored sets', async () => {
    const repos = { liftRecord: await liftRecord() };

    expect(await workoutsImportStarts(repos, '5-3-1', [row(2, 1), row(2, 2), row(2, 2), row(3, 1)])).toEqual([row(2, 2), row(3, 1)]);
  });

  it('names no non-cycle workout, which keeps no mark', async () => {
    const repos = { liftRecord: await liftRecord() };

    expect(await workoutsImportStarts(repos, NON_CYCLE_PROGRAM, [row(0, 5)])).toEqual([]);
  });
});

// #2850: the batch write adds missing marks and keeps the time of one already there.
describe('InMemoryWorkoutEndMarkRepository.endWorkouts', () => {
  it('adds the missing marks and leaves an existing one as it is', async () => {
    const workoutEndMark = new InMemoryWorkoutEndMarkRepository();
    await workoutEndMark.endWorkout('5-3-1', 1, 1);
    const [before] = workoutEndMark.trainingRows();

    await workoutEndMark.endWorkouts('5-3-1', [{ macrocycleNum: 1, workoutNum: 1 }, { macrocycleNum: 1, workoutNum: 2 }, { macrocycleNum: 2, workoutNum: 1 }]);

    expect(await workoutEndMark.getEndedForMacrocycle('5-3-1', 1)).toEqual(new Set([1, 2]));
    expect(await workoutEndMark.getEndedForMacrocycle('5-3-1', 2)).toEqual(new Set([1]));
    expect(workoutEndMark.trainingRows().find((r) => r.macrocycleNum === 1 && r.workoutNum === 1)?.['endedAt']).toBe(before?.['endedAt']);
  });
});
