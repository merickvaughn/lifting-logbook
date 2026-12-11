import type { BodyFatMethod } from '@lifting-logbook/types';
import { BODY_FAT_METHODS } from '@lifting-logbook/types/values';
import {
  BODY_WEIGHT_KCAL_PER_KG_DAY,
  FAT_KCAL_PER_KG,
  FAT_REST_KCAL_PER_KG_DAY,
  LEAN_KCAL_PER_KG,
  LEAN_REST_KCAL_PER_KG_DAY,
  LIKELY_RANGE_Z,
  MIN_FAT_MASS_KG,
  MIN_WEIGH_IN_DAYS,
} from '@src/core/projection/constants';
import {
  MAX_HORIZON_DAYS,
  ProjectionWeighIn,
  TrackerEnergyDay,
  ProjectionPoint,
  WeightProjection,
  WeightProjectionInput,
  WeightProjectionResult,
  UNCITED_BODY_FAT_METHODS,
  addDaysUTC,
  bodyFatReadingErrorPercent,
  parseIsoDate,
  projectWeight,
  projectionEndDate,
  projectionHorizonDays,
  toIsoDate,
} from '@src/core';

const AS_OF = '2026-12-10';

function dayBefore(n: number): string {
  return toIsoDate(addDaysUTC(parseIsoDate(AS_OF), -n));
}

/** A fixed, repeatable scatter of up to ±0.4 kg, like day-to-day water. */
const scatterKg = (i: number) => 0.4 * Math.sin(i * 2.3);

/** One weigh-in a day for `days` days ending on the as-of date, on a line through `endKg`. */
function weighIns(days: number, endKg: number, kgPerWeek: number, scatter = false): ProjectionWeighIn[] {
  return Array.from({ length: days }, (_, i) => {
    const before = days - 1 - i;
    return {
      date: dayBefore(before),
      weightKg: endKg - (kgPerWeek / 7) * before + (scatter ? scatterKg(i) : 0),
    };
  });
}

function tracker(days: number, totalKcal: (before: number) => number): TrackerEnergyDay[] {
  return Array.from({ length: days }, (_, i) => {
    const before = days - 1 - i;
    return { date: dayBefore(before), totalKcal: totalKcal(before), activeKcal: 400 + (i % 3) * 50, steps: 8000 + i * 10 };
  });
}

/** Lifting `perWeek` days a week over the 28-day window. */
function liftingDays(perWeek: number): string[] {
  return Array.from({ length: 28 }, (_, i) => i).filter((i) => i % 7 < perWeek).map(dayBefore);
}

/**
 * Overrides; a `bodyFatPercent` of null leaves body fat unmeasured. Measured at 25% otherwise, by
 * DEXA on the as-of date, unless a `bodyFatReading` is given.
 */
type Overrides = Partial<WeightProjectionInput> & { bodyFatPercent?: number | null };

function project({ bodyFatPercent = 25, ...overrides }: Overrides = {}): WeightProjection {
  const result = projectWeight({
    asOf: AS_OF,
    horizonDays: 365,
    weighIns: weighIns(28, 90, -0.5),
    liftingDays: [],
    ...(bodyFatPercent === null ? {} : { bodyFatReading: { date: AS_OF, percent: bodyFatPercent, method: 'dexa' } }),
    ...overrides,
  });
  if (result.kind !== 'projection') throw new Error(`expected a projection, got ${result.kind}`);
  return result;
}

function at(p: WeightProjection, day: number): ProjectionPoint {
  const point = p.points[day - 1];
  if (point === undefined) throw new Error(`no point for day ${day}`);
  return point;
}

function last<T>(items: readonly T[]): T {
  const item = items[items.length - 1];
  if (item === undefined) throw new Error('empty');
  return item;
}

const KCAL_PER_KG_3500_RULE = 3500 * 2.20462;

