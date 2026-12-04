import { proposeMaxResets, setWeightAsMax, type FinishedLift } from '@src/core';

/** A linear squat planned at 3 × 5 @ 200 against a 200 max, logged as planned unless overridden. */
function squat(overrides: Partial<FinishedLift> = {}): FinishedLift {
  const planned = [1, 2, 3].map((setNum) => ({ setNum, weight: 200 }));
  return {
    lift: 'Back Squat',
    type: 'linear',
    target: 5,
    increment: 5,
    loadShare: 1,
    trainingMax: 200,
    added: false,
    planned,
    logged: planned.map((p) => ({ ...p, reps: 5 })),
    ...overrides,
  };
}

const logged = (...sets: [weight: number, reps: number][]) =>
  sets.map(([weight, reps], i) => ({ setNum: i + 1, weight, reps }));

describe('proposeMaxResets — the Finish workout reset offer (#1580)', () => {
  it('offers the weight plus the increment when a changed weight hit its target', () => {
    expect(proposeMaxResets([squat({ logged: logged([210, 5], [210, 5], [210, 5]) })])).toEqual([
      { lift: 'Back Squat', currentMax: 200, proposedMax: 215, topWeight: 210, targetHit: true },
    ]);
  });

  it('offers the weight itself when the target was missed', () => {
    expect(proposeMaxResets([squat({ logged: logged([210, 5], [210, 4], [210, 3]) })])).toEqual([
      { lift: 'Back Squat', currentMax: 200, proposedMax: 210, topWeight: 210, targetHit: false },
    ]);
  });

  it('reads the weight through the load share, floored to the increment', () => {
    const lift = squat({
      loadShare: 0.8,
      trainingMax: 250,
      planned: [{ setNum: 1, weight: 200 }],
      logged: logged([200, 3]),
      added: true,
    });
    expect(proposeMaxResets([lift])).toEqual([
      { lift: 'Back Squat', currentMax: 250, proposedMax: 250, topWeight: 200, targetHit: false },
    ]);
    // 203 / 0.8 = 253.75, which floors to 250 at a 5 lb increment.
    expect(proposeMaxResets([{ ...lift, logged: logged([203, 3]) }])[0]?.proposedMax).toBe(250);
    expect(setWeightAsMax(203, 0.8, 5)).toBe(250);
  });

  it('offers nothing for a lift logged as planned', () => {
    expect(proposeMaxResets([squat()])).toEqual([]);
  });

  it('offers nothing for a type that reads no rep target, or a lift with no max or target', () => {
    const changed = { logged: logged([210, 5], [210, 5], [210, 5]) };
    for (const type of ['percent_wave', 'manual', 'rpe'] as const) {
      expect(proposeMaxResets([squat({ ...changed, type })])).toEqual([]);
    }
    expect(proposeMaxResets([squat({ ...changed, trainingMax: null })])).toEqual([]);
    expect(proposeMaxResets([squat({ ...changed, target: null })])).toEqual([]);
    expect(proposeMaxResets([squat({ added: true, logged: [] })])).toEqual([]);
  });

  it('reads an extra set at a heavier weight as the top weight', () => {
    const lift = squat({ logged: [...squat().logged, { setNum: 4, weight: 225, reps: 3 }] });
    expect(proposeMaxResets([lift])).toEqual([
      { lift: 'Back Squat', currentMax: 200, proposedMax: 225, topWeight: 225, targetHit: false },
    ]);
  });

  it('offers a lift added for the day, logged at any weight', () => {
    const lift = squat({ added: true, planned: logged([200, 5]), logged: logged([200, 5]) });
    expect(proposeMaxResets([lift])).toEqual([
      { lift: 'Back Squat', currentMax: 200, proposedMax: 205, topWeight: 200, targetHit: true },
    ]);
  });

  it('reads only the sets at the top weight for the target', () => {
    // The lighter back-off set missed; the heavier sets hit.
    const lift = squat({ logged: logged([210, 5], [210, 5], [180, 3]) });
    expect(proposeMaxResets([lift])[0]).toMatchObject({ topWeight: 210, targetHit: true, proposedMax: 215 });
  });

  it('keeps the order given and leaves unchanged lifts out', () => {
    const bench = squat({ lift: 'Bench Press', trainingMax: 150, logged: logged([140, 5], [140, 5], [140, 5]) });
    const rows = proposeMaxResets([squat(), bench, squat({ lift: 'Deadlift', logged: logged([220, 5]) })]);
    expect(rows.map((r) => r.lift)).toEqual(['Bench Press', 'Deadlift']);
  });
});
