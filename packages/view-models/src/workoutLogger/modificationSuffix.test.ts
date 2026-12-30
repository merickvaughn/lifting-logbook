import { modificationsAdded, modificationSuffix } from './modifications';

describe('modificationsAdded', () => {
  it('keeps only the ids the set doesn’t already carry', () => {
    expect(modificationsAdded(['m1', 'm2'], ['m1'])).toEqual(['m2']);
    expect(modificationsAdded(['m1'])).toEqual(['m1']);
    expect(modificationsAdded(['m1'], ['m1'])).toEqual([]);
  });
});

describe('modificationSuffix (#1152, #2157)', () => {
  it('is empty for a set without modifications', () => {
    expect(modificationSuffix(undefined)).toBe('');
    expect(modificationSuffix({ modifications: [] })).toBe('');
  });

  it('lists the names, with a load amount after the name that has one', () => {
    expect(
      modificationSuffix({
        modifications: [
          { id: 'a', name: 'Paused' },
          { id: 'b', name: 'Vest', amount: 20 },
        ],
      }),
    ).toBe(' · Paused, Vest 20 lb');
  });

  it('shows a zero amount rather than dropping it', () => {
    expect(modificationSuffix({ modifications: [{ id: 'b', name: 'Vest', amount: 0 }] })).toBe(' · Vest 0 lb');
  });
});
