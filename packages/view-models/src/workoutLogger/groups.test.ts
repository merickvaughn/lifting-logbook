import { NO_DAY_EDITS, type DayState } from './dayEdits';
import {
  dayGroupLetters,
  dayGroups,
  groupRounds,
  groupTitle,
  loggerPositions,
  nextGroupLabel,
  programDayNumber,
  taggedSets,
  withoutPairing,
  withPairing,
} from './groups';
import { setKey } from './sets';
import type { LiftData, LoggedSet, WorkoutDayEdits } from './types';

const logged = (id: string, setGroup?: string): LoggedSet =>
  ({ id, weight: 100, reps: 5, ...(setGroup && { setGroup }) }) as LoggedSet;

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

const state = (loggedSets: [string, LoggedSet][] = [], dayEdits: WorkoutDayEdits = NO_DAY_EDITS): DayState => ({
  loggedSets: new Map(loggedSets),
  dayEdits,
});

const summary = (lifts: LiftData[], s: DayState) =>
  dayGroups(lifts, s).map((g) => `${groupTitle(g)} ${g.source} ${g.members.map((m) => m.lift).join('+')}`);

describe('dayGroups (#1744)', () => {
  it('groups the lifts the workout plans with one letter, a row group and a program-day group', () => {
    const lifts = [
      lift('Bench Press', { group: 'A' }),
      lift('Squat'),
      lift('Barbell Row', { group: 'A' }),
      lift('Curl', { group: 'B', dayGroupId: 'g1' }),
      lift('Dips', { group: 'B', dayGroupId: 'g1' }),
      lift('Face Pull', { group: 'B', dayGroupId: 'g1' }),
    ];
    expect(summary(lifts, state())).toEqual([
      'Superset A row Bench Press+Barbell Row',
      'Circuit B day Curl+Dips+Face Pull',
    ]);
    expect(dayGroups(lifts, state())[1]?.dayGroupId).toBe('g1');
  });

  it('holds a pairing made for this workout on the device before any set is logged', () => {
    const lifts = [lift('Bench Press'), lift('Squat'), lift('Barbell Row')];
    const edits = withPairing(NO_DAY_EDITS, { label: 'A', members: [{ lift: 'Barbell Row' }, { lift: 'Bench Press' }] });
    // In the day's order, not the order picked.
    expect(summary(lifts, state([], edits))).toEqual(['Superset A workout Bench Press+Barbell Row']);
  });

  it('groups the lifts again from their logged sets’ label on a device with no pairing', () => {
    const lifts = [lift('Bench Press'), lift('Squat'), lift('Barbell Row')];
    const sets: [string, LoggedSet][] = [
      [setKey(lifts[0] as LiftData, 1), logged('r1', 'C')],
      [setKey(lifts[2] as LiftData, 1), logged('r2', 'C')],
      [setKey(lifts[1] as LiftData, 1), logged('r3')],
    ];
    expect(summary(lifts, state(sets))).toEqual(['Superset C workout Bench Press+Barbell Row']);
  });

  it('groups nothing from one lift’s label, and never groups focus work', () => {
    const lifts = [lift('Bench Press'), lift('Curl', { focus: { area: 'Arms', summary: '3 × 10' } })];
    const sets: [string, LoggedSet][] = [
      [setKey(lifts[0] as LiftData, 1), logged('r1', 'A')],
      [setKey(lifts[1] as LiftData, 1), logged('r2', 'A')],
    ];
    expect(dayGroups(lifts, state(sets))).toEqual([]);
  });

  it('lets a planned group win a lift a pairing also names, which then has too few lifts', () => {
    const lifts = [lift('Bench Press', { group: 'A' }), lift('Barbell Row', { group: 'A' }), lift('Squat')];
    const edits = withPairing(NO_DAY_EDITS, { label: 'B', members: [{ lift: 'Barbell Row' }, { lift: 'Squat' }] });
    expect(summary(lifts, state([], edits))).toEqual(['Superset A row Bench Press+Barbell Row']);
  });

  it('keeps a pairing whose tag a planned group now uses, shown with a letter no planned group uses (scenario A)', () => {
    // Paired as A for this workout, then an Every Day N group the API also lettered A.
    const lifts = [
      lift('Squat', { group: 'A', dayGroupId: 'g1' }),
      lift('Curl', { group: 'A', dayGroupId: 'g1' }),
      lift('Bench Press'),
      lift('Barbell Row'),
    ];
    const edits = withPairing(NO_DAY_EDITS, { label: 'A', members: [{ lift: 'Bench Press' }, { lift: 'Barbell Row' }] });
    const groups = dayGroups(lifts, state([], edits));
    expect(summary(lifts, state([], edits))).toEqual([
      'Superset A day Squat+Curl',
      'Superset B workout Bench Press+Barbell Row',
    ]);
    // New sets on it keep logging the tag it was made with.
    expect(groups[1]?.tag).toBe('A');
  });

  it('groups by the pairing on the device that made it, and by the logged tag elsewhere', () => {
    const lifts = [lift('Bench Press'), lift('Barbell Row'), lift('Squat')];
    const sets: [string, LoggedSet][] = [
      [setKey(lifts[0] as LiftData, 1), logged('r1', 'C')],
      [setKey(lifts[2] as LiftData, 1), logged('r2', 'C')],
    ];
    const edits = withPairing(NO_DAY_EDITS, { label: 'A', members: [{ lift: 'Bench Press' }, { lift: 'Barbell Row' }] });
    expect(summary(lifts, state(sets, edits))).toEqual(['Superset A workout Bench Press+Barbell Row']);
    expect(summary(lifts, state(sets))).toEqual(['Superset C workout Bench Press+Squat']);
  });

  it('keeps a pairing when a member is swapped, the swapped-in lift taking its place, and drops a removed one', () => {
    const edits = withPairing(NO_DAY_EDITS, {
      label: 'A',
      members: [{ lift: 'Bench Press' }, { lift: 'Barbell Row' }, { lift: 'Squat' }],
    });
    const swapped = [lift('Dumbbell Press', { replaces: 'Bench Press' }), lift('Barbell Row'), lift('Squat')];
    expect(summary(swapped, state([], edits))).toEqual(['Circuit A workout Dumbbell Press+Barbell Row+Squat']);
    const removed = [lift('Barbell Row'), lift('Squat')];
    expect(summary(removed, state([], edits))).toEqual(['Superset A workout Barbell Row+Squat']);
  });

  it('pairs one occurrence of a lift the day plans twice', () => {
    const lifts = [lift('Bench Press'), lift('Bench Press', { occurrence: 1 }), lift('Barbell Row')];
    const edits = withPairing(NO_DAY_EDITS, {
      label: 'A',
      members: [{ lift: 'Bench Press', occurrence: 1 }, { lift: 'Barbell Row' }],
    });
    const [group] = dayGroups(lifts, state([], edits));
    expect(group?.members.map((m) => m.occurrence ?? 0)).toEqual([1, 0]);
  });
});

