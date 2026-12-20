import {
  CHANGE_KINDS,
  DEFAULT_PHYSIQUE_SETTINGS,
  FRAME_AREAS,
  FRAME_FEMALE_UNAVAILABLE_REASON,
  FRAME_REFERENCE_SOURCE,
  PHYSIQUE_FOCUS_AREAS,
  POPULAR_CONVENTION_LABEL,
  POPULAR_RATIO_CONVENTIONS,
  type PhysiqueReading,
  type PhysiqueSettings,
  analyzePhysique,
  changeCheck,
  changeWeightRange,
  correctedArmMuscleCircumferenceCm,
  correctedMidThighMuscleCircumferenceCm,
  frameCheck,
  frameReferenceCm,
  getMeasurementKind,
  leftRightCheck,
  monthsBefore,
  physiqueFocusAreas,
  ratioCheck,
} from '../../../src/measurements';
import type { MeasurementSide } from '../../../src/measurements';

const r = (date: string, kind: string, value: number, side: MeasurementSide = 'none', unit = 'cm'): PhysiqueReading => ({
  date,
  kind,
  side,
  value,
  unit,
});

const D = DEFAULT_PHYSIQUE_SETTINGS;

describe('measurement-to-focus-area mapping (#2274, proposal section 4)', () => {
  // The proposal's section 4 table, row by row.
  it.each([
    ['shoulders', ['Shoulders']],
    ['back_width', ['Back']],
    ['chest', ['Chest']],
    ['upper_arm', ['Biceps', 'Triceps']],
    ['flexed_upper_arm', ['Biceps', 'Triceps']],
    ['forearm', ['Forearms']],
    ['mid_thigh', ['Quads', 'Hamstrings']],
    ['thigh', ['Quads', 'Hamstrings']],
    ['calf', ['Calves']],
    ['hips', ['Glutes']],
  ])('maps every measurement kind with a focus area as the table does: %s', (kind, areas) => {
    expect(physiqueFocusAreas(kind)).toEqual(areas);
  });

  it('maps Natural waist to no focus area', () => {
    expect(physiqueFocusAreas('natural_waist')).toEqual([]);
  });

  it('holds exactly the table rows, each a catalog kind', () => {
    expect(Object.keys(PHYSIQUE_FOCUS_AREAS).sort()).toEqual(
      ['back_width', 'calf', 'chest', 'flexed_upper_arm', 'forearm', 'hips', 'mid_thigh', 'natural_waist', 'shoulders', 'thigh', 'upper_arm'],
    );
    for (const kind of Object.keys(PHYSIQUE_FOCUS_AREAS)) expect(getMeasurementKind(kind)).toBeDefined();
    expect(physiqueFocusAreas('wrist')).toEqual([]);
  });
});

describe('fat corrections (#2274)', () => {
  // Gurney and Jelliffe 1973 (Am J Clin Nutr 26:912), arm muscle circumference = arm − π × triceps
  // skinfold. By hand: arm 30 cm, skinfold 12 mm = 1.2 cm → 30 − 3.14159265 × 1.2 = 30 − 3.769911 = 26.230089.
  it('matches a worked example of the corrected arm muscle circumference (Gurney and Jelliffe 1973)', () => {
    expect(correctedArmMuscleCircumferenceCm(30, 12)).toBeCloseTo(26.230089, 6);
  });

  // The labelled extension: the same geometry with the thigh skinfold. 55 cm, 20 mm → 55 − π × 2 = 48.716815.
  it('applies the same geometry to mid-thigh as an extension', () => {
    expect(correctedMidThighMuscleCircumferenceCm(55, 20)).toBeCloseTo(48.716815, 6);
  });

  it('returns null rather than throwing for unusable values', () => {
    expect(correctedArmMuscleCircumferenceCm(Number.NaN, 12)).toBeNull();
    expect(correctedArmMuscleCircumferenceCm(30, 0)).toBeNull();
    // 1 cm − π × 8 mm is negative.
    expect(correctedArmMuscleCircumferenceCm(1, 8)).toBeNull();
  });
});

