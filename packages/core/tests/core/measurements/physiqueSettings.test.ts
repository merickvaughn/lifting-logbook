import {
  DEFAULT_PHYSIQUE_SETTINGS,
  PHYSIQUE_SOURCE_KINDS,
  PHYSIQUE_TABLE_AREAS,
  type PhysiqueReading,
  analyzePhysique,
  getMeasurementKind,
  parsePhysiqueSettings,
  physiqueAreaTable,
  storedPhysiqueSettings,
} from '../../../src/measurements';

const r = (date: string, kind: string, value: number, side: PhysiqueReading['side'] = 'none'): PhysiqueReading => ({
  date,
  kind,
  side,
  value,
  unit: 'cm',
});

describe('parsePhysiqueSettings (#2275)', () => {
  it('fills every field left out with its default', () => {
    expect(parsePhysiqueSettings({})).toEqual({ settings: DEFAULT_PHYSIQUE_SETTINGS, problem: null });
    const parsed = parsePhysiqueSettings({ leftRight: { thresholdPercent: 5 }, frame: { areas: { calf: true } } });
    expect(parsed.settings?.leftRight).toEqual({ enabled: true, thresholdPercent: 5 });
    expect(parsed.settings?.frame.areas).toEqual({ ...DEFAULT_PHYSIQUE_SETTINGS.frame.areas, calf: true });
    expect(parsed.settings?.change).toEqual(DEFAULT_PHYSIQUE_SETTINGS.change);
  });

  it('returns fresh objects, so changing the result never changes the defaults', () => {
    const parsed = parsePhysiqueSettings({});
    if (parsed.settings === null) throw new Error(parsed.problem);
    parsed.settings.frame.areas.chest = true;
    expect(DEFAULT_PHYSIQUE_SETTINGS.frame.areas.chest).toBe(false);
  });

  it('keeps a ratio band, and drops one with neither end', () => {
    const parsed = parsePhysiqueSettings({ ratio: { bands: { shoulders_to_waist: { min: 1.4 }, chest_to_waist: {} } } });
    expect(parsed.settings?.ratio.bands).toEqual({ shoulders_to_waist: { min: 1.4 } });
  });

  it.each([
    [{ leftRight: { thresholdPercent: 0 } }, /leftRight.thresholdPercent must be a number from 0.5 to 50/],
    [{ leftRight: { thresholdPercent: '3' } }, /leftRight.thresholdPercent/],
    [{ frame: { sharePercent: 101 } }, /frame.sharePercent/],
    [{ frame: { areas: { biceps: true } } }, /frame.areas.biceps is not a setting/],
    [{ frame: { enabled: 'yes' } }, /frame.enabled must be true or false/],
    [{ change: { windowMonths: 2.5 } }, /change.windowMonths must be a whole number/],
    [{ change: { windowMonths: 0 } }, /change.windowMonths/],
    [{ ratio: { bands: { shoulders_to_waist: { min: 2, max: 1 } } } }, /min must not be above/],
    [{ ratio: { bands: { waist_to_hips: { min: 1 } } } }, /ratio.bands.waist_to_hips is not a setting/],
    [{ extra: true }, /settings.extra is not a setting/],
    [[], /settings must be an object/],
  ])('refuses %j', (value, problem) => {
    const parsed = parsePhysiqueSettings(value);
    expect(parsed.settings).toBeNull();
    expect(parsed.problem).toMatch(problem);
  });

  it('reads stored settings that no longer parse, or none, as every default', () => {
    expect(storedPhysiqueSettings(null)).toEqual(DEFAULT_PHYSIQUE_SETTINGS);
    expect(storedPhysiqueSettings({ leftRight: { thresholdPercent: -1 } })).toEqual(DEFAULT_PHYSIQUE_SETTINGS);
    expect(storedPhysiqueSettings({ leftRight: { thresholdPercent: 4 } }).leftRight.thresholdPercent).toBe(4);
  });
});

describe('physiqueAreaTable (#2275)', () => {
  const readings = [
    r('2026-01-01', 'upper_arm', 38, 'left'),
    r('2026-01-01', 'upper_arm', 40, 'right'),
    r('2026-03-01', 'upper_arm', 41, 'right'),
    r('2026-03-01', 'calf', 39),
    r('2026-02-01', 'natural_waist', 80),
    r('2026-02-01', 'shoulders', 120),
  ];
  const analysis = analyzePhysique({ readings, formula: 'male' });
  const rows = physiqueAreaTable(readings, analysis);
  const row = (kind: string) => rows.find((x) => x.kind === kind);

  it('lists every table area once, in order', () => {
    expect(rows.map((x) => x.kind)).toEqual(PHYSIQUE_TABLE_AREAS);
  });

  it("gives each side's newest value and the newest date's size, each with its date", () => {
    expect(row('upper_arm')).toMatchObject({
      newest: { date: '2026-03-01', cm: 41 },
      left: { date: '2026-01-01', cm: 38 },
      right: { date: '2026-03-01', cm: 41 },
      focusAreas: ['Biceps', 'Triceps'],
    });
    expect(row('neck')).toMatchObject({ newest: null, left: null, right: null, frame: null, ratios: [] });
  });

  it('carries the ratios an area is part of', () => {
    expect(row('shoulders')?.ratios).toEqual([{ ratio: 'shoulders_to_waist', date: '2026-02-01', value: 1.5 }]);
    expect(row('natural_waist')?.ratios.map((x) => x.ratio)).toEqual(['shoulders_to_waist']);
  });

  it('carries the frame reference when the frame check compared the area', () => {
    const framed = [...readings, r('2026-01-01', 'height', 180), r('2026-01-01', 'ankle', 22)];
    const settings = { ...DEFAULT_PHYSIQUE_SETTINGS, frame: { ...DEFAULT_PHYSIQUE_SETTINGS.frame, areas: { ...DEFAULT_PHYSIQUE_SETTINGS.frame.areas, calf: true } } };
    const table = physiqueAreaTable(framed, analyzePhysique({ readings: framed, formula: 'male', settings }));
    expect(table.find((x) => x.kind === 'calf')?.frame).toMatchObject({ date: '2026-03-01' });
    expect(table.find((x) => x.kind === 'calf')?.frame?.referenceCm).toBeGreaterThan(0);
  });
});

describe('PHYSIQUE_SOURCE_KINDS (#2275)', () => {
  it('names catalog kinds only, including weight and the correcting skinfolds', () => {
    for (const kind of PHYSIQUE_SOURCE_KINDS) expect([kind, getMeasurementKind(kind) !== undefined]).toEqual([kind, true]);
    expect(PHYSIQUE_SOURCE_KINDS).toEqual(expect.arrayContaining(['weight', 'height', 'wrist', 'ankle', 'skinfold_triceps', 'skinfold_thigh']));
  });
});
