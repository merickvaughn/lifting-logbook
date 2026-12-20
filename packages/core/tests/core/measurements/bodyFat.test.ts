import type { BodyFatMethod } from '@lifting-logbook/types';
import { BODY_FAT_METHODS } from '@lifting-logbook/types/values';
import {
  BODY_FAT_READING_ERROR_PERCENT,
  CALCULATED_BODY_FAT_METHODS,
  UNCITED_BODY_FAT_METHODS,
  type BodyFatSourceValue,
  bodyFatHistory,
  bodyFatReadingErrorPercent,
  bodyFatReadings,
  isCalculatedBodyFatMethod,
  JACKSON_POLLOCK_7_SITES,
  jacksonPollock7BodyDensity,
  jacksonPollock7BodyFatPercent,
  relativeFatMassPercent,
  siriBodyFatPercent,
  usNavyBodyFatPercent,
} from '../../../src/measurements';

const cm = (inches: number) => inches * 2.54;

describe('usNavyBodyFatPercent (#2070)', () => {
  // Hodgdon and Beckett 1984 (men, NHRC 84-11), in the inch form of Hodgdon and Friedl 1999
  // (NHRC TD 99-2B): 86.010 × log10(abdomen − neck) − 70.041 × log10(height) + 36.76.
  // By hand: 70 in tall, neck 15 in, abdomen 34 in → 86.010 × log10(19) − 70.041 × log10(70) + 36.76
  // = 86.010 × 1.278754 − 70.041 × 1.845098 + 36.76 = 109.9856 − 129.2325 + 36.76 = 17.513.
  it('matches a worked example of the male equation', () => {
    const percent = usNavyBodyFatPercent('male', { heightCm: cm(70), neckCm: cm(15), waistCm: cm(34) });
    expect(percent).toBeCloseTo(17.513, 3);
  });

  // Hodgdon and Beckett 1984 (women, NHRC 84-29), in the inch form of Hodgdon and Friedl 1999:
  // 163.205 × log10(waist + hips − neck) − 97.684 × log10(height) − 78.387.
  // By hand: 65 in tall, neck 13 in, waist 28 in, hips 38 in → 163.205 × log10(53) − 97.684 × log10(65)
  // − 78.387 = 163.205 × 1.724276 − 97.684 × 1.812913 − 78.387 = 281.4103 − 177.0927 − 78.387 = 25.931.
  it('matches a worked example of the female equation, which uses hips', () => {
    const percent = usNavyBodyFatPercent('female', {
      heightCm: cm(65),
      neckCm: cm(13),
      waistCm: cm(28),
      hipsCm: cm(38),
    });
    expect(percent).toBeCloseTo(25.931, 3);
  });

  it('gives a different result for each formula from the same measurements', () => {
    const m = { heightCm: 175, neckCm: 38, waistCm: 85, hipsCm: 100 };
    const male = usNavyBodyFatPercent('male', m);
    const female = usNavyBodyFatPercent('female', m);
    expect(male).not.toBeNull();
    expect(female).not.toBeNull();
    expect(female).not.toBeCloseTo(male ?? 0, 1);
  });

  it('moves the female result with hips and leaves the male result alone', () => {
    const m = { heightCm: 175, neckCm: 38, waistCm: 85 };
    expect(usNavyBodyFatPercent('female', { ...m, hipsCm: 105 })).toBeGreaterThan(
      usNavyBodyFatPercent('female', { ...m, hipsCm: 100 }) ?? Infinity,
    );
    expect(usNavyBodyFatPercent('male', { ...m, hipsCm: 105 })).toBe(usNavyBodyFatPercent('male', { ...m, hipsCm: 100 }));
  });

  it('returns null for the female formula without hips, and for a neck as large as the waist', () => {
    expect(usNavyBodyFatPercent('female', { heightCm: 165, neckCm: 33, waistCm: 71 })).toBeNull();
    expect(usNavyBodyFatPercent('male', { heightCm: 180, neckCm: 40, waistCm: 40 })).toBeNull();
  });

  it('returns null for a measurement that is not a finite number', () => {
    expect(usNavyBodyFatPercent('male', { heightCm: 180, neckCm: Number.NaN, waistCm: 90 })).toBeNull();
    expect(usNavyBodyFatPercent('female', { heightCm: 165, neckCm: 33, waistCm: 71, hipsCm: Infinity })).toBeNull();
  });
});