describe('left versus right check (#2274)', () => {
  // Upper arm left 38, right 40 on one date: (40 − 38) / 40 = 5% of the larger side.
  const gap = [r('2026-03-01', 'upper_arm', 38, 'left'), r('2026-03-01', 'upper_arm', 40, 'right')];
  // 39.5 against 40: 0.5 / 40 = 1.25%.
  const even = [r('2026-03-01', 'upper_arm', 39.5, 'left'), r('2026-03-01', 'upper_arm', 40, 'right')];

  it('flags sides that differ by more than the threshold', () => {
    const result = leftRightCheck(gap, D.leftRight);
    expect(result.status).toBe('on');
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      kind: 'upper_arm',
      date: '2026-03-01',
      leftCm: 38,
      rightCm: 40,
      smallerSide: 'left',
      thresholdPercent: 3,
      focusAreas: ['Biceps', 'Triceps'],
    });
    expect(result.findings[0]?.differencePercent).toBeCloseTo(5, 10);
    expect(result.findings[0]?.reference).toContain('3%');
    expect(result.findings[0]?.source).toContain('1 to 2%');
    expect(result.findings[0]?.source).toContain('the default clears that');
  });

  it('names the default it replaced, not the tape-error reasoning, when the lifter set the threshold (#2276)', () => {
    const result = leftRightCheck(gap, { ...D.leftRight, thresholdPercent: 4 });
    expect(result.findings[0]?.reference).toContain('4%');
    expect(result.findings[0]?.source).toMatch(/^Your setting; the default is 3%\./);
    expect(result.findings[0]?.source).not.toContain('the default clears that');
  });

  it('does not flag sides within the threshold', () => {
    const result = leftRightCheck(even, D.leftRight);
    expect(result.comparisons).toHaveLength(1);
    expect(result.comparisons[0]?.differencePercent).toBeCloseTo(1.25, 10);
    expect(result.findings).toEqual([]);
  });

  it('uses the newest date with both sides', () => {
    const result = leftRightCheck([...gap, r('2026-04-01', 'upper_arm', 39.5, 'left'), r('2026-04-01', 'upper_arm', 40, 'right')], D.leftRight);
    expect(result.comparisons[0]?.date).toBe('2026-04-01');
    expect(result.findings).toEqual([]);
  });

  it('changes its findings when the threshold changes or the check is off', () => {
    expect(leftRightCheck(even, { enabled: true, thresholdPercent: 1 }).findings).toHaveLength(1);
    expect(leftRightCheck(gap, { enabled: true, thresholdPercent: 6 }).findings).toEqual([]);
    const off = leftRightCheck(gap, { enabled: false, thresholdPercent: 3 });
    expect(off.status).toBe('off');
    expect(off.findings).toEqual([]);
  });

  it('returns no finding with missing data and names what is missing', () => {
    const result = leftRightCheck(
      [
        r('2026-03-01', 'upper_arm', 38, 'left'),
        r('2026-03-01', 'calf', 38, 'left'),
        r('2026-03-02', 'calf', 39, 'right'),
      ],
      D.leftRight,
    );
    expect(result.findings).toEqual([]);
    expect(result.missing).toEqual(
      expect.arrayContaining([
        { kind: 'upper_arm', side: 'right', reason: 'not_recorded' },
        { kind: 'calf', side: 'left', reason: 'not_on_one_date' },
        { kind: 'calf', side: 'right', reason: 'not_on_one_date' },
        { kind: 'forearm', side: 'left', reason: 'not_recorded' },
        { kind: 'forearm', side: 'right', reason: 'not_recorded' },
      ]),
    );
    expect(result.missing).not.toContainEqual(expect.objectContaining({ kind: 'upper_arm', side: 'left' }));
  });
});

