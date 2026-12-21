import { classifyImport } from '../import/classifyImport';
import { validateProgramSpecImport } from '../import/validateProgramSpecImport';
import { programSpecNaturalKey, programSpecRowKind } from '../import/buildImportPreview';
import type { LiftingProgramSpec } from '../../models';
import {
  parseLiftingProgramSpec,
  parseLiftRecords,
  parseStrengthGoals,
  parseTrainingMaxes,
} from '../parser';
import { parseCsvText } from '../parser/parseCsvText';
import {
  LiftRecordExportRow,
  LIFT_RECORD_EXPORT_HEADERS,
  escapeCsvFormula,
  serializeLiftRecords,
  serializeProgramSpec,
  serializeStrengthGoals,
  serializeTrainingMaxes,
  liftRecordExportFileName,
  splitLiftRecordsForImport,
  unescapeCsvFormula,
} from './serializeExportCsv';

const date = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);

const record = (overrides: Partial<LiftRecordExportRow> = {}): LiftRecordExportRow => ({
  program: 'rpt',
  macrocycleNum: 1,
  workoutNum: 1,
  date: date('2026-01-05'),
  lift: 'Bench Press',
  occurrence: 0,
  setNum: 1,
  weight: 180,
  reps: 8,
  notes: '',
  modifications: [],
  ...overrides,
});

describe('escapeCsvFormula', () => {
  // Text that really starts with apostrophes before a trigger gets one more, so import can tell.
  it.each(['=SUM(A1)', '+1', '-1', '@cmd', '\tx', '\rx', '\nx', "'=x", "''-ish"])('prefixes %j', (text) => {
    expect(escapeCsvFormula(text)).toBe(`'${text}`);
  });

  it.each(['', 'Bench Press', "'tis", "'", 'a=b'])('leaves %j alone', (text) => {
    expect(escapeCsvFormula(text)).toBe(text);
  });
});

describe('unescapeCsvFormula', () => {
  it.each(['=SUM(A1)', '+1', '-1', '@cmd', '\tx', '\rx', '\nx', "'=x", "''-ish", "'tis", "'", ''])(
    'reverses the escape of %j',
    (text) => {
      expect(unescapeCsvFormula(escapeCsvFormula(text))).toBe(text);
    },
  );

  it.each(['', "'", "'tis", "''tis", 'Bench Press'])('leaves %j alone', (text) => {
    expect(unescapeCsvFormula(text)).toBe(text);
  });

  it('drops one apostrophe of several before a trigger', () => {
    expect(unescapeCsvFormula("''=x")).toBe("'=x");
  });
});