describe('projectWeight: the trend', () => {
  it('starts from the line through the weigh-ins, and its slope', () => {
    const p = project();
    expect(p.start.weightKg).toBeCloseTo(90, 6);
    expect(p.slopeKgPerWeek).toBeCloseTo(-0.5, 6);
    expect(p.start.fatMassKg).toBeCloseTo(22.5, 6);
    expect(p.start.leanMassKg).toBeCloseTo(67.5, 6);
  });

  it('stays close to linear over a week', () => {
    const p = project();
    expect(at(p, 7).weightKg).toBeCloseTo(89.5, 1);
  });

  it('returns a smoothed trend that lags a steady loss', () => {
    const p = project();
    expect(p.trend).toHaveLength(28);
    expect(last(p.trend).date).toBe(AS_OF);
    expect(last(p.trend).weightKg).toBeGreaterThan(90);
  });

  it('returns only the last six weeks of trend, however long the history', () => {
    const p = project({ weighIns: weighIns(400, 90, -0.5) });
    expect(p.trend).toHaveLength(42);
    expect(p.trend[0]?.date).toBe(dayBefore(41));
    expect(last(p.trend).date).toBe(AS_OF);
  });

  it('counts several weigh-ins on one day as their mean', () => {
    const base = weighIns(28, 90, 0);
    const doubled = [...base, ...base.map((w) => ({ ...w, weightKg: w.weightKg + 2 }))];
    expect(project({ weighIns: doubled }).start.weightKg).toBeCloseTo(91, 6);
  });
});

describe('projectWeight: dynamic, not 3500 kcal/lb', () => {
  it('loses less over a year than a fixed 3500 kcal/lb extrapolation of the same starting deficit', () => {
    const p = project();
    const deficit = -p.startingBalanceKcalPerDay;
    expect(deficit).toBeGreaterThan(0);
    const fixedRuleLoss = (deficit * 365) / KCAL_PER_KG_3500_RULE;
    const loss = p.start.weightKg - at(p, 365).weightKg;
    expect(loss).toBeGreaterThan(0);
    expect(loss).toBeLessThan(fixedRuleLoss);
  });

  it('loses each successive quarter less than the one before', () => {
    const p = project();
    let previousWeight = p.start.weightKg;
    let previousLoss = Infinity;
    for (const day of [91, 182, 273, 364]) {
      const loss = previousWeight - at(p, day).weightKg;
      expect(loss).toBeLessThan(previousLoss);
      previousWeight = at(p, day).weightKg;
      previousLoss = loss;
    }
  });
});

