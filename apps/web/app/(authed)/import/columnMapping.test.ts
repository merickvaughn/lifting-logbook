import {
  COMPLEX_HEADER_MAP,
  CUSTOM_LIFT_HEADER_MAP,
  LIFT_RECORD_HEADER_MAP,
  LIFT_RECORD_OPTIONAL_HEADER_MAP,
  LIFTING_PROGRAM_SPEC_HEADER_MAP,
  TRAINING_MAX_HEADER_MAP,
} from '@lifting-logbook/core';
import type { ColumnMapping, ImportKind } from '@lifting-logbook/types';
import { columnRenames, effectiveColumnMappings, fieldsForKind } from './columnMapping';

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
    ['custom-lifts', CUSTOM_LIFT_HEADER_MAP],
  ])('offers exactly the %s fields its header map can rename a column to', (kind, headerMap) => {
    expect(fieldsForKind(kind)).toEqual(Object.entries(headerMap).map(([label, { key }]) => ({ key, label })));
  });

  it('offers no AMRAP field for lift records', () => {
    expect(fieldsForKind('lift-records').map((f) => f.key)).not.toContain('amrap');
  });
});

describe('effectiveColumnMappings and columnRenames', () => {
  const kind = 'lift-records';
  const server = [mapping('Lift', 'lift'), mapping('Wt', 'weight', 0.43), mapping('Notes', 'notes'), mapping('RPE', '', 0)];

  function renames(overrides: [string, string][]) {
    const effective = effectiveColumnMappings(kind, server, new Map(overrides));
    return { effective, sent: columnRenames(kind, server, effective) };
  }

  it('sends a suggestion the parser would not read under its own header, and nothing for one it would', () => {
    expect(renames([]).sent).toEqual({ Wt: 'weight' });
  });

  it("sends '' for a suggested column the lifter unmapped, and nothing for one that never had a field", () => {
    expect(renames([['Notes', '']]).sent).toEqual({ Wt: 'weight', Notes: '' });
    expect(renames([['RPE', '']]).sent).toEqual({ Wt: 'weight' });
  });

  it('gives a field to the column the lifter picked it for, and unmaps the column suggested for it', () => {
    const { effective, sent } = renames([['RPE', 'weight']]);

    expect(effective.find((m) => m.sourceHeader === 'Wt')).toEqual(
      expect.objectContaining({ destinationField: '', confidence: 0, transformationNote: 'Weight is read from RPE' }),
    );
    expect(sent).toEqual({ Wt: '', RPE: 'weight' });
  });

  it('gives a field the lifter picked twice to the later pick', () => {
    const { effective, sent } = renames([['RPE', 'notes'], ['Wt', 'notes']]);

    expect(effective.map((m) => m.destinationField)).toEqual(['lift', 'notes', '', '']);
    expect(sent).toEqual({ Wt: 'notes', Notes: '' });
  });

  it('sends nothing for strength goals, which have no columns to rename', () => {
    expect(columnRenames('strength-goals', server, effectiveColumnMappings('strength-goals', server, new Map()))).toEqual({});
  });

  it('reads a legacy header as its field without a rename', () => {
    const cycle = [mapping('Cycle #', 'macrocycleNum')];
    expect(columnRenames(kind, cycle, effectiveColumnMappings(kind, cycle, new Map()))).toEqual({});
  });

  it('leaves a required row with no column of its own alone', () => {
    const missing: ColumnMapping[] = [{ ...mapping('', 'weight', 0), required: true }, mapping('RPE', '', 0)];
    const effective = effectiveColumnMappings(kind, missing, new Map([['RPE', 'weight']]));

    expect(effective[0]).toBe(missing[0]);
    expect(columnRenames(kind, missing, effective)).toEqual({ RPE: 'weight' });
  });
});
