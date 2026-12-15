import type { LiftModificationResponse, LiftingProgramSpecResponse } from '@lifting-logbook/types';
import { liftSets, planLift } from '../workoutPlan';
import {
  activeModifications,
  amountsNotLogged,
  amountsToSend,
  editChoices,
  editedModifications,
  ownMaxFor,
  ownMaxNote,
  ownModification,
  replanLift,
  sameIds,
  startingAmount,
  startingModifications,
  toggleModification,
  withLists,
  withModificationAdded,
} from './modifications';
import { setKey } from './sets';
import type { LiftData, LoggedSet } from './types';

function mod(id: string, maxMode: 'own' | 'none' = 'none'): LiftModificationResponse {
  return { id, lift: 'squat', name: `Mod ${id}`, description: '', maxMode, createdAt: '2026-01-01' } as LiftModificationResponse;
}

const squat: LiftData = {
  lift: 'Squat',
  isBodyweightComponent: false,
  warmUpSets: [],
  workingSets: [
    { setNum: 1, totalLoad: 200, reps: 5, amrap: false },
    { setNum: 2, totalLoad: 200, reps: 5, amrap: false },
  ],
};

const withMods = (id: string, ids: string[]): LoggedSet =>
  ({ id, weight: 200, reps: 5, modifications: ids.map((m) => ({ id: m, name: `Mod ${m}` })) }) as LoggedSet;

describe('toggleModification', () => {
  it('turns a toggle on and off', () => {
    expect(toggleModification([], 'a', [mod('a')])).toEqual(['a']);
    expect(toggleModification(['a'], 'a', [mod('a')])).toEqual([]);
  });

  it('turns off another with its own max when one with its own max goes on', () => {
    expect(toggleModification(['a', 'b'], 'c', [mod('a', 'own'), mod('b'), mod('c', 'own')])).toEqual(['b', 'c']);
  });
});

describe('lists', () => {
  it('sets each lift\'s list', () => {
    expect([...withLists(new Map(), ['Squat', 'Bench'], () => null).entries()]).toEqual([
      ['Squat', null],
      ['Bench', null],
    ]);
  });

  it('adds a modification in place of a copy a refresh brought', () => {
    expect(withModificationAdded([mod('a'), mod('b')], mod('a')).map((m) => m.id)).toEqual(['b', 'a']);
    expect(withModificationAdded(undefined, mod('a')).map((m) => m.id)).toEqual(['a']);
  });

  it('compares id lists as sets', () => {
    expect(sameIds(['a', 'b'], ['b', 'a'])).toBe(true);
    expect(sameIds(['a'], ['a', 'b'])).toBe(false);
  });
});

describe('the toggles a set starts from (#1152, #1155)', () => {
  it('takes the saved toggles first, then the last logged set\'s, then the slot\'s start-on list', () => {
    const loggedSets = new Map([[setKey(squat, 1), withMods('r1', ['x'])]]);
    expect(startingModifications(squat, ['s'], loggedSets)).toEqual(['s']);
    expect(startingModifications(squat, null, loggedSets)).toEqual(['x']);
    expect(startingModifications({ ...squat, startOn: ['p'] }, null, new Map())).toEqual(['p']);
    expect(startingModifications(squat, null, new Map())).toEqual([]);
  });

  it('limits the active ids to those listed, keeps them all while the list loads, and sends none when it failed', () => {
    expect(activeModifications([mod('a')], ['a', 'gone'])).toEqual(['a']);
    expect(activeModifications(undefined, ['a', 'gone'])).toEqual(['a', 'gone']);
    expect(activeModifications(null, ['a'])).toEqual([]);
  });
});

