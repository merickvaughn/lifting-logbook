import {
  checkLastSetPlan,
  completeLastSetPlan,
  LAST_SET_COLUMN_KEYS,
  LAST_SET_FIELDS,
  LAST_SET_HEADERS,
  lastSetCells,
  lastSetPlanProblem,
  lastSetRowProblem,
  LIFTING_PROGRAM_SPEC_HEADER_MAP,
  plannedStages,
  readLastSetCells,
  readLastSetPlan,
  sessionMeetsLastSetPlan,
  stagesMeetPlan,
  type LastSetCells,
} from '@src/core';
import type { LastSetPlan } from '@lifting-logbook/types';

// A program row's plan for its last working set (#1740; docs/proposals/2026-12-06-grouped-and-staged-sets.md,
// "Planned in a program on the row's last working set").

const DROP: LastSetPlan = { style: 'drop', stages: 2, reps: 8, dropPct: 20, rule: 'all' };
const REST_PAUSE: LastSetPlan = { style: 'rest_pause', stages: 3, reps: null, restSeconds: 15, rule: 'first' };

describe('checkLastSetPlan (#1740)', () => {
  it.each([
    ['a drop plan', DROP],
    ['a rest-pause plan with as many reps as possible', REST_PAUSE],
    ['the most stages a set can have', { ...DROP, stages: 10 }],
  ])('accepts %s', (_label, plan) => {
    expect(checkLastSetPlan(plan)).toEqual({ plan });
  });

  it('builds the plan afresh, keeping only its own fields and reading a null for the other style as left out', () => {
    expect(checkLastSetPlan({ ...REST_PAUSE, dropPct: null, extra: 'x' })).toEqual({ plan: REST_PAUSE });
  });

  it.each([
    ['no plan at all', null, 'style', 'Last Set must be drop or rest-pause.'],
    ['an unknown style', { ...DROP, style: 'cluster' }, 'style', 'Last Set must be drop or rest-pause.'],
    ['no stages', { ...DROP, stages: undefined }, 'stages', 'Stages must be a whole number from 1 to 10.'],
    ['too many stages', { ...DROP, stages: 11 }, 'stages', 'Stages must be a whole number from 1 to 10.'],
    ['a fraction of a stage', { ...DROP, stages: 1.5 }, 'stages', 'Stages must be a whole number from 1 to 10.'],
    ['zero stage reps', { ...DROP, reps: 0 }, 'reps', 'Stage Reps must be a whole number from 1, or blank for as many as possible.'],
    ['a drop with no Drop %', { ...DROP, dropPct: undefined }, 'dropPct', 'A drop set needs a Drop %, a whole number from 1 to 90.'],
    ['a drop cutting too much', { ...DROP, dropPct: 95 }, 'dropPct', 'A drop set needs a Drop %, a whole number from 1 to 90.'],
    ['a drop with a rest', { ...DROP, restSeconds: 15 }, 'restSeconds', 'A drop set has no Stage Rest: its drops follow with no rest.'],
    ['a rest-pause with a Drop %', { ...REST_PAUSE, dropPct: 10 }, 'dropPct', "A rest-pause set has no Drop %: its stages keep the set's weight."],
    [
      'a rest-pause with no rest',
      { ...REST_PAUSE, restSeconds: undefined },
      'restSeconds',
      'A rest-pause set needs a Stage Rest, a whole number of seconds from 1 to 600.',
    ],
    ['an unknown rule', { ...DROP, rule: 'most' }, 'rule', 'Stage Rule must be first or all.'],
  ])('refuses %s, naming the field', (_label, value, field, message) => {
    expect(lastSetPlanProblem(value)).toEqual({ field, message });
    expect(readLastSetPlan(value)).toBeNull();
  });
});

describe('completeLastSetPlan (#1740)', () => {
  it('defaults a blank rule to first and a rest-pause rest to 15 seconds', () => {
    expect(completeLastSetPlan({ style: 'rest_pause', stages: 2, reps: 3 })).toEqual({
      plan: { style: 'rest_pause', stages: 2, reps: 3, restSeconds: 15, rule: 'first' },
    });
  });

  it('gives a drop no default rest, so a drop with no Drop % is still refused', () => {
    expect(completeLastSetPlan({ style: 'drop', stages: 2, reps: null })).toEqual({
      problem: { field: 'dropPct', message: 'A drop set needs a Drop %, a whole number from 1 to 90.' },
    });
  });
});

