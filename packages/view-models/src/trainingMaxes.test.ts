import { estimateOneRepMax, estimateRepMax } from '@lifting-logbook/core';
import type { TrainingMaxHistoryEntryResponse, TrainingMaxResponse } from '@lifting-logbook/types';
import {
  applySavedMaxes,
  checkMaxRows,
  estimateLine,
  filterMaxHistory,
  flaggedReasons,
  initialMaxRows,
  initialValue,
  loggedLine,
  MAX_ROW_ERROR,
  maxesToSave,
  maxHistoryByMonth,
  maxHistoryLifts,
  maxHistoryMarkError,
  maxRowNames,
  missingMaxNotice,
  maxFromWorkingWeight,
  parseWeight,
  repMaxResult,
  rowUnit,
  missingMaxDate,
  trainingMaxLiftName,
  undoSummary,
  type MaxRow,
} from './trainingMaxes';
import { computePlannedSets } from './workoutPlan';

const max = (lift: string, weight: number, unit: 'lbs' | 'kg' = 'lbs'): TrainingMaxResponse =>
  ({ lift, weight, unit, dateUpdated: '2026-12-01' }) as TrainingMaxResponse;

describe('the maxes table', () => {
  it('names a custom lift and a catalog id, and keeps a name stored as a name', () => {
    expect(trainingMaxLiftName('c1', [{ id: 'c1', name: 'Yoke Walk' }])).toBe('Yoke Walk');
    expect(trainingMaxLiftName('bench-press', [])).toBe('Bench Press');
    expect(trainingMaxLiftName('Bench Press', [])).toBe('Bench Press');
  });

  it('adds the stored value to two rows that name the same lift (#1135)', () => {
    expect(maxRowNames(['Bench Press', 'bench-press', 'Squat'], [])).toEqual({
      'Bench Press': 'Bench Press (Bench Press)',
      'bench-press': 'Bench Press (bench-press)',
      Squat: 'Squat',
    });
  });

  it('starts each row from its stored max, and an unknown lift empty in lbs', () => {
    const rows = initialMaxRows(['Squat', 'Deadlift'], [max('Squat', 300, 'kg')]);
    expect(rows.Squat).toEqual({ value: '300', unit: 'kg', dateUpdated: '2026-12-01', error: null });
    expect(rows.Deadlift).toEqual({ value: '', unit: 'lbs', dateUpdated: null, error: null });
  });

  const typed = (value: string, unit: 'lbs' | 'kg' = 'lbs'): MaxRow => ({ value, unit, dateUpdated: null, error: null });

  it('marks a non-positive or unreadable value, and passes empty rows', () => {
    const rows = { A: typed('0'), B: typed('x'), C: typed('225.5'), D: typed('') };
    const checked = checkMaxRows(['A', 'B', 'C', 'D'], rows);
    expect(checked.valid).toBe(false);
    expect(checked.rows.A?.error).toBe(MAX_ROW_ERROR);
    expect(checked.rows.B?.error).toBe(MAX_ROW_ERROR);
    expect(checked.rows.C?.error).toBeNull();
    expect(checked.rows.D?.error).toBeNull();
    expect(checkMaxRows(['C', 'D'], rows).valid).toBe(true);
  });

  it('marks a stored max that was cleared, since Save would leave it unchanged (usability run 2)', () => {
    const cleared: MaxRow = { value: '', unit: 'lbs', dateUpdated: '2026-12-01', error: null };
    const checked = checkMaxRows(['Squat', 'Deadlift'], { Squat: cleared, Deadlift: typed('') });
    expect(checked.valid).toBe(false);
    expect(checked.rows.Squat?.error).toBe(MAX_ROW_ERROR);
    expect(checked.rows.Deadlift?.error).toBeNull();
  });

  it('saves only filled rows, unrounded and in their stored unit', () => {
    const rows = { Squat: typed('142.3', 'kg'), 'Bench Press': typed('') };
    expect(maxesToSave(['Squat', 'Bench Press'], rows)).toEqual([{ lift: 'Squat', weight: 142.3, unit: 'kg' }]);
  });

  it('shows saved maxes as stored and leaves the others as typed', () => {
    const rows = { Squat: typed(''), Row: typed('9') };
    const next = applySavedMaxes(['Squat', 'Row'], rows, [{ ...max('Squat', 315), dateUpdated: '2026-12-27' }]);
    expect(next.Squat).toEqual({ value: '315', unit: 'lbs', dateUpdated: '2026-12-27', error: null });
    expect(next.Row?.value).toBe('9');
  });
});