describe('projectWeight: lifting and the composition of a loss', () => {
  // The same deficit for both: a 2,100 kcal target against a steady 2,600 kcal expenditure.
  const sameDeficit = { trackerDays: tracker(28, () => 2600), calorieTargetKcal: 2100 };

  it('for the same deficit, more lifting days project a smaller loss and a larger fat share', () => {
    const none = project({ ...sameDeficit, liftingDays: liftingDays(0) });
    const three = project({ ...sameDeficit, liftingDays: liftingDays(3) });
    expect(none.liftingDaysPerWeek).toBe(0);
    expect(three.liftingDaysPerWeek).toBe(3);
    expect(three.startingBalanceKcalPerDay).toBeCloseTo(none.startingBalanceKcalPerDay, 6);
    expect(none.startingBalanceKcalPerDay).toBeCloseTo(-500, 6);

    for (const day of [30, 365]) {
      const lossNone = none.start.weightKg - at(none, day).weightKg;
      const lossThree = three.start.weightKg - at(three, day).weightKg;
      expect(lossThree).toBeGreaterThan(0);
      expect(lossThree).toBeLessThan(lossNone);
      const fatShare = (p: WeightProjection) => at(p, day).fatChangeKg / (at(p, day).weightKg - p.start.weightKg);
      expect(fatShare(three)).toBeGreaterThan(fatShare(none));
    }
  });

  it('scales the effect with lifting days up to three a week, and not past it', () => {
    const loss = (perWeek: number) => {
      const p = project({ ...sameDeficit, liftingDays: liftingDays(perWeek) });
      return p.start.weightKg - at(p, 365).weightKg;
    };
    expect(loss(1)).toBeLessThan(loss(0));
    expect(loss(2)).toBeLessThan(loss(1));
    expect(loss(3)).toBeLessThan(loss(2));
    expect(loss(5)).toBeCloseTo(loss(3), 6);
  });

  it('splits each change into fat and lean that add up to the weight change', () => {
    const p = project({ liftingDays: liftingDays(2) });
    for (const day of [1, 30, 365]) {
      const pt = at(p, day);
      expect(pt.fatChangeKg + pt.leanChangeKg).toBeCloseTo(pt.weightKg - p.start.weightKg, 9);
      expect(pt.fatChangeKg).toBeLessThan(0);
    }
  });

  it('conserves energy every day, including after fat reaches its floor', () => {
    // A steep deficit for three years with lifting drives fat to the floor.
    const p = project({
      trackerDays: tracker(28, () => 2600),
      calorieTargetKcal: 1100,
      liftingDays: liftingDays(3),
      horizonDays: 1095,
    });
    let prev = { fat: 0, lean: 0 };
    for (const pt of p.points) {
      const balance =
        p.startingBalanceKcalPerDay -
        (FAT_REST_KCAL_PER_KG_DAY * prev.fat +
          LEAN_REST_KCAL_PER_KG_DAY * prev.lean +
          BODY_WEIGHT_KCAL_PER_KG_DAY * (prev.fat + prev.lean));
      const stored = (pt.fatChangeKg - prev.fat) * FAT_KCAL_PER_KG + (pt.leanChangeKg - prev.lean) * LEAN_KCAL_PER_KG;
      expect(stored).toBeCloseTo(balance, 6);
      expect(p.start.fatMassKg + pt.fatChangeKg).toBeGreaterThanOrEqual(MIN_FAT_MASS_KG - 1e-9);
      prev = { fat: pt.fatChangeKg, lean: pt.leanChangeKg };
    }
    expect(p.start.fatMassKg + last(p.points).fatChangeKg).toBeCloseTo(MIN_FAT_MASS_KG, 6);
  });

  it('stores the energy of each kg lost at a density between lean and fat', () => {
    const p = project();
    const kcalPerKg = p.startingBalanceKcalPerDay / (-0.5 / 7);
    expect(kcalPerKg).toBeGreaterThan(LEAN_KCAL_PER_KG);
    expect(kcalPerKg).toBeLessThan(FAT_KCAL_PER_KG);
  });
});

describe('projectWeight: tracker energy', () => {
  it('leaves the projection unchanged when a constant offset is added to every tracker day', () => {
    const base = project({ trackerDays: tracker(28, () => 2500) });
    const offset = project({ trackerDays: tracker(28, () => 2900) });
    expect(base.energy.trackerApplied).toBe(true);
    expect(offset.startingBalanceKcalPerDay).toBeCloseTo(base.startingBalanceKcalPerDay, 9);
    for (const day of [1, 30, 365]) {
      expect(at(offset, day).weightKg).toBeCloseTo(at(base, day).weightKg, 9);
      expect(at(offset, day).lowKg).toBeCloseTo(at(base, day).lowKg, 9);
      expect(at(offset, day).highKg).toBeCloseTo(at(base, day).highKg, 9);
    }
    // Constant activity projects as the weigh-ins alone do.
    expect(at(base, 365).weightKg).toBeCloseTo(at(project(), 365).weightKg, 9);
    // The inferred intake carries the offset; only differences are trusted.
    expect((offset.energy.inferredIntakeKcalPerDay ?? 0) - (base.energy.inferredIntakeKcalPerDay ?? 0)).toBeCloseTo(400, 9);
  });

  it('projects more loss when recent activity rises', () => {
    const steady = project({ trackerDays: tracker(28, () => 2500) });
    const busier = project({ trackerDays: tracker(28, (before) => (before < 7 ? 2800 : 2500)) });
    expect(at(busier, 90).weightKg).toBeLessThan(at(steady, 90).weightKg);
  });

  it('cancels a constant offset when activity changes too', () => {
    const busier = project({ trackerDays: tracker(28, (before) => (before < 7 ? 2800 : 2500)) });
    const offset = project({ trackerDays: tracker(28, (before) => (before < 7 ? 3200 : 2900)) });
    for (const day of [1, 90, 365]) {
      expect(at(offset, day).weightKg).toBeCloseTo(at(busier, day).weightKg, 9);
      expect(at(offset, day).lowKg).toBeCloseTo(at(busier, day).lowKg, 9);
      expect(at(offset, day).highKg).toBeCloseTo(at(busier, day).highKg, 9);
    }
  });

  it('reads current activity from the last calendar week, not the last rows', () => {
    // The tracker stopped syncing 10 days ago, after a busier week.
    const rows = tracker(28, (before) => (before < 17 ? 2800 : 2500)).filter((d) => d.date < dayBefore(9));
    const p = project({ trackerDays: rows });
    expect(p.energy.trackerApplied).toBe(true);
    // No rows in the last week: no evidence activity changed, so it projects as the weigh-ins do.
    expect(at(p, 365).weightKg).toBeCloseTo(at(project(), 365).weightKg, 9);
  });

  it('ignores tracker energy and a calorie target below 14 tracker days, and names the days missing', () => {
    const p = project({ trackerDays: tracker(10, () => 3500), calorieTargetKcal: 1500 });
    expect(p.energy).toEqual({
      trackerDays: 10,
      trackerDaysMissing: 4,
      trackerApplied: false,
      inferredIntakeKcalPerDay: null,
      calorieTargetApplied: false,
    });
    expect(at(p, 365).weightKg).toBeCloseTo(at(project(), 365).weightKg, 9);
  });

  it('projects a gain from a calorie target above expenditure', () => {
    const p = project({ trackerDays: tracker(28, () => 2600), calorieTargetKcal: 3000 });
    expect(p.energy.calorieTargetApplied).toBe(true);
    expect(p.startingBalanceKcalPerDay).toBeCloseTo(400, 6);
    expect(at(p, 90).weightKg).toBeGreaterThan(p.start.weightKg);
  });
});