describe('readLastSetCells and lastSetCells (#1740)', () => {
  const blank: LastSetCells = { style: '', stages: '', reps: '', dropPct: '', restSeconds: '', rule: '' };

  it('reads six blank cells as no plan, and writes no plan as six blank cells', () => {
    expect(readLastSetCells(blank)).toEqual({ plan: null });
    expect(lastSetCells(null)).toEqual(blank);
  });

  it.each([DROP, REST_PAUSE])('writes a plan that reads back unchanged: %j', (plan) => {
    expect(readLastSetCells(lastSetCells(plan))).toEqual({ plan });
  });

  it('reads any spelling parseSetStyle takes, a % or s on a number, and a rule in any case', () => {
    expect(
      readLastSetCells({ style: 'Rest Pause', stages: '2', reps: '', dropPct: '', restSeconds: '20s', rule: 'ALL' }),
    ).toEqual({ plan: { style: 'rest_pause', stages: 2, reps: null, restSeconds: 20, rule: 'all' } });
    expect(readLastSetCells({ ...blank, style: 'drop', stages: '1', dropPct: '25%' })).toEqual({
      plan: { style: 'drop', stages: 1, reps: null, dropPct: 25, rule: 'first' },
    });
  });

  it.each([
    ['a blank Last Set beside a filled cell', { ...blank, stages: '2', rule: 'all' }, 'style', 'Last Set is blank, so Stages, Stage Rule must be blank too.'],
    ['a style it doesn\'t know', { ...blank, style: 'giant', stages: '2' }, 'style', 'Last Set must be drop or rest-pause, or blank for none.'],
    ['no Stages', { ...blank, style: 'drop', dropPct: '20' }, 'stages', 'Stages must be a whole number from 1 to 10.'],
    ['Stages that aren\'t a number', { ...blank, style: 'drop', stages: 'two', dropPct: '20' }, 'stages', 'Stages must be a whole number from 1 to 10.'],
    ['a Drop % on a rest-pause', { ...blank, style: 'rest-pause', stages: '2', dropPct: '20' }, 'dropPct', "A rest-pause set has no Drop %: its stages keep the set's weight."],
    ['a Stage Rest on a drop', { ...blank, style: 'drop', stages: '2', dropPct: '20', restSeconds: '15' }, 'restSeconds', 'A drop set has no Stage Rest: its drops follow with no rest.'],
    ['a bad rule', { ...blank, style: 'drop', stages: '2', dropPct: '20', rule: 'some' }, 'rule', 'Stage Rule must be first or all.'],
  ])('refuses %s, naming the field', (_label, cells, field, message) => {
    expect(readLastSetCells(cells)).toEqual({ problem: { field, message } });
  });
});

describe('plannedStages (#1740)', () => {
  it("cuts each drop from the stage before it by the Drop %, rounded to the row's increment", () => {
    // 225 × 0.8 = 180; 180 × 0.8 = 144 → 145; 145 × 0.8 = 116 → 115.
    expect(plannedStages({ ...DROP, stages: 3 }, 225, 5)).toEqual([
      { weight: 180, reps: 8 },
      { weight: 145, reps: 8 },
      { weight: 115, reps: 8 },
    ]);
  });

  it('rounds to a fractional increment too, as any planned weight is', () => {
    // 102.5 × 0.9 = 92.25 → 92.5; 92.5 × 0.9 = 83.25 → 82.5.
    expect(plannedStages({ ...DROP, dropPct: 10 }, 102.5, 2.5).map((s) => s.weight)).toEqual([92.5, 82.5]);
  });

  it('keeps every drop lighter than the stage before it, and none below 0', () => {
    // 20 × 0.95 = 19 → 20 by rounding, so 15; then 15 × 0.95 → 15, so 10; then 5; then 0, where it stops.
    expect(plannedStages({ ...DROP, dropPct: 5, stages: 5 }, 20, 5).map((s) => s.weight)).toEqual([15, 10, 5, 0]);
  });

  // A drop no lighter than the stage before it is one the API refuses, so the plan stops at 0.
  it('stops planning drops once one would be no lighter, at 0', () => {
    // 20 × 0.5 = 10; 10 × 0.5 = 5; 5 × 0.5 = 2.5 → 5 by rounding, so 0; 0 can't drop again.
    expect(plannedStages({ ...DROP, dropPct: 50, stages: 4 }, 20, 5).map((s) => s.weight)).toEqual([10, 5, 0]);
    expect(plannedStages({ ...DROP, stages: 3 }, 0, 5)).toEqual([]);
  });

  // A bodyweight lift plans in total load (#1608): the drop cuts the added load, not the body weight.
  it('cuts only the added load of a bodyweight lift, keeping the body weight', () => {
    // 180 lb body weight + 40 added = 220. 40 × 0.75 = 30; 30 × 0.75 = 22.5 → 22.5; 22.5 × 0.75 = 16.875 → 17.5.
    expect(plannedStages({ ...DROP, dropPct: 25, stages: 3 }, 220, 2.5, 180).map((s) => s.weight)).toEqual([
      210, 202.5, 197.5,
    ]);
  });

  it('never takes a bodyweight lift below its body weight', () => {
    // 20 added drops 20% to 15, then 10, 5, and the body weight alone, where the plan stops.
    expect(plannedStages({ ...DROP, dropPct: 20, stages: 5 }, 200, 5, 180).map((s) => s.weight)).toEqual([
      195, 190, 185, 180,
    ]);
  });

  it('plans no drops for a bodyweight lift with no added load', () => {
    expect(plannedStages({ ...DROP, stages: 3 }, 180, 5, 180)).toEqual([]);
  });

  it("keeps a rest-pause stage at the set's weight, with the plan's rest and reps", () => {
    expect(plannedStages(REST_PAUSE, 185, 5)).toEqual([
      { weight: 185, reps: null, restSeconds: 15 },
      { weight: 185, reps: null, restSeconds: 15 },
      { weight: 185, reps: null, restSeconds: 15 },
    ]);
  });
});