describe('own max (#1153)', () => {
  const listed = [mod('own1', 'own'), mod('plain')];

  it('plans from the own toggle\'s max when it has one', () => {
    expect(ownModification(listed, ['own1'])?.id).toBe('own1');
    expect(ownMaxFor(listed, ['own1'], { own1: 150 }, true)).toBe(150);
    expect(ownMaxFor(listed, ['plain'], { own1: 150 }, true)).toBeUndefined();
  });

  it('before the list loads, plans from a starting id with a max, but not before mount', () => {
    expect(ownMaxFor(undefined, ['own1'], { own1: 150 }, true)).toBe(150);
    expect(ownMaxFor(undefined, ['own1'], { own1: 150 }, false)).toBeUndefined();
  });

  it('says which max the lift plans from', () => {
    const planned = { ...squat, plan: { spec: {} as LiftingProgramSpecResponse, liftMax: 200 } };
    const own = mod('own1', 'own');
    expect(ownMaxNote(squat, own, {}, 'Squat')).toBeNull();
    expect(ownMaxNote(planned, undefined, {}, 'Squat')).toBeNull();
    expect(ownMaxNote(planned, own, null, 'Squat')).toBe("Mod own1's own max didn't load, so this plans from Squat's.");
    expect(ownMaxNote(planned, own, {}, 'Squat')).toContain('has no max of its own yet');
    expect(ownMaxNote(planned, own, { own1: 150 }, 'Squat')).toBe("Planned from Mod own1's own max.");
  });

  it('names the lift as it is shown, not as it is stored (#1760)', () => {
    const stored = { ...squat, lift: 'barbell-row', plan: { spec: {} as LiftingProgramSpecResponse, liftMax: 200 } };
    const own = mod('own1', 'own');
    expect(ownMaxNote(stored, own, null, 'Barbell Row')).toBe(
      "Mod own1's own max didn't load, so this plans from Barbell Row's.",
    );
    expect(ownMaxNote(stored, own, {}, 'Barbell Row')).toBe(
      "Mod own1 has no max of its own yet, so this plans from Barbell Row's. Sets logged with it start one when maxes next move.",
    );
  });

  it('re-plans the working sets from the own max, and leaves a lift with no plan alone', () => {
    const spec: LiftingProgramSpecResponse = {
      week: 1,
      lift: 'Squat',
      order: 1,
      offset: 0,
      increment: 5,
      sets: 2,
      reps: 5,
      amrap: false,
      warmUpPct: '0.4,0.5',
      wtDecrementPct: 0,
      activation: '',
    };
    const planned = { ...squat, plan: { spec, liftMax: 200 } };
    expect(replanLift(squat, 150)).toBe(squat);
    expect(replanLift(planned, undefined)).toBe(planned);
    const { warmUpSets, workSets } = liftSets(planLift(spec, 200, { ownMax: 150 }));
    expect(workSets).toHaveLength(2);
    const replanned = replanLift(planned, 150);
    expect(replanned.warmUpSets).toEqual(warmUpSets);
    expect(replanned.workingSets.map((ws) => ws.totalLoad)).toEqual(workSets.map((w) => w.totalLoad));
    expect(replanned.workingSets[0]?.totalLoad).not.toBe(200);
  });

  // #1741: the logger's day body weight reaches `plannedStages`, so a bodyweight lift's drop cuts
  // the added load and keeps the body weight.
  it("re-plans a bodyweight lift's drop stages from the day's body weight", () => {
    const spec: LiftingProgramSpecResponse = {
      week: 1, lift: 'Dip', order: 1, offset: 0, increment: 5, sets: 1, reps: 8, amrap: false,
      warmUpPct: '', wtDecrementPct: 0, activation: '',
      lastSet: { style: 'drop', stages: 2, reps: null, dropPct: 25, rule: 'first' },
    };
    const dip: LiftData = {
      lift: 'Dip',
      isBodyweightComponent: true,
      warmUpSets: [],
      workingSets: [{ setNum: 1, totalLoad: 210, reps: 8, amrap: false }],
      plan: { spec, liftMax: 210 },
    };
    // The own max of 200 is 180 of body and 20 added: 20 × 0.75 = 15, then 11.25 → 10.
    const replanned = replanLift(dip, 200, 180);
    expect(replanned.workingSets[0]?.stagePlan).toEqual({
      setStyle: 'drop',
      stages: [
        { weight: 195, reps: null },
        { weight: 190, reps: null },
      ],
    });
    // Without the body weight the drop would cut the whole 200: 150, then 112.5 → 115.
    expect(replanLift(dip, 200, null).workingSets[0]?.stagePlan?.stages.map((s) => s.weight)).toEqual([150, 115]);
    // A lift that isn't a bodyweight lift ignores the body weight.
    expect(replanLift({ ...dip, isBodyweightComponent: false }, 200, 180).workingSets[0]?.stagePlan?.stages[0]?.weight).toBe(150);
  });

  // The page plans a bodyweight lift's stages only with a weigh-in it has; one entered at the gate
  // re-plans the stages, and nothing else, with no own max.
  it("re-plans only a bodyweight lift's stages from a body weight entered after the page planned it", () => {
    const spec: LiftingProgramSpecResponse = {
      week: 1, lift: 'Dip', order: 1, offset: 0, increment: 5, sets: 1, reps: 8, amrap: false,
      warmUpPct: '', wtDecrementPct: 0, activation: '',
      lastSet: { style: 'drop', stages: 2, reps: null, dropPct: 25, rule: 'first' },
    };
    // As the page planned it with no body weight: the drop cut the whole 200.
    const dip: LiftData = {
      lift: 'Dip',
      isBodyweightComponent: true,
      warmUpSets: [],
      workingSets: [
        {
          setNum: 1, totalLoad: 200, reps: 8, amrap: false,
          stagePlan: { setStyle: 'drop', stages: [{ weight: 150, reps: null }, { weight: 115, reps: null }] },
        },
      ],
      plan: { spec, liftMax: 200 },
    };
    const replanned = replanLift(dip, undefined, 180);
    expect(replanned.workingSets[0]).toEqual({
      setNum: 1, totalLoad: 200, reps: 8, amrap: false,
      stagePlan: { setStyle: 'drop', stages: [{ weight: 195, reps: null }, { weight: 190, reps: null }] },
    });
    // At the body weight alone there is no lighter drop, so the plan's stages go.
    expect(replanLift(dip, undefined, 200).workingSets[0]?.stagePlan).toBeUndefined();
    // Without a body weight, nothing changes.
    expect(replanLift(dip, undefined, null)).toBe(dip);
  });
});