describe('relativeFatMassPercent (#2070)', () => {
  // Woolcott and Bergman 2018, Sci Rep: 64 − 20 × height / waist + 12 × (1 for the female formula).
  // By hand: 180 cm tall, waist 90 cm → 64 − 20 × 2 = 24, and 24 + 12 = 36 for the female formula.
  it('matches the worked example for each formula', () => {
    expect(relativeFatMassPercent('male', { heightCm: 180, waistCm: 90 })).toBeCloseTo(24, 10);
    expect(relativeFatMassPercent('female', { heightCm: 180, waistCm: 90 })).toBeCloseTo(36, 10);
  });

  it('needs no unit, since it reads a ratio', () => {
    expect(relativeFatMassPercent('male', { heightCm: 70.866, waistCm: 35.433 })).toBeCloseTo(24, 3);
  });

  it('returns null for a waist or height that is not a positive, finite number', () => {
    expect(relativeFatMassPercent('male', { heightCm: 180, waistCm: 0 })).toBeNull();
    expect(relativeFatMassPercent('male', { heightCm: -1, waistCm: 90 })).toBeNull();
    expect(relativeFatMassPercent('male', { heightCm: Number.NaN, waistCm: 90 })).toBeNull();
    expect(relativeFatMassPercent('male', { heightCm: 180, waistCm: Infinity })).toBeNull();
  });
});

describe('body-fat methods (#2070)', () => {
  it('calculates only US Navy, Relative Fat Mass and Jackson-Pollock seven-site', () => {
    expect([...CALCULATED_BODY_FAT_METHODS].sort()).toEqual(['jackson_pollock_7', 'relative_fat_mass', 'us_navy']);
    expect(isCalculatedBodyFatMethod('dexa')).toBe(false);
    expect(isCalculatedBodyFatMethod('us_navy')).toBe(true);
  });

  it('gives every method a positive reading error', () => {
    for (const method of BODY_FAT_METHODS) expect(bodyFatReadingErrorPercent(method)).toBeGreaterThan(0);
  });

  it('either cites a figure for each method or lists it as uncited, never both or neither', () => {
    for (const method of BODY_FAT_METHODS) {
      const cited = BODY_FAT_READING_ERROR_PERCENT[method] !== undefined;
      expect([method, cited]).toEqual([method, !UNCITED_BODY_FAT_METHODS.includes(method)]);
    }
  });

  it('gives a method with no cited figure the largest cited figure', () => {
    const cited = BODY_FAT_METHODS.filter((m) => !UNCITED_BODY_FAT_METHODS.includes(m));
    const largest = Math.max(...cited.map((m) => BODY_FAT_READING_ERROR_PERCENT[m] ?? 0));
    expect(UNCITED_BODY_FAT_METHODS.length).toBeGreaterThan(0);
    for (const method of UNCITED_BODY_FAT_METHODS) {
      expect(BODY_FAT_READING_ERROR_PERCENT[method]).toBeUndefined();
      expect(bodyFatReadingErrorPercent(method)).toBe(largest);
    }
  });
});