describe('frame check (#2274, Casey Butt)', () => {
  // The source's own worked example: "our 5'9" trainee with 7.0" wrists and 8.7" ankles", sizes
  // printed to 0.1 in (https://web.archive.org/web/20150811031821/http://www.weightrainer.net/potential.html).
  it.each([
    ['chest', '46.6'],
    ['flexed_upper_arm', '17.0'],
    ['forearm', '13.6'],
    ['neck', '16.5'],
    ['thigh', '24.5'],
    ['calf', '16.4'],
  ] as const)("reproduces the source's worked example for %s (#2350)", (area, inches) => {
    const source = { heightCm: 69 * 2.54, wristCm: 7 * 2.54, ankleCm: 8.7 * 2.54 };
    expect(((frameReferenceCm(area, source) ?? 0) / 2.54).toFixed(1)).toBe(inches);
  });

  // The source prints only 0.1 in, so this holds each coefficient to its four decimals. Frame in
  // inches: wrist 7, ankle 9, height 70. By hand from the source's formulas:
  //   chest            = 1.6817 × 7 + 1.3759 × 9 + 0.3314 × 70 = 11.7719 + 12.3831 + 23.198 = 47.353
  //   flexed upper arm = 1.2033 × 7 + 0.1236 × 70 = 8.4231 + 8.652 = 17.0751
  //   forearm          = 0.9626 × 7 + 0.0989 × 70 = 6.7382 + 6.923 = 13.6612
  //   neck             = 1.1424 × 7 + 0.1236 × 70 = 7.9968 + 8.652 = 16.6488
  //   thigh            = 1.3868 × 9 + 0.1805 × 70 = 12.4812 + 12.635 = 25.1162
  //   calf             = 0.9298 × 9 + 0.1210 × 70 = 8.3682 + 8.47 = 16.8382
  const frameCm = { heightCm: 70 * 2.54, wristCm: 7 * 2.54, ankleCm: 9 * 2.54 };

  it.each([
    ['chest', 47.353],
    ['flexed_upper_arm', 17.0751],
    ['forearm', 13.6612],
    ['neck', 16.6488],
    ['thigh', 25.1162],
    ['calf', 16.8382],
  ] as const)('matches the formula worked by hand for %s', (area, inches) => {
    expect((frameReferenceCm(area, frameCm) ?? 0) / 2.54).toBeCloseTo(inches, 4);
  });

  const frameReadings = [
    r('2026-01-01', 'height', 70, 'none', 'in'),
    r('2026-01-01', 'wrist', 7, 'none', 'in'),
    r('2026-01-01', 'ankle', 9, 'none', 'in'),
  ];
  const chestOn: PhysiqueSettings['frame'] = { ...D.frame, areas: { ...D.frame.areas, chest: true } };

  it('ships every area off by default, so the default analysis has no frame findings and says no area is chosen', () => {
    for (const area of FRAME_AREAS) expect(D.frame.areas[area]).toBe(false);
    const result = analyzePhysique({ readings: [...frameReadings, r('2026-03-01', 'chest', 30, 'none', 'in')], formula: 'male' });
    // On, unlike a check the lifter turned off, with the reason it compares nothing.
    expect(result.frame.status).toBe('on');
    expect(result.frame.missing).toEqual([{ kind: 'areas', side: 'none', reason: 'no_area_chosen' }]);
    expect(result.frame.findings).toEqual([]);
    expect(FRAME_REFERENCE_SOURCE).toContain('https://web.archive.org/web/20150811031821/http://www.weightrainer.net/potential.html');
    expect(FRAME_REFERENCE_SOURCE).toContain('most people never reach');
  });

  // Chest 40 in against 47.353 in: 84.47%, under 90%.
  it('flags an area below the share of its frame reference', () => {
    const result = frameCheck([...frameReadings, r('2026-03-01', 'chest', 40, 'none', 'in')], chestOn, 'male');
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({ kind: 'chest', focusAreas: ['Chest'], thresholdSharePercent: 90 });
    expect(result.findings[0]?.sharePercent).toBeCloseTo((40 / 47.353) * 100, 3);
    expect(result.findings[0]?.source).toBe(FRAME_REFERENCE_SOURCE);
    // No size: core doesn't know the lifter's unit, so the view model adds it (#2432).
    expect(result.findings[0]?.reference).toBe('At least 90% of the size your frame predicts');
  });

  // Chest 45 in: 95.03%.
  it('does not flag an area at or above the share', () => {
    const result = frameCheck([...frameReadings, r('2026-03-01', 'chest', 45, 'none', 'in')], chestOn, 'male');
    expect(result.comparisons).toHaveLength(1);
    expect(result.findings).toEqual([]);
  });

  it('changes its findings when the share changes or the check is off', () => {
    const readings = [...frameReadings, r('2026-03-01', 'chest', 40, 'none', 'in')];
    expect(frameCheck(readings, { ...chestOn, sharePercent: 80 }, 'male').findings).toEqual([]);
    expect(frameCheck(readings, { ...chestOn, enabled: false }, 'male').status).toBe('off');
  });

  it('is unavailable with the female formula and says the reference was derived from men', () => {
    const result = frameCheck([...frameReadings, r('2026-03-01', 'chest', 30, 'none', 'in')], chestOn, 'female');
    expect(result.status).toBe('unavailable');
    expect(result.unavailableReason).toBe(FRAME_FEMALE_UNAVAILABLE_REASON);
    expect(result.unavailableReason).toContain('men');
    expect(result.findings).toEqual([]);
    expect(analyzePhysique({ readings: [], formula: 'female' }).frame.status).toBe('unavailable');
  });

  it('returns no finding with missing data and names what is missing', () => {
    const result = frameCheck(
      [r('2026-01-01', 'height', 70, 'none', 'in'), r('2026-01-01', 'wrist', 7, 'none', 'in')],
      { ...D.frame, areas: { ...D.frame.areas, chest: true, flexed_upper_arm: true } },
      null,
    );
    expect(result.findings).toEqual([]);
    expect(result.missing).toEqual([
      { kind: 'ankle', side: 'none', reason: 'not_recorded' },
      { kind: 'chest', side: 'none', reason: 'not_recorded' },
      { kind: 'flexed_upper_arm', side: 'none', reason: 'not_recorded' },
    ]);
  });
});

