import { MAX_SET_NUM } from '@lifting-logbook/core';
import {
  addedSets,
  allSetsLogged,
  finishedDayEdits,
  initialLoggedSets,
  isDropped,
  isHeld,
  isLiftLogged,
  isWorkoutReadOnly,
  liveSets,
  loggedSetCount,
  nextAddedSet,
  nextSetNum,
  NO_DAY_EDITS,
  withAddedSets,
  withAnswered,
  withDropUndone,
  withEditedSet,
  withExistingSets,
  withSetAdded,
  withSetDropped,
  type DayState,
} from './dayEdits';
import { occurrenceKey, setKey } from './sets';
import type { LiftData, LoggedSet, WorkoutDayEdits } from './types';

const logged = (id: string, weight = 200, reps = 5): LoggedSet => ({ id, weight, reps }) as LoggedSet;

function lift(over: Partial<LiftData> = {}): LiftData {
  return {
    lift: 'Squat',
    isBodyweightComponent: false,
    warmUpSets: [],
    workingSets: [
      { setNum: 1, totalLoad: 200, reps: 5, amrap: false },
      { setNum: 2, totalLoad: 210, reps: 5, amrap: false },
    ],
    ...over,
  };
}

const squat = lift();
const key = occurrenceKey(squat);
const state = (loggedSets: [string, LoggedSet][] = [], dayEdits: WorkoutDayEdits = NO_DAY_EDITS): DayState => ({
  loggedSets: new Map(loggedSets),
  dayEdits,
});

describe('logged sets', () => {
  it('reads the sets the page passed as logged', () => {
    const l = lift({ workingSets: [{ setNum: 1, totalLoad: 200, reps: 5, amrap: false, existing: logged('a') }] });
    expect([...initialLoggedSets([l]).entries()]).toEqual([[setKey(l, 1), logged('a')]]);
  });

  it('adds a refreshed page\'s logged sets, keeping a newer copy logged here (#1579)', () => {
    const l = lift({
      workingSets: [
        { setNum: 1, totalLoad: 200, reps: 5, amrap: false, existing: logged('old') },
        { setNum: 2, totalLoad: 200, reps: 5, amrap: false, existing: logged('b') },
      ],
    });
    const prev = new Map([[setKey(l, 1), logged('new')]]);
    const next = withExistingSets(prev, [l]);
    expect(next.get(setKey(l, 1))?.id).toBe('new');
    expect(next.get(setKey(l, 2))?.id).toBe('b');
    expect(withExistingSets(next, [l])).toBe(next);
  });

  it('keeps the lift an edited set was stored under (#1608)', () => {
    const prev = new Map([['k', { ...logged('a'), storedLift: 'Front Squat' }]]);
    expect(withEditedSet(prev, 'k', logged('a', 210)).get('k')).toEqual({ ...logged('a', 210), storedLift: 'Front Squat' });
  });
});

describe('added and dropped sets (#1579)', () => {
  const edits = withSetAdded(NO_DAY_EDITS, key, { setNum: 3, totalLoad: 210, reps: 5 });

  it('adds sets after the lift\'s own, leaving out one whose number it now plans', () => {
    expect(withAddedSets(squat, edits).workingSets.map((ws) => ws.setNum)).toEqual([1, 2, 3]);
    const planned = withSetAdded(edits, key, { setNum: 2, totalLoad: 1, reps: 1 });
    expect(addedSets(squat, planned).map((a) => a.setNum)).toEqual([3]);
  });

  it('holds added sets and every set of an added lift, never a planned one', () => {
    expect(isHeld(squat, 3, edits)).toBe(true);
    expect(isHeld(squat, 1, edits)).toBe(false);
    expect(isHeld(lift({ added: true }), 1, NO_DAY_EDITS)).toBe(true);
  });

  it('holds every set of a focus lift, which follows its block, not the program (#2232)', () => {
    const focusLift = lift({ focus: { area: 'Shoulders', summary: '3 × 10–12' } });
    expect([1, 2, 3].map((setNum) => isHeld(focusLift, setNum, NO_DAY_EDITS))).toEqual([true, true, true]);
  });

  it('drops a set until it is logged, and undoes a drop', () => {
    const dropped = withSetDropped(NO_DAY_EDITS, setKey(squat, 2));
    expect(withSetDropped(dropped, setKey(squat, 2))).toBe(dropped);
    expect(isDropped(squat, 2, state([], dropped))).toBe(true);
    expect(isDropped(squat, 2, state([[setKey(squat, 2), logged('a')]], dropped))).toBe(false);
    expect(liveSets(squat, state([], dropped)).map((ws) => ws.setNum)).toEqual([1]);
    expect(withDropUndone(dropped, setKey(squat, 2)).dropped).toEqual([]);
  });
});