describe('bodyFatReadings (#2071)', () => {
  const v = (date: string, kind: string, value: number, unit = 'in', extra: Partial<BodyFatSourceValue> = {}) => ({
    date,
    kind,
    side: 'none',
    value,
    unit,
    ...extra,
  });
  // The male worked example above: 70 in tall, neck 15 in, waist 34 in gives 17.513%.
  const height = v('2026-01-01', 'height', 70);
  const tape = [height, v('2026-01-05', 'neck', 15), v('2026-01-05', 'natural_waist', 34)];

  it('lists recorded readings with their method, and not_recorded when none was given', () => {
    const readings = bodyFatReadings(
      [v('2026-01-02', 'body_fat', 18, '%', { method: 'dexa' }), v('2026-01-01', 'body_fat', 20, '%')],
      null,
    );
    expect(readings).toEqual([
      { date: '2026-01-01', method: 'not_recorded', percent: 20, calculated: false },
      { date: '2026-01-02', method: 'dexa', percent: 18, calculated: false },
    ]);
  });

  it('calculates nothing while the formula is blank', () => {
    expect(bodyFatReadings(tape, null)).toEqual([]);
  });

  it("calculates US Navy and Relative Fat Mass from one date's tape measurements and the height", () => {
    const readings = bodyFatReadings(tape, 'male');
    expect(readings.map((r) => [r.date, r.method, r.calculated])).toEqual([
      ['2026-01-05', 'us_navy', true],
      ['2026-01-05', 'relative_fat_mass', true],
    ]);
    expect(readings[0]?.percent).toBeCloseTo(17.513, 3);
    expect(readings[1]?.percent).toBeCloseTo(64 - (20 * 70) / 34, 10);
  });

  it('converts centimetres, and gives a different value for each formula', () => {
    const inCm = [
      v('2026-01-01', 'height', cm(70), 'cm'),
      v('2026-01-05', 'neck', cm(15), 'cm'),
      v('2026-01-05', 'natural_waist', cm(34), 'cm'),
    ];
    expect(bodyFatReadings(inCm, 'male')[0]?.percent).toBeCloseTo(17.513, 3);
    expect(bodyFatReadings(tape, 'female')[0]?.percent).toBeCloseTo(64 - (20 * 70) / 34 + 12, 10);
  });

  it('needs hips for the female US Navy formula, and the neck for either, but not for Relative Fat Mass', () => {
    expect(bodyFatReadings(tape, 'female').map((r) => r.method)).toEqual(['relative_fat_mass']);
    const noNeck = [height, v('2026-01-05', 'natural_waist', 34)];
    expect(bodyFatReadings(noNeck, 'male').map((r) => r.method)).toEqual(['relative_fat_mass']);
    const withHips = [...tape, v('2026-01-05', 'hips', 38)];
    expect(bodyFatReadings(withHips, 'female').map((r) => r.method)).toEqual(['us_navy', 'relative_fat_mass']);
  });

  it('calculates nothing without a natural waist or any height, and ignores a measurement on a side', () => {
    expect(bodyFatReadings([height, v('2026-01-05', 'neck', 15)], 'male')).toEqual([]);
    expect(bodyFatReadings(tape.slice(1), 'male')).toEqual([]);
    expect(bodyFatReadings([height, v('2026-01-05', 'natural_waist', 34, 'in', { side: 'left' })], 'male')).toEqual([]);
  });

  it('uses the newest height on or before the date, else the earliest', () => {
    const heights = [v('2026-01-03', 'height', 70), v('2026-01-10', 'height', 60)];
    const waists = [
      v('2026-01-01', 'natural_waist', 35),
      v('2026-01-05', 'natural_waist', 35),
      v('2026-01-12', 'natural_waist', 35),
    ];
    const rfm = bodyFatReadings([...heights, ...waists], 'male').map((r) => r.percent);
    expect(rfm[0]).toBeCloseTo(64 - (20 * 70) / 35, 10); // before every height: the earliest
    expect(rfm[1]).toBeCloseTo(64 - (20 * 70) / 35, 10);
    expect(rfm[2]).toBeCloseTo(64 - (20 * 60) / 35, 10);
  });

  it('leaves out a calculated value outside the body-fat bounds', () => {
    // Relative Fat Mass with height 70 in and waist 20 in: 64 - 70 = -6.
    expect(bodyFatReadings([height, v('2026-01-05', 'natural_waist', 20)], 'male')).toEqual([]);
  });

  it('orders by date, recorded before calculated on one date, then methods in list order', () => {
    const readings = bodyFatReadings(
      [
        ...tape,
        v('2026-01-05', 'body_fat', 19, '%', { method: 'calipers' }),
        v('2026-01-05', 'body_fat', 18, '%', { method: 'dexa' }),
      ],
      'male',
    );
    expect(readings.map((r) => r.method)).toEqual(['calipers', 'dexa', 'us_navy', 'relative_fat_mass']);
  });

  // The seven sites of the Jackson-Pollock worked example below, summing to 100 mm (#2275).
  const skinfolds = (date: string, extra: Partial<BodyFatSourceValue> = {}) =>
    JACKSON_POLLOCK_7_SITES.map((kind, i) => v(date, kind, [10, 12, 14, 16, 20, 15, 13][i] ?? 0, 'mm', extra));

  it('calculates Jackson-Pollock seven-site on a date with all seven skinfolds, given the age (#2275)', () => {
    const readings = bodyFatReadings(skinfolds('2026-01-07'), 'male', 30);
    expect(readings.map((r) => [r.date, r.method, r.calculated])).toEqual([['2026-01-07', 'jackson_pollock_7', true]]);
    // The male worked example: S = 100 mm, age 30 gives 14.6346%.
    expect(readings[0]?.percent).toBeCloseTo(14.6346, 4);
    expect(bodyFatReadings(skinfolds('2026-01-07'), 'female', 30)[0]?.percent).toBeCloseTo(20.6305, 4);
  });

  it('calculates no Jackson-Pollock value without the age, the formula, a site, or with a site on a side', () => {
    expect(bodyFatReadings(skinfolds('2026-01-07'), 'male')).toEqual([]);
    expect(bodyFatReadings(skinfolds('2026-01-07'), null, 30)).toEqual([]);
    expect(bodyFatReadings(skinfolds('2026-01-07').slice(1), 'male', 30)).toEqual([]);
    expect(bodyFatReadings(skinfolds('2026-01-07', { side: 'left' }), 'male', 30)).toEqual([]);
  });
});

