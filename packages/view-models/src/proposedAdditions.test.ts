import { orderProposedAdditions, proposedAdditionsFor } from './proposedAdditions';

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

// spec: requirement-259
describe('proposedAdditionsFor (#2854)', () => {
  it("keeps only the program's entries, by day", () => {
    expect(proposedAdditionsFor(entries, 'p1').map((x) => x.id)).toEqual(['mine-day1', 'mine-day3', 'mine-noday']);
    expect(proposedAdditionsFor(entries, 'p3')).toEqual([]);
  });
});
