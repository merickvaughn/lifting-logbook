import { setKey, type LoggedSet } from '@lifting-logbook/view-models/logger';

import { moveAfterLog, type ComplexLift, type LoggableLift, type WorkoutLift } from './workout';

// spec: requirement-332
// Where the Workout tab goes once a set's Log lands (#3413), as the web logger's #3393.

function lift(name: string, sets: number, extra: Partial<LoggableLift> = {}): LoggableLift {
  return {
    kind: 'sets',
    lift: name,
    name,
    isBodyweightComponent: false,
    warmUpSets: [],
    workingSets: Array.from({ length: sets }, (_, i) => ({ setNum: i + 1, totalLoad: 100, reps: 5, amrap: false })),
    plannedSets: sets,
    added: false,
    increment: 5,
    ...extra,
  };
}
const complex = (name: string, saved: number): ComplexLift =>
  ({ kind: 'complex', lift: name, name, slot: { logged: Array.from({ length: saved }, () => ({})) } }) as unknown as ComplexLift;
const web: WorkoutLift = { kind: 'web', lift: 'Pull-up', name: 'Pull-up', reason: 'body-weight' };

/** A set's key, from "Squat#1": the lift and its set number, as `setKey` writes them. */
const k = (set: string) => {
  const [name = '', n = '0'] = set.split('#');
  return setKey({ lift: name }, Number(n));
};
/** The sets logged, each as "Squat#1". */
function logged(...sets: string[]) {
  const done = new Set(sets.map(k));
  return (key: string) => (done.has(key) ? ({ id: key } as unknown as LoggedSet) : undefined);
}

/** Where the tab goes once `set` ("Squat#2") is logged. */
const move = (lifts: readonly WorkoutLift[], recordOf: ReturnType<typeof logged>, set: string) => moveAfterLog(lifts, recordOf, k(set));

describe('moveAfterLog (#3413)', () => {
  const day = [lift('Squat', 2), web, lift('Bench Press', 2), lift('Row', 1)];

  it('stays on a lift with a set still to log', () => {
    expect(move(day, logged(), 'Squat#1')).toBeNull();
  });

  it('goes to the next lift with a set to log, passing over one the web logs and one already done', () => {
    expect(move(day, logged('Squat#1', 'Bench Press#1', 'Bench Press#2'), 'Squat#2')).toEqual({ to: 'card', index: 3, name: 'Row' });
  });

  it('looks past the last lift to the first', () => {
    expect(move(day, logged(), 'Row#1')).toEqual({ to: 'card', index: 0, name: 'Squat' });
  });

  it('goes to a complex with no round saved, then the finish, once every lift is logged', () => {
    const done = logged('Squat#1', 'Squat#2', 'Bench Press#1', 'Bench Press#2');
    const withComplexes = [...day, complex('Bear complex', 1), complex('Clean complex', 0)];
    expect(move(withComplexes, done, 'Row#1')).toEqual({ to: 'card', index: 5, name: 'Clean complex, complex' });
    expect(move(day, done, 'Row#1')).toEqual({ to: 'finish' });
  });

  it('keeps a superset on screen until every one of its lifts is logged', () => {
    const superset = [lift('Curl', 1, { group: 'A' }), lift('Pushdown', 1, { group: 'A' }), lift('Squat', 1)];
    expect(move(superset, logged(), 'Curl#1')).toBeNull();
    expect(move(superset, logged('Curl#1'), 'Pushdown#1')).toEqual({ to: 'card', index: 2, name: 'Squat' });
    // Back to the group from the last lift: it is named as its card names it.
    expect(move(superset, logged('Pushdown#1'), 'Squat#1')).toMatchObject({ to: 'card', index: 0 });
  });
});