describe('bodyFatHistory (#2071)', () => {
  const r = (date: string, method: BodyFatMethod, calculated = false) => ({ date, method, percent: 20, calculated });
  const readings = [
    r('2026-01-01', 'dexa'),
    r('2026-01-03', 'calipers'),
    r('2026-01-03', 'us_navy', true),
    r('2026-01-08', 'dexa'),
  ];

  it("lists methods newest first and defaults to the newest reading's method", () => {
    const history = bodyFatHistory(readings);
    expect(history.methods).toEqual(['dexa', 'calipers', 'us_navy']);
    expect(history.method).toBe('dexa');
    expect(history.readings.map((x) => x.date)).toEqual(['2026-01-01', '2026-01-08']);
  });

  it('returns only the requested method, never mixing methods', () => {
    const history = bodyFatHistory(readings, 'calipers');
    expect(history.method).toBe('calipers');
    expect(history.readings).toEqual([r('2026-01-03', 'calipers')]);
  });

  it('within one date puts a recorded method ahead of a calculated one', () => {
    expect(bodyFatHistory(readings.slice(1, 3)).methods).toEqual(['calipers', 'us_navy']);
  });

  it('has no method and no readings when there are none', () => {
    expect(bodyFatHistory([])).toEqual({ methods: [], method: null, readings: [] });
    expect(bodyFatHistory([], 'dexa')).toEqual({ methods: [], method: 'dexa', readings: [] });
  });
});

