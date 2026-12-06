import { serializeComplexes, serializeLiftRecords } from '../export/serializeExportCsv';
import { parseComplexes } from '../parser/parseComplexes';
import { parseCsvText } from '../parser/parseCsvText';
import { classifyImport } from './classifyImport';
import { groupComplexImportRows, validateComplexImport } from './validateComplexImport';

const table = (csv: string) => parseCsvText(csv);

describe('complexes.csv (#1514)', () => {
  const complexes = [
    {
      name: 'Bear',
      components: [{ lift: 'Power Clean', reps: 1 }, { lift: 'Front Squat', reps: 1 }],
      interval: { workSeconds: 60, restSeconds: 30, rounds: 10 },
      trainingMax: 137.5,
    },
    {
      name: '=Odd, name',
      components: [{ lift: 'Zercher Hold', reps: 6 }, { lift: 'Deadlift', reps: 2 }, { lift: 'Deadlift', reps: 3 }],
      interval: null,
      trainingMax: null,
    },
  ];

  it('reads back what the export writes, components in order, with timing and max (#1558)', () => {
    const { valid, errors } = validateComplexImport(parseComplexes(table(serializeComplexes(complexes))));

    expect(errors).toEqual([]);
    expect(groupComplexImportRows(valid)).toEqual(complexes);
  });

  it('writes the timing and max on each row of a complex, and leaves them blank for one without (#1558)', () => {
    expect(table(serializeComplexes(complexes))).toEqual([
      ['Complex', 'Component', 'Lift', 'Reps', 'Work Seconds', 'Rest Seconds', 'Rounds', 'Training Max'],
      ['Bear', '1', 'Power Clean', '1', '60', '30', '10', '137.5'],
      ['Bear', '2', 'Front Squat', '1', '60', '30', '10', '137.5'],
      ["'=Odd, name", '1', 'Zercher Hold', '6', '', '', '', ''],
      ["'=Odd, name", '2', 'Deadlift', '2', '', '', '', ''],
      ["'=Odd, name", '3', 'Deadlift', '3', '', '', '', ''],
    ]);
  });

  it('reads a file from before the timing and max columns as complexes without them (#1558)', () => {
    const before = table('Complex,Component,Lift,Reps\nBear,1,Squat,2\nBear,2,Deadlift,1\n');
    expect(classifyImport(before)).toMatchObject({ type: 'complexes', confidence: 0.9, bucket: 'high' });
    const rows = parseComplexes(before);

    expect(groupComplexImportRows(validateComplexImport(rows).valid)).toEqual([
      { name: 'Bear', components: [{ lift: 'Squat', reps: 2 }, { lift: 'Deadlift', reps: 1 }], interval: null, trainingMax: null },
    ]);
  });

  it('fails a complex whose timing or max is out of bounds, partial, or differs between its rows (#1558)', () => {
    const header = 'Complex,Component,Lift,Reps,Work Seconds,Rest Seconds,Rounds,Training Max';
    const rows = parseComplexes(
      table(
        [
          header,
          'Long,1,Squat,1,601,30,5,',
          'Long,2,Deadlift,1,601,30,5,',
          'Half,1,Squat,1,60,,5,',
          'Half,2,Deadlift,1,60,,5,',
          'Odd,1,Squat,1,60,30,5,',
          'Odd,2,Deadlift,1,60,30,6,',
          'Heavy,1,Squat,1,,,,0',
          'Heavy,2,Deadlift,1,,,,0',
          'Split,1,Squat,1,,,,100',
          'Split,2,Deadlift,1,,,,95',
          'Fine,1,Squat,1,45,15,25,100',
          'Fine,2,Deadlift,1,45,15,25,100',
          '',
        ].join('\n'),
      ),
    );
    const { valid, errors } = validateComplexImport(rows);

    expect(valid.map((r) => r.complex)).toEqual(['Fine', 'Fine']);
    expect(errors.map((e) => [e.row, e.field, e.code])).toEqual([
      [1, 'workSeconds', 'complex-interval-invalid'],
      [2, 'workSeconds', 'complex-interval-invalid'],
      [3, 'workSeconds', 'complex-interval-invalid'],
      [4, 'workSeconds', 'complex-interval-invalid'],
      [6, 'workSeconds', 'complex-interval-invalid'],
      [7, 'trainingMax', 'weight-invalid'],
      [8, 'trainingMax', 'weight-invalid'],
      [10, 'trainingMax', 'weight-invalid'],
    ]);
  });

  it('fails a complex timed for more rounds than its lifts can log (#1558)', () => {
    // Three lifts take three set numbers a round, and set numbers stop at 50, so 16 rounds fit and
    // 17 don't (`maxComplexRounds`), though 17 is within `COMPLEX_LIMITS.MAX_ROUNDS`.
    const rows = parseComplexes(
      table(
        [
          'Complex,Component,Lift,Reps,Work Seconds,Rest Seconds,Rounds,Training Max',
          'Trio,1,Squat,1,60,30,17,',
          'Trio,2,Deadlift,1,60,30,17,',
          'Trio,3,Bench Press,1,60,30,17,',
          '',
        ].join('\n'),
      ),
    );

    expect(validateComplexImport(rows)).toEqual({
      valid: [],
      errors: [
        expect.objectContaining({ row: 1, field: 'rounds', code: 'complex-interval-invalid', message: expect.stringContaining('at most 16 rounds') }),
      ],
    });
  });

  it('classifies as complexes, and a lift-record export with a Complex column does not', () => {
    expect(classifyImport(table(serializeComplexes(complexes))).type).toBe('complexes');
    const sets = serializeLiftRecords([
      {
        program: '5-3-1', macrocycleNum: 1, workoutNum: 1, date: new Date('2026-01-05T00:00:00Z'),
        lift: 'Squat', occurrence: 0, setNum: 1, weight: 100, reps: 5, notes: '', modifications: [],
        complex: 'Bear', complexRound: 1,
      },
    ]);
    expect(classifyImport(table(sets)).type).toBe('lift-records');
  });

  it('orders components by Component, whatever the row order, and keeps names differing in case apart', () => {
    const rows = parseComplexes(
      table('Complex,Component,Lift,Reps\nBear,2,Squat,2\nBear,1,Deadlift,1\nbear,1,Squat,3\nbear,2,Deadlift,3\n'),
    );

    expect(groupComplexImportRows(validateComplexImport(rows).valid)).toEqual([
      { name: 'Bear', components: [{ lift: 'Deadlift', reps: 1 }, { lift: 'Squat', reps: 2 }], interval: null, trainingMax: null },
      { name: 'bear', components: [{ lift: 'Squat', reps: 3 }, { lift: 'Deadlift', reps: 3 }], interval: null, trainingMax: null },
    ]);
  });

  it('fails every row of a complex with a bad row, too few components or a repeated position', () => {
    const rows = parseComplexes(
      table(
        [
          'Complex,Component,Lift,Reps',
          'Bad reps,1,Squat,0',
          'Bad reps,2,Deadlift,3',
          'Solo,1,Squat,3',
          'Twice,1,Squat,3',
          'Twice,1,Deadlift,3',
          ',1,Squat,3',
          'Fine,1,Squat,3',
          'Fine,2,Deadlift,3',
          '',
        ].join('\n'),
      ),
    );
    const { valid, errors } = validateComplexImport(rows);

    expect(valid.map((r) => r.complex)).toEqual(['Fine', 'Fine']);
    expect(errors.map((e) => [e.row, e.code])).toEqual([
      [1, 'reps-invalid'],
      [3, 'complex-name-invalid'],
      [5, 'component-invalid'],
      [6, 'complex-name-invalid'],
    ]);
  });

  it('trims a name again once the formula apostrophe is off', () => {
    const rows = parseComplexes(table(`Complex,Component,Lift,Reps\n"'\tBear",1,"'\tSquat",1\n`));

    expect(rows.map((r) => [r.complex, r.lift])).toEqual([['Bear', 'Squat']]);
  });
});
