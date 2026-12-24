import { LiftRecordExportRow, parseCsvText, serializeLiftRecords } from '@lifting-logbook/core/csv';
import { strFromU8, unzipSync } from 'fflate';
import { UserDataRows } from '../ports/IUserDataExportRepository';
import { buildExportFiles, exportFileName, planExportFiles, rowCounts, zipExportFiles } from './build-data-export';

const NOW = new Date('2026-11-06T12:00:00.000Z');
const DAY = new Date('2026-01-05T00:00:00.000Z');

const customLift = (id: string, name: string): UserDataRows['customLifts'][number] => ({
  id,
  name,
  classification: 'accessory',
  patterns: [],
  jointActions: [],
  complexity: 'simple',
  isBodyweightComponent: false,
});

const emptyRows = (): UserDataRows => ({
  liftRecords: [],
  trainingMaxes: [],
  strengthGoals: [],
  customPrograms: [],
  customLifts: [],
  barbellComplexes: [],
  savedGroups: [],
  programDayGroups: [],
  phaseStretches: [],
  proposedAdditions: [],
  userSettings: null,
  macrocycles: [],
  macrocycleDashboards: [],
  macrocycleScheduledWorkouts: [],
  trainingMaxHistory: [],
  bodyWeights: [],
  bodyMeasurements: [],
  workoutDateOverrides: [],
  workoutSkipOverrides: [],
  workoutEndMarks: [],
  workoutLiftOverrides: [],
  liftMetadata: [],
  liftAliases: [],
  liftModifications: [],
  liftModificationMaxes: [],
  missingMaxDismissals: [],
  focusBlocks: [],
  focusDayStates: [],
  supplementDayTypes: [],
  supplementItems: [],
  supplementDoses: [],
  supplementMixParts: [],
  supplementChanges: [],
  googleSheetLinks: [],
});

const record = (overrides: Partial<LiftRecordExportRow> = {}): LiftRecordExportRow => ({
  program: 'rpt',
  macrocycleNum: 1,
  workoutNum: 1,
  date: DAY,
  lift: 'Bench Press',
  occurrence: 0,
  setNum: 1,
  weight: 180,
  reps: 8,
  notes: '',
  modifications: [],
  ...overrides,
});

const spec = {
  week: 1,
  offset: 0,
  lift: 'Bench Press',
  increment: 2.5,
  order: 1,
  sets: 3,
  reps: 8,
  amrap: false,
  warmUpPct: '.5',
  wtDecrementPct: 0,
  activation: '',
};