describe('stagesMeetPlan (#1740)', () => {
  const stage = (reps: number, weight = 100) => ({ weight, reps });

  it('passes a set logged in the style with every planned stage at its reps', () => {
    expect(stagesMeetPlan({ weight: 120, setStyle: 'drop', stages: [stage(8), stage(9)] }, DROP, 5)).toBe(true);
  });

  it('ignores stages past the plan', () => {
    expect(stagesMeetPlan({ weight: 120, setStyle: 'drop', stages: [stage(8), stage(8), stage(1)] }, DROP, 5)).toBe(true);
  });

  it.each([
    ['a stage short of its reps', { weight: 120, setStyle: 'drop' as const, stages: [stage(8), stage(7)] }],
    ['a missing stage', { weight: 120, setStyle: 'drop' as const, stages: [stage(8)] }],
    ['no stages at all', { weight: 120 }],
    ['the other style', { weight: 120, setStyle: 'rest_pause' as const, stages: [stage(8), stage(8)] }],
  ])('fails %s', (_label, set) => {
    expect(stagesMeetPlan(set, DROP, 5)).toBe(false);
  });

  it('takes any reps when the plan leaves them blank', () => {
    expect(
      stagesMeetPlan({ weight: 120, setStyle: 'rest_pause', stages: [stage(1), stage(1), stage(1)] }, REST_PAUSE, 5),
    ).toBe(true);
  });

  // A drop set owes the drops its plan could give the weight it was planned at (plannedStages), and
  // what it was logged at can't lower that.
  describe('the drops a set owes', () => {
    const threeDrops = { ...DROP, stages: 3, dropPct: 25, reps: null };

    it('fails a single drop to 0 when three were plannable', () => {
      // 200 plans 150, 115 and 85.
      const set = { weight: 200, plannedWeight: 200, setStyle: 'drop' as const, stages: [stage(8, 0)] };
      expect(stagesMeetPlan(set, threeDrops, 5)).toBe(false);
    });

    it('fails a set planned at 200 but logged at 0 with no stages', () => {
      expect(stagesMeetPlan({ weight: 0, plannedWeight: 200 }, threeDrops, 5)).toBe(false);
    });

    it('passes a bodyweight set planned at no added load with no stages: its plan gives none', () => {
      expect(stagesMeetPlan({ weight: 0, plannedWeight: 0 }, threeDrops, 5)).toBe(true);
      // A rest-pause plan keeps the set's weight, so it owes its stages at any weight.
      expect(stagesMeetPlan({ weight: 0, plannedWeight: 0 }, REST_PAUSE, 5)).toBe(false);
    });

    it('needs 3 of 4 planned drops from +20 at 50%, as 10, 5 and 0 are all its plan gives', () => {
      const fourHalves = { ...DROP, stages: 4, dropPct: 50, reps: null };
      const drops = (...weights: number[]) => ({
        weight: 20,
        plannedWeight: 20,
        setStyle: 'drop' as const,
        stages: weights.map((w) => stage(8, w)),
      });
      expect(stagesMeetPlan(drops(10, 5, 0), fourHalves, 5)).toBe(true);
      expect(stagesMeetPlan(drops(10, 0), fourHalves, 5)).toBe(false);
    });

    it("reads a set with no planned weight at the weight it was logged at", () => {
      expect(stagesMeetPlan({ weight: 0 }, threeDrops, 5)).toBe(true);
      expect(stagesMeetPlan({ weight: 200 }, threeDrops, 5)).toBe(false);
    });
  });
});

