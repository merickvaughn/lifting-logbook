// spec: requirement-347
import {
  heldLoggedChoice,
  lengthFieldLabel,
  lengthFieldValue,
  lengthHint,
  lengthSaveBlocker,
  lengthSummary,
  lengthText,
  loggedPastEndTexts,
  parseLength,
  scheduleChoiceTexts,
  shortenLessText,
  type LengthSaveState,
} from './macrocycleLength';

const day = (iso: string) => `day ${iso}`;

describe('lengthText and parseLength', () => {
  it('gives a mesocycle program its mesocycles and weeks, a repeating one its weeks', () => {
    expect(lengthText(12, 3)).toBe('4 mesocycles (12 weeks)');
    expect(lengthText(3, 3)).toBe('1 mesocycle (3 weeks)');
    expect(lengthText(10, 3)).toBe('10 weeks');
    expect(lengthText(1, 1)).toBe('1 week');
  });

  it('reads a typed length in the program’s units and refuses one it can’t run', () => {
    expect(parseLength('4', 3)).toMatchObject({ weeks: 12, invalid: false, maxUnits: 17, unit: 'mesocycles' });
    expect(parseLength('', 3)).toMatchObject({ weeks: null, invalid: false });
    expect(parseLength('18', 3)).toMatchObject({ weeks: null, invalid: true });
    expect(parseLength('2.5', 1)).toMatchObject({ weeks: null, invalid: true });
    expect(parseLength('0', 1).refusal).toBe('Enter a whole number of weeks from 1 to 52: a macrocycle runs at most 52 weeks.');
  });

  it('labels and fills the field in the program’s units', () => {
    expect(lengthFieldLabel(3)).toBe('Mesocycles (3 weeks each)');
    expect(lengthFieldLabel(1)).toBe('Weeks');
    expect(lengthFieldValue(12, 3)).toBe('4');
    // A length that isn't whole mesocycles leaves the field empty.
    expect(lengthFieldValue(10, 3)).toBe('');
  });
});

describe('the length change', () => {
  it('sums up the length it runs now, with the last workout when it is dated', () => {
    expect(lengthSummary(2, 12, 3, '2027-03-01', day)).toBe('Macrocycle 2 runs 4 mesocycles (12 weeks), last workout day 2027-03-01.');
    expect(lengthSummary(2, 8, 1, null, day)).toBe('Macrocycle 2 runs 8 weeks.');
  });

  it('keeps a Keep or Move only for the workouts it was chosen about, and a Move only while there is room', () => {
    const check = { loggedPastEnd: [11, 12], canMove: true };
    expect(heldLoggedChoice(check, { forPastEnd: '11,12', value: 'move' })).toBe('move');
    expect(heldLoggedChoice(check, { forPastEnd: '12', value: 'keep' })).toBeNull();
    expect(heldLoggedChoice({ ...check, canMove: false }, { forPastEnd: '11,12', value: 'move' })).toBeNull();
    expect(heldLoggedChoice({ ...check, canMove: false }, { forPastEnd: '11,12', value: 'keep' })).toBe('keep');
    expect(heldLoggedChoice({ loggedPastEnd: [], canMove: true }, { forPastEnd: '', value: 'keep' })).toBeNull();
    expect(heldLoggedChoice(null, null)).toBeNull();
  });

  it('says why Save can’t be pressed, in the order the lifter meets them', () => {
    const ready: LengthSaveState = { invalid: false, changed: true, checked: true, checkFailed: false, needsChoice: false, choice: null };
    expect(lengthSaveBlocker(ready)).toBeNull();
    expect(lengthSaveBlocker({ ...ready, invalid: true, changed: false })).toBe('Fix the length to save.');
    expect(lengthSaveBlocker({ ...ready, changed: false })).toBe('Enter a different length to save.');
    expect(lengthSaveBlocker({ ...ready, checked: false, checkFailed: true })).toBe('The change has to be checked before it can be saved.');
    expect(lengthSaveBlocker({ ...ready, checked: false })).toBe('Checking the change…');
    expect(lengthSaveBlocker({ ...ready, needsChoice: true })).toBe('Choose what happens to the logged workouts to save.');
    expect(lengthSaveBlocker({ ...ready, needsChoice: true, choice: 'keep' })).toBeNull();
  });

  it('hints the weeks and, once checked, the new last workout', () => {
    const base = { changed: true, check: null, checkFailed: false, choice: null };
    expect(lengthHint(null, base, day)).toBeNull();
    expect(lengthHint(12, { ...base, changed: false }, day)).toBe('12 weeks (the length it runs now)');
    expect(lengthHint(1, { ...base, changed: false }, day)).toBe('1 week (the length it runs now)');
    expect(lengthHint(15, base, day)).toBe('15 weeks, checking the last workout…');
    expect(lengthHint(15, { ...base, checkFailed: true }, day)).toBe('15 weeks');
    expect(lengthHint(15, { ...base, check: { lastDate: '2027-04-01' } }, day)).toBe('15 weeks, last workout day 2027-04-01');
    expect(lengthHint(15, { ...base, check: { lastDate: null } }, day)).toBe('15 weeks, last workout not dated');
    expect(lengthHint(9, { ...base, check: { lastDate: '2027-02-01' }, choice: 'move' }, day)).toBe(
      '9 weeks, last workout day 2027-02-01 as scheduled, before the logged workouts move',
    );
  });

  it('words the schedule choice for a longer and a shorter length', () => {
    expect(scheduleChoiceTexts(true).extend.label).toBe('Extend the end');
    expect(scheduleChoiceTexts(false).extend.label).toBe('Trim the end');
    expect(scheduleChoiceTexts(false).extend.hint).toContain('past the new end are dropped');
    expect(scheduleChoiceTexts(true).redistribute.label).toBe('Redistribute');
  });

  it('words the Keep or Move choice for one workout and for several, with and without room', () => {
    const one = loggedPastEndTexts([12], 9, true);
    expect(one.legend).toBe('Workout 12 is logged past week 9');
    expect(one.keep.hint).toMatch(/^It stays logged/);
    expect(one.move.hint).toMatch(/^The sets move onto the last day you haven’t logged/);
    const two = loggedPastEndTexts([11, 12], 9, false);
    expect(two.legend).toBe('Workouts 11, 12 are logged past week 9');
    expect(two.keep.hint).toMatch(/^They stay logged/);
    expect(two.move.hint).toBe('The shorter macrocycle has too few days you haven’t logged to move them onto.');
    expect(loggedPastEndTexts([11, 12], 9, true).move.hint).toContain('the last 2 days');
    expect(shortenLessText(12, 3)).toBe('Shorten less: 4 mesocycles (12 weeks), through week 12');
  });
});
