import * as fs from 'fs';
import * as path from 'path';
import {
  countDuplicateTrainingMaxes,
  formatCount,
  parseTrainingMaxLifts,
  TRAINING_MAX_LIFTS_QUERY,
  TrainingMaxLiftRow,
} from './count-duplicate-training-maxes';

const row = (account: string, program: string, lift: string): TrainingMaxLiftRow => ({ account, program, lift });

describe('countDuplicateTrainingMaxes', () => {
  it('counts one group for two spellings of a catalog lift in one program', () => {
    const count = countDuplicateTrainingMaxes([
      row('1', '1', 'Squat'),
      row('1', '1', 'Back Squat'),
      row('1', '1', 'Bench Press'),
      row('1', '1', 'bench-press'),
      row('1', '1', 'Deadlift'),
    ]);
    expect(count).toEqual({
      rows: 5,
      accounts: 1,
      programs: 1,
      groupsByLift: { 'back-squat': 1, 'bench-press': 1 },
    });
  });

  it("doesn't pair spellings that sit in different programs or accounts", () => {
    const count = countDuplicateTrainingMaxes([
      row('1', '1', 'Squat'),
      row('1', '2', 'Back Squat'),
      row('2', '3', 'Squat'),
    ]);
    expect(count).toMatchObject({ accounts: 0, programs: 0, groupsByLift: {} });
  });

  it('never pairs custom or unknown lifts', () => {
    const count = countDuplicateTrainingMaxes([
      row('1', '1', 'My Sled Drag'),
      row('1', '1', 'My sled drag'),
      row('1', '1', 'Zercher Walk'),
    ]);
    expect(count).toMatchObject({ accounts: 0, programs: 0, groupsByLift: {} });
  });

  it('counts each account and program once across several pairs', () => {
    const count = countDuplicateTrainingMaxes([
      row('1', '1', 'Squat'),
      row('1', '1', 'Back Squat'),
      row('1', '1', 'Bench Press'),
      row('1', '1', 'bench-press'),
      row('1', '2', 'Squat'),
      row('1', '2', 'back-squat'),
      row('2', '3', 'Deadlift'),
    ]);
    expect(count).toMatchObject({ accounts: 1, programs: 2, groupsByLift: { 'back-squat': 2, 'bench-press': 1 } });
  });
});

describe('parseTrainingMaxLifts and formatCount', () => {
  it('reads the psql CSV and prints counts without any account, program or custom lift', () => {
    const csv = 'account,program,lift\n7,19,Squat\n7,19,Back Squat\n7,19,My Sled Drag\n';
    const text = formatCount(countDuplicateTrainingMaxes(parseTrainingMaxLifts(csv)));
    expect(text).toBe(
      [
        'Training maxes read: 3',
        'Accounts with two maxes for one lift: 1',
        'Programs with two maxes for one lift: 1',
        '  back-squat: 1',
      ].join('\n'),
    );
    expect(text).not.toMatch(/\b(7|19)\b|Sled/);
  });

  it('refuses a file with no rows, which is what FORCE ROW LEVEL SECURITY left on gives', () => {
    expect(() => parseTrainingMaxLifts('account,program,lift\n')).toThrow(/no rows/);
  });

  it('gives in its header the same query the DB test runs', () => {
    const source = fs.readFileSync(path.join(__dirname, 'count-duplicate-training-maxes.ts'), 'utf8');
    expect(source).toContain(`COPY (${TRAINING_MAX_LIFTS_QUERY.replace(/"/g, '\\"')}) TO STDOUT`);
  });

  it('refuses a file without the lift column', () => {
    expect(() => parseTrainingMaxLifts('account,program\n1,1\n')).toThrow(/"lift"/);
  });
});
