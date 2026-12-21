import {
  ADDED_LIFT_PARAM,
  SWAPPED_LIFT_PARAM,
  pickedLiftMessage,
  savedLiftHref,
  savedLiftMessage,
} from '../savedLiftFlag';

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

describe('the added and swapped flags (#2555)', () => {
  const planned = [{ lift: 'bench-press' }, { lift: 'custom-1' }];
  const customLifts = [{ id: 'custom-1', name: 'Zercher Carry' }];

  it('builds the URL with the flag it is given', () => {
    expect(savedLiftHref('/macrocycle/1/workout/2/detail/manage-lifts', 'Push-up', ADDED_LIFT_PARAM)).toBe(
      '/macrocycle/1/workout/2/detail/manage-lifts?added=Push-up',
    );
    expect(savedLiftHref('/m?x=1', 'Bench Press', SWAPPED_LIFT_PARAM)).toBe('/m?x=1&swapped=Bench%20Press');
  });

  it('says a planned lift was added or swapped in, by the name the workout shows', () => {
    expect(pickedLiftMessage(ADDED_LIFT_PARAM, 'Bench Press', planned, customLifts)).toBe('Added Bench Press.');
    expect(pickedLiftMessage(SWAPPED_LIFT_PARAM, 'bench-press', planned, customLifts)).toBe('Swapped in Bench Press.');
  });

  it('matches a custom lift picked by its name, though the workout plans it by id', () => {
    expect(pickedLiftMessage(ADDED_LIFT_PARAM, 'Zercher Carry', planned, customLifts)).toBe('Added Zercher Carry.');
    // The saved flag shares the match, so it names a custom lift given by name too.
    expect(savedLiftMessage('Zercher Carry', planned, customLifts)).toBe('Saved Zercher Carry’s settings.');
  });

  it('says nothing for a lift the workout doesn’t plan, or for no single lift', () => {
    for (const value of [undefined, '', 'Deadlift', '<b>x</b>', ['bench-press', 'custom-1']]) {
      expect(pickedLiftMessage(ADDED_LIFT_PARAM, value, planned, customLifts)).toBeNull();
    }
  });
});
