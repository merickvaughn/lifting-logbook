import { unfinishedNotificationContent, unfinishedWorkoutMessage, unfinishedWorkoutNum } from './unfinishedWorkout';

// spec: requirement-334
describe('unfinishedWorkoutNum (#3395)', () => {
  it('picks a started workout that is not finished', () => {
    expect(unfinishedWorkoutNum({ completedWorkoutNums: [1, 2], endedWorkoutNums: [1], skippedWorkoutNums: [] })).toBe(2);
  });

  it('picks the latest of several, whatever order they come in', () => {
    expect(unfinishedWorkoutNum({ completedWorkoutNums: [4, 1, 3], endedWorkoutNums: [], skippedWorkoutNums: [] })).toBe(4);
  });

  it('returns null when every started workout is finished', () => {
    expect(unfinishedWorkoutNum({ completedWorkoutNums: [1, 2], endedWorkoutNums: [2, 1], skippedWorkoutNums: [] })).toBeNull();
  });

  it('never picks a skipped workout', () => {
    expect(unfinishedWorkoutNum({ completedWorkoutNums: [1, 3], endedWorkoutNums: [1], skippedWorkoutNums: [3] })).toBeNull();
  });

  it('returns null with nothing logged', () => {
    expect(unfinishedWorkoutNum({ completedWorkoutNums: [], endedWorkoutNums: [], skippedWorkoutNums: [] })).toBeNull();
  });

  it('returns null from an API without the finished list, which cannot tell', () => {
    expect(unfinishedWorkoutNum({ completedWorkoutNums: [1], skippedWorkoutNums: [] })).toBeNull();
  });
});

describe('unfinishedWorkoutMessage', () => {
  it('names the workout', () => {
    expect(unfinishedWorkoutMessage(7)).toBe("Workout 7 isn't finished.");
  });
});

describe('unfinishedNotificationContent', () => {
  it('says how many sets are left', () => {
    expect(unfinishedNotificationContent(3, 4)).toEqual({
      title: "Workout 3 isn't finished.",
      body: '4 sets are left to log. Tap to go back to it.',
    });
    expect(unfinishedNotificationContent(3, 1).body).toBe('1 set is left to log. Tap to go back to it.');
  });

  it('says only Finish workout is left once every set is logged', () => {
    expect(unfinishedNotificationContent(3, 0).body).toBe('Every set is logged. Tap to go back and finish it.');
  });
});
