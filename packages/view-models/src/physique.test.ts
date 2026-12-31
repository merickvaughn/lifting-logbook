import {
  CHANGE_KINDS,
  DEFAULT_PHYSIQUE_SETTINGS,
  FRAME_AREAS,
  LEFT_RIGHT_KINDS,
  PHYSIQUE_RATIOS,
  PHYSIQUE_TABLE_AREAS,
} from '@lifting-logbook/core';
import type { PhysiqueMissingReason, PhysiqueResponse } from '@lifting-logbook/types';
import { PHYSIQUE_SETTING_KINDS } from '@lifting-logbook/types/values';
import {
  focusBlockPath,
  focusBlockText,
  missingText,
  PHYSIQUE_NOT_A_HEALTH_ASSESSMENT,
  PHYSIQUE_PROFESSIONAL_NOTE,
  PHYSIQUE_REGIONS,
  physiqueFigureShapes,
  physiqueFindings,
  physiqueMissing,
  physiqueRegions,
  physiqueRegionsOf,
  physiqueTableRows,
  physiqueView,
  sourceParts,
  startFocusPath,
} from './physique';

function firstOf<T>(items: readonly T[]): T {
  const first = items[0];
  if (first === undefined) throw new Error('the fixture has no finding');
  return first;
}

const off = { status: 'off' as const, unavailableReason: null, findings: [], missing: [] };
const ACTIVE = { id: 'block-1', status: 'active' as const, rangeStart: '2026-12-01', rangeEnd: '2026-12-31' };

/** A response with one finding from each check, of known sizes. */
function response(overrides: Partial<PhysiqueResponse['checks']> = {}): PhysiqueResponse {
  return {
    formula: 'male',
    settings: DEFAULT_PHYSIQUE_SETTINGS,
    checks: {
      leftRight: {
        status: 'on',
        unavailableReason: null,
        // 5% apart: size 5.
        findings: [
          {
            kind: 'upper_arm',
            date: '2026-11-02',
            leftCm: 38,
            rightCm: 40,
            smallerSide: 'left',
            differencePercent: 5,
            thresholdPercent: 3,
            focus: [
              { area: 'Biceps', block: ACTIVE },
              { area: 'Triceps', block: null },
            ],
            reference: 'Left and right within 3% of the larger side',
            source: 'tape',
          },
        ],
        missing: [{ kind: 'calf', side: 'left', reason: 'not_recorded' }],
      },
      frame: {
        status: 'on',
        unavailableReason: null,
        // 88% of the reference: size 12.
        findings: [
          {
            kind: 'calf',
            date: '2026-11-02',
            measuredCm: 35.2,
            referenceCm: 40,
            sharePercent: 88,
            thresholdSharePercent: 90,
            heightCm: 180,
            wristCm: null,
            ankleCm: 22,
            focus: [{ area: 'Calves', block: null }],
            reference: 'At least 90% of the size your frame predicts',
            source: 'Butt',
          },
        ],
        missing: [],
      },
      ratio: {
        status: 'on',
        unavailableReason: null,
        // 1.5 against a minimum of 1.6: 6.25% below.
        findings: [
          {
            ratio: 'shoulders_to_waist',
            date: '2026-11-02',
            numeratorKind: 'shoulders',
            denominatorKind: 'natural_waist',
            numeratorCm: 120,
            denominatorCm: 80,
            value: 1.5,
            band: { min: 1.6 },
            outside: 'below',
            bandEnd: 1.6,
            focus: [{ area: 'Shoulders', block: null }],
            reference: 'Shoulders to waist within your band of at least 1.6',
            source: 'Your own band',
          },
        ],
        missing: [],
      },
      change: {
        status: 'on',
        unavailableReason: null,
        // 0.5% growth against 1%: size 0.5.
        findings: [
          {
            kind: 'thigh',
            side: 'none',
            startDate: '2026-08-02',
            endDate: '2026-11-02',
            startCm: 60,
            endCm: 60.3,
            changePercent: 0.5,
            thresholdPercent: 1,
            windowMonths: 3,
            fatCorrection: 'none',
            startWeightKg: 80,
            endWeightKg: 81,
            bodyWeightHeldOrRose: true,
            focus: [
              { area: 'Quads', block: null },
              { area: 'Hamstrings', block: null },
            ],
            reference: 'Grows at least 1%',
            source: 'tape',
          },
        ],
        missing: [
          { kind: 'calf', side: 'left', reason: 'not_recorded' },
          { kind: 'windowMonths', side: 'none', reason: 'window_not_positive_whole_months' },
        ],
      },
      ...overrides,
    },
    areas: [
      {
        kind: 'upper_arm',
        focusAreas: ['Biceps', 'Triceps'],
        newest: { date: '2026-11-02', cm: 39 },
        left: { date: '2026-11-02', cm: 38 },
        right: { date: '2026-11-02', cm: 40 },
        frame: null,
        ratios: [],
      },
      {
        kind: 'shoulders',
        focusAreas: ['Shoulders'],
        newest: { date: '2026-11-02', cm: 120 },
        left: null,
        right: null,
        frame: null,
        ratios: [{ ratio: 'shoulders_to_waist', date: '2026-11-02', value: 1.5 }],
      },
      {
        kind: 'calf',
        focusAreas: ['Calves'],
        newest: { date: '2026-11-02', cm: 35.2 },
        left: null,
        right: null,
        frame: { date: '2026-11-02', referenceCm: 40, sharePercent: 88 },
        ratios: [],
      },
    ],
  };
}

