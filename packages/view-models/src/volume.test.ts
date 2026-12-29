import { PRESET_BASE_SPECS, collapseIdenticalWeeks, type WeeklyVolume } from '@lifting-logbook/core';
import type { LiftMetadataResponse } from '@lifting-logbook/types';
import {
  VOLUME_VIEW,
  VOLUME_VIEWS,
  viewColumns,
  volumeResolverInputs,
  builtInProgramSpecs,
  programMuscleWeeks,
  programVolume,
  volumeInputNotes,
  volumeTableView,
  weekColumns,
  type VolumeResolverInputs,
  type VolumeTableColumn,
} from './volume';

const inputs = (over: Partial<VolumeResolverInputs> = {}): VolumeResolverInputs => ({
  overrides: [],
  customLifts: [],
  overridesFailed: false,
  customLiftsFailed: false,
  ...over,
});

const week = (n: number, counts: [string, number][], uncounted: [string, number][] = []): WeeklyVolume => ({
  week: n,
  counts: counts.map(([key, sets]) => ({ key, sets })),
  uncounted: uncounted.map(([lift, sets]) => ({ lift, sets })),
});

/** A preset's rows, which the test needs to exist. */
const preset = (id: string) => {
  const rows = PRESET_BASE_SPECS[id];
  if (!rows) throw new Error(`Test setup: no preset ${id}`);
  return rows;
};

/** A muscle table's row, as text. */
const row = (columns: readonly VolumeTableColumn[], key: string) =>
  volumeTableView('Sets', 'Muscle', 'muscle', columns).rows.find((r) => r.key === key)?.cells;

describe('weekColumns', () => {
  it('labels one column for every week "Sets / week"', () => {
    expect(weekColumns([{ weeks: [1, 2, 3], volume: week(1, []) }]).map((c) => c.label)).toEqual(['Sets / week']);
  });

  it('labels merged weeks by their list, never a range', () => {
    expect(
      weekColumns([
        { weeks: [1, 3], volume: week(1, []) },
        { weeks: [2], volume: week(2, []) },
      ]).map((c) => c.label),
    ).toEqual(['Weeks 1, 3', 'Week 2']);
  });
});

describe('programVolume (#1018, #3241)', () => {
  it("counts Leangains's weekly sets in one column", () => {
    const { muscles, patterns } = programVolume(preset('leangains'));
    expect(muscles.map((c) => c.label)).toEqual(['Sets / week']);
    expect(row(muscles, 'Chest')).toEqual(['9']);
    expect(row(muscles, 'Front Delts')).toEqual(['7.5']);
    expect(patterns.length).toBe(1);
  });

  it("counts a built-in complex's rounds toward its lifts' muscles (#1818)", () => {
    const { muscles } = programVolume(preset('javorek-complexes'));
    const table = volumeTableView('Sets', 'Muscle', 'muscle', muscles);
    expect(table.uncounted).toEqual([]);
    expect(table.rows.some((r) => r.key === 'Traps')).toBe(true);
  });

  it("counts a lift by the lifter's muscle override", () => {
    const override: LiftMetadataResponse = {
      lift: 'Bench Press',
      muscleGroups: ['Lats'],
      secondaryMuscleGroups: [],
      substitutions: [],
      foundational: false,
      progression: null,
      progressionIncrement: null,
      repsLow: null,
      repsHigh: null,
      demoUrl: null,
    };
    const { muscles } = programVolume([{ week: 1, lift: 'Bench Press', sets: 3 }], inputs({ overrides: [override] }));
    expect(row(muscles, 'Lats')).toEqual(['3']);
    expect(row(muscles, 'Chest')).toBeUndefined();
  });

  it('labels weeks that differ', () => {
    const { muscles } = programVolume([
      { week: 1, lift: 'Bench Press', sets: 3 },
      { week: 2, lift: 'Bench Press', sets: 4 },
    ]);
    expect(muscles.map((c) => c.label)).toEqual(['Week 1', 'Week 2']);
    expect(row(muscles, 'Chest')).toEqual(['3', '4']);
  });
});