describe('whether the workout is logged', () => {
  const both: [string, LoggedSet][] = [
    [setKey(squat, 1), logged('a')],
    [setKey(squat, 2), logged('b')],
  ];

  it('counts every live set, and leaves focus work out of finishing (#1060)', () => {
    expect(isLiftLogged(squat, state(both))).toBe(true);
    expect(allSetsLogged([squat, lift({ lift: 'Curl', focus: { area: 'Arms', summary: '3 × 10' } })], state(both))).toBe(true);
    expect(allSetsLogged([squat], state(both.slice(0, 1)))).toBe(false);
    expect(allSetsLogged([lift({ focus: { area: 'Arms', summary: '' } })], state())).toBe(false);
  });

  it('counts the logged and planned sets as finishing does (#2051)', () => {
    const curl = lift({ lift: 'Curl', focus: { area: 'Arms', summary: '3 × 10' } });
    expect(loggedSetCount([squat, curl], state(both.slice(0, 1)))).toEqual({ logged: 1, planned: 2 });
    expect(loggedSetCount([squat], state())).toEqual({ logged: 0, planned: 2 });
    const dropped = withSetDropped(NO_DAY_EDITS, setKey(squat, 2));
    expect(loggedSetCount([squat], state(both.slice(0, 1), dropped))).toEqual({ logged: 1, planned: 1 });
    const added = withSetAdded(NO_DAY_EDITS, key, { setNum: 3, totalLoad: 210, reps: 5 });
    expect(loggedSetCount([squat], state(both, added))).toEqual({ logged: 2, planned: 3 });
  });

  it('stays loggable for a visit that opened loggable, or with an added set to log', () => {
    expect(isWorkoutReadOnly(true, false, [squat], state(both))).toBe(true);
    expect(isWorkoutReadOnly(true, true, [squat], state(both))).toBe(false);
    const added = withSetAdded(NO_DAY_EDITS, key, { setNum: 3, totalLoad: 210, reps: 5 });
    expect(isWorkoutReadOnly(true, false, [squat], state(both, added))).toBe(false);
  });
});

describe('+ Set', () => {
  it('numbers the next set, up to the most a set can be numbered', () => {
    expect(nextSetNum(squat)).toBe(3);
    expect(nextSetNum(lift({ workingSets: [{ setNum: MAX_SET_NUM, totalLoad: 1, reps: 1, amrap: false }] }))).toBeUndefined();
  });

  it('prefills from the last set: as logged, with body weight added back, or else as planned', () => {
    expect(nextAddedSet(squat, squat, new Map(), null)).toEqual({ setNum: 3, totalLoad: 210, reps: 5 });
    const dips = lift({ isBodyweightComponent: true });
    const loggedLast = new Map([[setKey(dips, 2), logged('a', 25, 8)]]);
    expect(nextAddedSet(dips, dips, loggedLast, 180)).toEqual({ setNum: 3, totalLoad: 205, reps: 8 });
  });
});

describe('Finish workout\'s day edits', () => {
  it('keeps dropped and answered sets, and nothing else (#1579, #1608)', () => {
    const added = withSetAdded(NO_DAY_EDITS, key, { setNum: 3, totalLoad: 210, reps: 5 });
    expect(finishedDayEdits(added)).toBeNull();
    expect(finishedDayEdits(withSetDropped(added, 'x'))).toEqual({ added: {}, dropped: ['x'] });
    expect(finishedDayEdits({ ...added, answered: ['a|1|1'] })).toEqual({ added: {}, dropped: [], answered: ['a|1|1'] });
  });

  it('adds answered sets once each', () => {
    expect(withAnswered({ ...NO_DAY_EDITS, answered: ['a'] }, ['a', 'b']).answered).toEqual(['a', 'b']);
  });
});