describe('physiqueFindings (#2275)', () => {
  it('ranks findings by size, largest first', () => {
    const findings = physiqueFindings(response(), 'cm');
    expect(findings.map((f) => [f.check, Math.round(f.sizePercent * 1000) / 1000])).toEqual([
      ['frame', 12],
      ['ratio', 6.25],
      ['leftRight', 5],
      ['change', 0.5],
    ]);
  });

  it('ranks the same check by size too', () => {
    const base = response().checks.leftRight;
    const small = { ...firstOf(base.findings), kind: 'forearm', differencePercent: 4 };
    const large = { ...firstOf(base.findings), kind: 'calf', differencePercent: 9 };
    const findings = physiqueFindings(response({ leftRight: { ...base, findings: [small, firstOf(base.findings), large] } }), 'cm');
    expect(findings.filter((f) => f.check === 'leftRight').map((f) => f.title)).toEqual(['Calf, left', 'Upper arm, left', 'Forearm, left']);
  });

  it('marks a finding whose area has an active or queued block, and no other', () => {
    const byCheck = Object.fromEntries(physiqueFindings(response(), 'cm').map((f) => [f.check, f.hasBlock]));
    expect(byCheck).toEqual({ leftRight: true, frame: false, ratio: false, change: false });
    const queued = { ...ACTIVE, status: 'queued' as const };
    const withQueued = response({
      frame: { ...response().checks.frame, findings: [{ ...firstOf(response().checks.frame.findings), focus: [{ area: 'Calves', block: queued }] }] },
    });
    expect(physiqueFindings(withQueued, 'cm').find((f) => f.check === 'frame')?.hasBlock).toBe(true);
  });

  it("puts each finding on the body map where it lags, in the lifter's unit", () => {
    const findings = physiqueFindings(response(), 'in');
    const leftRight = findings.find((f) => f.check === 'leftRight');
    expect(leftRight?.regions).toEqual(['upper_arm_left']);
    expect(leftRight?.summary).toBe('Left 15.0 in, right 15.7 in: 5.0% apart on 2026-11-02');
    expect(findings.find((f) => f.check === 'ratio')?.regions).toEqual(['shoulders']);
    expect(findings.find((f) => f.check === 'change')?.regions).toEqual(['thigh_left', 'thigh_right']);
  });

  it("gives a frame finding's predicted size in the lifter's unit in both lines (#2432)", () => {
    const frameIn = (unit: 'cm' | 'in') => physiqueFindings(response(), unit).find((f) => f.check === 'frame');
    expect(frameIn('in')?.summary).toBe('13.9 in on 2026-11-02 is 88.0% of the 15.7 in your frame predicts');
    expect(frameIn('in')?.reference).toBe('At least 90% of the size your frame predicts, 15.7 in');
    expect(frameIn('cm')?.reference).toBe('At least 90% of the size your frame predicts, 40.0 cm');
  });

  describe('a size that is the average of both sides (#2469)', () => {
    const DAY = '2026-11-02';
    const EARLIER = '2026-10-02';
    /** The response with the calf's newest sides replaced; each is recorded on the date given, or not at all. */
    const withCalf = (left: string | null, right: string | null, overrides: Partial<PhysiqueResponse['checks']> = {}) => {
      const res = response(overrides);
      const side = (date: string | null) => (date === null ? null : { date, cm: 35.2 });
      return { ...res, areas: res.areas.map((row) => (row.kind === 'calf' ? { ...row, left: side(left), right: side(right) } : row)) };
    };
    const summaryOf = (res: PhysiqueResponse, check: 'frame' | 'ratio') => physiqueFindings(res, 'cm').find((f) => f.check === check)?.summary;

    it('says so in a frame finding when both sides were measured that day', () => {
      expect(summaryOf(withCalf(DAY, DAY), 'frame')).toBe(
        '35.2 cm, the average of left and right, on 2026-11-02 is 88.0% of the 40.0 cm your frame predicts',
      );
    });

    it.each([
      ['the limb was measured once', null, null],
      ['only one side was measured that day', DAY, EARLIER],
      ['only one side was ever measured', DAY, null],
      ['both sides are from an earlier day', EARLIER, EARLIER],
    ])('says nothing when %s', (_when, left, right) => {
      expect(summaryOf(withCalf(left, right), 'frame')).toBe('35.2 cm on 2026-11-02 is 88.0% of the 40.0 cm your frame predicts');
    });

    it('says so for each area of a ratio on its own', () => {
      const base = response().checks.ratio;
      const armToCalf = { ...firstOf(base.findings), ratio: 'upper_arm_to_calf' as const, numeratorKind: 'upper_arm', denominatorKind: 'calf', numeratorCm: 39, denominatorCm: 35.2 };
      const ratio = { ...base, findings: [armToCalf] };
      expect(summaryOf(withCalf(null, null, { ratio }), 'ratio')).toMatch(/^Upper arm 39\.0 cm \(average of left and right\) to Calf 35\.2 cm: /);
      expect(summaryOf(withCalf(DAY, DAY, { ratio }), 'ratio')).toMatch(/ to Calf 35\.2 cm \(average of left and right\): /);
    });
  });

  it('says where an area is measured differently from the frame formula, and which way that shifts it (#2438)', () => {
    const base = response().checks.frame;
    const noteFor = (kind: (typeof FRAME_AREAS)[number]) =>
      physiqueFindings(response({ frame: { ...base, findings: [{ ...firstOf(base.findings), kind }] } }), 'cm').find((f) => f.check === 'frame')?.note;
    expect(noteFor('forearm')).toBe(
      'The formula was made for a forearm measured with the fist clenched. This app measures it relaxed, which is usually smaller, so the percentage may come out too low.',
    );
    expect(noteFor('neck')).toBe(
      'The formula was made for a neck measured at its narrowest point. This app measures it at the base, which is usually larger, so the percentage may come out too high.',
    );
    expect(noteFor('thigh')).toBe(
      'The formula was made for a thigh measured midway between hip and knee. This app measures it at its fullest, which is usually larger, so the percentage may come out too high.',
    );
    expect((['chest', 'flexed_upper_arm', 'calf'] as const).map(noteFor)).toEqual([null, null, null]);
    expect(physiqueFindings(response(), 'cm').filter((f) => f.check !== 'frame').map((f) => f.note)).toEqual([null, null, null]);
  });
});

