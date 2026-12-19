import type { EquipmentItem } from '@lifting-logbook/types';
import { EQUIPMENT_ITEMS, readStoredEquipment } from '@lifting-logbook/types/values';
import { serializeEquipment } from '../export/serializeExportCsv';
import { parseCsvText } from '../parser/parseCsvText';
import { parseEquipment } from '../parser/parseEquipment';
import { classifyImport } from './classifyImport';
import { validateEquipmentImport } from './validateEquipmentImport';

const ALL = EQUIPMENT_ITEMS.map(({ id }) => id);
const read = (csv: string) => validateEquipmentImport(parseEquipment(parseCsvText(csv)));

describe('equipment.csv (#2287)', () => {
  it.each<[string, EquipmentItem[]]>([
    ['some items', ['barbell', 'rack', 'cable-single']],
    ['nothing', []],
    ['everything', ALL],
  ])('reads back a list of %s as it was written, one row per item', (_name, owned) => {
    const { valid, errors } = read(serializeEquipment(owned));
    expect(errors).toEqual([]);
    expect(valid.map((r) => r.item)).toEqual(ALL);
    expect(valid.filter((r) => r.have).map((r) => r.item)).toEqual(owned);
  });

  it('reads an item by its label or id and an answer as yes, y, true, no, n or false, ignoring case', () => {
    const { valid, errors } = read(
      'Equipment,Have\nPULL-UP BAR,y\ndip-bars,TRUE\nBarbell and plates,Yes\nKettlebells,N\nbands,false\nrack,no\n',
    );
    expect(errors).toEqual([]);
    expect(valid.map((r) => [r.item, r.have])).toEqual([
      ['pull-up-bar', true],
      ['dip-bars', true],
      ['barbell', true],
      ['kettlebells', false],
      ['bands', false],
      ['rack', false],
    ]);
  });

  it('reports every row it cannot read, by row number, and keeps the rest', () => {
    const { valid, errors } = read('Equipment,Have\nTreadmill,Yes\nDumbbells,maybe\nBarbell and plates,Yes\nbarbell,No\n,Yes\n');
    expect(errors.map((e) => [e.row, e.field, e.message])).toEqual([
      [1, 'equipment', '"Treadmill" isn\'t on the equipment checklist'],
      [2, 'have', 'Have must be Yes or No'],
      [4, 'equipment', 'The same equipment as row 3'],
      [5, 'equipment', 'Equipment is empty'],
    ]);
    expect(valid.map((r) => [r.item, r.have])).toEqual([['barbell', true]]);
  });

  it('classifies as equipment, and a workout log with an equipment column does not', () => {
    expect(classifyImport(parseCsvText(serializeEquipment([])))).toMatchObject({ type: 'equipment', bucket: 'high' });
    const log = 'Date,Exercise,Equipment,Weight,Reps\n2026-12-01,Bench Press,Barbell,185,5\n';
    expect(classifyImport(parseCsvText(log)).type).not.toBe('equipment');
  });
});

describe('readStoredEquipment (#2287)', () => {
  it('keeps no saved list apart from an empty one', () => {
    expect(readStoredEquipment(null)).toBeNull();
    expect(readStoredEquipment(undefined)).toBeNull();
    expect(readStoredEquipment([])).toEqual([]);
  });

  it('reads a list in checklist order, without an id that has left the checklist', () => {
    expect(readStoredEquipment(['bands', 'treadmill', 'barbell'])).toEqual(['barbell', 'bands']);
  });
});