describe('serializeLiftRecords', () => {
  it('writes the decision 22 columns, and reads back through parseLiftRecords', () => {
    const table = parseCsvText(serializeLiftRecords([record({ notes: 'paused, "slow"' })]));
    expect(table[0]).toEqual(LIFT_RECORD_EXPORT_HEADERS);
    expect(table[0]).toEqual(
      expect.arrayContaining(['Program', 'Macrocycle #', 'Workout #', 'Occurrence', 'Modifications', 'Status']),
    );
    expect(parseLiftRecords(table)).toEqual([
      expect.objectContaining({
        program: 'rpt',
        macrocycleNum: 1,
        workoutNum: 1,
        date: date('2026-01-05'),
        lift: 'Bench Press',
        setNum: 1,
        weight: 180,
        reps: 8,
        notes: 'paused, "slow"',
      }),
    ]);
  });

  it('writes occurrence, modification ids and the status, empty when there is none', () => {
    const [, row, unset] = parseCsvText(
      serializeLiftRecords([
        record({ occurrence: 1, modifications: ['id-a', 'id-b'], status: 'overran' }),
        record({ setNum: 2, status: null }),
      ]),
    );
    const cell = (r: readonly unknown[] | undefined, header: string) => r?.[LIFT_RECORD_EXPORT_HEADERS.indexOf(header)];
    expect(cell(row, 'Occurrence')).toBe('1');
    expect(cell(row, 'Modifications')).toBe('id-a;id-b');
    expect(cell(row, 'Status')).toBe('overran');
    expect(cell(unset, 'Status')).toBe('');
  });

  it('reads its status, occurrence and modification ids back through an assign parse (#1308)', () => {
    const table = parseCsvText(
      serializeLiftRecords([record({ occurrence: 1, modifications: ['id-a', 'id-b'], status: 'overran' })]),
    );
    expect(parseLiftRecords(table, { assign: true })).toEqual([
      expect.objectContaining({ occurrence: 1, modifications: ['id-a', 'id-b'], status: 'overran' }),
    ]);
    // A file that isn't an assign import doesn't read the export's own columns.
    expect(parseLiftRecords(table)[0]).not.toHaveProperty('modifications');
  });

  it('writes each amount as id:amount and reads them back through an assign parse (#2156)', () => {
    const table = parseCsvText(
      serializeLiftRecords([
        record({ modifications: ['id-a', 'id-b'], modificationAmounts: { 'id-a': 20, 'id-b': 12.5 } }),
        record({ setNum: 2, modifications: ['id-a'] }),
      ]),
    );
    const [, row, plain] = table;
    const cell = (r: readonly unknown[] | undefined, header: string) => r?.[LIFT_RECORD_EXPORT_HEADERS.indexOf(header)];
    expect(cell(row, 'Modification Amounts')).toBe('id-a:20;id-b:12.5');
    expect(cell(plain, 'Modification Amounts')).toBe('');
    const [first, second] = parseLiftRecords(table, { assign: true });
    expect(first).toMatchObject({ modificationAmounts: { 'id-a': 20, 'id-b': 12.5 } });
    expect(second).not.toHaveProperty('modificationAmounts');
    // Any import reads it, as the lifter's own sheet may carry the column too.
    expect(parseLiftRecords(table)[0]).toMatchObject({ modificationAmounts: { 'id-a': 20, 'id-b': 12.5 } });
  });

  it('writes a complex and its round, and reads them back in either parse (#1494)', () => {
    const table = parseCsvText(
      serializeLiftRecords([record({ complex: 'Complex 1A', complexRound: 2 }), record({ setNum: 2 })]),
    );
    const [, tagged, plain] = table;
    const cell = (r: readonly unknown[] | undefined, header: string) => r?.[LIFT_RECORD_EXPORT_HEADERS.indexOf(header)];
    expect(cell(tagged, 'Complex')).toBe('Complex 1A');
    expect(cell(tagged, 'Round')).toBe('2');
    expect(cell(plain, 'Complex')).toBe('');
    expect(cell(plain, 'Round')).toBe('');
    for (const assign of [true, false]) {
      const [first, second] = parseLiftRecords(table, { assign });
      expect(first).toMatchObject({ complex: 'Complex 1A', complexRound: 2 });
      expect(second).not.toHaveProperty('complex');
      expect(second).not.toHaveProperty('complexRound');
    }
  });

  it('writes a held set, and reads it back in either parse (#1578)', () => {
    const table = parseCsvText(serializeLiftRecords([record({ holdsMax: true }), record({ setNum: 2 })]));
    const [, held, plain] = table;
    const column = LIFT_RECORD_EXPORT_HEADERS.indexOf('Holds Max?');
    expect(held?.[column]).toBe('TRUE');
    expect(plain?.[column]).toBe('');
    for (const assign of [true, false]) {
      const [first, second] = parseLiftRecords(table, { assign });
      expect(first).toMatchObject({ holdsMax: true });
      expect(second).not.toHaveProperty('holdsMax');
    }
  });

  it('writes a group, a set style and its stages, and reads them back in either parse (#1738)', () => {
    const table = parseCsvText(
      serializeLiftRecords([
        record({ setGroup: 'A', setStyle: 'drop', stages: [{ weight: 185, reps: 6 }, { weight: 135, reps: 8 }] }),
        record({ setNum: 2, setStyle: 'rest_pause', stages: [{ weight: 180, reps: 3, restSeconds: 15 }] }),
        record({ setNum: 3 }),
      ]),
    );
    const [header, dropped, paused, plain] = table;
    expect(header).toEqual(expect.arrayContaining(['Group', 'Set Style', 'Stages']));
    const cell = (r: readonly unknown[] | undefined, name: string) => r?.[LIFT_RECORD_EXPORT_HEADERS.indexOf(name)];
    expect([cell(dropped, 'Group'), cell(dropped, 'Set Style'), cell(dropped, 'Stages')]).toEqual(['A', 'drop', '185x6; 135x8']);
    expect([cell(paused, 'Group'), cell(paused, 'Set Style'), cell(paused, 'Stages')]).toEqual(['', 'rest-pause', '180x3@15s']);
    expect([cell(plain, 'Group'), cell(plain, 'Set Style'), cell(plain, 'Stages')]).toEqual(['', '', '']);
    for (const assign of [true, false]) {
      const [first, second, third] = parseLiftRecords(table, { assign });
      expect(first).toMatchObject({
        setGroup: 'A',
        setStyle: 'drop',
        stages: [{ weight: 185, reps: 6 }, { weight: 135, reps: 8 }],
      });
      expect(second).toMatchObject({ setStyle: 'rest_pause', stages: [{ weight: 180, reps: 3, restSeconds: 15 }] });
      expect(second).not.toHaveProperty('setGroup');
      for (const field of ['setGroup', 'setStyle', 'stages']) expect(third).not.toHaveProperty(field);
    }
  });

  it('writes no style without stages, as a database row could hold them', () => {
    const [, row] = parseCsvText(serializeLiftRecords([record({ setStyle: 'drop', stages: null })]));
    expect(row?.[LIFT_RECORD_EXPORT_HEADERS.indexOf('Set Style')]).toBe('');
  });

  it('escapes a complex name the way it escapes a lift', () => {
    const table = parseCsvText(serializeLiftRecords([record({ complex: '=HYPERLINK(1)', complexRound: 1 })]));
    expect(table[1]?.[LIFT_RECORD_EXPORT_HEADERS.indexOf('Complex')]).toBe("'=HYPERLINK(1)");
    expect(parseLiftRecords(table)[0]).toMatchObject({ complex: '=HYPERLINK(1)' });
  });

  // Decision 22: what the export escapes, the importer reads back as written.
  it.each(['=SUM(A1)', '+1', '-1', '@cmd', '\tx', '\rx', '\nx'])(
    'reads a lift and note starting with %j back without the apostrophe',
    (text) => {
      const table = parseCsvText(serializeLiftRecords([record({ program: text, lift: text, notes: text })]));
      const [, row] = table;
      expect(row?.[LIFT_RECORD_EXPORT_HEADERS.indexOf('Lift')]).toBe(`'${text}`);
      for (const assign of [true, false]) {
        expect(parseLiftRecords(table, { assign })[0]).toMatchObject({ program: text, lift: text, notes: text });
      }
    },
  );

  it("keeps a note that really starts with an apostrophe, and a negative weight, as written", () => {
    const table = parseCsvText(serializeLiftRecords([record({ notes: "'tis heavy", weight: -10 })]));
    expect(parseLiftRecords(table, { assign: true })[0]).toMatchObject({ notes: "'tis heavy", weight: -10 });
  });

  it("leaves an apostrophe alone in a file that isn't an export", () => {
    const table = parseCsvText(
      'Program,Cycle #,Workout #,Date,Lift,Set #,Weight,Reps,Notes\nrpt,1,1,2026-01-05,Bench Press,1,100,5,\'=x',
    );
    expect(parseLiftRecords(table)[0]).toMatchObject({ notes: "'=x" });
  });

  it('escapes program, lift and notes, but never a negative weight', () => {
    const [, row] = parseCsvText(
      serializeLiftRecords([record({ program: '=p', lift: '+lift', notes: '@note', weight: -10 })]),
    );
    const cell = (header: string) => row![LIFT_RECORD_EXPORT_HEADERS.indexOf(header)];
    expect(cell('Program')).toBe("'=p");
    expect(cell('Lift')).toBe("'+lift");
    expect(cell('Notes')).toBe("'@note");
    expect(cell('Weight')).toBe('-10');
  });

  it('is classified as lift records', () => {
    const table = parseCsvText(serializeLiftRecords([record()]));
    expect(classifyImport(table).type).toBe('lift-records');
  });

  it('is classified as lift records when no lift name is recognized', () => {
    const table = parseCsvText(serializeLiftRecords([record({ lift: 'Zercher Squat' })]));
    expect(classifyImport(table).type).toBe('lift-records');
  });
});

