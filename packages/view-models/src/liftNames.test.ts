import { liftListing, plannedLiftName, toCustomLiftName } from './liftNames';

describe('toCustomLiftName', () => {
  it('marks a deleted lift archived, and only a deleted one', () => {
    expect(toCustomLiftName({ id: 'c1', name: 'Yoke Walk', archivedAt: '2026-12-01' })).toEqual({
      id: 'c1',
      name: 'Yoke Walk',
      archived: true,
    });
    expect(toCustomLiftName({ id: 'c2', name: 'Sled Push', archivedAt: null })).toEqual({ id: 'c2', name: 'Sled Push' });
  });
});

describe('liftListing and plannedLiftName', () => {
  it('names a custom lift stored by its id by its name', () => {
    const name = liftListing(['c1', 'Squat'], [{ id: 'c1', name: 'Yoke Walk' }]);
    expect(name('c1')).toBe('Yoke Walk');
    expect(name('Squat')).toBe('Squat');
  });

  it('names a lift as stored when no custom lift has its id', () => {
    expect(plannedLiftName([{ lift: 'Bench Press' }])('Bench Press')).toBe('Bench Press');
  });
});