describe('physiqueRegions (#2275)', () => {
  it('lists every region, each shaded by its largest finding and labelled in words', () => {
    const { regions } = physiqueView(response(), 'cm');
    expect(regions.map((r) => r.id)).toEqual(PHYSIQUE_REGIONS);
    const calf = regions.find((r) => r.id === 'calf_left');
    expect(calf?.largest?.check).toBe('frame');
    expect(calf?.text).toBe('Calf, left: 1 finding (Size against frame)');
    // Measured without a finding, and never measured: "no findings" would read as "it's fine" (#2277).
    expect(regions.find((r) => r.id === 'upper_arm_right')).toMatchObject({ measured: true, text: 'Upper arm, right: no findings' });
    expect(regions.find((r) => r.id === 'neck')).toMatchObject({ measured: false, text: 'Neck: not measured yet' });
  });

  it('counts a limb side as measured from its own value, or from a later value for the whole limb (#2277)', () => {
    const base = response({ leftRight: off, frame: off, ratio: off, change: off });
    const [arm] = base.areas;
    if (arm === undefined) throw new Error('the fixture has no area');
    const at = (date: string) => ({ date, cm: 38 });
    const measured = (area: Pick<typeof arm, 'newest' | 'left' | 'right'>) =>
      physiqueView({ ...base, areas: [{ ...arm, ...area }] }, 'cm')
        .regions.filter((r) => r.measured)
        .map((r) => r.id);
    // Also what the API sends when an older whole-limb value came before the left one: the right then
    // reads "not measured yet", a known limit (#2277, decision 9).
    expect(measured({ newest: at('2026-11-02'), left: at('2026-11-02'), right: null })).toEqual(['upper_arm_left']);
    expect(measured({ newest: at('2026-11-02'), left: null, right: null })).toEqual(['upper_arm_left', 'upper_arm_right']);
    expect(measured({ newest: at('2026-11-02'), left: at('2026-10-02'), right: null })).toEqual(['upper_arm_left', 'upper_arm_right']);
    expect(measured({ newest: null, left: null, right: null })).toEqual([]);
  });

  it('gives each region its newest sizes, by measurement and date, in the lifter’s unit (#2522)', () => {
    const base = response({ leftRight: off, frame: off, ratio: off, change: off });
    const [arm] = base.areas;
    if (arm === undefined) throw new Error('the fixture has no area');
    const at = (date: string, cm: number) => ({ date, cm });
    const none = { newest: null, left: null, right: null };
    const sizes = (areas: PhysiqueResponse['areas'], unit: 'cm' | 'in' = 'cm') =>
      Object.fromEntries(physiqueView({ ...base, areas }, unit).regions.filter((r) => r.sizes.length > 0).map((r) => [r.id, r.sizes]));

    // Each side has its own size, never the mean in `newest`; an area's two measurements are both named.
    const sided = { ...arm, newest: at('2026-11-02', 39), left: at('2026-11-02', 38), right: at('2026-11-02', 40) };
    const flexed = { ...arm, kind: 'flexed_upper_arm', newest: at('2026-11-09', 41), left: at('2026-11-09', 41), right: null };
    expect(sizes([sided, flexed])).toEqual({
      upper_arm_left: ['Upper arm, left: 38.0 cm on 2026-11-02', 'Flexed upper arm, left: 41.0 cm on 2026-11-09'],
      upper_arm_right: ['Upper arm, right: 40.0 cm on 2026-11-02'],
    });
    // A later size for the whole limb is listed first and says it has no side.
    expect(sizes([{ ...arm, newest: at('2026-11-20', 42), left: at('2026-11-02', 38), right: null }])).toEqual({
      upper_arm_left: ['Upper arm: 42.0 cm on 2026-11-20, recorded without left or right', 'Upper arm, left: 38.0 cm on 2026-11-02'],
      upper_arm_right: ['Upper arm: 42.0 cm on 2026-11-20, recorded without left or right'],
    });
    // A trunk area has no sides to mention, and one never measured has no size.
    expect(sizes([{ ...arm, ...none, kind: 'back_width', newest: at('2026-11-02', 45.72) }, { ...arm, ...none }], 'in')).toEqual({
      back: ['Back width: 18.0 in on 2026-11-02'],
    });
    // A size recorded to two decimals in the lifter's unit keeps them, as History shows it (#3366);
    // one converted from the other unit keeps one.
    expect(sizes([{ ...arm, newest: at('2026-12-30', 15.25 * 2.54), left: null, right: at('2026-12-30', 15.25 * 2.54) }], 'in')).toEqual({
      upper_arm_right: ['Upper arm, right: 15.25 in on 2026-12-30'],
    });
    expect(sizes([{ ...arm, ...none, kind: 'back_width', newest: at('2026-11-02', 38) }], 'in')).toEqual({ back: ['Back width: 15.0 in on 2026-11-02'] });
  });

  it('names the largest finding by its check, never by a percentage that differs from the finding’s own figure (#2276)', () => {
    const [first] = physiqueFindings(response(), 'cm');
    if (first === undefined) throw new Error('fixture has no findings');
    const second = { ...first, id: `${first.id}-2`, check: 'change' as const, checkLabel: 'Change over time', sizePercent: 0.1 };
    const region = physiqueRegions([first, second], new Map()).find((r) => r.id === first.regions[0]);
    expect(region?.text).toBe(`${region?.label}: 2 findings (${first.checkLabel}, Change over time)`);
    expect(region?.text).not.toMatch(/largest/);
    expect(region?.text).not.toMatch(/%/);
  });

  it('maps a limb measured once to both sides and a trunk area to itself', () => {
    expect(physiqueRegionsOf('flexed_upper_arm')).toEqual(['upper_arm_left', 'upper_arm_right']);
    expect(physiqueRegionsOf('mid_thigh', 'right')).toEqual(['thigh_right']);
    expect(physiqueRegionsOf('back_width')).toEqual(['back']);
    expect(physiqueRegionsOf('height')).toEqual([]);
  });

  it('places every area a check or the table reports on, so no finding is left off the map', () => {
    const kinds = new Set([
      ...PHYSIQUE_TABLE_AREAS,
      ...LEFT_RIGHT_KINDS,
      ...FRAME_AREAS,
      ...Object.values(PHYSIQUE_RATIOS).flatMap((r) => [r.numerator, r.denominator]),
      ...CHANGE_KINDS,
    ]);
    const unplaced = [...kinds].filter((kind) => physiqueRegionsOf(kind).length === 0);
    expect(unplaced).toEqual([]);
  });
});