describe('projectWeight: the likely range', () => {
  const scattered = { weighIns: weighIns(28, 90, -0.5, true) };
  const width = (p: WeightProjection, day: number) => at(p, day).highKg - at(p, day).lowKg;

  it('is wider at 1 year than at 1 month, and at 1 month than at 1 week', () => {
    for (const bodyFatPercent of [25, null]) {
      const p = project({ ...scattered, bodyFatPercent });
      expect(width(p, 7)).toBeGreaterThan(0);
      expect(width(p, 30)).toBeGreaterThan(width(p, 7));
      expect(width(p, 365)).toBeGreaterThan(width(p, 30));
    }
  });

  it('still widens when every weigh-in sits on the line', () => {
    for (const kgPerWeek of [0, -0.5]) {
      const p = project({ weighIns: weighIns(28, 90, kgPerWeek), bodyFatPercent: 25 });
      expect(width(p, 7)).toBeGreaterThan(0);
      expect(width(p, 30)).toBeGreaterThan(width(p, 7));
      expect(width(p, 365)).toBeGreaterThan(width(p, 30));
    }
  });

  it('holds the projection inside it', () => {
    const p = project(scattered);
    for (const pt of p.points) {
      expect(pt.lowKg).toBeLessThan(pt.weightKg);
      expect(pt.highKg).toBeGreaterThan(pt.weightKg);
    }
  });

  it('is wider when body fat is unmeasured', () => {
    const measured = project({ ...scattered, bodyFatPercent: 25 });
    const unmeasured = project({ ...scattered, bodyFatPercent: null });
    expect(unmeasured.start.bodyFatMeasured).toBe(false);
    expect(unmeasured.start.bodyFatPercent).toBe(25);
    expect(width(unmeasured, 365)).toBeGreaterThan(width(measured, 365));
  });
});

