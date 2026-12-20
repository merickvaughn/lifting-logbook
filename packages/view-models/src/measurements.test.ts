import { getMeasurementKind } from '@lifting-logbook/core';
import type { BodyMeasurementResponse } from '@lifting-logbook/types';
import {
  aroundToFlat,
  convertMeasurement,
  displayUnitFor,
  flatToAround,
  MEASUREMENT_GROUP_LABELS,
  measurementHint,
  latestMeasurements,
  measurementSeries,
  RECORDABLE_MEASUREMENT_KINDS,
  recordedBodyFatMethods,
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