describe('liftRecordExportFileName', () => {
  it('dates the file, and names the part only when there is more than one', () => {
    expect(liftRecordExportFileName('2026-11-15', 1, 1)).toBe('lift-records-2026-11-15.csv');
    expect(liftRecordExportFileName('2026-11-15', 2, 3)).toBe('lift-records-2026-11-15-part-2-of-3.csv');
  });
});

describe('splitLiftRecordsForImport', () => {
  const macrocycle = (program: string, macrocycleNum: number, start: string, count: number) =>
    Array.from({ length: count }, (_, i) =>
      record({ program, macrocycleNum, date: date(start), setNum: i + 1 }),
    );

  it('returns no parts for no records', () => {
    expect(splitLiftRecordsForImport([], 10)).toEqual([]);
  });

  it('keeps everything in one part when it fits, exactly at the limit included', () => {
    const rows = macrocycle('rpt', 1, '2026-01-05', 10);
    expect(splitLiftRecordsForImport(rows, 10)).toEqual([rows]);
  });

  it('cuts between macrocycles, oldest first, whatever order rows arrive in', () => {
    const newest = macrocycle('rpt', 3, '2026-03-02', 6);
    const middle = macrocycle('5-3-1', 1, '2026-02-02', 6);
    const oldest = macrocycle('rpt', 1, '2026-01-05', 3);
    const parts = splitLiftRecordsForImport([...newest, ...middle, ...oldest], 10);

    expect(parts).toEqual([[...oldest, ...middle], newest]);
    for (const part of parts) expect(part.length).toBeLessThanOrEqual(10);
  });

  it('keeps the same number in two programs apart', () => {
    const parts = splitLiftRecordsForImport(
      [...macrocycle('rpt', 1, '2026-01-05', 6), ...macrocycle('5-3-1', 1, '2026-01-05', 6)],
      10,
    );
    expect(parts.map((part) => [...new Set(part.map((r) => r.program))])).toEqual([['5-3-1'], ['rpt']]);
  });

  it('cuts a macrocycle over the limit without losing a row', () => {
    const big = macrocycle('rpt', 1, '2026-01-05', 25);
    const next = macrocycle('rpt', 2, '2026-02-02', 2);
    const parts = splitLiftRecordsForImport([...next, ...big], 10);

    expect(parts.map((part) => part.length)).toEqual([10, 10, 7]);
    expect(parts.flat()).toEqual([...big, ...next]);
  });

  it('cuts non-cycle rows between workouts, since they have no macrocycle boundaries', () => {
    const workout = (workoutNum: number, start: string) =>
      macrocycle('non-cycle', 1, start, 4).map((r) => ({ ...r, workoutNum }));
    const first = workout(1, '2026-01-05');
    const second = workout(2, '2026-01-06');
    const third = workout(3, '2026-01-07');

    expect(splitLiftRecordsForImport([...third, ...first, ...second], 10)).toEqual([
      [...first, ...second],
      third,
    ]);
  });

  it('orders a macrocycle by date and workout, keeping input order within a workout', () => {
    const second = record({ workoutNum: 2, date: date('2026-01-07') });
    const firstA = record({ lift: 'Squat' });
    const firstB = record({ lift: 'Bench Press' });
    expect(splitLiftRecordsForImport([second, firstA, firstB], 10)).toEqual([[firstA, firstB, second]]);
  });
});

