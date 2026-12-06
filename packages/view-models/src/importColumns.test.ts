import type { ColumnMapping } from '@lifting-logbook/types';
import { columnModel } from './importColumns';

const mapping = (sourceHeader: string, destinationField: string, extra: Partial<ColumnMapping> = {}): ColumnMapping => ({
  sourceHeader,
  destinationField,
  confidence: 1,
  required: false,
  ...extra,
});

describe('columnModel', () => {
  it('is met while a required column still feeds its field', () => {
    const server = [mapping('Lift', 'lift', { required: true }), mapping('Wt', 'weight', { required: true })];
    expect(columnModel('lift-records', server, new Map()).allRequiredMapped).toBe(true);
  });

  it('is unmet once the lifter points a required column elsewhere (#1449)', () => {
    const server = [mapping('Lift', 'lift', { required: true }), mapping('Wt', 'weight', { required: true })];
    const model = columnModel('lift-records', server, new Map([['Wt', '']]));
    expect(model.allRequiredMapped).toBe(false);
    const [, weightRow] = model.effectiveMappings;
    expect(weightRow && model.requirementMet(weightRow, 1)).toBe(false);
  });

  it('meets a required field the file has no column for only once a real column feeds it (#1442)', () => {
    const weightRow = mapping('', 'weight', { required: true });
    const server = [weightRow, mapping('Load', '', { confidence: 0 })];
    expect(columnModel('lift-records', server, new Map()).allRequiredMapped).toBe(false);

    const model = columnModel('lift-records', server, new Map([['Load', 'weight']]));
    expect(model.allRequiredMapped).toBe(true);
    expect(model.chosenSourceFor('weight')).toBe('Load');
    expect(model.supplierFor(weightRow)).toEqual({ header: 'Load', field: 'weight' });
  });

  it("doesn't offer a column the lifter already pointed at another field", () => {
    const server = [mapping('', 'weight', { required: true }), mapping('Load', ''), mapping('Notes', '')];
    const model = columnModel('lift-records', server, new Map([['Notes', 'notes']]));
    expect(model.availableSourceHeaders('weight')).toEqual(['Load']);
    expect(model.availableSourceHeaders('notes')).toEqual(['Load', 'Notes']);
  });

  it('has no rows and sends no overrides without a destination', () => {
    const model = columnModel(null, [mapping('Lift', 'lift')], new Map());
    expect(model.effectiveMappings).toEqual([]);
    expect(model.overridesRecord).toEqual({});
  });
});
