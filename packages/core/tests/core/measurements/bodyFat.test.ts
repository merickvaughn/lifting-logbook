import { BODY_FAT_METHODS } from '@lifting-logbook/types/values';
import {
  BODY_FAT_READING_ERROR_PERCENT,
  CALCULATED_BODY_FAT_METHODS,
  UNCITED_BODY_FAT_METHODS,
  bodyFatReadingErrorPercent,
  isCalculatedBodyFatMethod,
  relativeFatMassPercent,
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
  it('calculates only US Navy and Relative Fat Mass', () => {
    expect([...CALCULATED_BODY_FAT_METHODS].sort()).toEqual(['relative_fat_mass', 'us_navy']);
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