describe('physiqueTableRows (#2275)', () => {
  it('gives every figure with its date', () => {
    const rows = physiqueTableRows(response(), 'cm');
    expect(rows[0]).toEqual({
      kind: 'upper_arm',
      label: 'Upper arm',
      newest: '39.0 cm, 2026-11-02 (average of left and right)',
      left: '38.0 cm, 2026-11-02',
      right: '40.0 cm, 2026-11-02',
      frame: null,
      ratios: [],
    });
    expect(rows[1]?.ratios).toEqual(['Shoulders to waist 1.50, 2026-11-02']);
    expect(rows[2]?.frame).toBe('88.0% of 40.0 cm, 2026-11-02');
  });

  // spec: rule-335
  it('says a newest size is one side when only that side was recorded on its date (#3366)', () => {
    const base = response();
    const [upperArm] = base.areas;
    if (upperArm === undefined) throw new Error('the fixture has no area');
    const arm = (left: { date: string; cm: number } | null, right: { date: string; cm: number } | null) =>
      physiqueTableRows({ ...base, areas: [{ ...upperArm, newest: { date: '2026-12-31', cm: 38.735 }, left, right }] }, 'in')[0]?.newest;
    expect(arm({ date: '2026-12-31', cm: 38.735 }, null)).toBe('15.25 in, 2026-12-31 (left only)');
    expect(arm({ date: '2026-12-01', cm: 38 }, { date: '2026-12-31', cm: 38.735 })).toBe('15.25 in, 2026-12-31 (right only)');
    // Neither side on that date: one value for the whole arm, as recorded.
    expect(arm({ date: '2026-12-01', cm: 38 }, { date: '2026-12-01', cm: 38.1 })).toBe('15.25 in, 2026-12-31');
  });
});