describe('ratio check (#2274)', () => {
  // Shoulders 120 cm, waist 80 cm: 1.5.
  const readings = [r('2026-03-01', 'shoulders', 120), r('2026-03-01', 'natural_waist', 80)];

  it('reports a ratio with no finding when no band is set', () => {
    const result = ratioCheck(readings, D.ratio);
    const ratio = result.comparisons.find((c) => c.ratio === 'shoulders_to_waist');
    expect(ratio).toMatchObject({ value: 1.5, band: null, flagged: false, outside: null });
    expect(result.findings).toEqual([]);
  });

  it('flags a ratio below a lifter-set band, offering the first area', () => {
    const result = ratioCheck(readings, { enabled: true, bands: { shoulders_to_waist: { min: 1.6, max: 1.7 } } });
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({ ratio: 'shoulders_to_waist', outside: 'below', bandEnd: 1.6, focusAreas: ['Shoulders'] });
    expect(result.findings[0]?.reference).toContain('1.6 to 1.7');
  });

  it('does not flag a ratio inside a lifter-set band', () => {
    expect(ratioCheck(readings, { enabled: true, bands: { shoulders_to_waist: { min: 1.4, max: 1.7 } } }).findings).toEqual([]);
  });

  // Upper arm 40, calf 36: 1.111, above a band of at most 1.05, so the calf is offered.
  it('offers the second area when the ratio is above the band', () => {
    const result = ratioCheck([r('2026-03-01', 'upper_arm', 40), r('2026-03-01', 'calf', 36)], {
      enabled: true,
      bands: { upper_arm_to_calf: { max: 1.05 } },
    });
    expect(result.findings[0]).toMatchObject({ ratio: 'upper_arm_to_calf', outside: 'above', bandEnd: 1.05, focusAreas: ['Calves'] });
  });

  // 1.5 is outside an inverted band of 1.6 to 1.4 and below a NaN minimum's band, were they used.
  it('treats an inverted band or a non-finite end as unset', () => {
    for (const band of [{ min: 1.6, max: 1.4 }, { min: Number.NaN, max: 1.4 }, { min: 1.6, max: Number.POSITIVE_INFINITY }]) {
      const result = ratioCheck(readings, { enabled: true, bands: { shoulders_to_waist: band } });
      expect(result.findings).toEqual([]);
      expect(result.comparisons.find((c) => c.ratio === 'shoulders_to_waist')).toMatchObject({ band: null, outside: null });
    }
  });

  it('turns off', () => {
    const result = ratioCheck(readings, { enabled: false, bands: { shoulders_to_waist: { min: 1.6 } } });
    expect(result.status).toBe('off');
    expect(result.findings).toEqual([]);
  });

  it('has no default band, only popular conventions labelled as having no scientific source', () => {
    expect(D.ratio.bands).toEqual({});
    expect(POPULAR_RATIO_CONVENTIONS.shoulders_to_waist).toEqual({ value: 1.618, label: POPULAR_CONVENTION_LABEL });
    expect(POPULAR_CONVENTION_LABEL).toContain('no scientific source');
  });

  it('returns no finding with missing data and names what is missing', () => {
    const result = ratioCheck(
      [r('2026-03-01', 'shoulders', 120), r('2026-03-01', 'upper_arm', 40), r('2026-03-02', 'calf', 38)],
      { enabled: true, bands: { shoulders_to_waist: { min: 1.6 } } },
    );
    expect(result.findings).toEqual([]);
    expect(result.missing).toEqual(
      expect.arrayContaining([
        { kind: 'natural_waist', side: 'none', reason: 'not_recorded' },
        { kind: 'upper_arm', side: 'none', reason: 'not_on_one_date' },
        { kind: 'calf', side: 'none', reason: 'not_on_one_date' },
        { kind: 'mid_thigh', side: 'none', reason: 'not_recorded' },
      ]),
    );
    // Listed once even though two ratios need it.
    expect(result.missing.filter((m) => m.kind === 'natural_waist')).toHaveLength(1);
  });
});