describe('the missing-max row', () => {
  const entry = {
    lift: 'Front Squat',
    name: 'Front Squat',
    liftId: 'front-squat',
    dismissed: false,
    estimate: { weight: 200, unit: 'kg' as const, from: { weight: 180, reps: 5, date: '2025-01-06' } },
    setCount: 1,
    lastLoggedDate: '2025-01-06',
  };

  it('starts from the estimate, in its unit', () => {
    expect(initialValue(entry)).toBe('200');
    expect(rowUnit(entry)).toBe('kg');
    expect(initialValue({ ...entry, estimate: null })).toBe('');
    expect(rowUnit({ ...entry, estimate: null })).toBe('lbs');
  });

  it('reads only a positive number', () => {
    expect(parseWeight('185.5')).toBe(185.5);
    expect(parseWeight(' ')).toBeNull();
    expect(parseWeight('-1')).toBeNull();
  });

  // spec: requirement-358
  it('works a max back from a working weight, so the row plans that weight (#3544)', () => {
    expect(maxFromWorkingWeight(100, 2 / 3)).toBe(150);
    expect(maxFromWorkingWeight(105, 2 / 3)).toBe(157.5);
    expect(maxFromWorkingWeight(135, 1)).toBe(135);
    // 5/3/1 Boring But Big's Lat Pulldown: 5 × 10 at 2/3 of the max.
    const lat = { week: 1, lift: 'Lat Pulldown', order: 1, offset: 0, increment: 5, sets: 5, reps: 10, amrap: false, warmUpPct: '', wtDecrementPct: 0, activation: '', loadPct: 2 / 3 };
    for (const weight of [100, 105, 110]) {
      const work = computePlannedSets(lat, maxFromWorkingWeight(weight, 2 / 3)).filter((s) => s.type === 'work');
      expect(work.map((s) => s.weight)).toEqual([weight, weight, weight, weight, weight]);
    }
  });

  it('says where the estimate came from, with the year when it is not this year', () => {
    expect(missingMaxDate('2025-01-06', new Date('2026-06-01T12:00:00Z'))).toBe('6 Jan 2025');
    expect(estimateLine(entry)).toContain('Estimated from 180 kg × 5 on 6 Jan');
    expect(estimateLine({ ...entry, estimate: null })).toBe('No set to estimate from: enter a training max');
    expect(loggedLine(entry)).toMatch(/^1 set, last on 6 Jan/);
    expect(loggedLine({ ...entry, setCount: undefined })).toBeNull();
  });

  it('words each change for the status line', () => {
    expect(missingMaxNotice('Front Squat', 'set-up')).toBe('Training max set up for Front Squat.');
    expect(missingMaxNotice('Front Squat', 'dismissed')).toBe('Front Squat hidden from prompts.');
    expect(missingMaxNotice('Front Squat', 'undismissed')).toBe('Front Squat will be asked about again.');
  });
});