describe('buildExportFiles', () => {
  it('writes the eight files for an empty account, with no rows and every table present', () => {
    const files = buildExportFiles(emptyRows(), NOW);

    expect(Object.keys(files).sort()).toEqual([
      'complexes.csv',
      'custom-lifts.csv',
      'groups.csv',
      'lift-records.csv',
      'logbook.json',
      'program-spec.csv',
      'strength-goals.csv',
      'training-maxes.csv',
    ]);
    expect(parseCsvText(files['lift-records.csv']!)).toHaveLength(1);
    expect(parseCsvText(files['training-maxes.csv']!)).toHaveLength(1);
    expect(parseCsvText(files['program-spec.csv']!)).toHaveLength(1);

    const logbook = JSON.parse(files['logbook.json']!);
    expect(logbook).toEqual({
      schemaVersion: 1,
      exportedAt: NOW.toISOString(),
      tables: JSON.parse(JSON.stringify(emptyRows())),
    });
  });

  // spec: requirement-244
  it('keeps proposed additions in logbook.json only, since no import reads them (#2853)', () => {
    const rows = emptyRows();
    const entry = { id: 'a1', lift: 'Face Pull', programId: null, day: null, note: 'later', createdAt: DAY, updatedAt: DAY };
    rows.proposedAdditions = [entry];
    const files = buildExportFiles(rows, NOW);

    expect(JSON.parse(files['logbook.json']!).tables.proposedAdditions).toEqual([JSON.parse(JSON.stringify(entry))]);
    expect(Object.keys(files).sort()).toEqual(Object.keys(buildExportFiles(emptyRows(), NOW)).sort());
    for (const [path, text] of Object.entries(files)) {
      if (path.endsWith('.csv')) expect(text).not.toContain('later');
    }
  });

  it('writes saved groups beside complexes, lifts in order and a custom lift by name (#1742)', () => {
    const rows = emptyRows();
    rows.customLifts = [customLift('lift-uuid', 'Zercher Hold')];
    rows.savedGroups = [
      { id: 'g1', name: 'Arms', lifts: ['Dip', 'lift-uuid', 'Hammer Curl'], createdAt: DAY },
      { id: 'g2', name: 'Push Pull', lifts: ['Bench Press', 'Barbell Row'], createdAt: DAY },
    ];

    expect(parseCsvText(buildExportFiles(rows, NOW)['groups.csv'] ?? '')).toEqual([
      ['Saved Group', 'Position', 'Lift'],
      ['Arms', '1', 'Dip'],
      ['Arms', '2', 'Zercher Hold'],
      ['Arms', '3', 'Hammer Curl'],
      ['Push Pull', '1', 'Bench Press'],
      ['Push Pull', '2', 'Barbell Row'],
    ]);
  });

  it('writes complexes by name, with custom lifts by name, and spec rows naming a complex by its name (#1514)', () => {
    const rows = emptyRows();
    const customId = '11111111-2222-3333-4444-555555555555';
    rows.userSettings = { activeProgram: customId };
    rows.customLifts = [customLift('lift-uuid', 'Zercher Hold')];
    rows.barbellComplexes = [
      {
        id: 'complex-uuid',
        name: 'Bear',
        components: [{ lift: 'Squat', reps: 2 }, { lift: 'lift-uuid', reps: 3 }],
        workSeconds: null,
        restSeconds: null,
        rounds: null,
        trainingMax: null,
      },
      // Its timing and own max (#1558), stored in their columns as the table holds them.
      {
        id: 'timed-uuid',
        name: 'Timed',
        components: [{ lift: 'Deadlift', reps: 1 }, { lift: 'Squat', reps: 1 }],
        workSeconds: 60,
        restSeconds: 30,
        rounds: 10,
        trainingMax: 137.5,
      },
    ];
    rows.customPrograms = [
      { id: customId, name: 'Plan', specs: [{ ...spec, lift: 'complex:complex-uuid' }, { ...spec, lift: 'complex:gone', order: 2 }] },
    ];

    const files = buildExportFiles(rows, NOW);

    expect(parseCsvText(files['complexes.csv']!)).toEqual([
      ['Complex', 'Component', 'Lift', 'Reps', 'Work Seconds', 'Rest Seconds', 'Rounds', 'Training Max'],
      ['Bear', '1', 'Squat', '2', '', '', '', ''],
      ['Bear', '2', 'Zercher Hold', '3', '', '', '', ''],
      ['Timed', '1', 'Deadlift', '1', '60', '30', '10', '137.5'],
      ['Timed', '2', 'Squat', '1', '60', '30', '10', '137.5'],
    ]);
    // A deleted complex's row keeps its id: no name is left to write.
    expect(parseCsvText(files['program-spec.csv']!).slice(1).map((row) => row[2])).toEqual([
      'complex:Bear',
      'complex:gone',
    ]);
  });

  it('writes each custom lift with its classification and movement profile (#1531)', () => {
    const rows = emptyRows();
    rows.customLifts = [
      {
        ...customLift('a', '=Odd, name'),
        classification: 'compound',
        patterns: ['push', 'vertical'],
        jointActions: ['extension'],
        complexity: 'compound',
        isBodyweightComponent: true,
      },
      customLift('b', 'Zercher Hold'),
    ];

    expect(parseCsvText(buildExportFiles(rows, NOW)['custom-lifts.csv']!)).toEqual([
      ['Custom Lift', 'Classification', 'Patterns', 'Joint Actions', 'Complexity', 'Bodyweight'],
      ["'=Odd, name", 'compound', 'push; vertical', 'extension', 'compound', 'TRUE'],
      ['Zercher Hold', 'accessory', '', '', 'simple', 'FALSE'],
    ]);
  });

  it('keeps a single-program account to the eight files', () => {
    const rows = emptyRows();
    rows.userSettings = { activeProgram: 'rpt' };
    rows.liftRecords = [record()];
    rows.trainingMaxes = [{ program: 'rpt', dateUpdated: DAY, lift: 'Squat', weight: 300 }];
    rows.strengthGoals = [{ program: 'rpt', lift: 'Squat', goalType: 'absolute', target: 400, unit: 'lbs' }];

    const files = buildExportFiles(rows, NOW);

    expect(Object.keys(files)).toHaveLength(8);
    expect(parseCsvText(files['training-maxes.csv']!)[1]).toEqual(['2026-01-05', 'Squat', '300']);
    expect(files['strength-goals.csv']).toContain('Squat');
  });

  it('roots the active program and files every other program under other-programs', () => {
    const rows = emptyRows();
    const customId = '11111111-2222-3333-4444-555555555555';
    rows.userSettings = { activeProgram: 'rpt' };
    rows.trainingMaxes = [
      { program: 'rpt', dateUpdated: DAY, lift: 'Squat', weight: 300 },
      { program: '5-3-1', dateUpdated: DAY, lift: 'Squat', weight: 280 },
    ];
    rows.strengthGoals = [{ program: customId, lift: 'Squat', goalType: 'relative', ratio: 2, unit: 'lbs' }];
    rows.customPrograms = [{ id: customId, name: 'My Plan!', specs: [spec] }];

    const files = buildExportFiles(rows, NOW);

    expect(files['training-maxes.csv']).toContain('300');
    expect(files['training-maxes.csv']).not.toContain('280');
    expect(files['other-programs/5-3-1/training-maxes.csv']).toContain('280');
    expect(files['other-programs/My-Plan-11111111/strength-goals.csv']).toContain('Squat');
    expect(files['other-programs/My-Plan-11111111/program-spec.csv']).toContain('Bench Press');
    expect(files['other-programs/5-3-1/program-spec.csv']).toBeUndefined();
    expect(parseCsvText(files['program-spec.csv']!)).toHaveLength(1);
  });

  it('writes the root program spec when the active program is custom', () => {
    const rows = emptyRows();
    const customId = '11111111-2222-3333-4444-555555555555';
    rows.userSettings = { activeProgram: customId };
    rows.customPrograms = [{ id: customId, name: 'My Plan', specs: [spec] }];

    const files = buildExportFiles(rows, NOW);

    expect(files['program-spec.csv']).toContain('Bench Press');
    expect(Object.keys(files).filter((path) => path.startsWith('other-programs'))).toEqual([]);
  });

  it('keeps every folder inside the archive, and apart, whatever a program is called', () => {
    const rows = emptyRows();
    rows.userSettings = { activeProgram: 'rpt' };
    rows.trainingMaxes = ['../../evil', '..\\..\\evil', '...', 'C:/evil'].map((program, i) => ({
      program,
      dateUpdated: DAY,
      lift: 'Squat',
      weight: i,
    }));

    const paths = Object.keys(buildExportFiles(rows, NOW)).filter((path) => path.startsWith('other-programs'));

    expect(paths).toHaveLength(4);
    expect(new Set(paths).size).toBe(4);
    for (const path of paths) {
      expect(path).toMatch(/^other-programs\/[A-Za-z0-9_-]+\/training-maxes\.csv$/);
    }
  });

  it('keeps folders apart that differ only by case, and avoids names Windows refuses', () => {
    const rows = emptyRows();
    rows.userSettings = { activeProgram: 'rpt' };
    rows.trainingMaxes = ['PLAN', 'plan', 'nul'].map((program, i) => ({
      program,
      dateUpdated: DAY,
      lift: 'Squat',
      weight: i,
    }));

    const paths = Object.keys(buildExportFiles(rows, NOW)).filter((path) => path.startsWith('other-programs'));

    expect(paths.sort()).toEqual([
      'other-programs/PLAN/training-maxes.csv',
      'other-programs/plan-2/training-maxes.csv',
      'other-programs/program-nul/training-maxes.csv',
    ]);
  });

  describe('with no saved active program', () => {
    const maxesIn = (...programs: string[]) =>
      programs.map((program) => ({ program, dateUpdated: DAY, lift: 'Squat', weight: 100 }));

    it("roots the app's default program when it holds anything", () => {
      const rows = emptyRows();
      rows.trainingMaxes = maxesIn('0-custom', '5-3-1');

      const paths = Object.keys(buildExportFiles(rows, NOW));

      expect(paths).toContain('other-programs/0-custom/training-maxes.csv');
      expect(paths).not.toContain('other-programs/5-3-1/training-maxes.csv');
    });

    it('roots the first program when the default holds nothing, so its data stays at the top', () => {
      const rows = emptyRows();
      rows.trainingMaxes = maxesIn('rpt', 'leangains');

      const files = buildExportFiles(rows, NOW);

      expect(Object.keys(files)).toContain('other-programs/rpt/training-maxes.csv');
      expect(parseCsvText(files['training-maxes.csv']!)).toHaveLength(2);
    });
  });

  it('writes a custom lift by name in every CSV, and leaves a deleted one as its stored id', () => {
    const rows = emptyRows();
    const customId = '11111111-2222-3333-4444-555555555555';
    rows.userSettings = { activeProgram: customId };
    rows.customLifts = [customLift('lift-id', 'Zercher Squat')];
    rows.liftRecords = [record({ lift: 'lift-id' }), record({ lift: 'gone-id', setNum: 2 })];
    rows.trainingMaxes = [{ program: customId, dateUpdated: DAY, lift: 'lift-id', weight: 300 }];
    rows.strengthGoals = [{ program: customId, lift: 'lift-id', goalType: 'absolute', target: 400, unit: 'lbs' }];
    rows.customPrograms = [{ id: customId, name: 'My Plan', specs: [{ ...spec, lift: 'lift-id' }] }];

    const files = buildExportFiles(rows, NOW);
    const table = parseCsvText(files['lift-records.csv']!);
    const lift = table[0]!.indexOf('Lift');

    expect(table.slice(1).map((row) => row[lift])).toEqual(['Zercher Squat', 'gone-id']);
    for (const file of ['training-maxes.csv', 'strength-goals.csv', 'program-spec.csv']) {
      expect(files[file]).toContain('Zercher Squat');
      expect(files[file]).not.toContain('lift-id');
    }
  });

  it('splits lift records over the import limit into numbered parts, losing nothing', () => {
    const rows = emptyRows();
    rows.liftRecords = Array.from({ length: 5_001 }, (_, i) => record({ setNum: i + 1 }));

    const files = buildExportFiles(rows, NOW);

    expect(files['lift-records.csv']).toBeUndefined();
    const lengths = [1, 2].map((n) => parseCsvText(files[`lift-records-part-${n}.csv`]!).length - 1);
    expect(lengths).toEqual([5_000, 1]);
  });

  it('keeps exactly the import limit in one file', () => {
    const rows = emptyRows();
    rows.liftRecords = Array.from({ length: 5_000 }, (_, i) => record({ setNum: i + 1 }));

    const files = buildExportFiles(rows, NOW);

    expect(parseCsvText(files['lift-records.csv']!)).toHaveLength(5_001);
  });
});

