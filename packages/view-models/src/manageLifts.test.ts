import { liftPickerOptions, manageLiftRows, pickBody } from './manageLifts';
import { writeFailureMessage } from './writeFailure';

describe('liftPickerOptions', () => {
  const catalog = ['Back Squat', 'Lat Pulldown', 'Romanian Deadlift', 'Bench Press'];

  it('lists every lift as it comes, needing nothing, with no saved equipment', () => {
    expect(liftPickerOptions(catalog, '', undefined)).toEqual(catalog.map((lift) => ({ lift, needs: '' })));
  });

  it('matches any spelling of a lift, ignoring case (#2117)', () => {
    expect(liftPickerOptions(catalog, 'rdl', undefined).map((o) => o.lift)).toEqual(['Romanian Deadlift']);
    expect(liftPickerOptions(catalog, '  SQUAT ', undefined).map((o) => o.lift)).toEqual(['Back Squat']);
    expect(liftPickerOptions(catalog, 'zzz', undefined)).toEqual([]);
  });

  it('lists the lifts the equipment allows first, and says what the rest need (#2289)', () => {
    const options = liftPickerOptions(catalog, '', ['barbell', 'rack', 'flat-bench']);
    expect(options.map((o) => o.lift)).toEqual(['Back Squat', 'Romanian Deadlift', 'Bench Press', 'Lat Pulldown']);
    expect(options.slice(0, 3).every((o) => o.needs === '')).toBe(true);
    expect(options[3]?.needs).not.toBe('');
  });
});

describe('manageLiftRows', () => {
  it('names each row, with its place where the day lists a lift twice (#1868)', () => {
    const rows = manageLiftRows([
      { lift: 'Squat', planned: true },
      { lift: 'Bench Press', planned: false },
      { lift: 'Squat', planned: true, occurrence: 1 },
    ]);
    expect(rows.map((r) => [r.key, r.rowName, r.occurrence])).toEqual([
      ['0:Squat', 'Squat (1 of 2)', undefined],
      ['0:Bench Press', 'Bench Press', undefined],
      ['1:Squat', 'Squat (2 of 2)', 1],
    ]);
    expect(rows.map((r) => r.planned)).toEqual([true, false, true]);
  });

  it('names a custom lift by its name and a complex by its own, which has nothing to edit (#1807, #1495)', () => {
    const rows = manageLiftRows(
      [
        { lift: 'c-1', planned: true },
        { lift: 'complex:cx1', planned: true },
      ],
      [{ id: 'cx1', name: 'Bear Complex' }],
      [{ id: 'c-1', name: 'Yoke Walk' }],
    );
    expect(rows.map((r) => [r.lift, r.name, r.editable])).toEqual([
      ['c-1', 'Yoke Walk', true],
      ['complex:cx1', 'Bear Complex', false],
    ]);
  });
});

describe('pickBody', () => {
  it('adds the picked lift, or swaps it for the one being replaced, naming that occurrence (#1637)', () => {
    expect(pickBody('Dips')).toEqual({ action: 'add', lift: 'Dips' });
    expect(pickBody('Dips', { lift: 'Bench Press' })).toEqual({ action: 'replace', lift: 'Bench Press', replacedBy: 'Dips' });
    expect(pickBody('Dips', { lift: 'Bench Press', occurrence: 1 })).toEqual({
      action: 'replace',
      lift: 'Bench Press',
      replacedBy: 'Dips',
      occurrence: 1,
    });
  });
});

describe('writeFailureMessage', () => {
  it('shows the API message for a code written for the lifter, and the fallback otherwise', () => {
    const refusal = (code: string | undefined, message: string) => Object.assign(new Error(message), { code });
    expect(writeFailureMessage(refusal('lift-override-limit', 'This workout lists Dips 6 times.'), 'fallback')).toBe(
      'This workout lists Dips 6 times.',
    );
    expect(writeFailureMessage(refusal('internal', 'stack trace'), 'fallback')).toBe('fallback');
    expect(writeFailureMessage(refusal(undefined, 'Network request failed'), 'fallback')).toBe('fallback');
    expect(writeFailureMessage(refusal('lift-override-limit', ''), 'fallback')).toBe('fallback');
    expect(writeFailureMessage('lift-override-limit', 'fallback')).toBe('fallback');
    expect(writeFailureMessage(null, 'fallback')).toBe('fallback');
  });
});
