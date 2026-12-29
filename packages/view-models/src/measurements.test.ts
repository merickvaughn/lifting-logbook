import { getMeasurementKind } from '@lifting-logbook/core';
import type { BodyMeasurementResponse } from '@lifting-logbook/types';
import {
  aroundToFlat,
  bodyFatCalculatedFrom,
  bodyFatMethodChoiceLabel,
  collectMeasurements,
  convertMeasurement,
  displayUnitFor,
  flatToAround,
  MEASUREMENT_GROUP_LABELS,
  measurementFieldKey,
  measurementFormSections,
  measurementHint,
  measurementsSavedText,
  latestMeasurements,
  measurementSeries,
  RECORDABLE_MEASUREMENT_KINDS,
  recordedBodyFatMethods,
  withoutValueIndex,
  type MeasurementFormInput,
} from './measurements';

const m = (date: string, kind: string, value: number, side: BodyMeasurementResponse['side'] = 'none', unit: BodyMeasurementResponse['unit'] = 'in'): BodyMeasurementResponse => ({
  date,
  kind,
  side,
  value,
  unit,
});

describe('flat span helpers', () => {
  it('saves a flat entry of 52 as 104 around', () => {
    expect(flatToAround('chest', 52)).toBe(104);
  });

  it('shows a stored 104 as 52 flat', () => {
    expect(aroundToFlat('chest', 104)).toBe(52);
  });

  it('rejects a kind without a flat span in both directions', () => {
    expect(() => flatToAround('upper_arm', 7)).toThrow('upper_arm has no flat span');
    expect(() => aroundToFlat('upper_arm', 14)).toThrow('upper_arm has no flat span');
    expect(() => flatToAround('not_a_kind', 7)).toThrow();
  });
});

describe('convertMeasurement', () => {
  it('converts inches and centimetres to one decimal, and passes the same unit through', () => {
    expect(convertMeasurement(15, 'in', 'cm')).toBe(38.1);
    expect(convertMeasurement(38.1, 'cm', 'in')).toBe(15);
    expect(convertMeasurement(18.5, '%', '%')).toBe(18.5);
  });

  it('refuses to convert between value types', () => {
    expect(() => convertMeasurement(18, '%', 'cm')).toThrow();
    expect(() => convertMeasurement(12, 'mm', 'in')).toThrow();
  });
});

describe('skinfolds (#2272)', () => {
  const kind = (id: string) => {
    const def = getMeasurementKind(id);
    if (!def) throw new Error(id);
    return def;
  };

  it('shows a skinfold in mm whatever the length unit, and a length in the length unit', () => {
    expect(displayUnitFor(kind('skinfold_triceps'), 'in')).toBe('mm');
    expect(displayUnitFor(kind('skinfold_triceps'), 'cm')).toBe('mm');
    expect(displayUnitFor(kind('mid_thigh'), 'in')).toBe('in');
  });

  it('gives the skinfold group a legend that names the unit', () => {
    expect(MEASUREMENT_GROUP_LABELS.skinfold).toMatch(/mm/);
  });

  it('names the lifter\'s mid-thigh distance in the length unit, and leaves other hints as they are', () => {
    expect(measurementHint(kind('mid_thigh'), 'in', 15.24)).toMatch(/Your mid-thigh distance is 6 in\.$/);
    expect(measurementHint(kind('mid_thigh'), 'cm', 18)).toMatch(/Your mid-thigh distance is 18 cm\.$/);
    expect(measurementHint(kind('thigh'), 'cm', 18)).toBe(kind('thigh').hint);
  });

  it('charts a skinfold in mm, unconverted', () => {
    const series = measurementSeries([m('2026-01-01', 'skinfold_abdomen', 18.5, 'none', 'mm')], 'skinfold_abdomen', 'mm');
    expect(series).toEqual([{ side: 'none', points: [{ date: '2026-01-01', value: 18.5 }] }]);
  });
});

