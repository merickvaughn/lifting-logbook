import { liftIdFor, proposeComplexMaxReset, proposeMaxReset } from '@lifting-logbook/core';
import { NO_DAY_EDITS, withSetAdded } from './dayEdits';
import { maxResetIntro, maxResetRows, missingMaxCandidates, missingMaxStep, type FinishState } from './finish';
import { answeredSet, occurrenceKey, setKey } from './sets';
import type { ComplexSlot, LiftData, LoggedComplexSet, LoggedSet } from './types';

const basis = {
  type: 'linear' as const,
  target: 5,
  increment: 5,
  loadShare: 1,
  trainingMax: 200,
  planned: [{ setNum: 1, weight: 200 }],
};

function lift(over: Partial<LiftData> = {}): LiftData {
  return {
    lift: 'Squat',
    isBodyweightComponent: false,
    warmUpSets: [],
    workingSets: [{ setNum: 1, totalLoad: 200, reps: 5, amrap: false }],
    resetBasis: basis,
    ...over,
  };
}

const heavier = { id: 'r1', weight: 225, reps: 5, plannedWeight: 200 } as LoggedSet;

function state(lifts: LiftData[], loggedSets: [string, LoggedSet][], over: Partial<FinishState> = {}): FinishState {
  return {
    lifts,
    complexes: [],
    complexLogged: new Map(),
    loggedSets: new Map(loggedSets),
    dayEdits: NO_DAY_EDITS,
    modificationsByLift: new Map(),
    bodyWeight: null,
    openedLoggable: true,
    ...over,
  };
}

describe('maxResetRows (#1580)', () => {
  const squat = lift();
  const expected = proposeMaxReset({
    ...basis,
    lift: 'Squat',
    added: false,
    logged: [{ setNum: 1, weight: 225, reps: 5, plannedWeight: 200 }],
  });

  it('offers a lift\'s reset from its logged sets, holding them', () => {
    expect(expected).not.toBeNull();
    expect(maxResetRows(state([squat], [[setKey(squat, 1), heavier]]))).toEqual([
      { ...expected, recordIds: ['r1'], readSets: [] },
    ]);
  });

  it('offers nothing for focus work, a lift with no basis, or one already answered', () => {
    const logged: [string, LoggedSet][] = [[setKey(squat, 1), heavier]];
    expect(maxResetRows(state([lift({ focus: { area: 'Arms', summary: '' } })], logged))).toEqual([]);
    expect(maxResetRows(state([lift({ resetBasis: undefined })], logged))).toEqual([]);
    expect(maxResetRows(state([squat], [[setKey(squat, 1), { ...heavier, holdsMax: true }]]))).toEqual([]);
    const answered = { ...NO_DAY_EDITS, answered: [answeredSet(heavier)] };
    expect(maxResetRows(state([squat], logged, { dayEdits: answered }))).toEqual([]);
  });

  it('reads a bodyweight lift only with the day\'s body weight', () => {
    const dips = lift({ isBodyweightComponent: true });
    expect(maxResetRows(state([dips], [[setKey(dips, 1), heavier]]))).toEqual([]);
  });

  it('saves the sets it read when the answer holds none, as on an added set (#1608)', () => {
    const added = withSetAdded(NO_DAY_EDITS, occurrenceKey(squat), { setNum: 2, totalLoad: 200, reps: 5 });
    const rows = maxResetRows(
      state([squat], [[setKey(squat, 2), { ...heavier, id: 'r2', plannedWeight: undefined }]], { dayEdits: added }),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ recordIds: [], readSets: ['r2|225|5'] });
  });

  it('leaves out a set stored under the slot\'s earlier lift (#1608)', () => {
    expect(maxResetRows(state([squat], [[setKey(squat, 1), { ...heavier, storedLift: 'Front Squat' }]]))).toEqual([]);
  });

  // #1740: under a stage rule of `all`, the plan's last set reaches the target only with its stages
  // done, so the logged set's style and stages reach the proposal.
  it('passes a logged set’s style and stages to a stage rule of all', () => {
    const lastSet = { style: 'drop' as const, stages: 2, reps: 4, dropPct: 20, rule: 'all' as const };
    const staged = lift({ resetBasis: { ...basis, lastSet } });
    const stages = [
      { weight: 180, reps: 4 },
      { weight: 145, reps: 4 },
    ];
    const done = maxResetRows(state([staged], [[setKey(staged, 1), { ...heavier, setStyle: 'drop', stages }]]));
    expect(done[0]).toMatchObject({ targetHit: true, proposedMax: 230 });
    const notDone = maxResetRows(state([staged], [[setKey(staged, 1), heavier]]));
    expect(notDone[0]).toMatchObject({ targetHit: false, proposedMax: 225 });
  });

  it('reads a set logged before its planned weight was stored as planned on a fully logged visit (#1609)', () => {
    const logged: [string, LoggedSet][] = [[setKey(squat, 1), { ...heavier, plannedWeight: undefined }]];
    expect(maxResetRows(state([squat], logged))).toHaveLength(1);
    expect(maxResetRows(state([squat], logged, { openedLoggable: false }))).toEqual([]);
  });
});

