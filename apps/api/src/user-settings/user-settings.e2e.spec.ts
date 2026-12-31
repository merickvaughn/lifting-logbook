import 'reflect-metadata';
import {
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { createTestApp } from '../testing/create-test-app';

// Regression coverage for #1029: GET/PATCH /users/me/settings 500'd with no DATABASE_URL
// because the controller injected PrismaService directly (null in this in-memory jest
// environment — see jest.env.setup.js) instead of resolving IUserSettingsRepository
// through the repository factory like the other factory-backed controllers (e.g.
// BodyWeightController). This suite runs the way `npm run dev -w @lifting-logbook/api`
// does with no DATABASE_URL set: the in-memory adapters, not a Prisma mock.
describe('User Settings HTTP (e2e, in-memory adapters)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  const authFor = (token: string) => ({ authorization: `Bearer ${token}` });

  const get = (url: string, token: string) =>
    app.getHttpAdapter().getInstance().inject({ method: 'GET', url, headers: authFor(token) });

  const patchJson = (url: string, token: string, body: unknown) =>
    app.getHttpAdapter().getInstance().inject({
      method: 'PATCH',
      url,
      headers: { 'content-type': 'application/json', ...authFor(token) },
      payload: JSON.stringify(body),
    });

  it('GET /users/me/settings returns 401 without auth', async () => {
    const res = await app
      .getHttpAdapter()
      .getInstance()
      .inject({ method: 'GET', url: '/users/me/settings' });
    expect(res.statusCode).toBe(401);
  });

  it('GET /users/me/settings returns empty settings for a fresh user without a database', async () => {
    const res = await get('/users/me/settings', 'settings-fresh-user');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      activeProgram: null,
      workoutSchedule: null,
      defaultWeightIncrement: null,
      unit: null,
      lengthUnit: 'in',
      defaultProgression: null,
      bodyFatFormula: null,
      midThighDistanceCm: 15.24,
      phaseSuggestionDays: 14,
      complianceGoal: 90,
    });
  });

  it('PATCH /users/me/settings persists a patch without a database and GET reflects it', async () => {
    const token = 'settings-roundtrip-user';

    const patched = await patchJson('/users/me/settings', token, {
      activeProgram: '5-3-1',
      unit: 'kg',
      defaultWeightIncrement: 0.625,
      workoutSchedule: { type: 'fixed', days: [0, 2, 4] },
      defaultProgression: { type: 'double', repsLow: 8, repsHigh: 12 },
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json()).toEqual({
      activeProgram: '5-3-1',
      workoutSchedule: { type: 'fixed', days: [0, 2, 4] },
      defaultWeightIncrement: 0.625,
      unit: 'kg',
      lengthUnit: 'cm',
      defaultProgression: { type: 'double', increment: null, repsLow: 8, repsHigh: 12 },
      bodyFatFormula: null,
      midThighDistanceCm: 15,
      phaseSuggestionDays: 14,
      complianceGoal: 90,
    });

    const fetched = await get('/users/me/settings', token);
    expect(fetched.statusCode).toBe(200);
    expect(fetched.json()).toEqual(patched.json());
  });

  it('PATCH /users/me/settings clears a field with an explicit null', async () => {
    const token = 'settings-clear-user';

    // Assert the setup write actually landed — otherwise a broken setup PATCH would still
    // leave `unit` at its already-null default, and the clear assertion below would pass
    // without ever exercising a clear.
    const set = await patchJson('/users/me/settings', token, { unit: 'kg' });
    expect(set.statusCode).toBe(200);
    expect(set.json().unit).toBe('kg');

    const cleared = await patchJson('/users/me/settings', token, { unit: null });
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json().unit).toBeNull();
  });

  describe('lengthUnit (#1865)', () => {
    it('reads in for an lb lifter, cm for a kg lifter and in with no unit set, while unset', async () => {
      expect((await get('/users/me/settings', 'settings-length-none')).json().lengthUnit).toBe('in');
      expect((await patchJson('/users/me/settings', 'settings-length-lb', { unit: 'lbs' })).json().lengthUnit).toBe('in');
      expect((await patchJson('/users/me/settings', 'settings-length-kg', { unit: 'kg' })).json().lengthUnit).toBe('cm');
    });

    it('returns a chosen length unit on the next read, and follows the weight unit again once cleared', async () => {
      const token = 'settings-length-chosen';
      await patchJson('/users/me/settings', token, { unit: 'lbs' });
      expect((await patchJson('/users/me/settings', token, { lengthUnit: 'cm' })).statusCode).toBe(200);
      expect((await get('/users/me/settings', token)).json()).toMatchObject({ unit: 'lbs', lengthUnit: 'cm' });
      await patchJson('/users/me/settings', token, { lengthUnit: null });
      expect((await get('/users/me/settings', token)).json().lengthUnit).toBe('in');
    });

    it('refuses a length unit other than in or cm', async () => {
      expect((await patchJson('/users/me/settings', 'settings-length-bad', { lengthUnit: 'mm' })).statusCode).toBe(400);
    });
  });

  describe('bodyFatFormula (#2071)', () => {
    it('is blank until chosen, returns the choice on the next read, and clears', async () => {
      const token = 'settings-body-fat-formula';
      expect((await get('/users/me/settings', token)).json().bodyFatFormula).toBeNull();
      expect((await patchJson('/users/me/settings', token, { bodyFatFormula: 'female' })).statusCode).toBe(200);
      expect((await get('/users/me/settings', token)).json().bodyFatFormula).toBe('female');
      await patchJson('/users/me/settings', token, { unit: 'kg' });
      expect((await get('/users/me/settings', token)).json().bodyFatFormula).toBe('female');
      await patchJson('/users/me/settings', token, { bodyFatFormula: null });
      expect((await get('/users/me/settings', token)).json().bodyFatFormula).toBeNull();
    });

    it('refuses a formula other than male or female', async () => {
      expect((await patchJson('/users/me/settings', 'settings-formula-bad', { bodyFatFormula: 'other' })).statusCode).toBe(400);
    });
  });

  describe('midThighDistanceCm (#2272)', () => {
    it('reads 6 in (15.24 cm) or 15 cm by length unit while unset, returns a chosen distance, and clears', async () => {
      const token = 'settings-mid-thigh';
      expect((await get('/users/me/settings', token)).json().midThighDistanceCm).toBe(15.24);
      expect((await patchJson('/users/me/settings', 'settings-mid-thigh-kg', { unit: 'kg' })).json().midThighDistanceCm).toBe(15);
      expect((await patchJson('/users/me/settings', token, { midThighDistanceCm: 18 })).statusCode).toBe(200);
      expect((await get('/users/me/settings', token)).json().midThighDistanceCm).toBe(18);
      await patchJson('/users/me/settings', token, { midThighDistanceCm: null });
      expect((await get('/users/me/settings', token)).json().midThighDistanceCm).toBe(15.24);
    });

    it('refuses a distance outside 5 to 30 cm, or not a number', async () => {
      for (const midThighDistanceCm of [4.9, 30.1, '15']) {
        expect((await patchJson('/users/me/settings', 'settings-mid-thigh-bad', { midThighDistanceCm })).statusCode).toBe(400);
      }
    });
  });

  // spec: requirement-321
  describe('complianceGoal (#3339)', () => {
    it('reads 90 while unset, returns a chosen goal from 1 to 100, and clears back to 90', async () => {
      const token = 'settings-compliance-goal';
      expect((await get('/users/me/settings', token)).json().complianceGoal).toBe(90);
      for (const complianceGoal of [1, 100, 75]) {
        expect((await patchJson('/users/me/settings', token, { complianceGoal })).json().complianceGoal).toBe(complianceGoal);
      }
      expect((await get('/users/me/settings', token)).json().complianceGoal).toBe(75);
      await patchJson('/users/me/settings', token, { complianceGoal: null });
      expect((await get('/users/me/settings', token)).json().complianceGoal).toBe(90);
    });

    it('refuses a goal outside 1 to 100, a fraction, or not a number', async () => {
      for (const complianceGoal of [0, 101, 50.5, '90']) {
        expect((await patchJson('/users/me/settings', 'settings-compliance-goal-bad', { complianceGoal })).statusCode).toBe(400);
      }
    });
  });

  describe('phaseSuggestionDays (#2478)', () => {
    it('reads 14 while unset, returns a chosen look-ahead including 0, and clears back to 14', async () => {
      const token = 'settings-phase-days';
      expect((await get('/users/me/settings', token)).json().phaseSuggestionDays).toBe(14);
      expect((await patchJson('/users/me/settings', token, { phaseSuggestionDays: 0 })).json().phaseSuggestionDays).toBe(0);
      expect((await patchJson('/users/me/settings', token, { phaseSuggestionDays: 45 })).statusCode).toBe(200);
      expect((await get('/users/me/settings', token)).json().phaseSuggestionDays).toBe(45);
      await patchJson('/users/me/settings', token, { phaseSuggestionDays: null });
      expect((await get('/users/me/settings', token)).json().phaseSuggestionDays).toBe(14);
    });

    it('refuses a look-ahead outside 0 to 60, a fraction, or not a number', async () => {
      for (const phaseSuggestionDays of [-1, 61, 1.5, '14']) {
        expect((await patchJson('/users/me/settings', 'settings-phase-days-bad', { phaseSuggestionDays })).statusCode).toBe(400);
      }
    });
  });

  // Regression coverage for #1034: the schedule-shape check used to hang off a placeholder
  // `_shape` property, which made `_shape` a whitelisted key whose own value nothing
  // validated — so an arbitrary blob under it was accepted, stored and returned on every GET.
  it('PATCH /users/me/settings rejects an extra key inside workoutSchedule', async () => {
    const token = 'settings-extra-key-user';

    const res = await patchJson('/users/me/settings', token, {
      workoutSchedule: { type: 'fixed', days: [0, 2], _shape: { blob: 'x'.repeat(1024) } },
    });
    expect(res.statusCode).toBe(400);

    const fetched = await get('/users/me/settings', token);
    expect(fetched.json().workoutSchedule).toBeNull();
  });

  // The rest timer's settings follow the lifter between devices (#962).
  describe('/users/me/settings/timer', () => {
    const putJson = (token: string, body: unknown) =>
      app.getHttpAdapter().getInstance().inject({
        method: 'PUT',
        url: '/users/me/settings/timer',
        headers: { 'content-type': 'application/json', ...authFor(token) },
        payload: JSON.stringify(body),
      });

    it('returns null settings for a lifter who never saved any', async () => {
      const res = await get('/users/me/settings/timer', 'timer-settings-fresh');
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ settings: null });
    });

    it('stores normalized settings that the next read returns', async () => {
      const token = 'timer-settings-roundtrip';
      const res = await putJson(token, {
        settings: { preset: 'Heavy day', overrides: { Squat: { restWork: 360, bogus: 1 }, Bench: {} }, junk: true },
      });
      expect(res.statusCode).toBe(200);
      const { settings } = res.json();
      // Normalized: the unknown field and the override that narrowed to nothing are gone.
      expect(settings.preset).toBe('Heavy day');
      expect(settings.overrides).toEqual({ Squat: { restWork: 360 } });
      expect(settings).not.toHaveProperty('junk');
      expect(settings.presets).toHaveProperty('Standard');
      expect((await get('/users/me/settings/timer', token)).json()).toEqual({ settings });
    });

    it('refuses a body whose settings are not an object', async () => {
      expect((await putJson('timer-settings-bad', { settings: 'x' })).statusCode).toBe(400);
      expect((await putJson('timer-settings-bad', {})).statusCode).toBe(400);
      expect((await get('/users/me/settings/timer', 'timer-settings-bad')).json()).toEqual({ settings: null });
    });

    it('refuses settings over the size cap, storing nothing', async () => {
      const overrides = Object.fromEntries(
        Array.from({ length: 1200 }, (_, i) => [`Lift number ${i}`, { restWork: 90 }]),
      );
      const res = await putJson('timer-settings-big', { settings: { overrides } });
      expect(res.statusCode).toBe(400);
      expect((await get('/users/me/settings/timer', 'timer-settings-big')).json()).toEqual({ settings: null });
    });
  });
});