describe('latestMeasurements', () => {
  it('leaves weight out of the recordable kinds', () => {
    expect(RECORDABLE_MEASUREMENT_KINDS.map((k) => k.id)).not.toContain('weight');
  });

  it('gives each kind its newest value and date, in catalog order', () => {
    const rows = latestMeasurements([
      m('2026-01-01', 'chest', 40),
      m('2026-02-01', 'chest', 41),
      m('2026-01-15', 'neck', 15),
      m('2026-02-01', 'weight', 180, 'none', 'lbs'),
    ]);
    expect(rows.map((r) => [r.kind.id, r.date, r.value])).toEqual([
      ['neck', '2026-01-15', 15],
      ['chest', '2026-02-01', 41],
    ]);
  });

  it('shows the form a limb was recorded in last', () => {
    const sidesLast = latestMeasurements([
      m('2026-01-01', 'upper_arm', 14),
      m('2026-02-01', 'upper_arm', 14.5, 'left'),
      m('2026-02-01', 'upper_arm', 14.2, 'right'),
    ]);
    expect(sidesLast.map((r) => [r.side, r.value])).toEqual([
      ['left', 14.5],
      ['right', 14.2],
    ]);
    const singleLast = latestMeasurements([
      m('2026-01-01', 'upper_arm', 14.5, 'left'),
      m('2026-02-01', 'upper_arm', 15),
    ]);
    expect(singleLast.map((r) => [r.side, r.value])).toEqual([['none', 15]]);
  });
});

describe('measurementSeries', () => {
  it('draws one series per side, oldest first, in the unit shown', () => {
    const series = measurementSeries(
      [
        m('2026-02-01', 'upper_arm', 15, 'left'),
        m('2026-01-01', 'upper_arm', 14, 'left'),
        m('2026-01-01', 'upper_arm', 35, 'right', 'cm'),
        m('2026-01-01', 'chest', 40),
      ],
      'upper_arm',
      'in',
    );
    expect(series).toEqual([
      { side: 'left', points: [{ date: '2026-01-01', value: 14 }, { date: '2026-02-01', value: 15 }] },
      { side: 'right', points: [{ date: '2026-01-01', value: 13.8 }] },
    ]);
  });
});

describe('body fat by method (#2072)', () => {
  const fat = (date: string, value: number, method?: BodyMeasurementResponse['method']): BodyMeasurementResponse => ({
    ...m(date, 'body_fat', value, 'none', '%'),
    ...(method && { method }),
  });
  const entries = [
    fat('2026-01-01', 20, 'dexa'),
    fat('2026-02-01', 18, 'dexa'),
    fat('2026-02-01', 22, 'calipers'),
    fat('2025-12-01', 25),
  ];

  it('keeps a latest row per method, in method-list order, a value without a method as not recorded', () => {
    expect(latestMeasurements(entries).map((r) => [r.method, r.date, r.value])).toEqual([
      ['calipers', '2026-02-01', 22],
      ['dexa', '2026-02-01', 18],
      ['not_recorded', '2025-12-01', 25],
    ]);
  });

  it('charts only the chosen method, and every method without one', () => {
    expect(measurementSeries(entries, 'body_fat', '%', 'dexa')).toEqual([
      { side: 'none', points: [{ date: '2026-01-01', value: 20 }, { date: '2026-02-01', value: 18 }] },
    ]);
    expect(measurementSeries(entries, 'body_fat', '%')[0]?.points).toHaveLength(4);
  });

  it('lists the methods recorded', () => {
    expect(recordedBodyFatMethods(entries)).toEqual(['calipers', 'dexa', 'not_recorded']);
    expect(recordedBodyFatMethods([m('2026-01-01', 'neck', 15)])).toEqual([]);
  });
});

// The Record measurements form's rules, shared by the web and the app (#3210).
describe('measurementFormSections', () => {
  it('puts the kinds already recorded first, then every other kind in its catalog group', () => {
    const sections = measurementFormSections(new Set(['neck', 'body_fat']));
    expect(sections[0]).toMatchObject({ key: 'yours', legend: 'Measurements you record' });
    expect(sections[0]?.kinds.map((k) => k.id)).toEqual(['neck', 'body_fat']);
    expect(sections.map((s) => s.key)).toEqual(['yours', 'static', 'circumference', 'skinfold', 'clothing']);
    const rest = sections.slice(1).flatMap((s) => s.kinds.map((k) => k.id));
    expect(rest).not.toContain('neck');
    // Composition held only body fat, which is now the lifter's own, so its group is gone.
    expect(rest).not.toContain('body_fat');
    expect(rest).toHaveLength(RECORDABLE_MEASUREMENT_KINDS.length - 2);
  });

  it('has no group of the lifter’s own before anything is recorded', () => {
    const sections = measurementFormSections(new Set());
    expect(sections.map((s) => s.legend)).toEqual(Object.values(MEASUREMENT_GROUP_LABELS));
  });
});