describe('maxResetRows for complexes (#1594)', () => {
  const resetBasis = {
    complexId: 'c1',
    trainingMax: 200,
    loadShare: 1,
    increment: 5,
    added: false,
    planned: [150],
  };
  const round = (id: string, weight: number, holdsMax = false): LoggedComplexSet => ({
    id,
    setNum: 1,
    weight,
    reps: 1,
    ...(holdsMax && { holdsMax: true }),
    lift: 'Power Clean',
    complexRound: 1,
  });
  const slot = (ordinal: number, logged: LoggedComplexSet[]): ComplexSlot => ({
    complex: { name: 'Clean complex' } as ComplexSlot['complex'],
    tm: 200,
    workWeights: [150],
    ordinal,
    logged,
    timerAvailable: false,
    resetBasis,
  });
  const proposal = proposeComplexMaxReset({ ...resetBasis, logged: [150, 180] });

  it('offers one row per complex, holding a set of its heaviest round', () => {
    expect(proposal).not.toBeNull();
    const twice = [slot(0, [round('a', 150), round('b', 180)]), slot(1, [round('c', 180)])];
    expect(maxResetRows(state([], [], { complexes: twice }))).toEqual([
      { ...proposal, lift: 'Clean complex', complexId: 'c1', recordIds: ['b'], readSets: [] },
    ]);
  });

  it('reads the sets logged on this visit over the slot\'s own', () => {
    const visit = new Map([[0, [round('d', 150), round('e', 180)]]]);
    const rows = maxResetRows(state([], [], { complexes: [slot(0, [])], complexLogged: visit }));
    expect(rows.map((r) => r.recordIds)).toEqual([['e']]);
  });

  it('offers nothing for a complex already answered, or on a visit that opened fully logged', () => {
    const sets = [round('a', 150), round('b', 180)];
    expect(maxResetRows(state([], [], { complexes: [slot(0, sets), slot(1, [round('c', 180, true)])] }))).toEqual([]);
    expect(maxResetRows(state([], [], { complexes: [slot(0, sets)], openedLoggable: false }))).toEqual([]);
  });
});

describe('missing training maxes (#1246)', () => {
  it('asks for each logged lift that plans from a max, once', () => {
    const squat = lift({ progressionRule: { type: 'linear', increment: 5 } });
    const twice = lift({ occurrence: 1 });
    const manual = lift({ lift: 'Curl', progressionRule: { type: 'manual', increment: 5 } });
    const loggedSets = new Map<string, LoggedSet>([
      [setKey(squat, 1), heavier],
      [setKey(twice, 1), heavier],
      [setKey(manual, 1), heavier],
    ]);
    expect(missingMaxCandidates([squat, twice, manual, lift({ lift: 'Bench' })], loggedSets)).toEqual(['Squat']);
  });

  it('steps by the lift\'s own increment', () => {
    expect(missingMaxStep([lift({ progressionRule: { type: 'linear', increment: 2.5 } })], liftIdFor('Squat'))).toBe(2.5);
  });
});

describe('maxResetIntro (#3543)', () => {
  it('says lifts, or lifts and complexes once a complex is asked about', () => {
    expect(maxResetIntro([{}])).toBe(
      'You changed these lifts today. Choose whether each one’s training max follows what you lifted. Either way, today’s sets won’t move the max again at the end of the macrocycle.',
    );
    expect(maxResetIntro([{}, { complexId: 'c1' }])).toMatch(/^You changed these lifts and complexes today\. /);
  });
});
