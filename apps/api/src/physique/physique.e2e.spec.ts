import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DEFAULT_PHYSIQUE_SETTINGS, defaultFocusPool } from '@lifting-logbook/core';
import type { BodyFatHistoryResponse, PhysiqueResponse, PhysiqueSettingsResponse } from '@lifting-logbook/types';
import { createTestApp } from '../testing/create-test-app';
import { measurementClient } from '../testing/measurement-client';

// GET /physique and the Physique settings on the in-memory adapters (#2275). Row-level security is
// physique.db.e2e.spec.ts; logs and spans are physique-redaction.e2e.spec.ts.
describe('Physique HTTP (e2e, in-memory adapters, #2275)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  const TODAY = '2026-12-14';
  let lifters = 0;
  const newLifter = () => {
    const client = measurementClient(app, `physique-e2e-${++lifters}`);
    const physique = async () => {
      const res = await client.send('GET', `/physique?today=${TODAY}`);
      expect(res.statusCode).toBe(200);
      return res.json() as PhysiqueResponse;
    };
    const patchSettings = (body: unknown, today = TODAY) => client.send('PATCH', `/users/me/settings/physique?today=${today}`, body);
    return { ...client, physique, patchSettings };
  };

  /** Upper arms 5% apart: a left/right finding at the 3% default, none at 6%. */
  const armsApart = (a: ReturnType<typeof newLifter>) =>
    a.put('2026-12-01', [
      { kind: 'upper_arm', side: 'left', value: 38, unit: 'cm' },
      { kind: 'upper_arm', side: 'right', value: 40, unit: 'cm' },
    ]);

  it('finds a left/right gap past the threshold, and changing the threshold changes the findings', async () => {
    const a = newLifter();
    expect((await armsApart(a)).statusCode).toBe(204);
    const before = await a.physique();
    expect(before.checks.leftRight.findings).toEqual([
      expect.objectContaining({ kind: 'upper_arm', smallerSide: 'left', thresholdPercent: 3 }),
    ]);
    expect(before.checks.leftRight.findings[0]?.differencePercent).toBeCloseTo(5, 10);

    expect((await a.patchSettings({ settings: { leftRight: { thresholdPercent: 6 } } })).statusCode).toBe(200);
    const after = await a.physique();
    expect(after.settings.leftRight.thresholdPercent).toBe(6);
    expect(after.checks.leftRight.findings).toEqual([]);
  });

  it('returns no finding for a check turned off', async () => {
    const a = newLifter();
    await armsApart(a);
    expect((await a.patchSettings({ settings: { leftRight: { enabled: false } } })).statusCode).toBe(200);
    const res = await a.physique();
    expect(res.checks.leftRight).toEqual({ status: 'off', unavailableReason: null, findings: [], missing: [] });
    // Back to every default.
    expect((await a.patchSettings({ settings: null })).statusCode).toBe(200);
    expect((await a.physique()).checks.leftRight.findings).toHaveLength(1);
  });

  it('with too few measurements, returns no finding and names the measurements each check needs', async () => {
    const a = newLifter();
    await a.put('2026-12-01', [{ kind: 'upper_arm', side: 'left', value: 38, unit: 'cm' }]);
    await a.put('2026-12-02', [{ kind: 'shoulders', value: 120, unit: 'cm' }]);
    const res = await a.physique();
    for (const check of Object.values(res.checks)) expect(check.findings).toEqual([]);
    expect(res.checks.leftRight.missing).toEqual(
      expect.arrayContaining([{ kind: 'upper_arm', side: 'right', reason: 'not_recorded' }]),
    );
    expect(res.checks.leftRight.missing).not.toContainEqual(expect.objectContaining({ kind: 'upper_arm', side: 'left' }));
    expect(res.checks.ratio.missing).toEqual(
      expect.arrayContaining([{ kind: 'natural_waist', side: 'none', reason: 'not_recorded' }]),
    );
    // The frame check is on with every area off by default: it names the setting.
    expect(res.checks.frame.missing).toEqual([{ kind: 'areas', side: 'none', reason: 'no_area_chosen' }]);
  });

  it('offers the focus areas of a finding, with an active block on one of them', async () => {
    const a = newLifter();
    await armsApart(a);
    const block = await a.send('POST', `/focus/blocks?today=${TODAY}`, {
      area: 'Biceps',
      period: 'monthly',
      align: 'calendar',
      start: '2026-12-01',
      selection: 'rules',
      overlap: 'reduce',
      progression: 'double',
      timer: { prep: 10, set: 40, rest: 45 },
      onEnd: 'prompt',
      nextArea: null,
      pool: defaultFocusPool('Biceps'),
    });
    expect(block.statusCode).toBe(201);
    const id = (block.json() as { id: string }).id;
    const res = await a.physique();
    expect(res.checks.leftRight.findings[0]?.focus).toEqual([
      { area: 'Biceps', block: { id, status: 'active', rangeStart: '2026-12-01', rangeEnd: '2026-12-31' } },
      { area: 'Triceps', block: null },
    ]);
  });

  it('serves the all-areas table with each figure dated', async () => {
    const a = newLifter();
    await armsApart(a);
    const row = (await a.physique()).areas.find((r) => r.kind === 'upper_arm');
    expect(row).toMatchObject({
      newest: { date: '2026-12-01', cm: 39 },
      left: { date: '2026-12-01', cm: 38 },
      right: { date: '2026-12-01', cm: 40 },
    });
  });

  it('refuses a request without today, and settings outside their limits, with the API error body', async () => {
    const a = newLifter();
    const noToday = await a.send('GET', '/physique');
    expect(noToday.statusCode).toBe(400);
    expect(noToday.json()).toMatchObject({ statusCode: 400, error: 'Bad Request', message: expect.stringContaining('today') });
    const bad = await a.patchSettings({ settings: { leftRight: { thresholdPercent: 0 } } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json()).toMatchObject({ statusCode: 400, error: 'Bad Request', message: expect.stringContaining('leftRight.thresholdPercent') });
    expect((await a.patchSettings({ settings: { frame: { areas: { wings: true } } } })).statusCode).toBe(400);
    expect((await a.patchSettings({ age: 12 })).statusCode).toBe(400);
    expect((await a.patchSettings({ age: 30.5 })).statusCode).toBe(400);
    expect((await a.physique()).settings).toEqual(DEFAULT_PHYSIQUE_SETTINGS);
  });

  it('refuses a settings save with nothing in it, and saves nothing (#2275)', async () => {
    const a = newLifter();
    const empty = await a.patchSettings({});
    expect(empty.statusCode).toBe(400);
    expect(empty.json()).toMatchObject({ statusCode: 400, message: 'Send age, settings, maintenanceRange or a mix of them' });
    expect((await a.send('GET', '/users/me/settings/physique')).json()).toEqual({
      age: null,
      ageSetOn: null,
      settings: DEFAULT_PHYSIQUE_SETTINGS,
      maintenanceRange: null,
    });
  });

  it('finds slow growth from the weigh-ins at the window ends, those before the window included (#2275)', async () => {
    const a = newLifter();
    // Weigh-ins long before, at, inside and after the calf's window of 2026-06-01 to 2026-09-01.
    for (const [date, weight] of [
      ['2025-01-01', 70],
      ['2026-05-20', 80],
      ['2026-07-15', 80.5],
      ['2026-08-25', 81],
      ['2026-11-01', 75],
    ] as const) {
      expect((await a.put(date, [{ kind: 'weight', value: weight, unit: 'kg' }])).statusCode).toBe(204);
    }
    await a.put('2026-06-01', [{ kind: 'calf', value: 38, unit: 'cm' }]);
    await a.put('2026-09-01', [{ kind: 'calf', value: 38.2, unit: 'cm' }]);
    const { checks } = await a.physique();
    // The start weigh-in is 2026-05-20, before the window's first date, and the end one 2026-08-25.
    expect(checks.change.findings).toEqual([
      expect.objectContaining({ kind: 'calf', startDate: '2026-06-01', endDate: '2026-09-01', startWeightKg: 80, endWeightKg: 81 }),
    ]);
  });

  it('finds no slow growth from a weigh-in long before the window end, and says one is missing (#2355)', async () => {
    const a = newLifter();
    for (const date of ['2026-06-01', '2026-06-02']) await a.put(date, [{ kind: 'weight', value: 80, unit: 'kg' }]);
    await a.put('2026-06-01', [{ kind: 'calf', value: 38, unit: 'cm' }]);
    await a.put('2026-09-01', [{ kind: 'calf', value: 38.2, unit: 'cm' }]);
    const { checks } = await a.physique();
    expect(checks.change.findings).toEqual([]);
    expect(checks.change.missing).toContainEqual({ kind: 'weight', side: 'none', reason: 'no_reading_near_window_end' });
  });

  it('reads a weigh-in on the window start once, not twice (#2275)', async () => {
    const a = newLifter();
    // A weigh-in on the calf window's first date is both in the range read and the newest on or
    // before its start; it must reach the analysis once.
    await a.put('2026-06-01', [
      { kind: 'weight', value: 80, unit: 'kg' },
      { kind: 'calf', value: 38, unit: 'cm' },
    ]);
    await a.put('2026-09-01', [
      { kind: 'weight', value: 81, unit: 'kg' },
      { kind: 'calf', value: 38.2, unit: 'cm' },
    ]);
    const log = jest.spyOn(Logger.prototype, 'log');
    try {
      await a.physique();
      const counts = log.mock.calls.find((call) => call[1] === 'Physique read')?.[0];
      // Two calf readings and two weigh-ins.
      expect(counts).toMatchObject({ readings: 4 });
    } finally {
      log.mockRestore();
    }
  });

  // spec: requirement-245
  describe('maintenance range (#2874)', () => {
    const readRange = async (a: ReturnType<typeof newLifter>) =>
      ((await a.send('GET', '/users/me/settings/physique')).json() as PhysiqueSettingsResponse).maintenanceRange;

    it('round-trips a range in lb and in kg as entered, leaves it alone on other saves, and clears it', async () => {
      const a = newLifter();
      const lb = await a.patchSettings({ maintenanceRange: { bottom: 160, top: 175, unit: 'lbs' } });
      expect(lb.statusCode).toBe(200);
      expect((lb.json() as PhysiqueSettingsResponse).maintenanceRange).toEqual({ bottom: 160, top: 175, unit: 'lbs' });
      expect(await readRange(a)).toEqual({ bottom: 160, top: 175, unit: 'lbs' });

      // Stored as entered: no conversion and no rounding.
      await a.patchSettings({ maintenanceRange: { bottom: 72.575, top: 79.38, unit: 'kg' } });
      expect(await readRange(a)).toEqual({ bottom: 72.575, top: 79.38, unit: 'kg' });

      // Age and settings saves leave the range as it was.
      await a.patchSettings({ age: 34, settings: { change: { windowMonths: 6 } } });
      expect(await readRange(a)).toEqual({ bottom: 72.575, top: 79.38, unit: 'kg' });

      expect((await a.patchSettings({ maintenanceRange: null })).statusCode).toBe(200);
      expect(await readRange(a)).toBeNull();
    });

    it.each([
      ['a bottom above the top', { bottom: 175, top: 160, unit: 'lbs' }, 'The bottom must be below the top.'],
      ['a bottom equal to the top', { bottom: 170, top: 170, unit: 'lbs' }, 'The bottom must be below the top.'],
      ['a bottom under 20 lb', { bottom: 19.5, top: 175, unit: 'lbs' }, 'The bottom must be a weight from 20 lbs to 1000 lbs.'],
      ['a top over 1000 lb', { bottom: 160, top: 1000.5, unit: 'lbs' }, 'The top must be a weight from 20 lbs to 1000 lbs.'],
      ['a top over 1000 lb in kg', { bottom: 70, top: 500, unit: 'kg' }, 'The top must be a weight from 9.08 kg to 453.59 kg.'],
      // 9.07 kg is 19.996 lb: under the bound, so refused, and the message names 9.08.
      ['a bottom under 20 lb in kg', { bottom: 9.07, top: 80, unit: 'kg' }, 'The bottom must be a weight from 9.08 kg to 453.59 kg.'],
    ])('refuses %s with 400 and the reason, and saves nothing', async (_name, range, message) => {
      const a = newLifter();
      await a.patchSettings({ maintenanceRange: { bottom: 160, top: 175, unit: 'lbs' } });
      const res = await a.patchSettings({ maintenanceRange: range });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ statusCode: 400, error: 'Bad Request', message });
      expect(await readRange(a)).toEqual({ bottom: 160, top: 175, unit: 'lbs' });
    });

    it.each([
      ['only a bottom', { bottom: 160, unit: 'lbs' }],
      ['only a top', { top: 175, unit: 'lbs' }],
      ['no unit', { bottom: 160, top: 175 }],
      ['a unit that is not a weight unit', { bottom: 160, top: 175, unit: 'st' }],
      ['an edge that is not a number', { bottom: '160', top: 175, unit: 'lbs' }],
      ['a range that is not an object', 'from 160 to 175'],
    ])('refuses %s with 400', async (_name, range) => {
      const a = newLifter();
      const res = await a.patchSettings({ maintenanceRange: range });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ statusCode: 400, error: 'Bad Request' });
      expect(await readRange(a)).toBeNull();
    });

    it("keeps each lifter's range to them: another lifter reads none and setting theirs leaves it alone", async () => {
      const a = newLifter();
      const b = newLifter();
      await a.patchSettings({ maintenanceRange: { bottom: 160, top: 175, unit: 'lbs' } });
      expect(await readRange(b)).toBeNull();
      await b.patchSettings({ maintenanceRange: { bottom: 60, top: 65, unit: 'kg' } });
      await b.patchSettings({ maintenanceRange: null });
      expect(await readRange(a)).toEqual({ bottom: 160, top: 175, unit: 'lbs' });
      expect(await readRange(b)).toBeNull();
    });
  });

  it('stores the age with the day it was set, and clears both together', async () => {
    const a = newLifter();
    const empty = await a.send('GET', '/users/me/settings/physique');
    expect(empty.json()).toEqual({ age: null, ageSetOn: null, settings: DEFAULT_PHYSIQUE_SETTINGS, maintenanceRange: null });
    const set = await a.patchSettings({ age: 34 }, '2026-12-13');
    expect(set.statusCode).toBe(200);
    expect(set.json()).toMatchObject({ age: 34, ageSetOn: '2026-12-13' });
    expect((await a.send('PATCH', '/users/me/settings/physique', { age: 35 })).statusCode).toBe(400);
    // Settings alone leave the age as it was.
    await a.patchSettings({ settings: { change: { windowMonths: 6 } } });
    const both = (await a.send('GET', '/users/me/settings/physique')).json() as PhysiqueSettingsResponse;
    expect(both).toMatchObject({ age: 34, ageSetOn: '2026-12-13' });
    expect(both.settings.change.windowMonths).toBe(6);
    expect((await a.patchSettings({ age: null })).json()).toMatchObject({ age: null, ageSetOn: null });
  });

  it('serves Jackson-Pollock seven-site body fat beside the other calculated methods once the age is set', async () => {
    const a = newLifter();
    expect((await a.send('PATCH', '/users/me/settings', { bodyFatFormula: 'male' })).statusCode).toBe(200);
    // Seven sites summing to 100 mm: 14.6346% at age 30 (Jackson and Pollock 1978, Siri 1961).
    await a.put('2026-12-01', [
      { kind: 'skinfold_chest', value: 10, unit: 'mm' },
      { kind: 'skinfold_midaxillary', value: 12, unit: 'mm' },
      { kind: 'skinfold_triceps', value: 14, unit: 'mm' },
      { kind: 'skinfold_subscapular', value: 16, unit: 'mm' },
      { kind: 'skinfold_abdomen', value: 20, unit: 'mm' },
      { kind: 'skinfold_suprailiac', value: 15, unit: 'mm' },
      { kind: 'skinfold_thigh', value: 13, unit: 'mm' },
    ]);
    const history = async () => (await a.send('GET', '/measurements/body-fat?method=jackson_pollock_7')).json() as BodyFatHistoryResponse;
    expect((await history()).readings).toEqual([]);
    await a.patchSettings({ age: 30 });
    const read = await history();
    expect(read.methods).toEqual(['jackson_pollock_7']);
    expect(read.readings).toHaveLength(1);
    expect(read.readings[0]).toMatchObject({ date: '2026-12-01', method: 'jackson_pollock_7', calculated: true });
    expect(read.readings[0]?.percent).toBeCloseTo(14.6346, 4);
  });
});
