import { findWeighInsInNotes, parseLiftRecords, weighInBounds, weightFromNote } from '@src/core';
import { loadCsvFixture } from '../../testUtils';

describe('weightFromNote', () => {
  it.each([
    ['178.6', 178.6],
    ['187', 187],
    ['176.6, new pre-workout', 176.6],
    ['180 after breakfast', 180],
    [' 181.2', 181.2],
  ])('reads %j as %d', (note, weight) => {
    expect(weightFromNote(note, 'lbs')).toBe(weight);
  });

  it.each([
    'a grinder',
    'Calories below 1500 the past few days.',
    '1500',
    '30',
    '',
    '178.65',
    '178lbs',
    '178.6kg',
  ])('reads no weight from %j', (note) => {
    expect(weightFromNote(note, 'lbs')).toBeUndefined();
  });

  it('keeps to 50 to 500 lbs, or the same range in kg', () => {
    expect(weighInBounds('lbs')).toEqual({ min: 50, max: 500 });
    expect(weighInBounds('kg')).toEqual({ min: 23, max: 227 });
    expect(weightFromNote('50', 'lbs')).toBe(50);
    expect(weightFromNote('500', 'lbs')).toBe(500);
    expect(weightFromNote('49.9', 'lbs')).toBeUndefined();
    expect(weightFromNote('80.5', 'kg')).toBe(80.5);
    expect(weightFromNote('300', 'kg')).toBeUndefined();
  });
});

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const set = (date: string, lift: string, notes: string) => ({ date: day(date), lift, notes });

describe('findWeighInsInNotes', () => {
  const options = { unit: 'lbs' as const, customLifts: [], recorded: [] };

  it('merges the same weight on two bodyweight lifts into one candidate, sources sorted by lift, and skips other lifts', () => {
    const candidates = findWeighInsInNotes(
      [
        set('2025-12-18', 'Dip', '178.6'),
        set('2025-12-18', 'Chin-up', ''),
        set('2025-12-18', 'Chin-up', '178.6'),
        set('2025-12-18', 'Bench P.', '175'),
        set('2025-12-19', 'Squat', '182.5'),
      ],
      options,
    );

    expect(candidates).toEqual([
      {
        date: '2025-12-18',
        weight: 178.6,
        unit: 'lbs',
        sources: [
          { lift: 'Chin-up', note: '178.6' },
          { lift: 'Dip', note: '178.6' },
        ],
        conflict: false,
      },
    ]);
  });

  it('lists two different weights on one date as a conflict', () => {
    const candidates = findWeighInsInNotes(
      [set('2025-12-18', 'Dip', '179'), set('2025-12-18', 'Chin-up', '178.6'), set('2025-12-20', 'Dip', '180')],
      options,
    );

    expect(candidates.map(({ date, weight, conflict }) => [date, weight, conflict])).toEqual([
      ['2025-12-18', 178.6, true],
      ['2025-12-18', 179, true],
      ['2025-12-20', 180, false],
    ]);
  });

  it('carries the weigh-in already recorded for a date', () => {
    const recorded = { date: '2025-12-18', weight: 81, unit: 'kg' as const };
    const [candidate] = findWeighInsInNotes([set('2025-12-18', 'Dip', '178.6')], { ...options, recorded: [recorded] });

    expect(candidate).toMatchObject({ date: '2025-12-18', weight: 178.6, recorded });
  });

  it('reads a custom lift marked bodyweight, and not one that isn’t', () => {
    const customLifts = [
      { name: 'Ring Dip', id: 'c1', isBodyweightComponent: true },
      { name: 'Sled Push', id: 'c2', isBodyweightComponent: false },
    ];
    const candidates = findWeighInsInNotes(
      [set('2025-12-18', 'Ring Dip', '178.6'), set('2025-12-19', 'Sled Push', '180'), set('2025-12-20', 'c1', '181')],
      { ...options, customLifts },
    );

    expect(candidates.map((c) => c.date)).toEqual(['2025-12-18', '2025-12-20']);
  });

  it('reads the number in the preferred unit', () => {
    const [candidate] = findWeighInsInNotes([set('2025-12-18', 'Dip', '81.2')], { ...options, unit: 'kg' });

    expect(candidate).toMatchObject({ weight: 81.2, unit: 'kg' });
  });

  it('finds the fixture’s weigh-ins', () => {
    const candidates = findWeighInsInNotes(parseLiftRecords(loadCsvFixture('lift_records.csv')), options);
    const dates = [...new Set(candidates.map((c) => c.date))];

    // Every date with a Chin-up or Dip note that starts with a weight: 43, not the 42 #1630 first said.
    expect(dates).toHaveLength(43);
    expect(dates[0]).toBe('2024-05-10');
    expect(dates[dates.length - 1]).toBe('2025-12-18');
    expect(candidates.filter((c) => c.conflict)).toEqual([]);
  });
});
