import { LABEL_GAP, nearestIndex, pickedIndex, timeChart } from './measurements';

const box = { width: 600, height: 200, padLeft: 72, padX: 48, padY: 20 };

describe('timeChart (#3284)', () => {
  it('spans at least the minimum, centred on the readings, so a small change looks small (#2864)', () => {
    const chart = timeChart(
      [
        { date: '2026-12-01', value: 180 },
        { date: '2026-12-11', value: 181 },
      ],
      box,
      10,
    );
    // 180..181 centred in a 10 lb span: 175.5 to 185.5 over the 160 px between the paddings.
    expect(chart.y(185.5)).toBeCloseTo(20);
    expect(chart.y(175.5)).toBeCloseTo(180);
    expect(chart.ys[1]! - chart.ys[0]!).toBeCloseTo(-16);
    expect(chart.xs).toEqual([72, 552]);
    expect([chart.first, chart.last]).toEqual(['2026-12-01', '2026-12-11']);
  });

  it('uses the readings own range when it is wider than the minimum', () => {
    const chart = timeChart(
      [
        { date: '2026-12-01', value: 170 },
        { date: '2026-12-02', value: 190 },
      ],
      box,
      10,
    );
    expect(chart.ys).toEqual([180, 20]);
  });

  it('holds the highest and lowest labels at least the gap apart', () => {
    const chart = timeChart(
      [
        { date: '2026-12-01', value: 180 },
        { date: '2026-12-02', value: 180.2 },
      ],
      box,
      10,
    );
    expect(chart.lowY - chart.highY).toBeCloseTo(LABEL_GAP);
  });

  it('marks a flat line, and puts one date in the middle', () => {
    const chart = timeChart([{ date: '2026-12-01', value: 180 }], box, 10);
    expect(chart.flat).toBe(true);
    expect(chart.xs).toEqual([300]);
    expect(chart.ys).toEqual([100]);
  });
});

describe('picking a date (#2991)', () => {
  it('finds the nearest x, the first of a tie', () => {
    expect(nearestIndex([10, 50, 90], 60)).toBe(1);
    expect(nearestIndex([10, 50, 90], 30)).toBe(0);
  });

  it('keeps a picked date, else the newest', () => {
    expect(pickedIndex(['a', 'b', 'c'], 'b')).toBe(1);
    expect(pickedIndex(['a', 'b', 'c'], undefined)).toBe(2);
    expect(pickedIndex(['a', 'b', 'c'], 'gone')).toBe(2);
  });
});
