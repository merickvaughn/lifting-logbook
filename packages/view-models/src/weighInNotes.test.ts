import type { BodyWeightNoteCandidate } from '@lifting-logbook/types';
import {
  initialNoteTicks,
  noteCandidateKey,
  noteCandidateSources,
  noteCandidateStatus,
  noteCandidateTickLabel,
  noteScanFoundText,
  noteScanSaveLabel,
  noteScanSavedText,
  tickedWeighIns,
  toggleNoteTick,
} from './weighInNotes';

const candidate = (over: Partial<BodyWeightNoteCandidate>): BodyWeightNoteCandidate => ({
  date: '2026-12-01',
  weight: 180,
  unit: 'lbs',
  sources: [{ lift: 'Pull-up', note: '180 bw' }],
  conflict: false,
  ...over,
});

const fresh = candidate({});
const conflictA = candidate({ date: '2026-12-02', weight: 181, conflict: true });
const conflictB = candidate({ date: '2026-12-02', weight: 183, conflict: true, sources: [{ lift: 'Dip', note: '183' }] });
const recorded = candidate({ date: '2026-12-03', weight: 182, recorded: { date: '2026-12-03', weight: 82, unit: 'kg' } });
const all = [fresh, conflictA, conflictB, recorded];

describe('initialNoteTicks', () => {
  it('ticks a new date with one weight, and leaves a conflict or an already-recorded date unticked', () => {
    expect([...initialNoteTicks(all)]).toEqual([noteCandidateKey(fresh)]);
  });
});

describe('toggleNoteTick', () => {
  it('unticks a ticked weigh-in', () => {
    expect(toggleNoteTick(initialNoteTicks(all), all, fresh).size).toBe(0);
  });

  it('ticking one weight of a conflict unticks the other weight on that date', () => {
    const one = toggleNoteTick(new Set(), all, conflictA);
    expect([...one]).toEqual([noteCandidateKey(conflictA)]);
    const other = toggleNoteTick(one, all, conflictB);
    expect([...other]).toEqual([noteCandidateKey(conflictB)]);
  });

  it('leaves other dates as they were', () => {
    const next = toggleNoteTick(initialNoteTicks(all), all, recorded);
    expect([...next].sort()).toEqual([noteCandidateKey(fresh), noteCandidateKey(recorded)].sort());
  });

  it('returns a new set', () => {
    const ticked = initialNoteTicks(all);
    expect(toggleNoteTick(ticked, all, fresh)).not.toBe(ticked);
    expect(ticked.size).toBe(1);
  });
});

describe('tickedWeighIns', () => {
  it('sends only the ticked weigh-ins, as date, weight and unit', () => {
    const ticked = toggleNoteTick(initialNoteTicks(all), all, conflictB);
    expect(tickedWeighIns(all, ticked)).toEqual([
      { date: '2026-12-01', weight: 180, unit: 'lbs' },
      { date: '2026-12-02', weight: 183, unit: 'lbs' },
    ]);
  });
});

describe('words', () => {
  it('says why a weigh-in starts unticked, in the lifter’s unit', () => {
    const none = new Set<string>();
    expect(noteCandidateStatus(fresh, 'lbs', none, [fresh])).toBe('');
    expect(noteCandidateStatus(conflictA, 'lbs', none, [conflictA])).toBe('Conflict: another weight on this date; only one can be saved');
    expect(noteCandidateStatus(recorded, 'lbs', none, [recorded])).toMatch(/^Already recorded: 180\.78 lbs; saving replaces it$/);
  });

  it('says which of a conflict’s weights is ticked to save', () => {
    const ticked = toggleNoteTick(initialNoteTicks(all), all, conflictB);
    expect(noteCandidateStatus(conflictB, 'lbs', ticked, all)).toBe('Conflict: this is the weight saved for this date');
    expect(noteCandidateStatus(conflictA, 'lbs', ticked, all)).toBe('Conflict: another weight on this date is ticked to save instead');
    expect(noteCandidateStatus(conflictA, 'lbs', initialNoteTicks(all), all)).toBe(
      'Conflict: another weight on this date; only one can be saved',
    );
  });

  it('names where it was read, the tick box and the counts', () => {
    expect(noteCandidateSources(candidate({ sources: [{ lift: 'Dip', note: '180' }, { lift: 'Pull-up', note: '180 bw' }] }))).toBe(
      'Dip: 180; Pull-up: 180 bw',
    );
    expect(noteCandidateTickLabel(fresh)).toBe('Save 180 lbs for 2026-12-01');
    expect(noteScanSaveLabel(1)).toBe('Save 1 weigh-in');
    expect(noteScanSaveLabel(3)).toBe('Save 3 weigh-ins');
    expect(noteScanSavedText([{ date: '2026-12-01', weight: 180, unit: 'lbs' }])).toBe('Saved 1 weigh-in: 180 lbs for 2026-12-01.');
    expect(
      noteScanSavedText([
        { date: '2026-12-01', weight: 180, unit: 'lbs' },
        { date: '2026-12-02', weight: 82, unit: 'kg' },
      ]),
    ).toBe('Saved 2 weigh-ins: 180 lbs for 2026-12-01; 82 kg for 2026-12-02.');
    expect(noteScanFoundText(4, 'kg')).toMatch(/^Found 4 in the notes on your bodyweight lifts, read in kg\./);
  });
});