describe('projectWeight: not enough history', () => {
  function notEnough(result: WeightProjectionResult) {
    if (result.kind !== 'not-enough-history') throw new Error(`expected not-enough-history, got ${result.kind}`);
    return result;
  }
  const input = (ws: ProjectionWeighIn[]): WeightProjectionInput => ({
    asOf: AS_OF,
    horizonDays: 30,
    weighIns: ws,
    liftingDays: [],
  });

  it(`refuses below ${MIN_WEIGH_IN_DAYS} days of weigh-ins and names the days missing`, () => {
    expect(notEnough(projectWeight(input(weighIns(13, 90, -0.5))))).toEqual({
      kind: 'not-enough-history',
      weighInDays: 13,
      weighInDaysNeeded: 14,
      weighInDaysMissing: 1,
      windowDays: 28,
    });
    expect(notEnough(projectWeight(input([]))).weighInDaysMissing).toBe(14);
    expect(projectWeight(input(weighIns(14, 90, -0.5))).kind).toBe('projection');
  });

  it('counts only days inside the window, up to the as-of date, once each', () => {
    const old = weighIns(40, 90, -0.5).slice(0, 12); // 28 to 39 days before
    const recent = weighIns(10, 90, -0.5);
    const sameDay = recent.map((w) => ({ ...w, weightKg: w.weightKg + 0.1 }));
    const future = [{ date: '2026-12-12', weightKg: 90 }];
    expect(notEnough(projectWeight(input([...old, ...recent, ...sameDay, ...future]))).weighInDays).toBe(10);
  });
});

describe('projectWeight: the horizon', () => {
  it('ends a 3-month horizon on the same date as three successive 1-month steps', () => {
    const month = projectionHorizonDays(1, 'month');
    expect(projectionHorizonDays(3, 'month')).toBe(3 * month);
    const stepped = projectionEndDate(projectionEndDate(projectionEndDate(AS_OF, month), month), month);
    expect(projectionEndDate(AS_OF, projectionHorizonDays(3, 'month'))).toBe(stepped);
    const p = project({ horizonDays: projectionHorizonDays(3, 'month') });
    expect(last(p.points).date).toBe(stepped);
  });

  it('returns one point a day from the day after the as-of date', () => {
    const p = project({ horizonDays: 7 });
    expect(p.points.map((pt) => pt.date)).toEqual([
      '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17',
    ]);
  });

  it('gives the same days whatever the horizon', () => {
    const quarter = project({ horizonDays: 91 });
    const year = project({ horizonDays: 365 });
    expect(year.points.slice(0, 91)).toEqual(quarter.points);
  });

  it('takes up to 3 years and refuses past it', () => {
    expect(MAX_HORIZON_DAYS).toBe(1095);
    expect(project({ horizonDays: MAX_HORIZON_DAYS }).points).toHaveLength(1095);
    for (const [count, unit] of [[156, 'week'], [36, 'month'], [12, 'quarter'], [3, 'year']] as const) {
      expect(projectionHorizonDays(count, unit)).toBeLessThanOrEqual(MAX_HORIZON_DAYS);
    }
    const refused = { kind: 'refused', reason: 'horizon-out-of-range', maxHorizonDays: 1095 };
    for (const horizonDays of [
      MAX_HORIZON_DAYS + 1,
      projectionHorizonDays(157, 'week'),
      projectionHorizonDays(37, 'month'),
      projectionHorizonDays(13, 'quarter'),
      projectionHorizonDays(4, 'year'),
      0,
      1.5,
    ]) {
      expect(projectWeight({ asOf: AS_OF, horizonDays, weighIns: weighIns(28, 90, -0.5), liftingDays: [] })).toEqual(refused);
    }
  });
});

