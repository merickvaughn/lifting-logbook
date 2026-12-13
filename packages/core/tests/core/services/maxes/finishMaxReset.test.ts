import {
  proposeComplexMaxReset,
  proposeMaxReset,
  setWeightAsMax,
  type FinishedComplex,
  type FinishedLift,
} from '@src/core';
import type { LastSetPlan } from '@lifting-logbook/types';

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

  it("offers nothing for a capped group's member, which moves by density, as updateMaxes reads it (#2065)", () => {
    expect(proposeMaxReset(squat({ type: 'density', logged: logged([210, 5], [210, 5], [210, 5]) }))).toBeNull();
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

  it("holds each set to its planned set's own target when the row gives them (#1819)", () => {
    const planned = [5, 3, 1].map((reps, i) => ({ setNum: i + 1, weight: 200, reps }));
    const lift = (...reps: number[]) =>
      squat({ target: 1, planned, logged: reps.map((r, i) => ({ setNum: i + 1, weight: 210, reps: r })) });
    expect(proposeMaxReset(lift(5, 3, 1))).toMatchObject({ targetHit: true, proposedMax: 215 });
    // Set 2 fell short of its own 3, though it beat the row's 1.
    expect(proposeMaxReset(lift(5, 2, 1))).toMatchObject({ targetHit: false, proposedMax: 210 });
  });
});

/** A complex with a max of its own of 100, planned at 2 working sets of 100 and logged as planned unless overridden. */
function bear(overrides: Partial<FinishedComplex> = {}): FinishedComplex {
  return {
    trainingMax: 100,
    loadShare: 1,
    increment: 5,
    added: false,
    planned: [100, 100],
    logged: [100, 100, 100, 100],
    ...overrides,
  };
}

