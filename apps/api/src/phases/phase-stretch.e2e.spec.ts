import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PhaseStretchResponse, PhasesOnDateResponse } from '@lifting-logbook/types';
import { injectPage } from '../testing/macrocycle-id';
import { createTestApp } from '../testing/create-test-app';

describe('Diet and training phases HTTP (e2e, in-memory adapters, #1562)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  /** Each test takes its own user, since the in-memory factory keeps a bundle per user. */
  const as = (user: string) => (method: string, url: string, body?: unknown) =>
    injectPage(app, {
      method: method as 'GET',
      url,
      headers:
        body === undefined
          ? { authorization: `Bearer ${user}` }
          : { 'content-type': 'application/json', authorization: `Bearer ${user}` },
      ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
    });

  async function add(request: ReturnType<typeof as>, body: Record<string, unknown>): Promise<PhaseStretchResponse> {
    const res = await request('POST', '/phases', body);
    expect(res.statusCode).toBe(201);
    return res.json() as PhaseStretchResponse;
  }

  it('keeps Maintenance in both settings over the same dates, each read as its own setting', async () => {
    const user = as('phase-maintenance');
    await add(user, { setting: 'diet', phase: 'maintenance', startDate: '2026-03-01', endDate: '2026-03-31' });
    await add(user, { setting: 'training', phase: 'maintenance', startDate: '2026-03-01', endDate: '2026-03-31' });
    const on = (await user('GET', '/phases/on/2026-03-15')).json() as PhasesOnDateResponse;
    expect(on.diet).toMatchObject({ setting: 'diet', phase: 'maintenance' });
    expect(on.training).toMatchObject({ setting: 'training', phase: 'maintenance' });
  });

  it('refuses an overlap within a setting with a 409 naming the stretch, and allows one across settings', async () => {
    const user = as('phase-overlap');
    await add(user, { setting: 'diet', phase: 'cut', startDate: '2026-01-05', endDate: '2026-03-31' });
    const clash = await user('POST', '/phases', { setting: 'diet', phase: 'bulk', startDate: '2026-03-01' });
    expect(clash.statusCode).toBe(409);
    expect(clash.json()).toMatchObject({ code: 'phase-stretch-overlap' });
    expect((clash.json() as { message: string }).message).toContain('cut stretch from 2026-01-05 to 2026-03-31');
    const across = await user('POST', '/phases', { setting: 'training', phase: 'strength', startDate: '2026-03-01' });
    expect(across.statusCode).toBe(201);
  });

  it('ends an open stretch the day before a new one of its setting starts', async () => {
    const user = as('phase-auto-end');
    const cut = await add(user, { setting: 'diet', phase: 'cut', startDate: '2026-01-05' });
    expect(cut.endDate).toBeNull();
    await add(user, { setting: 'diet', phase: 'bulk', startDate: '2026-04-01' });
    const list = (await user('GET', '/phases')).json() as PhaseStretchResponse[];
    expect(list.map((s) => [s.phase, s.startDate, s.endDate])).toEqual([
      ['cut', '2026-01-05', '2026-03-31'],
      ['bulk', '2026-04-01', null],
    ]);
  });

  it('takes a past date', async () => {
    const user = as('phase-past');
    await add(user, { setting: 'training', phase: 'peaking', startDate: '2024-05-10', endDate: '2024-05-31' });
    const on = (await user('GET', '/phases/on/2024-05-10')).json() as PhasesOnDateResponse;
    expect(on).toMatchObject({ date: '2024-05-10', diet: null, training: { phase: 'peaking' } });
  });

  it('refuses a phase of the other setting, an end before the start and a date that does not exist', async () => {
    const user = as('phase-invalid');
    expect((await user('POST', '/phases', { setting: 'diet', phase: 'strength', startDate: '2026-01-05' })).statusCode).toBe(400);
    expect(
      (await user('POST', '/phases', { setting: 'diet', phase: 'cut', startDate: '2026-02-01', endDate: '2026-01-31' })).statusCode,
    ).toBe(400);
    expect((await user('POST', '/phases', { setting: 'diet', phase: 'cut', startDate: '2026-02-30' })).statusCode).toBe(400);
    expect((await user('GET', '/phases/on/2026-13-01')).statusCode).toBe(400);
  });

  it('edits and deletes a stretch; an edit into another stretch is a 409 and ends nothing', async () => {
    const user = as('phase-edit');
    const cut = await add(user, { setting: 'diet', phase: 'cut', startDate: '2026-01-05', endDate: '2026-03-31' });
    const bulk = await add(user, { setting: 'diet', phase: 'bulk', startDate: '2026-04-01' });
    expect((await user('PATCH', `/phases/${cut.id}`, { endDate: '2026-04-10' })).statusCode).toBe(409);
    const recomp = await user('PATCH', `/phases/${cut.id}`, { phase: 'recomp', startDate: '2026-01-01' });
    expect(recomp.json()).toMatchObject({ phase: 'recomp', startDate: '2026-01-01', endDate: '2026-03-31' });
    expect((await user('DELETE', `/phases/${bulk.id}`)).statusCode).toBe(204);
    // With the bulk gone, the cut can be reopened.
    expect((await user('PATCH', `/phases/${cut.id}`, { endDate: null })).json()).toMatchObject({ endDate: null });
    expect((await user('DELETE', `/phases/${bulk.id}`)).json()).toMatchObject({ code: 'phase-stretch-not-found' });
  });

  it('stores that a phase’s focus block suggestion was turned down, and clears it when the phase changes (#2478)', async () => {
    const user = as('phase-dismiss');
    const power = await add(user, { setting: 'training', phase: 'power', startDate: '2026-12-16' });
    expect(power.focusSuggestionDismissed).toBe(false);
    const patch = async (body: Record<string, unknown>) => {
      const res = await user('PATCH', `/phases/${power.id}`, body);
      expect(res.statusCode).toBe(200);
      return res.json() as PhaseStretchResponse;
    };
    // Nothing else about the stretch changes.
    expect(await patch({ focusSuggestionDismissed: true })).toEqual({ ...power, focusSuggestionDismissed: true });
    expect((await user('GET', '/phases')).json()).toMatchObject([{ id: power.id, focusSuggestionDismissed: true }]);
    // New dates, and the phase sent back unchanged as the form does, keep it.
    expect((await patch({ phase: 'power', startDate: '2026-12-20' })).focusSuggestionDismissed).toBe(true);
    expect((await patch({ phase: 'strength' })).focusSuggestionDismissed).toBe(false);
    expect((await patch({ phase: 'peaking', focusSuggestionDismissed: true })).focusSuggestionDismissed).toBe(true);
    // A dismissal meant for the phase it was is refused, and changes nothing.
    await patch({ phase: 'power' });
    const late = await user('PATCH', `/phases/${power.id}`, { ifPhase: 'peaking', focusSuggestionDismissed: true });
    expect(late.statusCode).toBe(409);
    expect(late.json()).toMatchObject({ code: 'phase-stretch-changed' });
    expect((await user('GET', '/phases')).json()).toMatchObject([{ phase: 'power', focusSuggestionDismissed: false }]);
    expect((await patch({ ifPhase: 'power', focusSuggestionDismissed: true })).focusSuggestionDismissed).toBe(true);
    expect((await user('PATCH', `/phases/${power.id}`, { ifPhase: 'sprint' })).statusCode).toBe(400);
    for (const value of [null, 'true', 1]) {
      expect((await user('PATCH', `/phases/${power.id}`, { focusSuggestionDismissed: value })).statusCode).toBe(400);
    }
  });
});