describe('Jackson-Pollock seven-site method (#2274)', () => {
  // Seven sites summing to 100 mm.
  const sites = {
    skinfold_chest: 10,
    skinfold_midaxillary: 12,
    skinfold_triceps: 14,
    skinfold_subscapular: 16,
    skinfold_abdomen: 20,
    skinfold_suprailiac: 15,
    skinfold_thigh: 13,
  };

  // Jackson and Pollock 1978 (Br J Nutr 40:497), men, seven sites, quadratic form with age:
  // density = 1.112 − 0.00043499 × S + 0.00000055 × S² − 0.00028826 × age.
  // By hand, S = 100 mm, age 30: 1.112 − 0.043499 + 0.0055 − 0.0086478 = 1.0653532.
  // Siri 1961: 495 / 1.0653532 − 450 = 464.634639 − 450 = 14.634639.
  it('matches a worked example of the male formula (Jackson and Pollock 1978, Siri 1961)', () => {
    expect(jacksonPollock7BodyDensity('male', 100, 30)).toBeCloseTo(1.0653532, 7);
    expect(jacksonPollock7BodyFatPercent('male', sites, 30)).toBeCloseTo(14.6346, 4);
  });

  // Jackson, Pollock and Ward 1980 (Med Sci Sports Exerc 12:175), women, seven sites, quadratic form:
  // density = 1.097 − 0.00046971 × S + 0.00000056 × S² − 0.00012828 × age.
  // By hand, S = 100 mm, age 30: 1.097 − 0.046971 + 0.0056 − 0.0038484 = 1.0517806.
  // Siri 1961: 495 / 1.0517806 − 450 = 470.630472 − 450 = 20.630472.
  it('matches a worked example of the female formula (Jackson, Pollock and Ward 1980, Siri 1961)', () => {
    expect(jacksonPollock7BodyDensity('female', 100, 30)).toBeCloseTo(1.0517806, 7);
    expect(jacksonPollock7BodyFatPercent('female', sites, 30)).toBeCloseTo(20.6305, 4);
  });

  // Siri 1961: a density of 1.1 g/cm³ is 495 / 1.1 − 450 = 0% fat; 1.0 is 45%.
  it('converts density with the Siri equation', () => {
    expect(siriBodyFatPercent(1.1)).toBeCloseTo(0, 10);
    expect(siriBodyFatPercent(1)).toBeCloseTo(45, 10);
    expect(siriBodyFatPercent(0)).toBeNull();
    // The bound itself: floating point would give a tiny negative without the clamp.
    expect(siriBodyFatPercent(495 / 450)).toBeGreaterThanOrEqual(0);
  });

  it('lists the seven sites of Jackson and Pollock 1978', () => {
    expect(JACKSON_POLLOCK_7_SITES).toEqual(Object.keys(sites));
  });

  it('returns null with a site missing or an unusable age, never throwing', () => {
    const sixSites: Partial<typeof sites> = { ...sites };
    delete sixSites.skinfold_thigh;
    expect(jacksonPollock7BodyFatPercent('male', sixSites, 30)).toBeNull();
    expect(jacksonPollock7BodyFatPercent('male', { ...sites, skinfold_chest: Number.NaN }, 30)).toBeNull();
    expect(jacksonPollock7BodyFatPercent('male', sites, 0)).toBeNull();
    expect(jacksonPollock7BodyDensity('female', -1, 30)).toBeNull();
  });

  // Siri 1961 is negative above a density of 495 / 450 = 1.1. Male formula, S = 10 mm, age 18, by hand:
  // 1.112 − 0.0043499 + 0.000055 − 0.00518868 = 1.10251642, so 495 / 1.10251642 − 450 ≈ −1.0.
  it('returns null rather than a negative percentage', () => {
    expect(siriBodyFatPercent(1.2)).toBeNull();
    expect(jacksonPollock7BodyDensity('male', 10, 18)).toBeCloseTo(1.10251642, 8);
    const small = Object.fromEntries(JACKSON_POLLOCK_7_SITES.map((s) => [s, 10 / 7]));
    expect(jacksonPollock7BodyFatPercent('male', small, 18)).toBeNull();
  });

  // The quadratic turns at sum coefficient / (2 × squared coefficient): men 0.00043499 / 0.0000011 =
  // 395.445 mm; women 0.00046971 / 0.00000112 = 419.384 mm. Past it, more fat would read as less.
  it('returns null at or past the quadratic turning point', () => {
    expect(jacksonPollock7BodyDensity('male', 395, 30)).not.toBeNull();
    expect(jacksonPollock7BodyDensity('male', 396, 30)).toBeNull();
    expect(jacksonPollock7BodyDensity('female', 419, 30)).not.toBeNull();
    expect(jacksonPollock7BodyDensity('female', 420, 30)).toBeNull();
    const large = Object.fromEntries(JACKSON_POLLOCK_7_SITES.map((s) => [s, 60]));
    expect(jacksonPollock7BodyFatPercent('male', large, 30)).toBeNull();
  });
});
