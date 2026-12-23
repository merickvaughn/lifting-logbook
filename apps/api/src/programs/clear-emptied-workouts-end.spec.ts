import { liftRecordNaturalKey } from '@lifting-logbook/core';
import { InMemoryWorkoutEndMarkRepository } from '../adapters/in-memory/workout-end-mark.adapter';
import { clearEmptiedWorkoutsEnd } from './import-handlers';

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
