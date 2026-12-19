import {
  COMPLEX_HEADER_MAP,
  CUSTOM_LIFT_HEADER_MAP,
  DAY_GROUP_HEADER_MAP,
  EQUIPMENT_HEADER_MAP,
  LIFT_RECORD_HEADER_MAP,
  LIFT_RECORD_OPTIONAL_HEADER_MAP,
  LIFTING_PROGRAM_SPEC_HEADER_MAP,
  SAVED_GROUP_HEADER_MAP,
  TRAINING_MAX_HEADER_MAP,
} from '@lifting-logbook/core';
import type { ColumnMapping, ImportKind } from '@lifting-logbook/types';
import { columnRenames, effectiveColumnMappings, fieldsForKind, withChoice } from './columnMapping';

const mapping = (sourceHeader: string, destinationField: string, confidence = 1): ColumnMapping => ({
  sourceHeader,
  destinationField,
  confidence,
  required: false,
});

// Map columns used to list each kind's fields by hand, and the lift-record list offered `amrap`,
// which no lift-record header map has, so picking it renamed nothing (#1603).
describe('fieldsForKind', () => {
  it.each<[ImportKind, Record<string, { key: string }>]>([
    ['lift-records', { ...LIFT_RECORD_HEADER_MAP, ...LIFT_RECORD_OPTIONAL_HEADER_MAP }],
    ['training-maxes', TRAINING_MAX_HEADER_MAP],
    ['program-spec', LIFTING_PROGRAM_SPEC_HEADER_MAP],
    ['complexes', COMPLEX_HEADER_MAP],
    ['groups', SAVED_GROUP_HEADER_MAP],
    ['day-groups', DAY_GROUP_HEADER_MAP],
    ['equipment', EQUIPMENT_HEADER_MAP],
    ['custom-lifts', CUSTOM_LIFT_HEADER_MAP],
  ])('offers exactly the %s fields its header map can rename a column to', (kind, headerMap) => {
    expect(fieldsForKind(kind)).toEqual(Object.entries(headerMap).map(([label, { key }]) => ({ key, label })));
  });
});

describe('withChoice', () => {
  // `effectiveColumnMappings` gives a field to the column chosen for it last, which is the entry
  // inserted last, so a choice changed in place would lose to an older one.
  it('moves a changed choice last, so it is the latest claim on its field', () => {
    const chosen = withChoice(new Map([['RPE', 'weight'], ['Wt', 'notes']]), 'RPE', 'weight');

    expect([...chosen]).toEqual([['Wt', 'notes'], ['RPE', 'weight']]);
    const server = [mapping('Wt', 'weight', 0.43), mapping('RPE', '', 0)];
    const before = new Map([['RPE', 'weight'], ['Wt', 'weight']]);
    expect(effectiveColumnMappings('lift-records', server, before).map((m) => m.destinationField)).toEqual(['weight', '']);
    expect(
      effectiveColumnMappings('lift-records', server, withChoice(before, 'RPE', 'weight')).map((m) => m.destinationField),
    ).toEqual(['', 'weight']);
  });
});

describe('effectiveColumnMappings and columnRenames', () => {
  const kind = 'lift-records';
  const server = [mapping('Lift', 'lift'), mapping('Wt', 'weight', 0.43), mapping('Notes', 'notes'), mapping('RPE', '', 0)];

  function renames(overrides: [string, string][], rows: ColumnMapping[] = server) {
    const effective = effectiveColumnMappings(kind, rows, new Map(overrides));
    return { effective, sent: columnRenames(kind, effective) };
  }

  it('sends a suggestion the parser would not read under its own header, and nothing for one it would', () => {
    expect(renames([]).sent).toEqual({ Wt: 'weight' });
  });

  // A column the parser doesn't read under its header needs nothing to stay unread.
  it("sends '' for an unmapped column the parser would read anyway, and nothing for one it wouldn't", () => {
    expect(renames([['Notes', '']]).sent).toEqual({ Wt: 'weight', Notes: '' });
    expect(renames([['Wt', '']]).sent).toEqual({});
    expect(renames([['RPE', '']]).sent).toEqual({ Wt: 'weight' });
  });

  it('gives a field to the column the lifter picked it for, and unmaps the column suggested for it', () => {
    const { effective, sent } = renames([['RPE', 'weight']]);

    expect(effective.find((m) => m.sourceHeader === 'Wt')).toEqual(
      expect.objectContaining({ destinationField: '', confidence: 0, transformationNote: 'Weight is read from RPE' }),
    );
    expect(sent).toEqual({ RPE: 'weight' });
  });

  it('gives a field the lifter picked twice to the later pick', () => {
    const { effective, sent } = renames([['RPE', 'notes'], ['Wt', 'notes']]);

    expect(effective.map((m) => m.destinationField)).toEqual(['lift', 'notes', '', '']);
    expect(sent).toEqual({ Wt: 'notes', Notes: '' });
  });

  it('reads a legacy header, or an optional one in another case, as its field without a rename', () => {
    expect(renames([], [mapping('Cycle #', 'macrocycleNum'), mapping('complex', 'complex')]).sent).toEqual({});
  });

  // The parser reads `Macrocycle #` before `Cycle #`, and an optional header in any case.
  it("sends '' for a column the mapper left unmapped whose header the parser would read", () => {
    const rows = [
      mapping('Cycle #', '', 0),
      mapping('Macrocycle #', 'macrocycleNum'),
      mapping('complex', '', 0),
      mapping('Complex', 'complex'),
    ];
    expect(renames([], rows).sent).toEqual({ 'Cycle #': '', complex: '' });
  });

  // Overrides are keyed by header, so a '' for one of two `Weight` columns would blank both.
  it('leaves an unmapped column alone when another column of its name is mapped', () => {
    expect(renames([], [mapping('Weight', '', 0), mapping('Weight', 'weight')]).sent).toEqual({});
  });

  it('leaves a required row with no column of its own alone', () => {
    const missing: ColumnMapping[] = [{ ...mapping('', 'weight', 0), required: true }, mapping('RPE', '', 0)];
    const { effective, sent } = renames([['RPE', 'weight']], missing);

    expect(effective[0]).toBe(missing[0]);
    expect(sent).toEqual({ RPE: 'weight' });
  });
});
