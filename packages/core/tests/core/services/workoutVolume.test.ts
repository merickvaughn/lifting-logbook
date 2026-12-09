import { liftIdFor, workoutVolumeSlots, type LoggedSetGroup } from '@src/core';

const DAY = [
  { lift: 'Back Squat', sets: 3 },
  { lift: 'Bench Press', sets: 4 },
];
const logged = (lift: string, sets: number, occurrence = 0, inComplex = false): LoggedSetGroup => ({
  lift,
  occurrence,
  inComplex,
  sets,
});

// #1019: one workout's planned and done sets once its lift overrides apply.
describe('workoutVolumeSlots', () => {
  it('plans the day as written and counts what was logged, with no overrides', () => {
    expect(workoutVolumeSlots(2, DAY, [], [logged('Back Squat', 3)])).toEqual({
      planned: [
        { week: 2, lift: 'Back Squat', sets: 3 },
        { week: 2, lift: 'Bench Press', sets: 4 },
      ],
      done: [{ week: 2, lift: 'Back Squat', sets: 3 }],
      lifts: [
        { lift: 'Back Squat', row: DAY[0] },
        { lift: 'Bench Press', row: DAY[1] },
      ],
    });
  });

  it('drops a removed lift from both, but keeps its sets logged in a complex', () => {
    const { planned, done } = workoutVolumeSlots(
      1,
      DAY,
      [{ lift: 'Bench Press', action: 'remove' }],
      [logged('Bench Press', 2), logged('Bench Press', 1, 0, true)],
    );
    expect(planned).toEqual([{ week: 1, lift: 'Back Squat', sets: 3 }]);
    expect(done).toEqual([{ week: 1, lift: 'Bench Press', sets: 1 }]);
  });

  it('plans a replacement with its slot’s sets, and counts sets logged before the swap for it', () => {
    const { planned, done } = workoutVolumeSlots(
      1,
      DAY,
      [{ lift: 'Back Squat', action: 'replace', replacedBy: 'Front Squat' }],
      [logged('Back Squat', 2), logged('Front Squat', 1)],
    );
    expect(planned).toEqual([
      { week: 1, lift: 'Front Squat', sets: 3 },
      { week: 1, lift: 'Bench Press', sets: 4 },
    ]);
    expect(done).toEqual([
      { week: 1, lift: 'Front Squat', sets: 2 },
      { week: 1, lift: 'Front Squat', sets: 1 },
    ]);
  });

  it('follows a swap for a set stored under the lift’s catalog id', () => {
    const { done } = workoutVolumeSlots(
      1,
      DAY,
      [{ lift: 'Back Squat', action: 'replace', replacedBy: 'Front Squat' }],
      [logged(liftIdFor('Back Squat'), 2)],
    );
    expect(done).toEqual([{ week: 1, lift: 'Front Squat', sets: 2 }]);
  });

  it('plans no sets for an added lift, and counts it once logged', () => {
    const { planned, done } = workoutVolumeSlots(
      1,
      DAY,
      [{ lift: 'Barbell Row', action: 'add' }],
      [logged('Barbell Row', 3)],
    );
    expect(planned.map((s) => s.lift)).toEqual(['Back Squat', 'Bench Press']);
    expect(done).toEqual([{ week: 1, lift: 'Barbell Row', sets: 3 }]);
  });

  it('applies an override to a complex row as stored, and counts it by the name given', () => {
    const day = [
      { lift: 'complex:c-bear', sets: 2 },
      { lift: 'Bench Press', sets: 4 },
    ];
    const name = (lift: string) => (lift === 'complex:c-bear' ? 'Bear' : lift);
    const removed = workoutVolumeSlots(1, day, [{ lift: 'complex:c-bear', action: 'remove' }], [], name);
    expect(removed.planned).toEqual([{ week: 1, lift: 'Bench Press', sets: 4 }]);
    expect(removed.lifts.map((l) => l.lift)).toEqual(['Bench Press']);

    const swapped = workoutVolumeSlots(
      1,
      day,
      [{ lift: 'complex:c-bear', action: 'replace', replacedBy: 'Deadlift' }],
      [logged('Deadlift', 1)],
      name,
    );
    expect(swapped.planned).toEqual([
      { week: 1, lift: 'Deadlift', sets: 2 },
      { week: 1, lift: 'Bench Press', sets: 4 },
    ]);
    expect(swapped.done).toEqual([{ week: 1, lift: 'Deadlift', sets: 1 }]);
    expect(swapped.lifts[0]).toEqual({ lift: 'Deadlift', row: day[0] });

    const kept = workoutVolumeSlots(1, day, [], [], name);
    expect(kept.planned[0]).toEqual({ week: 1, lift: 'Bear', sets: 2 });
  });
});