// The one stage test updateMaxes and Finish workout's reset share: the row's last working set.
describe('sessionMeetsLastSetPlan (#1740)', () => {
  const stage = (reps: number) => ({ weight: 100, reps });
  const done = { setStyle: 'drop' as const, stages: [stage(8), stage(8)] };
  const sets = (last: object) => [
    { setNum: 1, weight: 120 },
    { setNum: 2, weight: 120 },
    { setNum: 3, weight: 120, ...last },
  ];

  it('is met with the last set numbered as the row plans it, with its stages done', () => {
    expect(sessionMeetsLastSetPlan(sets(done), DROP, 3, 5)).toBe(true);
  });

  it.each([
    ['its last set short of a stage', sets({ setStyle: 'drop', stages: [stage(8), stage(7)] }), 3],
    ['its last set logged with no stages', sets({}), 3],
    ['its last set not logged', sets(done).filter((s) => s.setNum !== 3), 3],
    ['the stages on another set than the last', sets(done), 2],
    ['no last set number known', sets(done), undefined],
  ])('is not met under rule all with %s', (_label, logged, lastSetNum) => {
    expect(sessionMeetsLastSetPlan(logged, DROP, lastSetNum, 5)).toBe(false);
  });

  it('fails when any set logged under the last number missed its stages', () => {
    expect(sessionMeetsLastSetPlan([...sets(done), { setNum: 3, weight: 120 }], DROP, 3, 5)).toBe(false);
  });

  it('is met whatever was logged under rule first, or with no plan', () => {
    expect(sessionMeetsLastSetPlan([], { ...DROP, rule: 'first' }, 3, 5)).toBe(true);
    expect(sessionMeetsLastSetPlan([], undefined, 3, 5)).toBe(true);
    expect(sessionMeetsLastSetPlan([], null, undefined, 5)).toBe(true);
  });

  // The row's increment decides which drops were plannable: from +20 at 50%, an increment of 5 plans
  // 10, 5 and 0, while 10 would plan only 10 and 0.
  it("reads the drops the set owes with the increment it is given", () => {
    const plan = { ...DROP, stages: 4, dropPct: 50, reps: null };
    const stages = [
      { weight: 10, reps: 8 },
      { weight: 0, reps: 8 },
    ];
    const last = [{ setNum: 1, weight: 20, plannedWeight: 20, setStyle: 'drop' as const, stages }];
    expect(sessionMeetsLastSetPlan(last, plan, 1, 5)).toBe(false);
    expect(sessionMeetsLastSetPlan(last, plan, 1, 10)).toBe(true);
  });
});

describe('lastSetRowProblem (#1740)', () => {
  it("refuses a plan on a complex row, which can't have stages", () => {
    expect(lastSetRowProblem('complex:c1', DROP)).toEqual({
      field: 'style',
      message: "A complex can't plan a last set: a complex round is one weight for every lift, with no stages.",
    });
  });

  it("takes no plan on any row, and a lift's plan by the plan check", () => {
    expect(lastSetRowProblem('complex:c1', null)).toBeUndefined();
    expect(lastSetRowProblem('Bench Press', undefined)).toBeUndefined();
    expect(lastSetRowProblem('Bench Press', DROP)).toBeUndefined();
    expect(lastSetRowProblem('Bench Press', { ...DROP, dropPct: undefined })?.field).toBe('dropPct');
  });
});

// The six headers and their keys are defined once (constants/schema.ts); the parser's header map is
// built from them, so a header renamed in one place can't silently lose its column.
describe('the last-set columns in the program-spec header map (#1740)', () => {
  it.each(LAST_SET_FIELDS.map((field) => [field]))('maps the %s header to its column key', (field) => {
    expect(LIFTING_PROGRAM_SPEC_HEADER_MAP[LAST_SET_HEADERS[field]]).toEqual({ key: LAST_SET_COLUMN_KEYS[field], type: 'string' });
  });
});
