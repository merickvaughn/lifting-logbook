import { getMeasurementKind } from '@lifting-logbook/core';
import type { BodyMeasurementResponse } from '@lifting-logbook/types';
import {
  bodyFatSourcesKey,
  calculatedReadings,
  calculatedReadingsShown,
  chartBodyFatMethodLabel,
  chartBodyFatMethods,
  chartMeasurementKinds,
  measurementChartLabel,
  measurementChartName,
  measurementReadout,
  measurementSeries,
  MIN_MEASUREMENT_SPAN,
  seriesChart,
  shownBodyFatMethod,
} from './measurements';

// The measurement chart's shared logic (#3353), drawn by the web's and the app's History → Measurements.

const kind = (id: string) => {
  const def = getMeasurementKind(id);
  if (!def) throw new Error(`catalog has no ${id}`);
  return def;
};

const m = (
  date: string,
  kind: string,
  value: number,
  side: BodyMeasurementResponse['side'] = 'none',
  unit: BodyMeasurementResponse['unit'] = 'in',
): BodyMeasurementResponse => ({ date, kind, side, value, unit });
const fat = (date: string, value: number, method?: BodyMeasurementResponse['method']): BodyMeasurementResponse => ({
  ...m(date, 'body_fat', value, 'none', '%'),
  ...(method && { method }),
});
const box = { width: 600, height: 200, padLeft: 72, padX: 48, padY: 20 };

describe('chartMeasurementKinds', () => {
  it('offers the kinds with a value, in catalog order, once each', () => {
    const kinds = chartMeasurementKinds(
      [m('2026-01-01', 'chest', 40), m('2026-01-01', 'upper_arm', 14, 'left'), m('2026-01-01', 'upper_arm', 14, 'right'), m('2026-01-01', 'neck', 15)],
      [],
    );
    expect(kinds.map((k) => k.id)).toEqual(['neck', 'chest', 'upper_arm']);
  });

  it('offers body fat once the API calculates it, with no recorded reading (#2072)', () => {
    expect(chartMeasurementKinds([m('2026-01-01', 'neck', 15)], ['us_navy']).map((k) => k.id)).toEqual(['neck', 'body_fat']);
    expect(chartMeasurementKinds([m('2026-01-01', 'neck', 15)], []).map((k) => k.id)).toEqual(['neck']);
  });
});

describe('body-fat methods on the chart (#2072)', () => {
  const entries = [fat('2026-01-01', 20, 'dexa'), fat('2026-02-01', 22, 'calipers'), fat('2026-02-01', 21, 'dexa')];

  it('offers the recorded and the calculated methods, in method-list order', () => {
    expect(chartBodyFatMethods(entries, ['us_navy'])).toEqual(['us_navy', 'calipers', 'dexa']);
  });

  it('shows the picked method, else the API’s newest, else the newest recorded, else the first', () => {
    const methods = chartBodyFatMethods(entries, ['us_navy']);
    expect(shownBodyFatMethod(methods, 'dexa', 'us_navy', entries)).toBe('dexa');
    expect(shownBodyFatMethod(methods, null, 'us_navy', entries)).toBe('us_navy');
    // A tie on date goes by method-list order: calipers before dexa.
    expect(shownBodyFatMethod(methods, null, undefined, entries)).toBe('calipers');
    expect(shownBodyFatMethod(['us_navy'], null, undefined, [])).toBe('us_navy');
  });

  it('passes over a method that isn’t offered', () => {
    expect(shownBodyFatMethod(['dexa'], 'calipers', 'us_navy', [])).toBe('dexa');
    expect(shownBodyFatMethod([], null, undefined, [])).toBeUndefined();
  });

  it('says which methods are calculated, and names the chart by its method', () => {
    expect(chartBodyFatMethodLabel('us_navy')).toBe('US Navy tape method (calculated)');
    expect(chartBodyFatMethodLabel('dexa')).toBe('DEXA (dual-energy X-ray absorptiometry)');
    const bodyFat = getMeasurementKind('body_fat');
    const chest = getMeasurementKind('chest');
    if (!bodyFat || !chest) throw new Error('catalog');
    expect(measurementChartName(bodyFat, 'calipers')).toBe('Body fat, Calipers (skinfold)');
    expect(measurementChartName(chest, undefined)).toBe('Chest');
  });
});