describe('physiqueMissing (#2275)', () => {
  it('lists each missing measurement or setting once, with every check it would turn on', () => {
    expect(physiqueMissing(response())).toEqual([
      {
        kind: 'calf',
        side: 'left',
        reason: 'not_recorded',
        isSetting: false,
        label: 'Calf, left',
        reasonText: 'Not recorded yet',
        checks: ['leftRight', 'change'],
        path: '/history?tab=measurements#measurements-heading',
      },
      {
        kind: 'windowMonths',
        side: 'none',
        reason: 'window_not_positive_whole_months',
        isSetting: true,
        label: 'Change window',
        reasonText: 'Set the window to a whole number of months in Physique settings',
        checks: ['change'],
        path: '/settings/physique',
      },
    ]);
  });

  it('sends a missing weigh-in to the weigh-in form, which the body form comes after (#2277)', () => {
    const res = response({ change: { ...off, status: 'on', missing: [{ kind: 'weight', side: 'none', reason: 'not_recorded' }] } });
    const weight = physiqueMissing(res).find((m) => m.kind === 'weight');
    if (weight === undefined) throw new Error('weight is not listed as missing');
    expect(weight.path).toBe('/history?tab=measurements#weight-heading');
    expect(missingText(weight)).toBe('No weigh-in by the end of the change window. Needed for: Change over time.');
  });

  it('says how recent a weigh-in must be at each end of the change window (#2355)', () => {
    const text = (reason: PhysiqueMissingReason) => {
      const res = response({ change: { ...off, status: 'on', missing: [{ kind: 'weight', side: 'none', reason }] } });
      return physiqueMissing(res).find((m) => m.kind === 'weight')?.reasonText;
    };
    expect(text('no_reading_near_window_end')).toBe('No weigh-in on the day of an area’s newest measurement, or in the 14 days before it');
    expect(text('no_reading_at_window_start')).toBe(
      'No weigh-in on the day of the older measurement an area’s change is counted from, or in the 14 days before it',
    );
  });

  it('labels every setting a check can name as missing as a setting, in words', () => {
    for (const kind of PHYSIQUE_SETTING_KINDS) {
      const res = response({ frame: { ...off, status: 'on', missing: [{ kind, side: 'none', reason: 'no_area_chosen' }] } });
      const view = physiqueMissing(res).find((m) => m.kind === kind);
      expect(view?.isSetting).toBe(true);
      expect(view?.label).toMatch(/^[A-Z][a-z]+( [a-z]+)*$/);
    }
  });
});

