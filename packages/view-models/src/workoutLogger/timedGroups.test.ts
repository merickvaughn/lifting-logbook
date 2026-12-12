import { setKey } from './sets';
import { anyMemberLogged, formatZoneClock, groupCapSeconds, nextZoneSet, zoneState } from './timedGroups';
import type { LiftData, LoggedSet } from './types';

const logged = (id: string): LoggedSet => ({ id, weight: 100, reps: 5 }) as LoggedSet;

function lift(name: string, over: Partial<LiftData> = {}): LiftData {
  return {
    lift: name,
    isBodyweightComponent: false,
    warmUpSets: [],
    workingSets: [
      { setNum: 1, totalLoad: 100, reps: 5, amrap: false },
      { setNum: 2, totalLoad: 100, reps: 5, amrap: false },
    ],
    ...over,
  };
}

describe('groupCapSeconds (#2066)', () => {
  const cap = { kind: 'cap' as const, seconds: 900 };
  it('reads a row group’s cap from its members', () => {
    expect(groupCapSeconds({ source: 'row', members: [lift('A', { groupTiming: cap }), lift('B', { groupTiming: cap })] })).toBe(900);
  });
  it('has none for an interval group, an untimed group, or a group no row plans', () => {
    const every = { kind: 'interval' as const, seconds: 60, rounds: 10 };
    expect(groupCapSeconds({ source: 'row', members: [lift('A', { groupTiming: every })] })).toBeUndefined();
    expect(groupCapSeconds({ source: 'row', members: [lift('A')] })).toBeUndefined();
    expect(groupCapSeconds({ source: 'workout', members: [lift('A', { groupTiming: cap })] })).toBeUndefined();
  });
});

describe('zoneState (#2066)', () => {
  it('waits until the first set starts it', () => {
    expect(zoneState(undefined, 600, 5_000)).toEqual({ status: 'waiting' });
  });
  it('counts down from the start, then is over', () => {
    expect(zoneState(0, 600, 0)).toEqual({ status: 'running', secondsLeft: 600 });
    expect(zoneState(0, 600, 599_500)).toEqual({ status: 'running', secondsLeft: 1 });
    expect(zoneState(0, 600, 600_000)).toEqual({ status: 'over' });
    expect(zoneState(0, 600, 900_000)).toEqual({ status: 'over' });
  });
});

describe('formatZoneClock', () => {
  it('reads as minutes and seconds', () => {
    expect(formatZoneClock(900)).toBe('15:00');
    expect(formatZoneClock(61)).toBe('1:01');
    expect(formatZoneClock(0)).toBe('0:00');
  });
});

describe('nextZoneSet (#2066)', () => {
  const bench = lift('Bench Press');
  const members = [bench, lift('Barbell Row')];
  it('offers the first set not logged, round by round in the members’ order', () => {
    const next = nextZoneSet(members, new Map([[setKey(bench, 1), logged('1')]]));
    expect([next?.lift.lift, next?.set.setNum]).toEqual(['Barbell Row', 1]);
  });
  it('offers nothing once every set is logged', () => {
    const all = new Map(members.flatMap((m) => [1, 2].map((n) => [setKey(m, n), logged(`${m.lift}${n}`)] as const)));
    expect(nextZoneSet(members, all)).toBeUndefined();
  });
});

describe('anyMemberLogged', () => {
  it('is true once a member’s set is logged', () => {
    const row = lift('Barbell Row');
    const members = [lift('Bench Press'), row];
    expect(anyMemberLogged(members, new Map())).toBe(false);
    expect(anyMemberLogged(members, new Map([[setKey(row, 2), logged('x')]]))).toBe(true);
  });
});