describe('rowCounts', () => {
  it('counts rows per table, and never holds row contents', () => {
    const rows = emptyRows();
    rows.liftRecords = [record({ notes: 'private note' })];
    rows.userSettings = { activeProgram: 'rpt' };
    rows.customPrograms = [{ id: 'p', name: 'Private plan', specs: [spec, spec] }];

    const counts = rowCounts(rows);

    expect(counts).toMatchObject({ liftRecords: 1, userSettings: 1, customPrograms: 1, customProgramSpecs: 2, focusBlocks: 0 });
    expect(JSON.stringify(counts)).not.toMatch(/private/i);
  });
});

describe('zipExportFiles', () => {
  it('produces an archive that reads back, a large file included', async () => {
    const large = 'row,'.repeat(200_000);

    const archive = await zipExportFiles([
      ['a.csv', () => ['a,b']],
      ['folder/large.csv', () => [large]],
    ]);

    const entries = unzipSync(archive);
    expect(strFromU8(entries['a.csv']!)).toBe('a,b');
    expect(strFromU8(entries['folder/large.csv']!)).toBe(large);
  });
});

describe('a large export (#1188)', () => {
  // More rows than one piece holds, in a table both the CSV and logbook.json write.
  const big = () => {
    const rows = emptyRows();
    rows.liftRecords = Array.from({ length: 4_321 }, (_, i) => record({ setNum: i + 1, notes: i % 7 ? '' : 'a, "b"' }));
    return rows;
  };

  it('writes the same text as serializing whole tables at once', () => {
    const rows = big();

    const files = buildExportFiles(rows, NOW);

    expect(files['lift-records.csv']).toBe(serializeLiftRecords(rows.liftRecords));
    expect(files['logbook.json']).toBe(
      JSON.stringify({ schemaVersion: 1, exportedAt: NOW.toISOString(), tables: rows }),
    );
  });

  it('lets a timer fire while it is serialized and zipped', async () => {
    let fired = 0;
    const timer = setInterval(() => fired++, 1);

    const archive = await zipExportFiles(planExportFiles(big(), NOW));
    clearInterval(timer);

    expect(fired).toBeGreaterThan(0);
    expect(strFromU8(unzipSync(archive)['lift-records.csv']!)).toBe(serializeLiftRecords(big().liftRecords));
  });
});

describe('exportFileName', () => {
  it('dates the archive', () => {
    expect(exportFileName(NOW)).toBe('lifting-logbook-export-2026-11-06.zip');
  });
});