describe('physiqueView (#2275)', () => {
  it('always carries the not-a-health-assessment line, and the professional line only above a 10% gap', () => {
    expect(physiqueView(response(), 'cm').notes).toEqual([PHYSIQUE_NOT_A_HEALTH_ASSESSMENT]);
    const base = response().checks.leftRight;
    const big = response({ leftRight: { ...base, findings: [{ ...firstOf(base.findings), differencePercent: 11 }] } });
    expect(physiqueView(big, 'cm').notes).toEqual([PHYSIQUE_NOT_A_HEALTH_ASSESSMENT, PHYSIQUE_PROFESSIONAL_NOTE]);
  });

  it('adds the professional line for a measured gap above 10% even when the threshold is higher or the check is off (#2276)', () => {
    const base = response();
    const [arm, ...rest] = base.areas;
    if (arm === undefined) throw new Error('the fixture has no area');
    // 34 against 40: 15% apart, measured on one date.
    const wide = { ...arm, left: { date: '2026-11-02', cm: 34 }, right: { date: '2026-11-02', cm: 40 } };
    const highThreshold = { ...base.checks.leftRight, findings: [] };
    for (const leftRight of [highThreshold, off]) {
      const res = { ...response({ leftRight }), areas: [wide, ...rest] };
      expect(physiqueView(res, 'cm').notes).toEqual([PHYSIQUE_NOT_A_HEALTH_ASSESSMENT, PHYSIQUE_PROFESSIONAL_NOTE]);
    }
    // A 15% gap whose sides were measured on different dates isn't a comparison, so no line.
    const apart = { ...wide, left: { date: '2026-10-02', cm: 34 } };
    expect(physiqueView({ ...response({ leftRight: off }), areas: [apart, ...rest] }, 'cm').notes).toEqual([
      PHYSIQUE_NOT_A_HEALTH_ASSESSMENT,
    ]);
  });

  it('shows no findings when every check is off', () => {
    const view = physiqueView(response({ leftRight: off, frame: off, ratio: off, change: off }), 'cm');
    expect(view.findings).toEqual([]);
    expect(view.regions.every((r) => r.largest === null)).toBe(true);
  });
});

