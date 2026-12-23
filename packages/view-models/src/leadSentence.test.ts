import { leadSentence } from './leadSentence';
import { PROGRAMS } from './programs';

describe('leadSentence (#2096)', () => {
  it('splits after the first sentence', () => {
    expect(leadSentence('Deload every 6–8 weeks. Drop the volume by half.')).toEqual({
      lead: 'Deload every 6–8 weeks.',
      rest: 'Drop the volume by half.',
    });
  });

  it('leaves a one-sentence text whole', () => {
    expect(leadSentence('No planned deload: the program runs 6 weeks.')).toEqual({
      lead: 'No planned deload: the program runs 6 weeks.',
      rest: null,
    });
  });

  it('keeps an abbreviation inside its sentence', () => {
    expect(leadSentence('Hit the ceiling (e.g. 6 reps), add 5 lb. Miss the floor, stay.')).toEqual({
      lead: 'Hit the ceiling (e.g. 6 reps), add 5 lb.',
      rest: 'Miss the floor, stay.',
    });
  });

  it('does not split a decimal or a ratio', () => {
    expect(leadSentence('Add 2.5 lb, or 2.5–5 lb on 5/3/1. Then deload.').lead).toBe('Add 2.5 lb, or 2.5–5 lb on 5/3/1.');
  });

  // Every catalog text: the lead is a whole sentence and nothing is lost in the split.
  it.each(PROGRAMS.flatMap((p) => [[p.id, 'progression', p.progression], [p.id, 'deloads', p.deloads]]))(
    '%s %s splits into a sentence and the rest, losing nothing',
    (_id, _field, text) => {
      const { lead, rest } = leadSentence(text);
      expect(lead).toMatch(/[.!?]$/);
      expect([lead, rest].filter(Boolean).join(' ')).toBe(text.trim());
    },
  );
});