describe('collectMeasurements', () => {
  const input = (over: Partial<MeasurementFormInput>): MeasurementFormInput => ({
    fields: {},
    split: new Set(),
    flat: new Set(),
    fatMethod: '',
    lengthUnit: 'in',
    ...over,
  });

  it('sends a value per field typed, limbs by side, flat spans as around, body fat with its method', () => {
    const values = collectMeasurements(
      input({
        fields: {
          [measurementFieldKey('neck', 'none')]: '15.5',
          [measurementFieldKey('upper_arm', 'left')]: '14',
          [measurementFieldKey('upper_arm', 'right')]: '14,2',
          [measurementFieldKey('chest', 'none')]: '20',
          [measurementFieldKey('skinfold_chest', 'none')]: '9',
          [measurementFieldKey('body_fat', 'none')]: '18',
        },
        split: new Set(['upper_arm']),
        flat: new Set(['chest']),
        fatMethod: 'dexa',
        lengthUnit: 'cm',
      }),
    );
    expect(values).toEqual([
      { kind: 'neck', side: 'none', value: 15.5, unit: 'cm' },
      { kind: 'chest', side: 'none', value: 40, unit: 'cm' },
      { kind: 'upper_arm', side: 'left', value: 14, unit: 'cm' },
      { kind: 'upper_arm', side: 'right', value: 14.2, unit: 'cm' },
      { kind: 'skinfold_chest', side: 'none', value: 9, unit: 'mm' },
      { kind: 'body_fat', side: 'none', value: 18, unit: '%', method: 'dexa' },
    ]);
  });

  it('names the first field that isn’t a number above 0', () => {
    expect(collectMeasurements(input({ fields: { [measurementFieldKey('neck', 'none')]: '0' } }))).toBe('Neck (collar) needs a number above 0.');
    expect(collectMeasurements(input({ fields: { [measurementFieldKey('calf', 'left')]: 'x' }, split: new Set(['calf']) }))).toBe(
      'Calf, left needs a number above 0.',
    );
  });

  it('asks how body fat was measured, and saves no value for a calculated method', () => {
    const fat = { [measurementFieldKey('body_fat', 'none')]: '18' };
    expect(collectMeasurements(input({ fields: fat }))).toBe('Choose how body fat was measured.');
    expect(collectMeasurements(input({ fields: fat, fatMethod: 'us_navy' }))).toBe('Enter at least one measurement.');
  });

  it('refuses an empty form', () => {
    expect(collectMeasurements(input({ fields: { [measurementFieldKey('neck', 'none')]: '  ' } }))).toBe('Enter at least one measurement.');
  });
});

describe('the form’s words', () => {
  it('names each value saved as the Latest table does', () => {
    expect(
      measurementsSavedText('2026-12-28', [
        { kind: 'upper_arm', side: 'left', value: 14, unit: 'in' },
        { kind: 'body_fat', side: 'none', value: 18, unit: '%', method: 'dexa' },
      ]),
    ).toBe('2 measurements for 2026-12-28: Upper arm (left) 14 in; Body fat: DEXA (dual-energy X-ray absorptiometry) 18 %.');
  });

  it('says a value entered flat was saved as around, and the flat value typed', () => {
    const values = [{ kind: 'chest', side: 'none' as const, value: 40, unit: 'in' as const }];
    expect(measurementsSavedText('2026-12-28', values, new Set(['chest']))).toBe(
      '1 measurement for 2026-12-28: Chest 40 in around (from 20 in flat).',
    );
    expect(measurementsSavedText('2026-12-28', values)).toBe('1 measurement for 2026-12-28: Chest 40 in.');
  });

  it('says which methods the app calculates, and from what', () => {
    expect(bodyFatMethodChoiceLabel('dexa')).toBe('DEXA (dual-energy X-ray absorptiometry)');
    expect(bodyFatMethodChoiceLabel('us_navy')).toBe('US Navy tape method (calculated from tape)');
    expect(bodyFatMethodChoiceLabel('jackson_pollock_7')).toBe('Jackson-Pollock seven-site (skinfolds) (calculated)');
    expect(bodyFatCalculatedFrom('us_navy', 'female')).toBe('your height, neck, natural waist and hips');
    expect(bodyFatCalculatedFrom('us_navy', null)).toMatch(/hips too with the female formula$/);
  });

  it('drops the API’s index into the values from a refusal', () => {
    expect(withoutValueIndex('values[2]: Neck must be at most 40 in.')).toBe('Neck must be at most 40 in.');
    expect(withoutValueIndex('values[0].kind must be a catalog kind')).toBe('kind must be a catalog kind');
    expect(withoutValueIndex('Something else')).toBe('Something else');
  });
});
