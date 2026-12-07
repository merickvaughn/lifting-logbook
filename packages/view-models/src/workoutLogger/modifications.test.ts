import type { LiftModificationResponse, LiftingProgramSpecResponse } from '@lifting-logbook/types';
import { liftSets, planLift } from '../workoutPlan';
import {
  activeModifications,
  editChoices,
  editedModifications,
  ownMaxFor,
  ownMaxNote,
  ownModification,
  replanLift,
  sameIds,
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
