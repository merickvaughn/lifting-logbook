import { liftIdFor, proposeMaxReset } from '@lifting-logbook/core';
import { NO_DAY_EDITS, withSetAdded } from './dayEdits';
import { maxResetRows, missingMaxCandidates, missingMaxStep, type FinishState } from './finish';
import { answeredSet, occurrenceKey, setKey } from './sets';
import type { LiftData, LoggedSet } from './types';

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
