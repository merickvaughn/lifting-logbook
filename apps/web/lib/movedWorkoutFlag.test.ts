import { claimMovedQuestion, openMovedWorkout } from './movedWorkoutFlag';

// The logger asks about a workout moved into it once (#2790): Back restores it with the flag's props.
describe('the question after a move, asked once per move', () => {
  beforeEach(() => window.sessionStorage.clear());

  it('is claimed once for a workout, and again after the next move into it', () => {
    expect(claimMovedQuestion('mc-3', 2)).toBe(true);
    expect(claimMovedQuestion('mc-3', 2)).toBe(false);
    // Another workout, or the same number in another macrocycle, is its own question.
    expect(claimMovedQuestion('mc-3', 4)).toBe(true);
    expect(claimMovedQuestion('mc-4', 2)).toBe(true);

    const replace = jest.fn();
    openMovedWorkout({ replace }, { macrocycleId: 'mc-3', macrocycleNum: 3, workoutNum: 2 });
    expect(replace).toHaveBeenCalledWith('/macrocycle/3/workout/2?moved=1');
    expect(claimMovedQuestion('mc-3', 2)).toBe(true);
  });

  // fallback-covered-by: this test, for the catch in claimMovedQuestion and openMovedWorkout.
  it('still asks, and still opens the logger, when storage is blocked', () => {
    const blocked = () => {
      throw new Error('SecurityError');
    };
    const get = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked);
    const remove = jest.spyOn(Storage.prototype, 'removeItem').mockImplementation(blocked);
    try {
      expect(claimMovedQuestion('mc-3', 2)).toBe(true);
      expect(claimMovedQuestion('mc-3', 2)).toBe(true);
      const replace = jest.fn();
      openMovedWorkout({ replace }, { macrocycleId: 'mc-3', macrocycleNum: 3, workoutNum: 2 });
      expect(replace).toHaveBeenCalledWith('/macrocycle/3/workout/2?moved=1');
    } finally {
      get.mockRestore();
      remove.mockRestore();
    }
  });
});