describe('the max history', () => {
  const entry = (id: string, lift: string, date: string, extra: Partial<TrainingMaxHistoryEntryResponse> = {}) =>
    ({ id, lift, date, weight: 100, unit: 'lbs', source: 'program', isPR: false, goalMet: false, ...extra }) as TrainingMaxHistoryEntryResponse;
  const squatPr = entry('1', 'squat', '2026-12-01', { isPR: true });
  const benchTest = entry('2', 'Bench Press', '2026-11-20', { source: 'test', goalMet: true });
  const entries = [
    squatPr,
    benchTest,
    entry('3', 'Squat', '2026-11-02', { isPR: true, source: 'test' }),
  ];
  const listing = (lift: string) => (lift.toLowerCase() === 'squat' ? 'Squat' : lift);

  it('lists each lift once, in order', () => {
    expect(maxHistoryLifts(entries, listing)).toEqual(['Bench Press', 'Squat']);
  });

  it('keeps entries every chosen filter keeps, for the chosen lift', () => {
    expect(filterMaxHistory(entries, new Set(), '', listing)).toHaveLength(3);
    expect(filterMaxHistory(entries, new Set(['pr']), '', listing).map((e) => e.id)).toEqual(['1', '3']);
    expect(filterMaxHistory(entries, new Set(['pr', 'test']), '', listing).map((e) => e.id)).toEqual(['3']);
    expect(filterMaxHistory(entries, new Set(['goalMet']), '', listing).map((e) => e.id)).toEqual(['2']);
    expect(filterMaxHistory(entries, new Set(), 'Squat', listing).map((e) => e.id)).toEqual(['1', '3']);
  });

  it('groups by month, newest first', () => {
    expect(maxHistoryByMonth(entries).map(([month, list]) => [month, list.map((e) => e.id)])).toEqual([
      ['2026-12', ['1']],
      ['2026-11', ['2', '3']],
    ]);
  });

  it('says what a failed mark was', () => {
    expect(maxHistoryMarkError(squatPr, 'Squat', 'pr')).toBe("Couldn't remove the PR flag from Squat on 2026-12-01. Try again.");
    expect(maxHistoryMarkError(benchTest, 'Bench Press', 'pr')).toBe("Couldn't mark Bench Press on 2026-11-20 as a PR. Try again.");
    expect(maxHistoryMarkError(benchTest, 'Bench Press', 'goalMet')).toBe("Couldn't unmark goal met for Bench Press on 2026-11-20. Try again.");
  });
});

describe('an undone import', () => {
  it('says what was restored, skipped and flagged, and why rows were flagged', () => {
    const flagged = [{ reason: 'edited' }, { reason: 'deleted' }, { reason: 'edited' }];
    const result = { restored: 3, removed: 0, skipped: 1, flagged } as unknown as Parameters<typeof undoSummary>[0];
    expect(undoSummary(result)).toBe('Undo complete: 3 restored, 1 skipped, 3 flagged.');
    expect(undoSummary({ ...result, skipped: 0, flagged: [] })).toBe('Undo complete: 3 restored.');
    expect(flaggedReasons(result)).toEqual([
      { reason: 'edited', count: 2 },
      { reason: 'deleted', count: 1 },
    ]);
  });
});

describe('the rep-max calculator', () => {
  it('matches core’s estimates for each rep count', () => {
    const result = repMaxResult('225', '5', 5, 'lbs');
    expect(result.weightError).toBeNull();
    expect(result.oneRepMax).toBe(estimateOneRepMax(225, 5, 5));
    expect(result.rows).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((reps) => ({ reps, weight: estimateRepMax(225, 5, reps, 5) })));
  });

  it('explains what it cannot read or estimate', () => {
    expect(repMaxResult('0', '5', 5, 'lbs').weightError).toBe('Enter a weight above 0.');
    expect(repMaxResult('100', '2.5', 5, 'lbs').repsError).toBe('Enter a whole number of reps.');
    expect(repMaxResult('100', '40', 5, 'lbs').repsError).toBe('The estimate only works up to 36 reps.');
    expect(repMaxResult('', '', 5, 'lbs', { weight: true }).weightError).toBe('Enter a number.');
    expect(repMaxResult('2', '1', 5, 'lbs').weightError).toMatch(/^Too light to estimate/);
    expect(repMaxResult('', '5', 5, 'lbs')).toEqual({ weightError: null, repsError: null, oneRepMax: 0, rows: [] });
  });
});
