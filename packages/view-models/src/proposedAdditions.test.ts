import {
  matchingLifts,
  orderProposedAdditions,
  PROPOSED_ADDITIONS_FULL,
  proposedAdditionError,
  proposedAdditionGone,
  proposedAdditionGroups,
  proposedAdditionsFor,
  proposedAdditionText,
  proposedLiftChoices,
  savedProgramDays,
} from './proposedAdditions';

const e = (id: string, programId: string | null, day: number | null, createdAt: string) => ({ id, programId, day, createdAt });

const entries = [
  e('other-old', 'p2', 1, '2026-01-01'),
  e('none', null, null, '2026-02-01'),
  e('mine-noday', 'p1', null, '2026-01-15'),
  e('mine-day3', 'p1', 3, '2026-01-10'),
  e('mine-day1', 'p1', 1, '2026-03-01'),
];

// spec: requirement-237
describe('orderProposedAdditions (#2854)', () => {
  it("puts the open program's entries first by day, then the rest oldest first", () => {
    expect(orderProposedAdditions(entries, 'p1').map((x) => x.id)).toEqual([
      'mine-day1',
      'mine-day3',
      'mine-noday',
      'other-old',
      'none',
    ]);
  });

  it('with no program open, lists every entry oldest first', () => {
    expect(orderProposedAdditions(entries, null).map((x) => x.id)).toEqual([
      'other-old',
      'mine-day3',
      'mine-noday',
      'none',
      'mine-day1',
    ]);
  });

  it("doesn't reorder the list it was given", () => {
    const copy = [...entries];
    orderProposedAdditions(entries, 'p1');
    expect(entries).toEqual(copy);
  });
});

// spec: requirement-268
describe('proposedAdditionsFor (#2854)', () => {
  it("keeps only the program's entries, by day", () => {
    expect(proposedAdditionsFor(entries, 'p1').map((x) => x.id)).toEqual(['mine-day1', 'mine-day3', 'mine-noday']);
    expect(proposedAdditionsFor(entries, 'p3')).toEqual([]);
  });
});

describe('proposedAdditionGroups (#2881)', () => {
  const programs = [
    { id: 'p2', name: 'Second' },
    { id: 'p1', name: 'First' },
    { id: 'p3', name: 'Empty' },
  ];

  it('groups by program in the order given, skipping programs with none, then the entries naming no program', () => {
    expect(
      proposedAdditionGroups(entries, programs).map((g) => [g.program?.name ?? 'no program', g.entries.map((x) => x.id)]),
    ).toEqual([
      ['Second', ['other-old']],
      ['First', ['mine-day1', 'mine-day3', 'mine-noday']],
      ['no program', ['none']],
    ]);
  });

  it('has no group for the entries naming no program when there are none', () => {
    const placed = entries.filter((x) => x.programId !== null);
    expect(proposedAdditionGroups(placed, programs).map((g) => g.program?.id)).toEqual(['p2', 'p1']);
    expect(proposedAdditionGroups([], programs)).toEqual([]);
  });

  it('keeps entries naming a program no longer listed, under "A deleted program" before the unplaced ones', () => {
    const others = programs.filter((p) => p.id !== 'p1');
    expect(
      proposedAdditionGroups(entries, others).map((g) => [g.program?.name ?? 'no program', g.entries.map((x) => x.id)]),
    ).toEqual([
      ['Second', ['other-old']],
      ['A deleted program', ['mine-day1', 'mine-day3', 'mine-noday']],
      ['no program', ['none']],
    ]);
  });
});

describe('proposedAdditionError (#2854, #2881)', () => {
  const refused = (message: string) => Object.assign(new Error(message), { status: 400 });

  it("says the API's refusals in words the lifter can act on", () => {
    expect(proposedAdditionError(refused('You can keep up to 100 proposed additions'), 'add the lift')).toBe(
      PROPOSED_ADDITIONS_FULL,
    );
    expect(proposedAdditionError(refused("'LG' has no day 4"), 'add the lift')).toBe(
      'That program has no such day. Save the program first, or pick another day or none.',
    );
    expect(proposedAdditionError(refused("'x' is not one of your programs"), 'add the lift')).toBe(
      'That program no longer exists. Pick another, or none.',
    );
    expect(proposedAdditionError(refused("'x' is not a lift"), 'add the lift')).toBe('That lift no longer exists. Pick another.');
  });

  it('says an entry gone from the list (404) was removed, and only then reads it as gone', () => {
    const gone = Object.assign(new Error('not found'), { status: 404 });
    expect(proposedAdditionGone(gone)).toBe(true);
    expect(proposedAdditionGone(refused('x'))).toBe(false);
    expect(proposedAdditionGone(new Error('Network request failed'))).toBe(false);
    expect(proposedAdditionError(gone, 'save the change')).toBe(
      'That lift is no longer in your proposed additions. It may have been removed on another device.',
    );
  });

  it('reads anything else, and a refusal quoting a name, as a connection problem', () => {
    const connection = 'Couldn’t save the change. Check your connection and try again.';
    expect(proposedAdditionError(new Error('Network request failed'), 'save the change')).toBe(connection);
    expect(proposedAdditionError(Object.assign(new Error("'LG' has no day 4"), { status: 500 }), 'save the change')).toBe(connection);
    // A program named like the full-list message doesn't read as the full list.
    expect(proposedAdditionError(refused("'You can keep up to 3 proposed additions' has no Day"), 'save the change')).toBe(connection);
  });
});

describe('proposedLiftChoices and matchingLifts (#2881)', () => {
  const choices = proposedLiftChoices(
    ['Face Pull', 'Back Squat', 'Front Squat'],
    [
      { id: 'c1', name: 'Belt Squat' },
      { id: 'c2', name: 'Old Squat', archivedAt: '2026-01-01' },
    ],
  );

  it('offers every catalog lift by name, then live custom lifts by id', () => {
    expect(choices).toEqual([
      { value: 'Face Pull', label: 'Face Pull' },
      { value: 'Back Squat', label: 'Back Squat' },
      { value: 'Front Squat', label: 'Front Squat' },
      { value: 'c1', label: 'Belt Squat' },
    ]);
  });

  it('matches every word of the query in any order and case, up to the limit, and nothing for no query', () => {
    expect(matchingLifts(choices, 'squat', 10).map((c) => c.label)).toEqual(['Back Squat', 'Front Squat', 'Belt Squat']);
    expect(matchingLifts(choices, 'SQUAT back', 10).map((c) => c.label)).toEqual(['Back Squat']);
    expect(matchingLifts(choices, 'squat', 2)).toHaveLength(2);
    expect(matchingLifts(choices, '  ', 10)).toEqual([]);
  });
});

describe('savedProgramDays (#2881)', () => {
  it("lists each saved offset's stored day once, in order", () => {
    expect(savedProgramDays([{ offset: 2 }, { offset: 0 }, { offset: 2 }, { offset: 4 }])).toEqual([1, 3, 5]);
    expect(savedProgramDays([])).toEqual([]);
  });
});

describe('proposedAdditionText (#2881)', () => {
  it('names the lift, and its day when it has one', () => {
    expect(proposedAdditionText({ liftName: 'Face Pull', day: 2 })).toBe('Face Pull, Day 2');
    expect(proposedAdditionText({ liftName: 'Upright Row', day: null })).toBe('Upright Row');
  });
});
