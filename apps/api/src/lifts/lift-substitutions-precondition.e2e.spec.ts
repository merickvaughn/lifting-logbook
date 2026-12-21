import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createTestApp } from '../testing/create-test-app';

/**
 * In-memory E2E for a save of a lift's `substitutions` that names the list it replaces (#2536):
 * PATCH /lifts/:lift/metadata saves it when the stored list is that one, and answers 409
 * `lift-substitutions-changed`, writing nothing, when it isn't. That two saves sent together can't
 * both pass is checked against Postgres in lift-substitutions-precondition.db.e2e.spec.ts.
 */
describe('Lift substitutions precondition HTTP (e2e, in-memory adapters, #2536)', () => {
  let app: NestFastifyApplication;
  let userId = '';
  let nextUser = 0;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    userId = `lift-substitutions-e2e-${++nextUser}`;
  });

  const send = (method: 'GET' | 'PATCH', url: string, body?: unknown) =>
    app.getHttpAdapter().getInstance().inject({
      method,
      url,
      headers: {
        authorization: `Bearer ${userId}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
    });
  const substitutions = async (lift: string) =>
    ((await send('GET', `/lifts/${encodeURIComponent(lift)}/metadata`)).json() as { substitutions: string[] }).substitutions;

  it('saves over the list the page showed', async () => {
    await send('PATCH', '/lifts/Squat/metadata', { substitutions: ['Front Squat'] });
    const res = await send('PATCH', '/lifts/Squat/metadata', {
      substitutions: ['Goblet Squat', 'Front Squat'],
      expectedSubstitutions: ['Front Squat'],
    });
    expect(res.statusCode).toBe(200);
    expect(await substitutions('Squat')).toEqual(['Goblet Squat', 'Front Squat']);
  });

  it('saves the first list of a lift with no row, expected empty', async () => {
    const res = await send('PATCH', '/lifts/Squat/metadata', { substitutions: ['Goblet Squat'], expectedSubstitutions: [] });
    expect(res.statusCode).toBe(200);
    expect(await substitutions('Squat')).toEqual(['Goblet Squat']);
  });

  it.each<[string, string[]]>([
    ['another substitution was added', ['Front Squat', 'Leg Press']],
    ['the order changed', ['Leg Press', 'Front Squat']],
    ['the list was cleared', []],
  ])('refuses, writing nothing, when %s since', async (_name, now) => {
    // The page showed ['Front Squat', 'Leg Press'], or ['Front Squat'] where that list is now's.
    const shown = now.length === 2 && now[0] === 'Front Squat' ? ['Front Squat'] : ['Front Squat', 'Leg Press'];
    await send('PATCH', '/lifts/Squat/metadata', { substitutions: now });
    const res = await send('PATCH', '/lifts/Squat/metadata', {
      substitutions: ['Goblet Squat', ...shown],
      expectedSubstitutions: shown,
    });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ statusCode: 409, code: 'lift-substitutions-changed' });
    expect(await substitutions('Squat')).toEqual(now);
  });

  it('refuses a lift with no row that the page showed a list for', async () => {
    const res = await send('PATCH', '/lifts/Squat/metadata', { substitutions: ['Goblet Squat'], expectedSubstitutions: ['Front Squat'] });
    expect(res.statusCode).toBe(409);
    expect((await send('GET', '/lifts/metadata')).json()).toEqual([]);
  });

  it('checks the row saved under the lift’s old URL-encoded name, which the save retires (#1017)', async () => {
    await send('PATCH', `/lifts/${encodeURIComponent('Dumbbell%20Row')}/metadata`, { substitutions: ['Inverted Row'] });
    const refused = await send('PATCH', '/lifts/Dumbbell%20Row/metadata', {
      substitutions: ['Seated Cable Row'],
      expectedSubstitutions: [],
    });
    expect(refused.statusCode).toBe(409);
    const saved = await send('PATCH', '/lifts/Dumbbell%20Row/metadata', {
      substitutions: ['Seated Cable Row', 'Inverted Row'],
      expectedSubstitutions: ['Inverted Row'],
    });
    expect(saved.statusCode).toBe(200);
    expect(await substitutions('Dumbbell Row')).toEqual(['Seated Cable Row', 'Inverted Row']);
  });

  it('saves over whatever is stored when no list is named, as before', async () => {
    await send('PATCH', '/lifts/Squat/metadata', { substitutions: ['Front Squat'] });
    const res = await send('PATCH', '/lifts/Squat/metadata', { substitutions: ['Goblet Squat'] });
    expect(res.statusCode).toBe(200);
    expect(await substitutions('Squat')).toEqual(['Goblet Squat']);
  });

  it('refuses a named list without a list to save', async () => {
    const res = await send('PATCH', '/lifts/Squat/metadata', { foundational: true, expectedSubstitutions: [] });
    expect(res.statusCode).toBe(400);
    expect((await send('GET', '/lifts/metadata')).json()).toEqual([]);
  });
});