describe('programMuscleWeeks (#1975)', () => {
  it('keeps one entry per week, even where weeks are the same', () => {
    const weeks = programMuscleWeeks([
      { week: 1, lift: 'Bench Press', sets: 3 },
      { week: 2, lift: 'Bench Press', sets: 3 },
    ]);
    expect(weeks.map((w) => w.week)).toEqual([1, 2]);
    expect(weeks[1]?.counts.find((c) => c.key === 'Chest')?.sets).toBe(3);
  });

  it('expands a built-in complex as programVolume does', () => {
    const specs = preset('javorek-complexes');
    const fromWeeks = weekColumns(collapseIdenticalWeeks(programMuscleWeeks(specs)));
    expect(fromWeeks).toEqual(programVolume(specs).muscles);
  });
});

describe('builtInProgramSpecs', () => {
  it("finds 5/3/1's rows by its catalog id, which differs from its preset id (#976)", () => {
    expect(builtInProgramSpecs('531')).toBe(PRESET_BASE_SPECS['5-3-1']);
    expect(builtInProgramSpecs('leangains')).toBe(PRESET_BASE_SPECS.leangains);
    expect(builtInProgramSpecs('custom-abc')).toBeUndefined();
  });
});

describe('volumeInputNotes', () => {
  it('says nothing when both reads worked, or with no inputs', () => {
    expect(volumeInputNotes(inputs())).toEqual([]);
    expect(volumeInputNotes()).toEqual([]);
  });

  it('says what each failed read leaves out', () => {
    expect(volumeInputNotes(inputs({ overridesFailed: true, customLiftsFailed: true }))).toEqual([
      'Your muscle settings didn’t load, so lifts are counted by their built-in muscles.',
      'Your custom lifts didn’t load, so they aren’t counted.',
    ]);
  });
});

describe('volumeTableView', () => {
  it('words an empty table', () => {
    const table = volumeTableView('Weekly working sets by muscle group', 'Muscle', 'muscle', [
      { label: 'Sets / week', volume: week(1, []) },
    ]);
    expect(table.empty).toBe('Weekly working sets by muscle group: no working sets.');
  });

  it('lists the lifts no row counts under their own heading, with half sets', () => {
    const table = volumeTableView('Sets', 'Pattern', 'pattern', [
      { label: 'Planned', volume: week(1, [['Squat', 4.5]], [['Mystery Lift', 2]]) },
      { label: 'Done', volume: week(1, [['Squat', 3]]) },
    ]);
    expect(table.empty).toBeNull();
    expect(table.columns).toEqual(['Planned', 'Done']);
    expect(table.rows).toEqual([{ key: 'Squat', cells: ['4.5', '3'] }]);
    expect(table.uncountedHeading).toBe('No pattern assigned, so not in the totals above');
    expect(table.uncounted).toEqual([{ key: 'Mystery Lift', cells: ['2', '0'] }]);
  });

  it('has no uncounted heading when every lift is counted', () => {
    expect(volumeTableView('Sets', 'Muscle', 'muscle', [{ label: 'x', volume: week(1, [['Chest', 1]]) }]).uncountedHeading).toBeNull();
  });
});

describe('VOLUME_VIEWS', () => {
  it('offers muscles first, then patterns, each found by its value', () => {
    expect(VOLUME_VIEWS.map((v) => v.label)).toEqual(['Muscles', 'Patterns']);
    expect(VOLUME_VIEW.pattern.by).toBe('by movement pattern');
  });

  it("picks a program's columns for a view", () => {
    const volume = programVolume(preset('leangains'));
    expect(viewColumns(volume, 'muscle')).toBe(volume.muscles);
    expect(viewColumns(volume, 'pattern')).toBe(volume.patterns);
  });
});

describe('volumeResolverInputs', () => {
  it('counts without a failed read and flags it', () => {
    expect(volumeResolverInputs(null, [])).toEqual({
      overrides: [],
      customLifts: [],
      overridesFailed: true,
      customLiftsFailed: false,
    });
    expect(volumeResolverInputs([], null)).toMatchObject({ overridesFailed: false, customLiftsFailed: true });
  });
});