describe('change over time check (#2274)', () => {
  const weights = [r('2026-01-01', 'weight', 80, 'none', 'kg'), r('2026-04-01', 'weight', 81, 'none', 'kg')];

  // Calf 38 → 38.2 over three months: 0.2 / 38 = 0.526%, under 1%, with weight 80 → 81 kg.
  const slow = [...weights, r('2026-01-01', 'calf', 38), r('2026-04-01', 'calf', 38.2)];
  // Calf 38 → 38.6: 1.579%.
  const growing = [...weights, r('2026-01-01', 'calf', 38), r('2026-04-01', 'calf', 38.6)];

  it('flags an area that grew less than the threshold while body weight rose', () => {
    const result = changeCheck(slow, D.change);
    const calf = result.findings.find((c) => c.kind === 'calf');
    expect(calf).toMatchObject({
      side: 'none',
      startDate: '2026-01-01',
      endDate: '2026-04-01',
      fatCorrection: 'none',
      bodyWeightHeldOrRose: true,
      focusAreas: ['Calves'],
    });
    expect(calf?.changePercent).toBeCloseTo((0.2 / 38) * 100, 6);
    expect(calf?.source).toContain('Raw size');
  });

  it('does not flag an area that grew by the threshold', () => {
    const result = changeCheck(growing, D.change);
    expect(result.comparisons.find((c) => c.kind === 'calf')?.changePercent).toBeCloseTo((0.6 / 38) * 100, 6);
    expect(result.findings).toEqual([]);
  });

  it('does not flag slow growth while body weight fell', () => {
    const fell = [r('2026-01-01', 'weight', 82, 'none', 'kg'), r('2026-04-01', 'weight', 80, 'none', 'kg'), r('2026-01-01', 'calf', 38), r('2026-04-01', 'calf', 38.2)];
    const result = changeCheck(fell, D.change);
    expect(result.comparisons[0]?.bodyWeightHeldOrRose).toBe(false);
    expect(result.findings).toEqual([]);
  });

  it('changes its findings when the threshold or window changes or the check is off', () => {
    expect(changeCheck(slow, { ...D.change, thresholdPercent: 0.5 }).findings).toEqual([]);
    const sixMonths = changeCheck(slow, { ...D.change, windowMonths: 6 });
    expect(sixMonths.findings).toEqual([]);
    expect(sixMonths.missing).toContainEqual({ kind: 'calf', side: 'none', reason: 'no_reading_at_window_start' });
    expect(changeCheck(slow, { ...D.change, enabled: false }).status).toBe('off');
  });

  // Upper arm 35 → 35.1 cm (raw 0.29%, would flag) while the triceps skinfold fell 12 → 10 mm.
  // Gurney and Jelliffe 1973: 35 − π × 1.2 = 31.230089; 35.1 − π × 1.0 = 31.958407;
  // change 0.728318 / 31.230089 = 2.332%, so no finding.
  it('uses the fat-corrected arm size where the triceps skinfold was taken on both dates', () => {
    const readings = [
      ...weights,
      r('2026-01-01', 'upper_arm', 35),
      r('2026-04-01', 'upper_arm', 35.1),
      r('2026-01-01', 'skinfold_triceps', 12, 'none', 'mm'),
      r('2026-04-01', 'skinfold_triceps', 10, 'none', 'mm'),
    ];
    const arm = changeCheck(readings, D.change).comparisons.find((c) => c.kind === 'upper_arm');
    expect(arm?.fatCorrection).toBe('published');
    expect(arm?.startCm).toBeCloseTo(31.230089, 6);
    expect(arm?.endCm).toBeCloseTo(31.958407, 6);
    expect(arm?.changePercent).toBeCloseTo(2.332, 3);
    expect(arm?.flagged).toBe(false);
    expect(arm?.source).toContain('Gurney and Jelliffe 1973');
  });

  it('labels the mid-thigh correction as an extension', () => {
    const readings = [
      ...weights,
      r('2026-01-01', 'mid_thigh', 55, 'left'),
      r('2026-04-01', 'mid_thigh', 55.1, 'left'),
      r('2026-01-01', 'skinfold_thigh', 20, 'none', 'mm'),
      r('2026-04-01', 'skinfold_thigh', 20, 'none', 'mm'),
    ];
    const thigh = changeCheck(readings, D.change).comparisons.find((c) => c.kind === 'mid_thigh');
    expect(thigh).toMatchObject({ side: 'left', fatCorrection: 'extension', focusAreas: ['Quads', 'Hamstrings'] });
    expect(thigh?.source).toContain('extension');
  });

  it('compares raw sizes when the skinfold is on one date only', () => {
    const readings = [...weights, r('2026-01-01', 'upper_arm', 35), r('2026-04-01', 'upper_arm', 35.1), r('2026-04-01', 'skinfold_triceps', 10, 'none', 'mm')];
    expect(changeCheck(readings, D.change).comparisons[0]?.fatCorrection).toBe('none');
  });

  it('returns no finding with missing data and names what is missing', () => {
    const noWeight = changeCheck([r('2026-01-01', 'calf', 38), r('2026-04-01', 'calf', 38)], D.change);
    expect(noWeight.findings).toEqual([]);
    expect(noWeight.missing).toContainEqual({ kind: 'weight', side: 'none', reason: 'not_recorded' });
    const short = changeCheck([...weights, r('2026-03-01', 'calf', 38), r('2026-04-01', 'calf', 38)], D.change);
    expect(short.findings).toEqual([]);
    expect(short.missing).toContainEqual({ kind: 'calf', side: 'none', reason: 'no_reading_at_window_start' });
    expect(short.missing).toContainEqual({ kind: 'shoulders', side: 'none', reason: 'not_recorded' });
  });

  // Zero would start the window on its end date and compare a reading with itself: 0% change, flagged.
  it.each([0, -3, 1.5, Number.NaN])('makes no comparison with a window of %p months, and says why', (windowMonths) => {
    const result = changeCheck(slow, { ...D.change, windowMonths });
    expect(result.status).toBe('on');
    expect(result.comparisons).toEqual([]);
    expect(result.missing).toEqual([{ kind: 'windowMonths', side: 'none', reason: 'window_not_positive_whole_months' }]);
  });

  // The only weigh-in predates the window, so it would stand for weight at both ends and "held".
  it('never lets one weigh-in stand for both ends of the window', () => {
    const result = changeCheck([r('2025-06-01', 'weight', 80, 'none', 'kg'), r('2026-01-01', 'calf', 38), r('2026-04-01', 'calf', 38.2)], D.change);
    expect(result.comparisons).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(result.missing).toContainEqual({ kind: 'weight', side: 'none', reason: 'no_reading_near_window_end' });
  });

  describe('how old the weigh-in at each end of the window may be (#2355)', () => {
    const tape = [r('2026-01-01', 'calf', 38), r('2026-04-01', 'calf', 38.2)];
    const check = (...weighIns: string[]) =>
      changeCheck([...weighIns.map((date) => r(date, 'weight', 80, 'none', 'kg')), ...tape], D.change);
    const weightMissing = (result: ReturnType<typeof check>) => result.missing.filter((m) => m.kind === 'weight').map((m) => m.reason);

    // Weigh-ins on 1 and 2 January say nothing about weight up to 1 April.
    it('needs a weigh-in near the window end, not only one newer than the start', () => {
      const result = check('2026-01-01', '2026-01-02');
      expect(result.findings).toEqual([]);
      expect(result.comparisons).toEqual([]);
      expect(weightMissing(result)).toEqual(['no_reading_near_window_end']);
    });

    // 18 March is 14 days before 1 April, and 18 December is 14 days before 1 January.
    it('still flags with each weigh-in 14 days before its end of the window', () => {
      const result = check('2025-12-18', '2026-03-18');
      expect(result.findings.map((f) => f.kind)).toEqual(['calf']);
      expect(weightMissing(result)).toEqual([]);
    });

    it('makes no comparison with a weigh-in 15 days before either end, and says which', () => {
      const oldEnd = check('2025-12-18', '2026-03-17');
      expect(oldEnd.comparisons).toEqual([]);
      expect(weightMissing(oldEnd)).toEqual(['no_reading_near_window_end']);
      const oldStart = check('2025-12-17', '2026-03-18');
      expect(oldStart.comparisons).toEqual([]);
      expect(weightMissing(oldStart)).toEqual(['no_reading_at_window_start']);
    });

    it('lists both ends at once when neither has a recent weigh-in', () => {
      expect(weightMissing(check('2025-06-01'))).toEqual(['no_reading_near_window_end', 'no_reading_at_window_start']);
    });
  });

  it('names weight as not recorded when every weigh-in is after the end date', () => {
    const result = changeCheck([r('2026-05-01', 'weight', 80, 'none', 'kg'), r('2026-01-01', 'calf', 38), r('2026-04-01', 'calf', 38.2)], D.change);
    expect(result.findings).toEqual([]);
    expect(result.missing).toContainEqual({ kind: 'weight', side: 'none', reason: 'not_recorded' });
  });

  it('follows every area with a focus area, and not the waist', () => {
    expect(CHANGE_KINDS).not.toContain('natural_waist');
    expect(CHANGE_KINDS).toContain('back_width');
  });

  describe('the weigh-ins it can use (#2275)', () => {
    // Calf on two dates three months apart, upper arm on two others, then a long weigh-in history.
    const tape = [
      r('2026-01-01', 'calf', 38),
      r('2026-04-01', 'calf', 38.2),
      r('2025-10-10', 'upper_arm', 40, 'left'),
      r('2026-02-20', 'upper_arm', 40.1, 'left'),
    ];
    const daily: PhysiqueReading[] = [];
    for (let day = Date.UTC(2024, 0, 1); day <= Date.UTC(2026, 11, 14); day += 86_400_000 * 3) {
      daily.push(r(new Date(day).toISOString().slice(0, 10), 'weight', 80 + (day % 7), 'none', 'kg'));
    }

    it('spans the earliest window start to the latest window end', () => {
      expect(changeWeightRange(tape, D.change)).toEqual({ from: '2025-10-10', to: '2026-04-01' });
      expect(changeWeightRange([...tape, ...daily], D.change)).toEqual({ from: '2025-10-10', to: '2026-04-01' });
    });

    it('is null when the check uses no weigh-in', () => {
      expect(changeWeightRange(tape, { ...D.change, enabled: false })).toBeNull();
      expect(changeWeightRange(tape, { ...D.change, windowMonths: 0 })).toBeNull();
      expect(changeWeightRange([r('2026-03-01', 'calf', 38), r('2026-04-01', 'calf', 38)], D.change)).toBeNull();
    });

    it('gives the same comparisons and missing list from the weigh-ins in range and the newest on or before it', () => {
      const range = changeWeightRange(tape, D.change);
      if (range === null) throw new Error('the fixture has a window');
      const before = daily.filter((w) => w.date <= range.from).slice(-1);
      const bounded = [...before, ...daily.filter((w) => w.date >= range.from && w.date <= range.to)];
      expect(bounded.length).toBeLessThan(daily.length / 4);
      for (const settings of [D.change, { ...D.change, windowMonths: 4 }, { ...D.change, windowMonths: 2 }]) {
        const boundedRange = changeWeightRange(tape, settings);
        if (boundedRange === null) throw new Error('the fixture has a window');
        const weights = [
          ...daily.filter((w) => w.date <= boundedRange.from).slice(-1),
          ...daily.filter((w) => w.date >= boundedRange.from && w.date <= boundedRange.to),
        ];
        const full = changeCheck([...tape, ...daily], settings);
        expect(full.comparisons.length).toBeGreaterThan(0);
        expect(changeCheck([...tape, ...weights], settings)).toEqual(full);
      }
    });
  });

  it('moves a date back by whole months, clamping to the month end', () => {
    expect(monthsBefore('2026-04-01', 3)).toBe('2026-01-01');
    expect(monthsBefore('2026-05-31', 3)).toBe('2026-02-28');
    expect(monthsBefore('2026-02-15', 3)).toBe('2025-11-15');
  });
});

