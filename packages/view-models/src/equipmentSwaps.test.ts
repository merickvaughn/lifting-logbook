import { LIFT_CATALOG } from '@lifting-logbook/core';
import type { EquipmentItem } from '@lifting-logbook/types';
import { EQUIPMENT_ITEMS } from '@lifting-logbook/types/values';
import { acceptedSubstitutions, equipmentMarker, equipmentNoteText, markIsCurrent, missingEquipmentText } from './equipmentSwaps';

const OWNED: EquipmentItem[] = ['dumbbells', 'flat-bench'];

function markFor(lift: string, rows: Record<string, string[]> = {}, owned: EquipmentItem[] | undefined = OWNED) {
  const metadata = Object.entries(rows).map(([name, substitutions]) => ({ lift: name, substitutions }));
  return equipmentMarker({ owned, metadata, customLifts: [] })(lift);
}

describe('missingEquipmentText (#2288)', () => {
  it('joins what a setup lacks with "and", and setups with "or"', () => {
    expect(missingEquipmentText('Squat', [])).toBe('a barbell and a squat rack');
    expect(missingEquipmentText('Lat Pulldown', [])).toBe('a cable stack or a lat pulldown machine');
    expect(missingEquipmentText('Bench Press', [])).toBe('a barbell, a squat rack and a flat bench');
    expect(missingEquipmentText('Squat', ['barbell', 'rack'])).toBe('');
  });

  it('has words for every item a built-in lift can need', () => {
    for (const lift of LIFT_CATALOG) expect(missingEquipmentText(lift.name, [])).not.toContain('undefined');
    expect(EQUIPMENT_ITEMS.length).toBeGreaterThan(0);
  });
});

describe('equipmentNoteText (#2288, shared with the phone in #3422)', () => {
  it('says what a lift needs, the swap in its place, or that no lift fits', () => {
    expect(equipmentNoteText({ needs: 'a squat rack', swap: 'Goblet Squat', suggestions: [] })).toBe(
      'Needs a squat rack. Your workouts use Goblet Squat instead.',
    );
    expect(equipmentNoteText({ needs: 'a squat rack', suggestions: ['Goblet Squat'] })).toBe('Needs a squat rack.');
    expect(equipmentNoteText({ needs: 'a squat rack', suggestions: [] })).toBe(
      'Needs a squat rack. No lift for the same muscles fits the equipment you have.',
    );
  });
});

describe('equipmentMarker (#2288)', () => {
  it('marks nothing without a saved list, and marks by an empty one', () => {
    expect(equipmentMarker({ owned: undefined, metadata: [], customLifts: [] })('Squat')).toBeUndefined();
    expect(markFor('Squat', {}, [])).toMatchObject({ needs: 'a barbell and a squat rack' });
  });

  it('suggests lifts for an unswapped lift, and saves under its own name', () => {
    const mark = markFor('Squat');
    expect(mark).toMatchObject({ lift: 'Squat', metadataLift: 'Squat', storedUnder: 'Squat', substitutions: [], withoutSwaps: [] });
    expect(mark?.swap).toBeUndefined();
    expect(mark?.suggestions).toContain('Goblet Squat');
  });

  it('names the swap, leaves it out of the suggestions, and keeps what a swap could not use when going back', () => {
    const mark = markFor('Squat', { Squat: ['Front Squat', 'Goblet Squat'] });
    expect(mark).toMatchObject({ swap: 'Goblet Squat', withoutSwaps: ['Front Squat'] });
    expect(mark?.suggestions).not.toContain('Goblet Squat');
  });

  it("saves under the name of the lift's own row, or the real name for a URL-encoded one", () => {
    expect(markFor('Squat', { 'Back Squat': [] })?.metadataLift).toBe('Back Squat');
    const legacy = equipmentMarker({
      owned: [],
      metadata: [{ lift: 'Dumbbell%20Row', substitutions: ['Cable Row'] }],
      customLifts: [],
    })('Dumbbell Row');
    expect(legacy).toMatchObject({ metadataLift: 'Dumbbell Row', substitutions: ['Cable Row'] });
    // Read back under the name it is stored by.
    expect(legacy?.storedUnder).toBe('Dumbbell%20Row');
  });
});

describe('markIsCurrent (#2288)', () => {
  /** Squat's mark with nothing owned, read from `metadata`. */
  const squatMark = (metadata: { lift: string; substitutions: string[] }[]) => {
    const mark = equipmentMarker({ owned: [], metadata, customLifts: [] })('Squat');
    if (mark === undefined) throw new Error('Squat is doable with nothing owned');
    return mark;
  };
  const mark = squatMark([{ lift: 'Back Squat', substitutions: ['Goblet Squat'] }]);

  it('holds while the lift reads the same row and list', () => {
    expect(mark).toMatchObject({ storedUnder: 'Back Squat' });
    expect(markIsCurrent(mark, [{ lift: 'Back Squat', substitutions: ['Goblet Squat'] }])).toBe(true);
  });

  it('fails when the list changed, or a row under the lift\'s own name now takes its place', () => {
    expect(markIsCurrent(mark, [{ lift: 'Back Squat', substitutions: ['Goblet Squat', 'Step-Up'] }])).toBe(false);
    expect(
      markIsCurrent(mark, [
        { lift: 'Back Squat', substitutions: ['Goblet Squat'] },
        { lift: 'Squat', substitutions: [] },
      ]),
    ).toBe(false);
  });

  it('fails when a lift with no row has one now', () => {
    const bare = squatMark([]);
    expect(markIsCurrent(bare, [])).toBe(true);
    expect(markIsCurrent(bare, [{ lift: 'Squat', substitutions: ['Step-Up'] }])).toBe(false);
  });
});

describe('acceptedSubstitutions (#2288)', () => {
  it('puts the swap first, once, and keeps the others', () => {
    const mark = markFor('Squat', { Squat: ['Front Squat', 'goblet-squat'] });
    if (!mark) throw new Error('Squat should be marked');
    expect(acceptedSubstitutions(mark, 'Goblet Squat')).toEqual(['Goblet Squat', 'Front Squat']);
  });
});
