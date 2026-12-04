import { proposeMaxReset, setWeightAsMax, type FinishedLift } from '@src/core';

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

describe('proposeMaxReset — the Finish workout reset offer (#1580)', () => {
  it('offers the weight plus the increment when a changed weight hit its target', () => {
    expect(proposeMaxReset(squat({ logged: logged([210, 5], [210, 5], [210, 5]) }))).toEqual({
      lift: 'Back Squat',
      currentMax: 200,
      proposedMax: 215,
      topWeight: 210,
      targetHit: true,
    });
  });

  it('offers the weight itself when the target was missed', () => {
    expect(proposeMaxReset(squat({ logged: logged([210, 5], [210, 4], [210, 3]) }))).toEqual({
      lift: 'Back Squat',
      currentMax: 200,
      proposedMax: 210,
      topWeight: 210,
      targetHit: false,
    });
  });

  it('reads the weight through the load share, floored to the increment', () => {
    const lift = squat({
      loadShare: 0.8,
      trainingMax: 240,
      planned: [{ setNum: 1, weight: 200 }],
      logged: logged([200, 3]),
      added: true,
    });
    expect(proposeMaxReset(lift)).toEqual({
      lift: 'Back Squat',
      currentMax: 240,
      proposedMax: 250,
      topWeight: 200,
      targetHit: false,
    });
    // 203 / 0.8 = 253.75, which floors to 250 at a 5 lb increment.
    expect(proposeMaxReset({ ...lift, logged: logged([203, 3]) })?.proposedMax).toBe(250);
    expect(setWeightAsMax(203, 0.8, 5)).toBe(250);
  });

  it('offers nothing for a lift logged as planned', () => {
    expect(proposeMaxReset(squat())).toBeNull();
  });

  it('offers nothing when the proposal is the max the lift already has', () => {
    // 205 missed reads as 205; with a 205 max, Yes and No would be the same answer.
    expect(proposeMaxReset(squat({ trainingMax: 205, logged: logged([205, 4], [205, 4], [205, 4]) }))).toBeNull();
    // An added lift answered Yes on an earlier visit: its max already followed the sets.
    expect(proposeMaxReset(squat({ added: true, trainingMax: 205, logged: logged([200, 5]) }))).toBeNull();
  });

  it('offers nothing for a type that reads no rep target, or a lift with no max or target', () => {
    const changed = { logged: logged([210, 5], [210, 5], [210, 5]) };
    for (const type of ['percent_wave', 'manual', 'rpe'] as const) {
      expect(proposeMaxReset(squat({ ...changed, type }))).toBeNull();
    }
    expect(proposeMaxReset(squat({ ...changed, trainingMax: null }))).toBeNull();
    expect(proposeMaxReset(squat({ ...changed, target: null }))).toBeNull();
    expect(proposeMaxReset(squat({ added: true, logged: [] }))).toBeNull();
  });

  it('reads an extra set at a heavier weight as the top weight', () => {
    const lift = squat({ logged: [...squat().logged, { setNum: 4, weight: 225, reps: 3 }] });
    expect(proposeMaxReset(lift)).toEqual({
      lift: 'Back Squat',
      currentMax: 200,
      proposedMax: 225,
      topWeight: 225,
      targetHit: false,
    });
  });

  it('offers a lift added for the day, logged at any weight', () => {
    const lift = squat({ added: true, planned: logged([200, 5]), logged: logged([200, 5]) });
    expect(proposeMaxReset(lift)).toEqual({
      lift: 'Back Squat',
      currentMax: 200,
      proposedMax: 205,
      topWeight: 200,
      targetHit: true,
    });
  });

  it('reads only the sets at the top weight for the target', () => {
    // The lighter back-off set missed; the heavier sets hit.
    const lift = squat({ logged: logged([210, 5], [210, 5], [180, 3]) });
    expect(proposeMaxReset(lift)).toMatchObject({ topWeight: 210, targetHit: true, proposedMax: 215 });
  });
});