describe('nextGroupLabel (#1744)', () => {
  it('takes the first letter no planned group, logged set or pairing uses', () => {
    const lifts = [lift('Bench Press', { group: 'A' }), lift('Barbell Row', { group: 'A' }), lift('Squat')];
    const sets: [string, LoggedSet][] = [[setKey(lifts[2] as LiftData, 1), logged('r1', 'B')]];
    const edits = withPairing(NO_DAY_EDITS, { label: 'C', members: [] });
    expect(nextGroupLabel(lifts, state(sets, edits))).toBe('D');
  });

  it('is undefined once every letter is used', () => {
    const edits: WorkoutDayEdits = {
      ...NO_DAY_EDITS,
      pairings: Array.from({ length: 26 }, (_, i) => ({ label: String.fromCharCode(65 + i), members: [] })),
    };
    expect(nextGroupLabel([], state([], edits))).toBeUndefined();
  });
});

describe('groupRounds (#1744)', () => {
  it('lists each member’s set k in round k, a shorter member dropping out', () => {
    const bench = lift('Bench Press', {
      workingSets: [1, 2, 3].map((setNum) => ({ setNum, totalLoad: 100, reps: 5, amrap: false })),
    });
    const row = lift('Barbell Row');
    expect(groupRounds([bench, row]).map((round) => round.map((r) => `${r.lift.lift} ${r.set.setNum}`))).toEqual([
      ['Bench Press 1', 'Barbell Row 1'],
      ['Bench Press 2', 'Barbell Row 2'],
      ['Bench Press 3'],
    ]);
  });
});

