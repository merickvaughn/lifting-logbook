import { serializeDayGroups, serializeProgramSpec } from '../export/serializeExportCsv';
import { parseCsvText } from '../parser/parseCsvText';
import { parseDayGroups } from '../parser/parseDayGroups';
import { classifyImport } from './classifyImport';
import { dayGroupImportKey, validateDayGroupImport } from './validateDayGroupImport';

const table = (csv: string) => parseCsvText(csv);

describe('day-groups.csv (#1845)', () => {
  const groups = [
    { offset: 0, lifts: [{ lift: 'Bench Press' }, { lift: 'Barbell Row' }] },
    { offset: 2, lifts: [{ lift: '=Odd lift' }, { lift: 'Squat', occurrence: 1 }, { lift: 'Dip', occurrence: 0 }] },
  ];

  it('writes one row per group, as many lift columns as its largest group, occurrences 1-based', () => {
    expect(table(serializeDayGroups(groups))).toEqual([
      ['Day Offset', 'Lift 1', 'Occurrence 1', 'Lift 2', 'Occurrence 2', 'Lift 3', 'Occurrence 3'],
      ['0', 'Bench Press', '1', 'Barbell Row', '1', '', ''],
      ['2', "'=Odd lift", '1', 'Squat', '2', 'Dip', '1'],
    ]);
  });

  it('writes a header of two lifts when there are no groups', () => {
    expect(table(serializeDayGroups([]))).toEqual([['Day Offset', 'Lift 1', 'Occurrence 1', 'Lift 2', 'Occurrence 2']]);
  });

  it('reads back what the export writes', () => {
    const { valid, errors } = validateDayGroupImport(parseDayGroups(table(serializeDayGroups(groups))));

    expect(errors).toEqual([]);
    expect(valid).toEqual([
      { offset: 0, members: [{ lift: 'Bench Press', occurrence: 1 }, { lift: 'Barbell Row', occurrence: 1 }] },
      {
        offset: 2,
        members: [
          { lift: '=Odd lift', occurrence: 1 },
          { lift: 'Squat', occurrence: 2 },
          { lift: 'Dip', occurrence: 1 },
        ],
      },
    ]);
    expect(valid.map(dayGroupImportKey)).toEqual([
      'Day offset 0: Bench Press, Barbell Row',
      'Day offset 2: =Odd lift, Squat (2), Dip',
    ]);
  });

  it('reads a blank occurrence as 1 and skips a member with both cells blank', () => {
    const rows = parseDayGroups(table('Day Offset,Lift 1,Occurrence 1,Lift 2,Occurrence 2,Lift 3\n1,Squat,,,,Deadlift\n'));

    expect(rows).toEqual([{ offset: 1, members: [{ lift: 'Squat', occurrence: 1 }, { lift: 'Deadlift', occurrence: 1 }] }]);
  });

  it('reads every Lift column, past ten, so a group too big is refused rather than cut short', () => {
    const header = ['Day Offset', ...Array.from({ length: 11 }, (_, i) => `Lift ${i + 1}`)].join(',');
    const row = ['0', ...Array.from({ length: 11 }, (_, i) => `Lift ${i}`)].join(',');

    expect(parseDayGroups(table(`${header}\n${row}\n`))[0]?.members).toHaveLength(11);
  });

  it('refuses a row that repeats an earlier row’s group, so each group has one preview row', () => {
    const rows = parseDayGroups(
      table('Day Offset,Lift 1,Occurrence 1,Lift 2,Occurrence 2\n0,Squat,1,Deadlift,1\n0,Squat,,Deadlift,\n0,Deadlift,1,Squat,1\n'),
    );
    const { valid, errors } = validateDayGroupImport(rows);

    expect(valid.map(dayGroupImportKey)).toEqual(['Day offset 0: Squat, Deadlift', 'Day offset 0: Deadlift, Squat']);
    expect(errors).toEqual([{ row: 2, field: 'offset', code: 'day-group-invalid', message: 'The same group as row 1' }]);
  });

  it('refuses a row with a bad offset, a member with no lift, or a bad occurrence, and keeps the rest', () => {
    const rows = parseDayGroups(
      table(
        [
          'Day Offset,Lift 1,Occurrence 1,Lift 2,Occurrence 2',
          '-1,Squat,1,Deadlift,1',
          'x,Squat,1,Deadlift,1',
          '0,,2,Deadlift,1',
          '0,Squat,0,Deadlift,1.5',
          '0,Squat,1,Deadlift,1',
          '',
        ].join('\n'),
      ),
    );
    const { valid, errors } = validateDayGroupImport(rows);

    expect(valid).toHaveLength(1);
    expect(errors.map((e) => [e.row, e.field, e.code])).toEqual([
      [1, 'offset', 'day-group-invalid'],
      [2, 'offset', 'day-group-invalid'],
      [3, 'lift', 'lift-empty'],
      [4, 'occurrence', 'day-group-invalid'],
      [4, 'occurrence', 'day-group-invalid'],
    ]);
  });

  it('classifies as day-groups, and a program spec does not', () => {
    expect(classifyImport(table(serializeDayGroups(groups)))).toMatchObject({ type: 'day-groups', bucket: 'high' });
    const tenLifts = [{ offset: 0, lifts: Array.from({ length: 10 }, (_, i) => ({ lift: `Lift ${i}` })) }];
    expect(classifyImport(table(serializeDayGroups(tenLifts))).type).toBe('day-groups');
    const spec = serializeProgramSpec([
      {
        offset: 0, lift: 'Squat', increment: 5, order: 1, sets: 3, reps: 5, amrap: false, warmUpPct: '',
        wtDecrementPct: 0, activation: '', week: 1,
      } as never,
    ]);
    expect(classifyImport(table(spec)).type).not.toBe('day-groups');
  });
});
