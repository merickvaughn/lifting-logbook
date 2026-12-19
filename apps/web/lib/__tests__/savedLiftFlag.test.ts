import { savedLiftHref, savedLiftMessage } from '../savedLiftFlag';

describe('savedLiftFlag (#2416)', () => {
  it('builds the URL Save goes to, with or without a query of its own', () => {
    expect(savedLiftHref('/macrocycle/1/workout/2/detail/manage-lifts', 'Cable Curl')).toBe(
      '/macrocycle/1/workout/2/detail/manage-lifts?saved=Cable%20Curl',
    );
    expect(savedLiftHref('/macrocycle/1/workout/2?lift=squat', 'squat')).toBe('/macrocycle/1/workout/2?lift=squat&saved=squat');
  });

  const planned = [{ lift: 'bench-press' }, { lift: 'custom-1' }];
  const customLifts = [{ id: 'custom-1', name: 'Zercher Carry' }];

  it('names a lift as the workout shows it', () => {
    expect(savedLiftMessage('bench-press', planned, customLifts)).toBe('Saved Bench Press’s settings.');
    expect(savedLiftMessage('custom-1', planned, customLifts)).toBe('Saved Zercher Carry’s settings.');
  });

  it('says nothing for a lift the workout lacks, or for no single lift', () => {
    for (const value of [undefined, '', 'Deadlift', 'anything else', ['bench-press', 'custom-1']]) {
      expect(savedLiftMessage(value, planned, customLifts)).toBeNull();
    }
  });
});