describe('serializeTrainingMaxes', () => {
  it('reads back through parseTrainingMaxes and is classified', () => {
    const maxes = [{ dateUpdated: date('2026-01-05'), lift: 'Bench Press', weight: 182.5 }];
    const table = parseCsvText(serializeTrainingMaxes(maxes));
    expect(parseTrainingMaxes(table)).toEqual(maxes);
    expect(classifyImport(table).type).toBe('training-maxes');
  });

  it('writes a header alone for no rows', () => {
    expect(serializeTrainingMaxes([])).toBe('Date Updated,Lift,Weight');
  });
});

describe('serializeStrengthGoals', () => {
  const today = date('2026-11-06');

  it('reads back absolute and relative goals in either unit', () => {
    const table = parseCsvText(
      serializeStrengthGoals(
        [
          { lift: 'Squat', goalType: 'absolute', target: 315, ratio: null, unit: 'lbs' },
          { lift: 'Deadlift', goalType: 'absolute', target: 200, unit: 'kg' },
          { lift: 'Bench Press', goalType: 'relative', target: null, ratio: 1.5, unit: 'lbs' },
          { lift: 'Chin-up', goalType: 'relative', ratio: 0.5, unit: 'kg' },
          { lift: 'Weighted Dips', goalType: 'absolute', target: 90, unit: 'lbs' },
        ],
        today,
      ),
    );

    expect(parseStrengthGoals(table)).toEqual([
      { lift: 'Squat', goalType: 'absolute', target: 315, unit: 'lbs', updatedAt: today },
      { lift: 'Deadlift', goalType: 'absolute', target: 200, unit: 'kg', updatedAt: today },
      { lift: 'Bench Press', goalType: 'relative', ratio: 1.5, unit: 'lbs', updatedAt: today },
      { lift: 'Chin-up', goalType: 'relative', ratio: 0.5, unit: 'kg', updatedAt: today },
      { lift: 'Weighted Dips', goalType: 'absolute', target: 90, unit: 'lbs', updatedAt: today },
    ]);
    expect(classifyImport(table).type).toBe('strength-goals');
  });

  it.each(['Note Press', 'Note', "Today's Lift", 'Today', 'Start Date Squat', 'Goal Date', 'Weight'])(
    'keeps a goal on a custom lift named %s, though a ladder file uses words like it as labels',
    (lift) => {
      const table = parseCsvText(
        serializeStrengthGoals([{ lift, goalType: 'absolute', target: 200, unit: 'lbs' }], today),
      );
      expect(parseStrengthGoals(table)).toEqual([
        { lift, goalType: 'absolute', target: 200, unit: 'lbs', updatedAt: today },
      ]);
    },
  );

  it('writes a file with no goal rows that parses as empty and stays classified', () => {
    const table = parseCsvText(serializeStrengthGoals([], today));
    expect(parseStrengthGoals(table)).toEqual([]);
    expect(classifyImport(table).type).toBe('strength-goals');
  });

  it('still reads a sheet ladder with no Ratio or Unit column as absolute lbs', () => {
    const goals = parseStrengthGoals(
      parseCsvText(['Lift,Current TM,Intermediate,Advanced,Elite', 'Squat,250,280,350,420'].join('\n')),
    );
    expect(goals).toMatchObject([{ lift: 'Squat', goalType: 'absolute', target: 280, unit: 'lbs' }]);
  });

  it('keeps the tiers when a sheet shows a ratio beside them', () => {
    const goals = parseStrengthGoals(
      parseCsvText(['Lift,Current TM,Ratio,Intermediate,Advanced', 'Squat,250,1.5,280,350'].join('\n')),
    );
    expect(goals).toMatchObject([{ lift: 'Squat', goalType: 'absolute', target: 280 }]);
  });

  it('keeps the value of an older relative goal that holds a target and no ratio', () => {
    const table = parseCsvText(
      serializeStrengthGoals([{ lift: 'Squat', goalType: 'relative', target: 400, ratio: null, unit: 'lbs' }], today),
    );
    expect(parseStrengthGoals(table)).toMatchObject([{ lift: 'Squat', target: 400 }]);
  });
});