describe('taggedSets and the pairing edits (#1744)', () => {
  it('finds the group’s sets that carry a tag, and no other set', () => {
    const lifts = [lift('Bench Press'), lift('Barbell Row'), lift('Squat')];
    const sets: [string, LoggedSet][] = [
      [setKey(lifts[0] as LiftData, 1), logged('r1', 'A')],
      [setKey(lifts[1] as LiftData, 1), logged('r2', 'A')],
      [setKey(lifts[1] as LiftData, 2), logged('r3')],
      [setKey(lifts[2] as LiftData, 1), logged('r4', 'A')],
    ];
    const group = dayGroups(lifts.slice(0, 2), state(sets))[0];
    expect(group && taggedSets(group, state(sets)).map((s) => s.set.id)).toEqual(['r1', 'r2']);
  });

  it('clears sets logged under the letter the API gave the group before it was lettered again (scenario B)', () => {
    // dg-1 was A and dg-2 B, with sets logged in B; opting out of dg-1 letters dg-2 A.
    const lifts = [lift('Bench Press', { group: 'A', dayGroupId: 'dg-2' }), lift('Barbell Row', { group: 'A', dayGroupId: 'dg-2' })];
    const sets: [string, LoggedSet][] = [
      [setKey(lifts[0] as LiftData, 1), logged('r1', 'B')],
      [setKey(lifts[1] as LiftData, 1), logged('r2', 'B')],
    ];
    const [group] = dayGroups(lifts, state(sets));
    expect(group?.label).toBe('A');
    expect(group && taggedSets(group, state(sets)).map((s) => s.set.id)).toEqual(['r1', 'r2']);
  });

  it('adds, replaces and removes a pairing by its label', () => {
    const one = withPairing(NO_DAY_EDITS, { label: 'A', members: [{ lift: 'Squat' }] });
    const again = withPairing(one, { label: 'A', members: [{ lift: 'Dips' }] });
    expect(again.pairings).toEqual([{ label: 'A', members: [{ lift: 'Dips' }] }]);
    expect(withoutPairing(again, 'A')).toEqual(NO_DAY_EDITS);
  });
});

describe('loggerPositions (#1744)', () => {
  it('makes a group one position, at its first member’s place', () => {
    const lifts = [lift('Squat'), lift('Bench Press', { group: 'A' }), lift('Curl'), lift('Barbell Row', { group: 'A' })];
    const positions = loggerPositions(lifts, dayGroups(lifts, state()));
    expect(positions.map((p) => (p.kind === 'lift' ? lifts[p.index]?.lift : groupTitle(p.group)))).toEqual([
      'Squat',
      'Superset A',
      'Curl',
    ]);
  });
});

describe('dayGroupLetters (#1744)', () => {
  const squat = { lift: 'Squat', sets: [] };
  const bench = { lift: 'Bench Press', sets: [] };
  const row = { lift: 'Barbell Row', sets: [] };

  it('gives the timer a pairing kept on the device for this workout', () => {
    const paired: WorkoutDayEdits = {
      ...NO_DAY_EDITS,
      pairings: [{ label: 'A', members: [{ lift: 'Bench Press' }, { lift: 'Barbell Row' }] }],
    };
    expect(dayGroupLetters([squat, bench, row], NO_DAY_EDITS)).toEqual([undefined, undefined, undefined]);
    expect(dayGroupLetters([squat, bench, row], paired)).toEqual([undefined, 'A', 'A']);
  });

  it('gives it a planned group, and lifts whose logged sets carry one letter', () => {
    const lifts = [
      { ...squat, group: 'A', dayGroupId: 'dg-1' },
      { lift: 'Deadlift', group: 'A', dayGroupId: 'dg-1', sets: [] },
      { ...bench, sets: [{ setNum: 1, setGroup: 'B' }] },
      { ...row, sets: [{ setNum: 1, setGroup: 'B' }, { setNum: 2 }] },
    ];
    expect(dayGroupLetters(lifts, NO_DAY_EDITS)).toEqual(['A', 'A', 'B', 'B']);
  });

  it('keeps each occurrence of a lift the day lists twice apart', () => {
    const paired: WorkoutDayEdits = {
      ...NO_DAY_EDITS,
      pairings: [{ label: 'A', members: [{ lift: 'Squat', occurrence: 1 }, { lift: 'Bench Press' }] }],
    };
    expect(dayGroupLetters([squat, bench, { ...squat, occurrence: 1 }], paired)).toEqual([undefined, 'A', 'A']);
  });
});

describe('programDayNumber (#1744)', () => {
  it("numbers a workout's day by its place among the program's days, as the program editor does", () => {
    // Leangains plans offsets 0, 2 and 4, each in every week.
    const leangains = [0, 2, 4, 0, 2, 4].map((offset) => ({ offset }));
    expect([0, 2, 4].map((offset) => programDayNumber(leangains, offset))).toEqual([1, 2, 3]);
  });

  it('gives no number for an offset no row is on', () => {
    expect(programDayNumber([{ offset: 0 }, { offset: 2 }], 1)).toBeUndefined();
  });
});