describe('seriesChart', () => {
  const arms = measurementSeries(
    [
      m('2026-01-01', 'upper_arm', 14, 'left'),
      m('2026-01-11', 'upper_arm', 15, 'left'),
      m('2026-01-11', 'upper_arm', 14.5, 'right'),
    ],
    'upper_arm',
    'in',
  );

  it('places every side on one pair of axes, the dates shared', () => {
    const chart = seriesChart(arms, box, MIN_MEASUREMENT_SPAN.in);
    expect(chart.dates).toEqual(['2026-01-01', '2026-01-11']);
    expect(chart.dateXs).toEqual([72, 552]);
    expect(chart.lines.map((l) => l.side)).toEqual(['left', 'right']);
    expect(chart.lines[1]?.points[0]?.x).toBe(552);
    expect([chart.min, chart.max, chart.flat]).toEqual([14, 15, false]);
    expect([chart.first, chart.last]).toEqual(['2026-01-01', '2026-01-11']);
  });

  it('spans at least the unit’s minimum, so a small change looks small (#2864)', () => {
    const chart = seriesChart(arms, box, MIN_MEASUREMENT_SPAN.in);
    // 14..15 centred in a 2 in span (13.5 to 15.5) over 160 px: 1 in is 80 px.
    expect(chart.lines[0]?.points.map((p) => p.y)).toEqual([140, 60]);
    expect(chart.lines[1]?.points[0]?.y).toBeCloseTo(100);
  });

  it('puts the first and last dates in date order whatever the series order', () => {
    const late = { side: 'left' as const, points: [{ date: '2026-03-01', value: 1 }] };
    const early = { side: 'right' as const, points: [{ date: '2026-01-01', value: 2 }] };
    const chart = seriesChart([late, early], box, 5);
    expect([chart.first, chart.last]).toEqual(['2026-01-01', '2026-03-01']);
    expect(chart.lines[0]?.points[0]?.x).toBe(552);
  });
});

describe('the chart’s words', () => {
  const arms = measurementSeries(
    [m('2026-01-01', 'upper_arm', 14, 'left'), m('2026-01-11', 'upper_arm', 15, 'left'), m('2026-01-11', 'upper_arm', 14.5, 'right')],
    'upper_arm',
    'in',
  );

  it('names the sides and the range with its unit', () => {
    expect(measurementChartLabel(kind('upper_arm'), undefined, arms, { min: 14, max: 15, flat: false }, 'in')).toBe(
      'Upper arm over time, left and right, between 14 and 15 in',
    );
  });

  it('doesn’t name a single line, and says a flat one is steady (#2862)', () => {
    const chest = measurementSeries([m('2026-01-01', 'chest', 40), m('2026-02-01', 'chest', 40)], 'chest', 'in');
    expect(measurementChartLabel(kind('chest'), undefined, chest, { min: 40, max: 40, flat: true }, 'in')).toBe(
      'Chest over time, steady at 40 in',
    );
    expect(measurementChartLabel(kind('body_fat'), 'calipers', chest, { min: 40, max: 41, flat: false }, '%')).toBe(
      'Body fat, Calipers (skinfold), over time, between 40 and 41 %',
    );
  });

  it('reads one date’s value on each side recorded that day (#2991)', () => {
    expect(measurementReadout(arms, '2026-01-11', 'in')).toBe('2026-01-11: Left 15 in, Right 14.5 in');
    expect(measurementReadout(arms, '2026-01-01', 'in')).toBe('2026-01-01: Left 14 in');
    const chest = measurementSeries([m('2026-01-01', 'chest', 40)], 'chest', 'in');
    expect(measurementReadout(chest, '2026-01-01', 'in')).toBe('2026-01-01: 40 in');
  });
});

describe('bodyFatSourcesKey', () => {
  it('changes when a reading a calculation uses changes, and only then', () => {
    const base = [m('2026-01-01', 'neck', 15), m('2026-01-01', 'chest', 40)];
    const key = bodyFatSourcesKey(base);
    expect(bodyFatSourcesKey([...base, m('2026-02-01', 'chest', 41)])).toBe(key);
    expect(bodyFatSourcesKey([...base, m('2026-02-01', 'neck', 15.5)])).not.toBe(key);
    expect(bodyFatSourcesKey([m('2026-01-01', 'neck', 15.5), m('2026-01-01', 'chest', 40)])).not.toBe(key);
  });
});

describe('a calculated body-fat method\'s readings (#3361)', () => {
  it('turns the API\'s readings into the chart\'s one series, oldest first as given', () => {
    expect(
      calculatedReadings('us_navy', [
        { date: '2026-01-01', percent: 18.2 },
        { date: '2026-02-01', percent: 17.6 },
      ]),
    ).toEqual({
      method: 'us_navy',
      series: [{ side: 'none', points: [{ date: '2026-01-01', value: 18.2 }, { date: '2026-02-01', value: 17.6 }] }],
    });
  });

  it('gives no series when the method has no readings', () => {
    expect(calculatedReadings('us_navy', [])).toEqual({ method: 'us_navy', series: [] });
  });

  it('shows the readings, or says why there are none to draw', () => {
    const some = calculatedReadings('us_navy', [{ date: '2026-01-01', percent: 18 }]);
    expect(calculatedReadingsShown('failed', 'us_navy')).toEqual({
      message: 'We couldn’t load this method’s readings just now. Try again in a moment.',
    });
    expect(calculatedReadingsShown(null, 'us_navy')).toEqual({ message: 'Loading…' });
    // An answer for the method shown before still reads as loading for the new one.
    expect(calculatedReadingsShown(some, 'relative_fat_mass')).toEqual({ message: 'Loading…' });
    expect(calculatedReadingsShown(calculatedReadings('us_navy', []), 'us_navy')).toEqual({ message: 'No readings for this method yet.' });
    expect(calculatedReadingsShown(some, 'us_navy')).toEqual({ series: [{ side: 'none', points: [{ date: '2026-01-01', value: 18 }] }] });
  });
});