describe('proposeComplexMaxReset — the Finish workout complex-max offer (#1594)', () => {
  it('offers the heaviest round as the max when a round was heavier than planned', () => {
    expect(proposeComplexMaxReset(bear({ logged: [100, 100, 115, 115] }))).toEqual({
      currentMax: 100,
      proposedMax: 115,
      topWeight: 115,
    });
  });

  it('offers a lower max for rounds lighter than planned', () => {
    expect(proposeComplexMaxReset(bear({ logged: [90, 90] }))).toEqual({ currentMax: 100, proposedMax: 90, topWeight: 90 });
  });

  it('offers nothing for rounds at the planned weight', () => {
    expect(proposeComplexMaxReset(bear())).toBeNull();
  });

  it('offers nothing for rounds at a planned weight that would read back as another max', () => {
    // 65% of 103 plans 65 lbs, which reads back as 100: logged as planned, so nothing to offer.
    const planned = bear({ trainingMax: 103, loadShare: 0.65, planned: [65], logged: [65, 65] });
    expect(setWeightAsMax(65, 0.65, 5)).toBe(100);
    expect(proposeComplexMaxReset(planned)).toBeNull();
  });

  it('offers nothing when the heaviest round was at a planned weight, whatever lighter rounds came before', () => {
    // A build-up round at 45 before two at the planned 65: done to plan, though 65 reads back as 100.
    expect(proposeComplexMaxReset(bear({ trainingMax: 103, loadShare: 0.65, planned: [65], logged: [45, 65, 65] }))).toBeNull();
    expect(proposeComplexMaxReset(bear({ trainingMax: 102.5, planned: [105], logged: [45, 105] }))).toBeNull();
  });

  it('offers nothing for a complex with no max of its own', () => {
    expect(proposeComplexMaxReset(bear({ trainingMax: null, logged: [120, 120] }))).toBeNull();
  });

  it('offers nothing with no rounds logged', () => {
    expect(proposeComplexMaxReset(bear({ logged: [] }))).toBeNull();
  });

  it('reads the heaviest round through the row’s load share, floored to the increment', () => {
    // A row at 70% of the max: 84 lbs reads as 120.
    const complex = bear({ loadShare: 0.7, planned: [70], logged: [70, 84] });
    expect(proposeComplexMaxReset(complex)).toEqual({ currentMax: 100, proposedMax: 120, topWeight: 84 });
    // 80 lbs reads as 114.28…, floored to 110.
    expect(proposeComplexMaxReset({ ...complex, logged: [80] })).toMatchObject({ proposedMax: 110 });
  });

  it('offers a complex added for the day when its rounds differ from its max, and not otherwise', () => {
    const added = bear({ added: true, planned: [] });
    expect(proposeComplexMaxReset({ ...added, logged: [110, 110] })).toEqual({
      currentMax: 100,
      proposedMax: 110,
      topWeight: 110,
    });
    expect(proposeComplexMaxReset({ ...added, logged: [100, 100] })).toBeNull();
  });

  it('offers nothing for rounds logged with an empty bar as 0', () => {
    expect(proposeComplexMaxReset(bear({ added: true, planned: [], logged: [0, 0] }))).toBeNull();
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

// #1740: a row planning a drop set on its last working set reads it as updateMaxes does.
describe('proposeMaxReset — a planned last set and its stage rule (#1740)', () => {
  const plan = (rule: 'first' | 'all'): LastSetPlan => ({ style: 'drop', stages: 2, reps: 8, dropPct: 20, rule });
  /** Three sets of 5 at 210, the last (set 3) with drops of `stages` reps, or none. */
  const at210 = (stages?: number[]) =>
    logged([210, 5], [210, 5], [210, 5]).map((s) =>
      s.setNum === 3 && stages
        ? { ...s, setStyle: 'drop' as const, stages: stages.map((reps, i) => ({ weight: 170 - i * 30, reps })) }
        : s,
    );

  it('hits the target under rule all when every planned stage reached its reps', () => {
    expect(proposeMaxReset(squat({ lastSet: plan('all'), logged: at210([8, 8]) }))).toMatchObject({
      targetHit: true,
      proposedMax: 215,
    });
  });

  it.each([
    ['a stage short of its reps', [8, 6]],
    ['a missing stage', [8]],
    ['no stages', undefined],
  ])('misses it under rule all with %s', (_label, stages) => {
    expect(proposeMaxReset(squat({ lastSet: plan('all'), logged: at210(stages) }))).toMatchObject({
      targetHit: false,
      proposedMax: 210,
    });
  });

  it("ignores the stages under rule first", () => {
    expect(proposeMaxReset(squat({ lastSet: plan('first'), logged: at210() }))).toMatchObject({ targetHit: true });
  });

  // A descending row (`wtDecrementPct`): the last set is lighter than the top set, and still the
  // one the rule reads.
  it('reads the last set under rule all when it is lighter than the top set', () => {
    const descending = (stages?: number[]) =>
      logged([220, 5], [210, 5], [200, 5]).map((s) =>
        s.setNum === 3 && stages
          ? { ...s, setStyle: 'drop' as const, stages: stages.map((reps, i) => ({ weight: 160 - i * 30, reps })) }
          : s,
      );
    expect(proposeMaxReset(squat({ lastSet: plan('all'), logged: descending([8, 6]) }))).toMatchObject({
      targetHit: false,
      proposedMax: 220,
    });
    expect(proposeMaxReset(squat({ lastSet: plan('all'), logged: descending([8, 8]) }))).toMatchObject({
      targetHit: true,
      proposedMax: 225,
    });
  });

  it("misses the target under rule all when the plan's last set wasn't logged", () => {
    expect(proposeMaxReset(squat({ lastSet: plan('all'), logged: logged([210, 5], [210, 5]) }))).toMatchObject({
      targetHit: false,
      proposedMax: 210,
    });
  });

  // #1741: the last set owes the drops its plan could give the weight it was planned at, priced with
  // the row's increment, not the progression's. From 20 at 50%, an increment of 5 plans 10, 5 and 0,
  // and 10 plans 10 and 0.
  it("reads the drops the last set owes with the row's increment", () => {
    const halves: LastSetPlan = { style: 'drop', stages: 4, reps: null, dropPct: 50, rule: 'all' };
    const sets = logged([210, 5], [210, 5], [20, 5]).map((s) =>
      s.setNum === 3
        ? { ...s, plannedWeight: 20, setStyle: 'drop' as const, stages: [{ weight: 10, reps: 6 }, { weight: 0, reps: 6 }] }
        : s,
    );
    const hit = (fields: Partial<FinishedLift>) =>
      proposeMaxReset(squat({ lastSet: halves, logged: sets, ...fields }))?.targetHit;
    expect(hit({ increment: 10, lastSetIncrement: 5 })).toBe(false);
    expect(hit({ increment: 5, lastSetIncrement: 10 })).toBe(true);
    // With no row, the progression's increment stands in.
    expect(hit({ increment: 10 })).toBe(true);
  });

  it("reads the stages of the plan's last set only", () => {
    // The drops were logged on set 2, which isn't the plan's last set; set 3 has none.
    const sets = at210([8, 8]).map((s) => ({ ...s, setNum: s.setNum === 3 ? 2 : s.setNum === 2 ? 3 : s.setNum }));
    expect(proposeMaxReset(squat({ lastSet: plan('all'), logged: sets }))?.targetHit).toBe(false);
  });
});