describe('what web and mobile both say and open (#2277)', () => {
  const missing = { kind: 'calf', side: 'left' as const, reason: 'not_recorded' as const };
  const setting = { kind: 'areas', side: 'none' as const, reason: 'no_area_chosen' as const };
  const on = { status: 'on' as const, unavailableReason: null, findings: [], missing: [] };

  it('says each check’s state in page order', () => {
    const view = physiqueView(
      response({
        frame: { ...off, status: 'unavailable', unavailableReason: 'no frame reference' },
        ratio: off,
        change: { ...on, missing: [missing] },
      }),
      'cm',
    );
    expect(view.checks).toEqual([
      { id: 'leftRight', label: 'Left and right', text: 'On, 1 finding' },
      { id: 'frame', label: 'Size against frame', text: 'Unavailable: no frame reference' },
      { id: 'ratio', label: 'Ratio between areas', text: 'Off in Physique settings' },
      {
        id: 'change',
        label: 'Change over time',
        text: 'On, no findings so far; What’s missing lists what it still needs',
      },
    ]);
  });

  it.each([
    ['nothing', [], ''],
    ['a measurement', [missing], ' Some checks need more measurements first; they’re listed under What’s missing, at the end of this page.'],
    ['a setting', [setting], ' Some checks need a setting changed first; they’re listed under What’s missing, at the end of this page.'],
    ['both', [missing, setting], ' Some checks need a measurement or a setting first; they’re listed under What’s missing, at the end of this page.'],
  ])('with no findings, names what is missing: %s', (_name, items, more) => {
    const view = physiqueView(response({ leftRight: { ...on, missing: items }, frame: off, ratio: off, change: off }), 'cm');
    expect(view.noFindingsText).toBe(`No findings: nothing the checks could compare is outside the limits set in Physique settings.${more}`);
  });

  it('links a finding to focus setup, encoding what goes in the address', () => {
    expect(startFocusPath('Quads')).toBe('/programs/focus?area=Quads');
    expect(startFocusPath('A & B')).toBe('/programs/focus?area=A%20%26%20B');
    expect(focusBlockPath('b/1')).toBe('/programs/focus?block=b%2F1');
  });

  it('says whether the block an area already has is running or queued', () => {
    expect(focusBlockText('Biceps', ACTIVE)).toBe('Biceps already has a focus block, running Dec 1 – Dec 31, 2026.');
    expect(focusBlockText('Biceps', { ...ACTIVE, status: 'queued' })).toContain('queued Dec 1');
  });

  it('draws every area on a figure, the lifter’s left on the viewer’s right in front and on the left from behind', () => {
    const front = physiqueFigureShapes('front');
    const back = physiqueFigureShapes('back');
    expect(new Set([...front, ...back].map((s) => s.region))).toEqual(new Set(PHYSIQUE_REGIONS));
    const x = (shapes: typeof front, region: string) => shapes.find((s) => s.region === region)?.x;
    expect(x(front, 'thigh_left')).toBeGreaterThan(60);
    expect(x(back, 'thigh_left')).toBeLessThan(60);
  });

  it('splits a source line at its web addresses, leaving the sentence’s own punctuation out of them', () => {
    expect(sourceParts('See https://example.org/a. And https://example.org/b.c, too.')).toEqual([
      { text: 'See ', isUrl: false },
      { text: 'https://example.org/a', isUrl: true },
      { text: '. And ', isUrl: false },
      { text: 'https://example.org/b.c', isUrl: true },
      { text: ', too.', isUrl: false },
    ]);
    expect(sourceParts('Tape.')).toEqual([{ text: 'Tape.', isUrl: false }]);
  });
});