describe('projectWeight: body-fat percentage (#2070)', () => {
  const scattered = { weighIns: weighIns(28, 90, -0.5, true) };
  const bfWidth = (p: WeightProjection, day: number) => {
    const bf = at(p, day).bodyFat;
    if (bf === undefined) throw new Error(`no body fat on day ${day}`);
    return bf.highPercent - bf.lowPercent;
  };
  const reading = (method: BodyFatMethod, percent = 25, date = AS_OF) => ({ bodyFatReading: { date, percent, method } });
  const byError = [...BODY_FAT_METHODS].sort((a, b) => bodyFatReadingErrorPercent(a) - bodyFatReadingErrorPercent(b));
  const leastError = byError[0] ?? 'dexa';
  const mostError = last(byError);

  it('projects no percentage without a reading', () => {
    const p = project({ ...scattered, bodyFatPercent: null });
    expect(p.points.every((pt) => pt.bodyFat === undefined)).toBe(true);
    expect(p.start.bodyFatReading).toBeNull();
    expect(p.start.bodyFatReadingErrorPercent).toBe(0);
  });

  it("gives each point's percentage as its own fat mass over its own weight", () => {
    const p = project({ ...scattered, ...reading('dexa') });
    for (const pt of p.points) {
      expect(pt.bodyFat?.percent).toBeCloseTo(((p.start.fatMassKg + pt.fatChangeKg) / pt.weightKg) * 100, 9);
      expect(pt.bodyFat?.lowPercent).toBeLessThan(pt.bodyFat?.percent ?? -Infinity);
      expect(pt.bodyFat?.highPercent).toBeGreaterThan(pt.bodyFat?.percent ?? Infinity);
    }
    expect(last(p.points).bodyFat?.percent).toBeLessThan(25);
  });

  it('is wider for a method with a larger reading error, all else equal', () => {
    expect(bodyFatReadingErrorPercent(mostError)).toBeGreaterThan(bodyFatReadingErrorPercent(leastError));
    const precise = project({ ...scattered, ...reading(leastError) });
    const rough = project({ ...scattered, ...reading(mostError) });
    expect(rough.start.bodyFatReadingErrorPercent).toBe(bodyFatReadingErrorPercent(mostError));
    for (const day of [1, 30, 365]) expect(bfWidth(rough, day)).toBeGreaterThan(bfWidth(precise, day));
  });

  it('gives a method with no cited error the range of the largest cited one', () => {
    const cited = BODY_FAT_METHODS.filter((m) => !UNCITED_BODY_FAT_METHODS.includes(m));
    const largestCited = cited.reduce((a, b) => (bodyFatReadingErrorPercent(b) > bodyFatReadingErrorPercent(a) ? b : a));
    const expected = project({ ...scattered, ...reading(largestCited) });
    for (const uncited of UNCITED_BODY_FAT_METHODS) {
      expect(project({ ...scattered, ...reading(uncited) }).points).toEqual(expected.points);
    }
  });

  it('reads each bound off one scenario, so it is narrower than dividing the fat and weight ranges', () => {
    const p = project({ ...scattered, ...reading('dexa') });
    const shift = LIKELY_RANGE_Z * bodyFatReadingErrorPercent('dexa');
    // On day 1 no scenario has moved far: the range is the reading error each way.
    expect(bfWidth(p, 1)).toBeCloseTo(2 * shift, 1);
    for (const day of [1, 30, 365]) {
      const pt = at(p, day);
      const fat = p.start.fatMassKg + pt.fatChangeKg;
      const fatLow = fat - (shift / 100) * p.start.weightKg;
      const fatHigh = fat + (shift / 100) * p.start.weightKg;
      const divided = (fatHigh / pt.lowKg - fatLow / pt.highKg) * 100;
      expect(bfWidth(p, day)).toBeLessThan(divided);
    }
  });

  it('starts from a reading on the as-of date as given, and echoes the reading', () => {
    const p = project(reading('calipers', 22));
    expect(p.start.bodyFatPercent).toBeCloseTo(22, 9);
    expect(p.start.bodyFatMeasured).toBe(true);
    expect(p.start.bodyFatReading).toEqual({ date: AS_OF, percent: 22, method: 'calipers' });
  });

  it('ignores a reading dated after the as-of date, as it ignores later weigh-ins', () => {
    const p = project({ ...reading('calipers', 22, '2026-12-20'), bodyFatPercent: null });
    expect(p.start.bodyFatMeasured).toBe(false);
    expect(p.start.bodyFatReading).toBeNull();
    expect(p.points.every((pt) => pt.bodyFat === undefined)).toBe(true);
  });

  it('refuses a reading that is not a percentage', () => {
    for (const percent of [Number.NaN, Infinity, 0, -5, 100, 140]) {
      expect(() => project(reading('dexa', percent))).toThrow(RangeError);
    }
    // Body fat is health data: the message never carries the value.
    expect(() => project(reading('dexa', 140))).toThrow(/^body-fat reading is not a percentage between 0 and 100$/);
  });

  it('keeps every scenario between the fat floor and the top body-fat bound', () => {
    for (const percent of [2, 69]) {
      const p = project(reading('not_recorded', percent));
      const bf = at(p, 1).bodyFat;
      expect(bf?.lowPercent).toBeGreaterThanOrEqual((MIN_FAT_MASS_KG / p.start.weightKg) * 100 - 0.1);
      expect(bf?.highPercent).toBeLessThanOrEqual(70.1);
      expect(p.points.every((pt) => Number.isFinite(pt.bodyFat?.percent))).toBe(true);
    }
  });

  it('widens the range for an older reading, by the slope error over the gap', () => {
    const today = project({ ...scattered, ...reading('dexa', 25) });
    const old = project({ ...scattered, ...reading('dexa', 25, dayBefore(21)) });
    expect(bfWidth(old, 1)).toBeGreaterThan(bfWidth(today, 1));
  });

  it('carries an older reading forward along the trend, splitting the change between fat and lean', () => {
    // 14 days before, the line stood at 91 kg: 22.75 kg fat at 25%. The 1 kg since then splits by
    // Forbes, lean share 10.4 / (10.4 + 22.75) = 0.314, so fat falls about 0.69 kg: 22.06 / 90 = 24.5%.
    const p = project(reading('dexa', 25, dayBefore(14)));
    expect(p.start.bodyFatPercent).toBeCloseTo(24.5, 1);
    expect(p.start.fatMassKg).toBeLessThan(22.75);
    expect(p.start.fatMassKg).toBeGreaterThan(22.75 - 1);
    expect(p.start.bodyFatReading?.date).toBe(dayBefore(14));
  });

  it('carries a reading forward with more fat lost when lifting', () => {
    const none = project({ ...reading('dexa', 25, dayBefore(14)), liftingDays: liftingDays(0) });
    const three = project({ ...reading('dexa', 25, dayBefore(14)), liftingDays: liftingDays(3) });
    expect(three.start.bodyFatPercent).toBeLessThan(none.start.bodyFatPercent);
  });

  it('carries a reading from before the window along the smoothed trend', () => {
    // A steady 0.5 kg/week loss for 150 days: the trend's lag is the same at both ends, so its
    // change over 70 days is the line's, 5 kg. At 95 kg and 25%, 23.75 kg of fat; Forbes's lean
    // share runs from 0.30 to 0.34 as fat falls, so about two thirds of the 5 kg is fat: roughly
    // 23.75 - 3.4 = 20.35 kg, 22.6% of 90 kg.
    const losing = project({ weighIns: weighIns(150, 90, -0.5), ...reading('dexa', 25, dayBefore(70)) });
    expect(losing.start.bodyFatPercent).toBeCloseTo(22.6, 1);
    for (const before of [70, 200]) {
      const steady = project({ weighIns: weighIns(90, 90, 0), ...reading('dexa', 25, dayBefore(before)) });
      expect(steady.start.bodyFatPercent).toBeCloseTo(25, 6);
    }
  });

  it('carries a reading before the window all the way to the as-of date, past the last weigh-in', () => {
    const every = weighIns(150, 90, -0.5);
    const full = project({ weighIns: every, ...reading('dexa', 25, dayBefore(70)) });
    const lastThreeMissing = project({ weighIns: every.slice(0, -3), ...reading('dexa', 25, dayBefore(70)) });
    expect(Math.abs(full.start.bodyFatPercent - lastThreeMissing.start.bodyFatPercent)).toBeLessThan(0.03);
  });

  it('gives nearly the same start for readings either side of the window edge', () => {
    const history = { weighIns: weighIns(150, 90, -0.5) };
    const inside = project({ ...history, ...reading('dexa', 25, dayBefore(27)) });
    const outside = project({ ...history, ...reading('dexa', 25, dayBefore(28)) });
    expect(outside.start.bodyFatPercent).toBeLessThan(inside.start.bodyFatPercent);
    expect(inside.start.bodyFatPercent - outside.start.bodyFatPercent).toBeLessThan(0.05);
  });

  it('carries a reading older than every weigh-in from the first one', () => {
    const history = { weighIns: weighIns(90, 90, -0.5) };
    const older = project({ ...history, ...reading('dexa', 25, dayBefore(200)) });
    const atFirst = project({ ...history, ...reading('dexa', 25, dayBefore(89)) });
    expect(older.start.bodyFatPercent).toBeLessThan(24);
    expect(older.start.bodyFatPercent).toBeCloseTo(atFirst.start.bodyFatPercent, 2);
  });
});
