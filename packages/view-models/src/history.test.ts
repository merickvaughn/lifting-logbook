import type { LiftRecordResponse, TrainingMaxHistoryEntryResponse } from '@lifting-logbook/types';
import { NON_CYCLE_PROGRAM } from '@lifting-logbook/types/values';
import {
  enrichLiftRecords,
  filterLiftHistory,
  historyLifts,
  historyTab,
  noHistoryMatches,
  tmTimeline,
} from './history';

function record(over: Partial<LiftRecordResponse> & { id: string }): LiftRecordResponse {
  return {
    program: '5-3-1',
    macrocycleNum: 1,
    workoutNum: 1,
    date: '2026-01-01',
    lift: 'Squat',
    setNum: 1,
    weight: 200,
    reps: 5,
    amrap: false,
    notes: '',
    ...over,
  } as LiftRecordResponse;
}

function tm(over: Partial<TrainingMaxHistoryEntryResponse> & { id: string }): TrainingMaxHistoryEntryResponse {
  return {
    date: '2026-01-01',
    lift: 'Squat',
    weight: 250,
    unit: 'lbs',
    source: 'program',
    isPR: false,
    ...over,
  } as TrainingMaxHistoryEntryResponse;
}

const identity = (lift: string) => lift;

describe('enrichLiftRecords', () => {
  it('lists newest first, with the max on the day, the % of it and the PR', () => {
    const enriched = enrichLiftRecords(
      [
        record({ id: 'old', date: '2026-01-01', weight: 200 }),
        record({ id: 'new', date: '2026-02-01', weight: 225 }),
      ],
      [tm({ id: 't1', date: '2026-01-01', weight: 250 })],
      [],
    );
    expect(enriched.map((r) => r.id)).toEqual(['new', 'old']);
    expect(enriched[0]).toMatchObject({ tmAtTime: 250, tmUnit: 'lbs', tmPercent: 90, isPR: true });
    expect(enriched[1]).toMatchObject({ tmPercent: 80, isPR: false });
  });

  it('gives the PR to the earlier set at the heaviest load, and counts body weight in a bodyweight set', () => {
    const enriched = enrichLiftRecords(
      [
        record({ id: 'first', lift: 'Pull-up', weight: 25, loggedBodyWeight: 180 }),
        record({ id: 'second', lift: 'Pull-up', weight: 25, loggedBodyWeight: 180 }),
        record({ id: 'heavier-added', lift: 'Pull-up', weight: 40, loggedBodyWeight: 150, date: '2026-01-02' }),
      ],
      [],
      [],
    );
    const pr = enriched.filter((r) => r.isPR).map((r) => r.id);
    // 25 + 180 = 205 beats 40 + 150 = 190: the total, not the added load, decides.
    expect(pr).toEqual(['first']);
  });

  it('shows no max for a non-cycle set', () => {
    const [r] = enrichLiftRecords([record({ id: 'nc', program: NON_CYCLE_PROGRAM })], [tm({ id: 't1' })], []);
    expect(r).toMatchObject({ tmAtTime: null, tmPercent: null });
  });

  it('shares one PR between a custom lift id and its name', () => {
    const enriched = enrichLiftRecords(
      [record({ id: 'by-id', lift: 'custom-1', weight: 100 }), record({ id: 'by-name', lift: 'Yoke Walk', weight: 90, date: '2026-01-02' })],
      [],
      [{ id: 'custom-1', name: 'Yoke Walk' }],
    );
    expect(enriched.filter((r) => r.isPR).map((r) => r.id)).toEqual(['by-id']);
  });
});

describe('filterLiftHistory', () => {
  const records = [
    record({ id: 'a', lift: 'Squat', date: '2026-01-05', notes: 'felt heavy' }),
    record({ id: 'b', lift: 'Bench Press', date: '2026-02-10', complex: 'Bear Complex' }),
  ];
  const ids = (search: string, lift = '') => filterLiftHistory(records, { search, lift }, identity).map((r) => r.id);

  it('matches the lift, date, notes and complex, ignoring case', () => {
    expect(ids('SQUAT')).toEqual(['a']);
    expect(ids('2026-02')).toEqual(['b']);
    expect(ids('heavy')).toEqual(['a']);
    expect(ids('bear')).toEqual(['b']);
    expect(ids('deadlift')).toEqual([]);
  });

  it('filters by listed lift', () => {
    expect(ids('', 'Bench Press')).toEqual(['b']);
  });
});

describe('noHistoryMatches', () => {
  it('names what hid the records and how to clear it', () => {
    expect(noHistoryMatches('', '')).toEqual({ message: 'No records match the current filters.', clear: null });
    expect(noHistoryMatches('row', 'Squat')).toEqual({
      message: 'No Squat records match “row”.',
      clear: 'Clear search and lift filter',
    });
    expect(noHistoryMatches('', 'Squat')).toEqual({ message: 'No Squat records.', clear: 'Clear lift filter' });
    expect(noHistoryMatches('  ', '')).toEqual({ message: 'No records match the search.', clear: 'Clear search' });
  });
});

describe('tmTimeline and historyLifts', () => {
  const entries = [
    tm({ id: '1', lift: 'Squat', date: '2026-01-01' }),
    tm({ id: '2', lift: 'Bench Press', date: '2026-01-01' }),
    tm({ id: '3', lift: 'Squat', date: '2026-03-01' }),
  ];

  it('groups by lift in order, newest first within each', () => {
    expect(tmTimeline(entries, '', identity).map((g) => [g.lift, g.entries.map((e) => e.id)])).toEqual([
      ['Bench Press', ['2']],
      ['Squat', ['3', '1']],
    ]);
    expect(tmTimeline(entries, 'Squat', identity).map((g) => g.lift)).toEqual(['Squat']);
  });

  it('lists each lift once, sorted', () => {
    expect(historyLifts(['Squat', 'Bench Press', 'Squat'], identity)).toEqual(['Bench Press', 'Squat']);
  });
});

describe('historyTab', () => {
  it('reads a known tab and falls back to Lift History', () => {
    expect(historyTab('timeline')).toBe('timeline');
    expect(historyTab('nope')).toBe('history');
    expect(historyTab(['timeline', 'macrocycles'])).toBe('history');
    expect(historyTab(undefined)).toBe('history');
  });
});
