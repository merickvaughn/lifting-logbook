import { changeLine, changeText, periodText } from './chartChange';

const MINUS = '\u{2212}';

describe('changeText (#2996)', () => {
  it('states a fall with its unit and as a percentage of the first reading', () => {
    expect(changeText(41.5, 40.5, 'in')).toBe(`${MINUS}1 in (${MINUS}2.4%)`);
    expect(changeText(14, 12.5, 'mm')).toBe(`${MINUS}1.5 mm (${MINUS}10.7%)`);
  });

  it('states a rise with a plus sign, without float noise', () => {
    expect(changeText(181, 181.8, 'lbs')).toBe('+0.8 lbs (+0.4%)');
  });

  it('says no change for equal readings', () => {
    expect(changeText(40, 40, 'in')).toBe('no change');
  });

  it('gives a body-fat change in percentage points, then relative', () => {
    expect(changeText(20, 18.5, '%')).toBe(`${MINUS}1.5 percentage points (${MINUS}7.5%)`);
  });

  it('marks a relative change too small to show at one decimal', () => {
    expect(changeText(400, 400.1, 'lbs')).toBe('+0.1 lbs (<0.1%)');
  });

  it('leaves out the percentage when the first reading is zero', () => {
    expect(changeText(0, 2, 'mm')).toBe('+2 mm');
  });
});

describe('changeLine (#2996)', () => {
  const p = (date: string, value: number) => ({ date, value });

  it('says how long each chart took, in days, weeks or months', () => {
    expect(periodText('2026-11-01', '2026-11-02')).toBe('1 day');
    expect(periodText('2026-11-20', '2026-11-30')).toBe('10 days');
    expect(periodText('2026-11-01', '2026-12-13')).toBe('6 weeks');
    expect(periodText('2026-09-01', '2026-12-01')).toBe('3 months');
  });

  it('names the shared first date once', () => {
    expect(changeLine([{ points: [p('2026-11-01', 41.5), p('2026-11-15', 41), p('2026-12-01', 40.5)] }], 'in')).toBe(
      `Change over 4 weeks, since 2026-11-01: ${MINUS}1 in (${MINUS}2.4%)`,
    );
  });

  it('names each side, and each side its own first date when they differ', () => {
    expect(
      changeLine(
        [
          { name: 'Left', points: [p('2026-11-01', 14.5), p('2026-12-01', 15.1)] },
          { name: 'Right', points: [p('2026-11-01', 14.6), p('2026-12-01', 14.9)] },
        ],
        'in',
      ),
    ).toBe('Change over 4 weeks, since 2026-11-01: Left +0.6 in (+4.1%), Right +0.3 in (+2.1%)');
    expect(
      changeLine(
        [
          { name: 'Left', points: [p('2026-10-01', 14), p('2026-12-01', 15)] },
          { name: 'Right', points: [p('2026-12-01', 15)] },
        ],
        'in',
      ),
    ).toBe('Change: Left +1 in (+7.1%) since 2026-10-01, Right one reading');
  });

  it('is undefined with no line of two readings', () => {
    expect(changeLine([{ points: [p('2026-12-01', 15)] }], 'in')).toBeUndefined();
    expect(changeLine([], 'in')).toBeUndefined();
  });
});
