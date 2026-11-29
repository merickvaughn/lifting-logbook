import { serializeCustomLifts } from '../export/serializeExportCsv';
import { parseCsvText } from '../parser/parseCsvText';
import { parseCustomLifts } from '../parser/parseCustomLifts';
import { classifyImport } from './classifyImport';
import {
  JOINT_ACTIONS,
  LIFT_CLASSIFICATIONS,
  MOVEMENT_COMPLEXITIES,
  MOVEMENT_TAGS,
  customLiftInputOf,
  validateCustomLiftImport,
} from './validateCustomLiftImport';

const table = (csv: string) => parseCsvText(csv);

describe('custom-lifts.csv (#1531)', () => {
  const lifts = [
    {
      name: '=Odd, name',
      classification: 'compound',
      patterns: ['push', 'vertical'],
      jointActions: ['extension', 'flexion'],
      complexity: 'compound',
      isBodyweightComponent: true,
    },
    { name: 'Zercher Hold', classification: 'accessory', patterns: [], jointActions: [], complexity: 'simple', isBodyweightComponent: false },
  ];

  it('reads back what the export writes', () => {
    const { valid, errors } = validateCustomLiftImport(parseCustomLifts(table(serializeCustomLifts(lifts))));

    expect(errors).toEqual([]);
    expect(valid.map(customLiftInputOf)).toEqual(
      lifts.map(({ name, classification, patterns, jointActions, complexity, isBodyweightComponent }) => ({
        name,
        classification,
        movementProfile: { patterns, jointActions, complexity },
        isBodyweightComponent,
      })),
    );
  });

  it('classifies as custom-lifts', () => {
    expect(classifyImport(table(serializeCustomLifts(lifts))).type).toBe('custom-lifts');
  });

  it('reads a hand-typed file: any case, spaces around values, and empty optional columns', () => {
    const rows = parseCustomLifts(
      table('Custom Lift,Classification,Patterns,Joint Actions,Complexity,Bodyweight\n Sled Push ,Accessory, Push ;CARRY,,,\n'),
    );

    expect(validateCustomLiftImport(rows).errors).toEqual([]);
    expect(customLiftInputOf(rows[0]!)).toEqual({
      name: 'Sled Push',
      classification: 'accessory',
      movementProfile: { patterns: ['push', 'carry'], jointActions: [], complexity: 'simple' },
      isBodyweightComponent: false,
    });
  });

  it('fails a row with any value the lift editor does not offer, saying which', () => {
    const rows = parseCustomLifts(
      table(
        [
          'Custom Lift,Classification,Patterns,Joint Actions,Complexity,Bodyweight',
          ',accessory,,,,',
          `${'x'.repeat(101)},accessory,,,,`,
          'A,isolation,,,,',
          'B,accessory,push; twist,,,',
          'C,accessory,,constructor,,',
          'D,accessory,,,complicated,',
          'E,accessory,,,,maybe',
          'Fine,compound,hinge,extension,compound,TRUE',
          '',
        ].join('\n'),
      ),
    );
    const { valid, errors } = validateCustomLiftImport(rows);

    expect(valid.map((r) => r.name)).toEqual(['Fine']);
    expect(errors.map((e) => [e.row, e.code])).toEqual([
      [1, 'LIFT_EMPTY'],
      [2, 'LIFT_NAME_INVALID'],
      [3, 'CLASSIFICATION_INVALID'],
      [4, 'MOVEMENT_PROFILE_INVALID'],
      [5, 'MOVEMENT_PROFILE_INVALID'],
      [6, 'MOVEMENT_PROFILE_INVALID'],
      [7, 'BODYWEIGHT_INVALID'],
    ]);
    expect(errors[3]?.message).toContain('"twist" is not a pattern');
    // Only rows validation passes reach the importer, so a row it fails is an error there too.
    for (const row of rows.slice(0, 7)) expect(() => customLiftInputOf(row)).toThrow('Not a valid custom lift row');
  });

  it('trims a name again once the formula apostrophe is off', () => {
    const rows = parseCustomLifts(
      table(['Custom Lift,Classification,Patterns,Joint Actions,Complexity,Bodyweight', `"'\tSquat",compound,,,,`, ''].join('\n')),
    );

    expect(rows.map((r) => r.name)).toEqual(['Squat']);
  });

  it('lists the values the custom-lift API checks against, the same ones the import takes', () => {
    expect(LIFT_CLASSIFICATIONS).toEqual(['compound', 'accessory']);
    expect(MOVEMENT_TAGS).toEqual(['push', 'pull', 'vertical', 'horizontal', 'hinge', 'carry', 'squat']);
    expect(JOINT_ACTIONS).toEqual(['flexion', 'extension', 'internal-rotation', 'external-rotation', 'abduction', 'adduction']);
    expect(MOVEMENT_COMPLEXITIES).toEqual(['simple', 'compound']);
  });
});
