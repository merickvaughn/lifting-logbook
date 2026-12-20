import { deloadSets, planFocusDay } from '@src/core';
import { block, entry, resolveMuscles } from './focusFixtures';

describe('deloadSets (#2234)', () => {
  it.each([
    [5, 3],
    [4, 2],
    [3, 2],
    [2, 1],
    [1, 1],
  ])('halves %i sets, rounded up, to %i', (sets, expected) => {
    expect(deloadSets(sets)).toBe(expected);
  });
});

describe('planFocusDay in a deload week (#2234)', () => {
  const pool = [entry('Lateral Raise', { sets: 5 }), entry('Face Pull', { sets: 1 })];
  const base = {
    plannedLifts: [],
    rotationIndex: 0,
    workoutsPerWeek: 4,
    today: '2026-10-23',
    resolveMuscles,
    budget: { sets: 20, minutes: 60 },
  };
  const groupFor = (deload: 'none' | 'reduce' | 'skip', deloadWeek: boolean) =>
    planFocusDay({ ...base, blocks: [block({ deload, pool })], deloadWeek }).groups[0];

  it('plans as any other week under No change', () => {
    const group = groupFor('none', true);
    expect(group?.deload).toBe('none');
    expect(group?.selection.items.map((item) => [item.lift, item.sets, item.deloadFrom])).toEqual([
      ['Lateral Raise', 5, undefined],
      ['Face Pull', 1, undefined],
    ]);
  });

  it('halves each lift under Reduce, noting the count before, and totals the halved sets', () => {
    const plan = planFocusDay({ ...base, blocks: [block({ deload: 'reduce', pool })], deloadWeek: true });
    const [group] = plan.groups;
    expect(group?.deload).toBe('reduce');
    expect(group?.selection.items.map((item) => [item.lift, item.sets, item.deloadFrom])).toEqual([
      ['Lateral Raise', 3, 5],
      // Already at one set: unchanged, so nothing to note.
      ['Face Pull', 1, undefined],
    ]);
    expect(plan.sets).toBe(4);
  });

  it('plans nothing under Skip and lists each lift it would have planned as skipped for the deload', () => {
    const plan = planFocusDay({ ...base, blocks: [block({ deload: 'skip', pool })], deloadWeek: true });
    const [group] = plan.groups;
    expect(group?.deload).toBe('skip');
    expect(group?.selection.items).toEqual([]);
    expect(group?.selection.skipped).toEqual([
      { lift: 'Lateral Raise', reason: 'deload', detail: '' },
      { lift: 'Face Pull', reason: 'deload', detail: '' },
    ]);
    expect(plan.sets).toBe(0);
  });

  it('offers no lifts to pick under Skip, so a pick-mode block has nothing to choose', () => {
    const picking = block({ deload: 'skip', selection: 'pick', pool: [entry('Lateral Raise'), entry('Face Pull')] });
    const training = planFocusDay({ ...base, blocks: [picking], deloadWeek: false }).groups[0];
    expect(training?.selection.suggestions.map((s) => s.lift)).toEqual(['Lateral Raise', 'Face Pull']);
    const deload = planFocusDay({ ...base, blocks: [picking], deloadWeek: true }).groups[0];
    expect(deload?.selection.suggestions).toEqual([]);
    expect(deload?.selection.items).toEqual([]);
  });

  it('ignores the choice outside a deload week', () => {
    const group = groupFor('skip', false);
    expect(group?.deload).toBeNull();
    expect(group?.selection.items.map((item) => item.sets)).toEqual([5, 1]);
  });

  it('applies after an overlap Reduce, so both cut sets', () => {
    const overlapping = block({ deload: 'reduce', overlap: 'reduce', pool: [entry('Lateral Raise', { sets: 5 })] });
    const plan = planFocusDay({
      ...base,
      blocks: [overlapping],
      plannedLifts: ['Fixture Arnold Press'],
      deloadWeek: true,
    });
    const item = plan.groups[0]?.selection.items[0];
    expect(item).toMatchObject({ sets: 2, reducedFrom: 5, deloadFrom: 4 });
  });
});