describe('serializeProgramSpec', () => {
  const spec = {
    week: 1,
    offset: 0,
    lift: 'Bench Press',
    increment: 2.5,
    order: 1,
    sets: 3,
    reps: 8,
    amrap: true,
    // As the export writes a warm-up (#2697); a stored `.4,.6,.8` exports as this.
    warmUpPct: '40x5, 60x4, 80x3',
    wtDecrementPct: 0.05,
    activation: 'Band Flye',
    weekType: 'training',
  };

  // #2697: a warm-up stored as fractions exports readably, with what it is of on every row, and
  // re-importing the export changes nothing.
  it('writes a stored fraction warm-up as sets and the basis, and re-imports as a skip', () => {
    const stored = { ...spec, warmUpPct: '.4,.6,.8' };
    const table = parseCsvText(serializeProgramSpec([stored, { ...stored, order: 2, warmUpBasis: 'training_max' }]));
    const [header = [], first = [], second = []] = table;
    expect(first[header.indexOf('Warm-Up %')]).toBe('40x5, 60x4, 80x3');
    expect(first[header.indexOf('Warm-Up Of')]).toBe('top set');
    expect(second[header.indexOf('Warm-Up Of')]).toBe('training max');
    const rows = parseLiftingProgramSpec(parseCsvText(serializeProgramSpec([stored])));
    const existing = new Map([[programSpecNaturalKey(stored as LiftingProgramSpec), stored as LiftingProgramSpec]]);
    expect(rows.map((row) => programSpecRowKind(row, existing))).toEqual(['skip']);
  });

  // A stored warm-up the parser refuses exports as stored, so its re-import names the lifter's text
  // rather than the reading of it (`40/50/60` plans as 40, which would export as `4000x5`).
  it('writes a stored warm-up the parser refuses as stored', () => {
    const [header = [], row = []] = parseCsvText(serializeProgramSpec([{ ...spec, warmUpPct: '40/50/60' }]));
    expect(row[header.indexOf('Warm-Up %')]).toBe('40/50/60');
  });

  // The export writes a blank `Load %` for a row with none, which reads back as null: no load
  // percentage, rather than a file without the column (#1526).
  it('reads back through parseLiftingProgramSpec and is classified', () => {
    const table = parseCsvText(serializeProgramSpec([spec]));
    expect(parseLiftingProgramSpec(table)).toEqual([{ ...spec, loadPct: null, holdsMax: null, group: null, groupTiming: null, lastSet: null, modifications: [], ascending: null, setReps: null, warmUpBasis: 'top_set' }]);
    expect(classifyImport(table).type).toBe('program-spec');
  });

  it('writes a load percentage as a fraction that reads back unchanged (#1526)', () => {
    const table = parseCsvText(serializeProgramSpec([{ ...spec, loadPct: 0.85 }]));
    const [header = [], row = []] = table;
    expect(row[header.indexOf('Load %')]).toBe('0.85');
    expect(parseLiftingProgramSpec(table)).toEqual([{ ...spec, loadPct: 0.85, holdsMax: null, group: null, groupTiming: null, lastSet: null, modifications: [], ascending: null, setReps: null, warmUpBasis: 'top_set' }]);
  });

  it('writes TRUE for a row that holds the max, which reads back unchanged (#1527)', () => {
    const table = parseCsvText(serializeProgramSpec([{ ...spec, holdsMax: true }]));
    const [header = [], row = []] = table;
    expect(row[header.indexOf('Holds Max?')]).toBe('TRUE');
    expect(parseLiftingProgramSpec(table)).toEqual([{ ...spec, loadPct: null, holdsMax: true, group: null, groupTiming: null, lastSet: null, modifications: [], ascending: null, setReps: null, warmUpBasis: 'top_set' }]);
  });

  // #1539: a slot's start-on list, joined as a set's `Modifications` are, and blank for none, which
  // reads back as [] (clear) rather than as a file without the column (keep).
  it('writes each row its start-on modifications, which read back unchanged', () => {
    const table = parseCsvText(
      serializeProgramSpec([{ ...spec, modifications: ['m1', 'm2'] }, { ...spec, lift: 'Squat', order: 2 }]),
    );
    const [header = [], modified = [], plain = []] = table;
    expect(modified[header.indexOf('Modifications')]).toBe('m1;m2');
    expect(plain[header.indexOf('Modifications')]).toBe('');
    expect(parseLiftingProgramSpec(table).map((r) => r.modifications)).toEqual([['m1', 'm2'], []]);
    expect(classifyImport(table).type).toBe('program-spec');
  });

  it('writes each row its group letter, which reads back and validates unchanged (#1739)', () => {
    const rows = [
      { ...spec, group: 'A' },
      { ...spec, lift: 'Barbell Row', order: 2, group: 'A' },
      { ...spec, lift: 'Squat', order: 3 },
    ];
    const table = parseCsvText(serializeProgramSpec(rows));
    const [header = [], first = []] = table;
    expect(first[header.indexOf('Group')]).toBe('A');
    const parsed = parseLiftingProgramSpec(table);
    expect(parsed).toEqual(rows.map((r) => ({ group: null, groupTiming: null, ...r, loadPct: null, holdsMax: null, lastSet: null, modifications: [], ascending: null, setReps: null, warmUpBasis: 'top_set' })));
    expect(validateProgramSpecImport(parsed).errors).toEqual([]);
    expect(classifyImport(table).type).toBe('program-spec');
  });

  it('writes each row its group timing, which reads back and validates unchanged (#2064)', () => {
    const cap = { kind: 'cap' as const, seconds: 900 };
    const short = { kind: 'cap' as const, seconds: 90 };
    const every = { kind: 'interval' as const, seconds: 60, rounds: 10 };
    const rows = [
      { ...spec, group: 'A', groupTiming: cap },
      { ...spec, lift: 'Barbell Row', order: 2, group: 'A', groupTiming: cap },
      { ...spec, lift: 'Squat', order: 3, group: 'B', groupTiming: every },
      { ...spec, lift: 'Deadlift', order: 4, group: 'B', groupTiming: every },
      { ...spec, lift: 'Curl', order: 5, group: 'C', groupTiming: short },
      { ...spec, lift: 'Dip', order: 6, group: 'C', groupTiming: short },
      { ...spec, lift: 'Press', order: 7 },
    ];
    const table = parseCsvText(serializeProgramSpec(rows));
    const [header = [], ...body] = table;
    expect(body.map((r) => r[header.indexOf('Group Timing')])).toEqual([
      'cap 15m', 'cap 15m', 'every 60s x10', 'every 60s x10', 'cap 90s', 'cap 90s', '',
    ]);
    const parsed = parseLiftingProgramSpec(table);
    expect(parsed.map((r) => r.groupTiming)).toEqual([cap, cap, every, every, short, short, null]);
    expect(validateProgramSpecImport(parsed).errors).toEqual([]);
    expect(classifyImport(table).type).toBe('program-spec');
  });

  it('writes a work/rest timing on a lone row and on a group, which reads back and validates unchanged (#2150)', () => {
    const tabata = { kind: 'workrest' as const, workSeconds: 20, restSeconds: 10, rounds: 8 };
    const rows = [
      { ...spec, group: 'A', groupTiming: tabata },
      { ...spec, lift: 'Squat', order: 2, group: 'B', groupTiming: tabata },
      { ...spec, lift: 'Deadlift', order: 3, group: 'B', groupTiming: tabata },
    ];
    const table = parseCsvText(serializeProgramSpec(rows));
    const [header = [], ...body] = table;
    expect(body.map((r) => r[header.indexOf('Group Timing')])).toEqual(Array(3).fill('20s on 10s off x8'));
    const parsed = parseLiftingProgramSpec(table);
    expect(parsed.map((r) => r.groupTiming)).toEqual([tabata, tabata, tabata]);
    expect(validateProgramSpecImport(parsed).errors).toEqual([]);
  });

  it('writes the database text of a group timing, and text that is no timing as a blank (#2064)', () => {
    const table = parseCsvText(
      serializeProgramSpec([
        { ...spec, group: 'A', groupTiming: 'every 45s x8' },
        { ...spec, lift: 'Barbell Row', order: 2, group: 'A', groupTiming: 'every 9999s x8' },
      ]),
    );
    const [header = [], ...body] = table;
    expect(body.map((r) => r[header.indexOf('Group Timing')])).toEqual(['every 45s x8', '']);
  });

  // #1740: a drop and a rest-pause last set, and a row with none, through the six columns.
  it('writes each row its last-set plan, which reads back and validates unchanged', () => {
    const rows = [
      { ...spec, lastSet: { style: 'drop' as const, stages: 2, reps: 8, dropPct: 20, rule: 'all' as const } },
      {
        ...spec,
        lift: 'Squat',
        order: 2,
        lastSet: { style: 'rest_pause' as const, stages: 3, reps: null, restSeconds: 20, rule: 'first' as const },
      },
      { ...spec, lift: 'Deadlift', order: 3, lastSet: null },
    ];
    const table = parseCsvText(serializeProgramSpec(rows));
    const [header = [], drop = [], restPause = [], none = []] = table;
    const cells = (row: readonly unknown[]) =>
      ['Last Set', 'Stages', 'Stage Reps', 'Drop %', 'Stage Rest', 'Stage Rule'].map((h) => row[header.indexOf(h)]);
    expect(cells(drop)).toEqual(['drop', '2', '8', '20', '', 'all']);
    expect(cells(restPause)).toEqual(['rest-pause', '3', '', '', '20', 'first']);
    expect(cells(none)).toEqual(['', '', '', '', '', '']);
    const parsed = parseLiftingProgramSpec(table);
    expect(parsed).toEqual(rows.map((r) => ({ ...r, loadPct: null, holdsMax: null, group: null, groupTiming: null, modifications: [], ascending: null, setReps: null, warmUpBasis: 'top_set' })));
    expect(validateProgramSpecImport(parsed).errors).toEqual([]);
    expect(classifyImport(table).type).toBe('program-spec');
  });

  it('exports a stored value that is no plan as none', () => {
    const table = parseCsvText(serializeProgramSpec([{ ...spec, lastSet: { style: 'giant' } }]));
    expect(parseLiftingProgramSpec(table)[0]?.lastSet).toBeNull();
  });

  it('escapes a week type, which the custom-program API accepts as free text', () => {
    const [header = [], row = []] = parseCsvText(serializeProgramSpec([{ ...spec, weekType: '=HYPERLINK("x")' }]));
    expect(row[header.indexOf('Week Type')]).toBe(`'=HYPERLINK("x")`);
  });

  it('writes an ascending row and its per-set reps, which read back and validate unchanged (#1819)', () => {
    const climbing = { ...spec, sets: 3, reps: 1, ascending: true, setReps: [5, 3, 1] };
    const table = parseCsvText(serializeProgramSpec([climbing]));
    const parsed = parseLiftingProgramSpec(table);
    expect(parsed).toEqual([
      { ...climbing, loadPct: null, holdsMax: null, group: null, groupTiming: null, lastSet: null, modifications: [], warmUpBasis: 'top_set' },
    ]);
    expect(validateProgramSpecImport(parsed).errors).toEqual([]);
  });

  it('leaves a missing week type empty, which the parser defaults', () => {
    const table = parseCsvText(serializeProgramSpec([{ ...spec, amrap: 'FALSE', weekType: null }]));
    expect(parseLiftingProgramSpec(table)).toEqual([{ ...spec, amrap: false, weekType: 'training', loadPct: null, holdsMax: null, group: null, groupTiming: null, lastSet: null, modifications: [], ascending: null, setReps: null, warmUpBasis: 'top_set' }]);
  });
});
