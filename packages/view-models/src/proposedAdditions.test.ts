import { orderProposedAdditions, proposedAdditionGroups, proposedAdditionsFor, proposedAdditionText } from './proposedAdditions';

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
      proposedAdditionGroups(entries, programs).map((g) => [g.program?.name ?? null, g.entries.map((x) => x.id)]),
    ).toEqual([
      ['Second', ['other-old']],
      ['First', ['mine-day1', 'mine-day3', 'mine-noday']],
      [null, ['none']],
    ]);
  });

  it('has no group for the entries naming no program when there are none', () => {
    const placed = entries.filter((x) => x.programId !== null);
    expect(proposedAdditionGroups(placed, programs).map((g) => g.program?.id)).toEqual(['p2', 'p1']);
    expect(proposedAdditionGroups([], programs)).toEqual([]);
  });
});

describe('proposedAdditionText (#2881)', () => {
  it('names the lift, and its day when it has one', () => {
    expect(proposedAdditionText({ liftName: 'Face Pull', day: 2 })).toBe('Face Pull, Day 2');
    expect(proposedAdditionText({ liftName: 'Upright Row', day: null })).toBe('Upright Row');
  });
});
