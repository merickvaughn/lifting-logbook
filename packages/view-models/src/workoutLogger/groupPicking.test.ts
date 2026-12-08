import { groupMembers, pickLift, pickSavedGroup, positionOfLift, sameLift, type DayLiftChoice } from './groupPicking';
import { dayGroups, loggerPositions } from './groups';
import { NO_DAY_EDITS } from './dayEdits';
import type { LiftData } from './types';

const DAY: DayLiftChoice[] = [
  { key: 'Bench Press', lift: 'Bench Press', name: 'Bench Press', groupedIn: 'Superset A' },
  { key: 'Barbell Row', lift: 'Barbell Row', name: 'Barbell Row' },
  { key: 'Squat', lift: 'Squat', name: 'Squat' },
];
const NONE = { chosen: [], extras: [] };

describe('sameLift (#1744)', () => {
  it('matches a catalog lift by another of its names, and a custom lift by id or name', () => {
    expect(sameLift('Back Squat', 'Squat', [])).toBe(true);
    expect(sameLift('Squat', 'Deadlift', [])).toBe(false);
    expect(sameLift('custom-1', 'Landmine Press', [{ id: 'custom-1', name: 'Landmine Press' }])).toBe(true);
  });
});

describe('pickLift (#1744)', () => {
  it('chooses the day’s lift, once', () => {
    const once = pickLift(NONE, 'Barbell Row', DAY, []);
    expect(once).toEqual({ ok: true, choice: { chosen: ['Barbell Row'], extras: [] } });
    expect(once.ok && pickLift(once.choice, 'Barbell Row', DAY, [])).toEqual(once);
  });

  it('adds a lift the day doesn’t have for today, once', () => {
    const once = pickLift(NONE, 'Deadlift', DAY, []);
    expect(once).toEqual({ ok: true, choice: { chosen: [], extras: ['Deadlift'] } });
    expect(once.ok && pickLift(once.choice, 'Deadlift', DAY, [])).toEqual(once);
  });

  it('refuses a lift the day has only in a group already, rather than adding another occurrence', () => {
    expect(pickLift(NONE, 'Bench Press', DAY, [])).toEqual({ ok: false, lift: DAY[0], groupedIn: 'Superset A' });
  });
});

describe('pickSavedGroup (#1744)', () => {
  it('chooses the day’s lifts, adds the rest for today, and refuses the grouped ones', () => {
    const picked = pickSavedGroup([{ lift: 'Bench Press' }, { lift: 'Squat' }, { lift: 'Deadlift' }], DAY, []);
    expect(picked.choice).toEqual({ chosen: ['Squat'], extras: ['Deadlift'] });
    expect(picked.refused).toEqual([{ lift: DAY[0], groupedIn: 'Superset A' }]);
  });
});

describe('groupMembers (#1744)', () => {
  it('lists the chosen day lifts in the day’s order, then each lift added as its first occurrence', () => {
    const day: DayLiftChoice[] = [...DAY, { key: 'Squat#1', lift: 'Squat', occurrence: 1, name: 'Squat' }];
    expect(groupMembers({ chosen: ['Squat#1', 'Barbell Row'], extras: ['Deadlift'] }, day)).toEqual([
      { key: 'Barbell Row', lift: 'Barbell Row' },
      { key: 'Squat#1', lift: 'Squat', occurrence: 1 },
      { key: '0:Deadlift', lift: 'Deadlift' },
    ]);
  });
});

describe('positionOfLift (#1744)', () => {
  const lift = (name: string): LiftData => ({ lift: name, isBodyweightComponent: false, warmUpSets: [], workingSets: [] });
  const lifts = [lift('Squat'), lift('Bench Press'), lift('Barbell Row')];
  const edits = { ...NO_DAY_EDITS, pairings: [{ label: 'A', members: [{ lift: 'Bench Press' }, { lift: 'Barbell Row' }] }] };
  const positions = loggerPositions(lifts, dayGroups(lifts, { loggedSets: new Map(), dayEdits: edits }));

  it('finds a lift’s own position, or its group’s, and only of the kind asked for', () => {
    expect(positionOfLift(positions, lifts, '0:Squat')).toBe(0);
    expect(positionOfLift(positions, lifts, '0:Barbell Row')).toBe(1);
    expect(positionOfLift(positions, lifts, '0:Barbell Row', 'lift')).toBe(-1);
    expect(positionOfLift(positions, lifts, '0:Deadlift')).toBe(-1);
  });
});
