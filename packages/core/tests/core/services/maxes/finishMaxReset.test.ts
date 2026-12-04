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

describe('proposeMaxReset — the weight each set was offered at (#1609)', () => {
  /** Today's plan, rebuilt from a max moved to 210 since the sets were logged against 200. */
  const moved = [1, 2, 3].map((setNum) => ({ setNum, weight: 210 }));
  const offered = (weight: number, reps: number, plannedWeight: number, setNum: number) => ({
    setNum,
    weight,
    reps,
    plannedWeight,
  });

  it('reads sets logged at the weight they were offered at as unchanged, whatever the plan is now', () => {
    const lift = squat({ trainingMax: 210, planned: moved, logged: [1, 2, 3].map((n) => offered(200, 5, 200, n)) });
    expect(proposeMaxReset(lift)).toBeNull();
  });

  it('reads a set logged at the plan now but not at its offer as changed', () => {
    const lift = squat({
      trainingMax: 210,
      planned: moved,
      logged: [offered(200, 5, 200, 1), offered(200, 5, 200, 2), offered(210, 5, 200, 3)],
    });
    expect(proposeMaxReset(lift)).toMatchObject({ topWeight: 210, targetHit: true, proposedMax: 215 });
  });

  it('reads a bodyweight set at its stored offer whatever the body weight is now', () => {
    // Offered +20 at a 180 body weight; today's 185 would make the plan +15.
    const lift = squat({
      lift: 'Dips',
      target: 8,
      bodyWeight: 185,
      logged: [1, 2, 3].map((n) => offered(20, 8, 20, n)),
    });
    expect(proposeMaxReset(lift)).toBeNull();
  });

  it('compares a set with no stored offer with today’s plan', () => {
    const lift = squat({
      trainingMax: 210,
      planned: moved,
      logged: [offered(210, 5, 210, 1), { setNum: 2, weight: 200, reps: 5 }],
    });
    expect(proposeMaxReset(lift)).not.toBeNull();
  });
});

describe('proposeMaxReset — a bodyweight lift, in total load (#1608)', () => {
  /** Dips planned at 3 × 8 @ 200 total against a 200 max, with a 180 lb body weight: +20 added. */
  function dips(overrides: Partial<FinishedLift> = {}): FinishedLift {
    return squat({
      lift: 'Dips',
      target: 8,
      bodyWeight: 180,
      logged: logged([20, 8], [20, 8], [20, 8]),
      ...overrides,
    });
  }

  it('reads the added load logged plus the body weight', () => {
    expect(proposeMaxReset(dips({ logged: logged([30, 8], [30, 8], [30, 8]) }))).toEqual({
      lift: 'Dips',
      currentMax: 200,
      proposedMax: 215,
      topWeight: 210,
      targetHit: true,
      bodyweight: { bodyWeight: 180, addedWeight: 30 },
    });
  });

  it('offers nothing for sets logged at the planned added load', () => {
    expect(proposeMaxReset(dips())).toBeNull();
  });

  it('offers nothing at the plan with a body weight entered in kg', () => {
    // 81.8 kg is 180.3389… lbs: the logger offers 200 − that, rounded for display, as +19.66.
    const bodyWeight = 81.8 * 2.20462;
    expect(proposeMaxReset(dips({ bodyWeight, logged: logged([19.66, 8], [19.66, 8], [19.66, 8]) }))).toBeNull();
    expect(proposeMaxReset(dips({ bodyWeight, logged: logged([29.66, 8], [29.66, 8], [29.66, 8]) }))).toMatchObject({
      topWeight: 210,
      proposedMax: 215,
    });
  });

  it('reads a plan lighter than the body weight as no added load', () => {
    // Planned at 170 total with a 180 body weight: the logger offers +0.
    const planned = [1, 2, 3].map((setNum) => ({ setNum, weight: 170 }));
    expect(proposeMaxReset(dips({ trainingMax: 170, planned, logged: logged([0, 8], [0, 8], [0, 8]) }))).toBeNull();
  });

  it('reads a missed target at the total load', () => {
    expect(proposeMaxReset(dips({ logged: logged([30, 8], [30, 6], [30, 5]) }))).toMatchObject({
      topWeight: 210,
      targetHit: false,
      proposedMax: 210,
    });
  });
});