describe('analyzePhysique (#2274)', () => {
  it('runs the four checks with the cited defaults', () => {
    expect(D.leftRight.thresholdPercent).toBe(3);
    expect(D.frame.sharePercent).toBe(90);
    expect(D.change).toEqual({ enabled: true, thresholdPercent: 1, windowMonths: 3 });
    const result = analyzePhysique({
      readings: [r('2026-03-01', 'upper_arm', 38, 'left'), r('2026-03-01', 'upper_arm', 40, 'right')],
      formula: 'male',
    });
    expect(result.leftRight.findings).toHaveLength(1);
    expect(Object.keys(result)).toEqual(['leftRight', 'frame', 'ratio', 'change']);
  });

  it('never throws on unusable readings, and ignores them', () => {
    const junk = [
      r('2026-03-01', 'upper_arm', Number.NaN, 'left'),
      r('2026-03-01', 'upper_arm', 40, 'right', 'furlongs'),
      r('2026-03-01', 'chest', -5),
      r('not-a-date', 'calf', 38),
      r('2026-02-30', 'forearm', 30),
      r('2026-04-01T00:00:00Z', 'forearm', 30),
      // Usable weigh-ins: an unusable date read as the newest would be compared with itself and flag.
      r('2026-01-01', 'weight', 80, 'none', 'kg'),
      r('2026-04-01', 'weight', 81, 'none', 'kg'),
    ];
    const allOn: PhysiqueSettings = {
      ...D,
      frame: { ...D.frame, areas: { chest: true, flexed_upper_arm: true, forearm: true, neck: true, thigh: true, calf: true } },
    };
    expect(() => analyzePhysique({ readings: junk, formula: null, settings: allOn })).not.toThrow();
    const result = analyzePhysique({ readings: junk, formula: null, settings: allOn });
    expect(result.leftRight.findings).toEqual([]);
    expect(result.leftRight.missing).toContainEqual({ kind: 'upper_arm', side: 'left', reason: 'not_recorded' });
    expect(result.change.findings).toEqual([]);
    expect(result.change.comparisons).toEqual([]);
    // The readings with unusable dates are dropped, so those areas were never recorded.
    expect(result.change.missing).toContainEqual({ kind: 'calf', side: 'none', reason: 'not_recorded' });
    expect(result.change.missing).toContainEqual({ kind: 'forearm', side: 'none', reason: 'not_recorded' });
  });
});
