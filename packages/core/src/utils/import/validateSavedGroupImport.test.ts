import { serializeLiftRecords, serializeSavedGroups } from '../export/serializeExportCsv';
import { parseCsvText } from '../parser/parseCsvText';
import { parseSavedGroups } from '../parser/parseSavedGroups';
import { loadCsvFixture } from '../../../tests/testUtils';
import { classifyImport } from './classifyImport';
import { groupSavedGroupImportRows, validateSavedGroupImport } from './validateSavedGroupImport';

const table = (csv: string) => parseCsvText(csv);

describe('groups.csv (#1742)', () => {
  const groups = [
    { name: 'Push Pull', lifts: ['Bench Press', 'Barbell Row'] },
    { name: '=Odd, name', lifts: ['Dip', 'Face Pull', 'Zercher Hold'] },
  ];

  it('reads back what the export writes, lifts in order', () => {
    const { valid, errors } = validateSavedGroupImport(parseSavedGroups(table(serializeSavedGroups(groups))));

    expect(errors).toEqual([]);
    expect(groupSavedGroupImportRows(valid)).toEqual(groups);
  });

  it('writes one row per lift, its position, and escapes a formula character', () => {
    expect(table(serializeSavedGroups(groups))).toEqual([
      ['Saved Group', 'Position', 'Lift'],
      ['Push Pull', '1', 'Bench Press'],
      ['Push Pull', '2', 'Barbell Row'],
      ["'=Odd, name", '1', 'Dip'],
      ["'=Odd, name", '2', 'Face Pull'],
      ["'=Odd, name", '3', 'Zercher Hold'],
    ]);
  });

  it('reads the fixture as a superset and a circuit', () => {
    const rows = parseSavedGroups(loadCsvFixture('groups.csv'));

    expect(groupSavedGroupImportRows(validateSavedGroupImport(rows).valid)).toEqual([
      { name: 'Push Pull', lifts: ['Bench Press', 'Barbell Row'] },
      { name: 'Arm Circuit', lifts: ['Dip', 'Face Pull', 'Hammer Curl'] },
    ]);
  });

  it('classifies as groups, and a lift-record export with a Group column does not', () => {
    expect(classifyImport(table(serializeSavedGroups(groups)))).toMatchObject({ type: 'groups', confidence: 1, bucket: 'high' });
    const sets = serializeLiftRecords([
      {
        program: '5-3-1', macrocycleNum: 1, workoutNum: 1, date: new Date('2026-01-05T00:00:00Z'),
        lift: 'Squat', occurrence: 0, setNum: 1, weight: 100, reps: 5, notes: '', modifications: [],
        setGroup: 'A',
      },
    ]);
    expect(classifyImport(table(sets)).type).toBe('lift-records');
  });

  it('orders lifts by Position, whatever the row order', () => {
    const rows = parseSavedGroups(table('Saved Group,Position,Lift\nPair,2,Squat\nPair,1,Deadlift\n'));

    expect(groupSavedGroupImportRows(validateSavedGroupImport(rows).valid)).toEqual([
      { name: 'Pair', lifts: ['Deadlift', 'Squat'] },
    ]);
  });

  it('fails every row of a group with a bad row, too few or too many lifts, or a position twice', () => {
    const eleven = Array.from({ length: 11 }, (_, i) => `Long,${i + 1},Lift ${i + 1}`);
    const rows = parseSavedGroups(
      table(
        [
          'Saved Group,Position,Lift',
          'Bad position,0,Squat',
          'Bad position,2,Deadlift',
          'Solo,1,Squat',
          'Twice,1,Squat',
          'Twice,1,Deadlift',
          ',1,Squat',
          'No lift,1,',
          'No lift,2,Squat',
          'Fine,1,Squat',
          'Fine,2,Deadlift',
          ...eleven,
          '',
        ].join('\n'),
      ),
    );
    const { valid, errors } = validateSavedGroupImport(rows);

    expect(valid.map((r) => r.group)).toEqual(['Fine', 'Fine']);
    expect(errors.map((e) => [e.row, e.code])).toEqual([
      [1, 'saved-group-lifts-invalid'],
      [3, 'saved-group-lifts-invalid'],
      [5, 'saved-group-lifts-invalid'],
      [6, 'saved-group-name-invalid'],
      [7, 'lift-empty'],
      [11, 'saved-group-lifts-invalid'],
    ]);
    expect(errors.find((e) => e.row === 3)?.message).toBe(
      'Saved group "Solo": A group has 2 to 10 lifts: two make a superset, three or more a circuit.',
    );
  });

  // A repeat is only known once lifts resolve on the account (an alias, or a lift Review maps onto
  // one already in the group), so the API's plan skips that group and the rest of the file imports.
  it('leaves a lift named twice to the API, which knows the account’s lifts', () => {
    const rows = parseSavedGroups(table('Saved Group,Position,Lift\nSame lift,1,Squat\nSame lift,2,Back Squat\n'));
    const { valid, errors } = validateSavedGroupImport(rows);

    expect(errors).toEqual([]);
    expect(groupSavedGroupImportRows(valid)).toEqual([{ name: 'Same lift', lifts: ['Squat', 'Back Squat'] }]);
  });

  it('trims a name again once the formula apostrophe is off', () => {
    const rows = parseSavedGroups(table(`Saved Group,Position,Lift\n"'\tPair",1,"'\tSquat"\n`));

    expect(rows.map((r) => [r.group, r.lift])).toEqual([['Pair', 'Squat']]);
  });
});