describe('editing a logged set\'s toggles', () => {
  const record = withMods('r1', ['a', 'archived']);

  it('offers the lift\'s toggles plus the set\'s archived ones, and none without a list', () => {
    expect(editChoices([mod('a'), mod('b')], record).map((m) => m.id)).toEqual(['a', 'b', 'archived']);
    expect(editChoices(null, record)).toEqual([]);
  });

  it('sends the ids only when they changed, limited to the toggles showing', () => {
    const choices = editChoices([mod('a'), mod('b')], record);
    expect(editedModifications([mod('a'), mod('b')], ['a', 'archived'], choices, record)).toEqual({
      before: ['a', 'archived'],
      changed: false,
      sent: [],
    });
    expect(editedModifications([mod('a'), mod('b')], ['b', 'gone'], choices, record)).toEqual({
      before: ['a', 'archived'],
      changed: true,
      sent: ['b'],
    });
    expect(editedModifications(null, ['a', 'archived'], [], record).changed).toBe(false);
  });
});

describe('load amounts (#2157)', () => {
  const vest = { ...mod('vest'), takesAmount: true, defaultAmount: 20 } as LiftModificationResponse;
  const noDefault = { ...vest, defaultAmount: null } as LiftModificationResponse;
  const logged = (amount: number | undefined): LoggedSet =>
    ({ id: 'r', weight: 200, reps: 5, modifications: [{ id: 'vest', name: 'Vest', amount }] }) as LoggedSet;

  it('starts from the last logged set with the modification, then the default, then blank', () => {
    const sets = new Map([
      [setKey(squat, 1), logged(10)],
      [setKey(squat, 2), logged(25)],
    ]);
    expect(startingAmount(squat, vest, sets)).toBe('25');
    expect(startingAmount(squat, vest, new Map([[setKey(squat, 1), logged(0)]]))).toBe('0');
    expect(startingAmount(squat, vest, new Map([[setKey(squat, 1), logged(undefined)]]))).toBe('20');
    expect(startingAmount(squat, vest, new Map())).toBe('20');
    expect(startingAmount(squat, noDefault, new Map())).toBe('');
  });

  it('sends the typed amount of each active modification that takes one', () => {
    expect(amountsToSend([vest], ['vest'], { vest: '30' })).toEqual({ vest: 30 });
    expect(amountsToSend([vest], ['vest'], { vest: '0' })).toEqual({ vest: 0 });
  });

  it('keeps the typed amounts a logged set does not hold (#2293)', () => {
    const modifications = [
      { id: 'same', name: 'Vest', amount: 25 },
      { id: 'changed', name: 'Belt', amount: 10 },
      { id: 'blank', name: 'Chains' },
      { id: 'blanked', name: 'Bands', amount: 5 },
    ];
    const typed = { same: '25.0', changed: '12.5', blank: ' ', blanked: '', off: '40' };
    expect(amountsNotLogged(typed, { modifications })).toEqual({ changed: '12.5', blanked: '', off: '40' });
    expect(amountsNotLogged({ off: '40' }, {})).toEqual({ off: '40' });
  });

  it('sends none for a blank, invalid, negative, inactive or non-amount entry', () => {
    expect(amountsToSend([vest], ['vest'], { vest: '  ' })).toEqual({});
    expect(amountsToSend([vest], ['vest'], { vest: 'abc' })).toEqual({});
    expect(amountsToSend([vest], ['vest'], { vest: '-5' })).toEqual({});
    expect(amountsToSend([vest], [], { vest: '30' })).toEqual({});
    expect(amountsToSend([mod('plain')], ['plain'], { plain: '30' })).toEqual({});
    expect(amountsToSend(null, ['vest'], { vest: '30' })).toEqual({});
  });
});
