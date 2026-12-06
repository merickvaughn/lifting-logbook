import 'reflect-metadata';
import {
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { createTestApp } from '../testing/create-test-app';

// Regression coverage for #1479: /programs/custom 500'd with no DATABASE_URL because the
// controller called this.prisma.clientForRequest() on a null PrismaService (null in this
// in-memory jest environment — see jest.env.setup.js). Since #1667 the controller reads custom
// programs through the repository factory, so this environment uses the in-memory adapter.
describe('Custom programs HTTP (e2e, in-memory adapters)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  const TOKEN = 'custom-programs-in-memory-user';
  const ID = '00000000-0000-4000-8000-000000000001';
  const BODY = {
    name: 'In-memory program',
    specs: [
      {
        week: 1,
        offset: 0,
        lift: 'Bench Press',
        increment: 5,
        order: 1,
        sets: 3,
        reps: 5,
        amrap: false,
        warmUpPct: '0.4,0.5,0.6',
        wtDecrementPct: 0.1,
        activation: 'none',
      },
    ],
  };

  const request = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, body?: unknown) =>
    app.getHttpAdapter().getInstance().inject({
      method,
      url,
      headers: {
        authorization: `Bearer ${TOKEN}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
    });

  it('GET /programs/custom returns an empty list before any is created', async () => {
    const res = await request('GET', '/programs/custom');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([]);
  });

  it.each([
    ['GET', `/programs/custom/${ID}`],
    ['PUT', `/programs/custom/${ID}`],
    ['DELETE', `/programs/custom/${ID}`],
  ] as const)('%s %s returns 404 for an unknown id', async (method, url) => {
    const res = await request(method, url, method === 'PUT' ? BODY : undefined);
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ statusCode: 404, error: 'Not Found', message: `Custom program ${ID} not found` });
  });

  // #1667: custom programs have an in-memory adapter, so they're stored without a database too.
  it('creates, reads, updates and deletes a custom program', async () => {
    const created = await request('POST', '/programs/custom', BODY);
    expect(created.statusCode).toBe(201);
    const { id } = created.json();
    expect(created.json()).toMatchObject({ name: BODY.name, lengthWeeks: null, specs: BODY.specs });

    expect((await request('GET', '/programs/custom')).json()).toEqual([expect.objectContaining({ id, name: BODY.name })]);
    expect((await request('GET', `/programs/custom/${id}`)).json()).toMatchObject({ id, specs: BODY.specs });

    const updated = await request('PUT', `/programs/custom/${id}`, { name: 'Renamed' });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({ id, name: 'Renamed', specs: BODY.specs });

    expect((await request('DELETE', `/programs/custom/${id}`)).statusCode).toBe(204);
    expect((await request('GET', `/programs/custom/${id}`)).statusCode).toBe(404);
  });

  // #1667 review: the spec repository reads a custom program's rows from the same in-memory store,
  // so a created program has a spec, can be switched to, and has workouts.
  it('serves a created program through the spec repository so it can be switched to', async () => {
    const { id } = (await request('POST', '/programs/custom', BODY)).json();

    const spec = await request('GET', `/programs/${id}/spec`);
    expect(spec.statusCode).toBe(200);
    expect(spec.json()).toEqual([expect.objectContaining({ week: 1, lift: 'Bench Press', sets: 3, reps: 5 })]);

    const switched = await request('POST', `/programs/${id}/switch`);
    expect(switched.statusCode).toBe(200);

    const workout = await request('GET', `/programs/${id}/workouts/1`);
    expect(workout.statusCode).toBe(200);
    expect(JSON.stringify(workout.json())).toContain('Bench Press');
  });

  it('refuses a switch to a custom program the user does not have with a 403', async () => {
    const res = await request('POST', `/programs/${ID}/switch`);
    expect(res.statusCode).toBe(403);
  });

  it('refuses a length shorter than the block with a 400', async () => {
    const res = await request('POST', '/programs/custom', {
      ...BODY,
      lengthWeeks: 1,
      specs: [BODY.specs[0], { ...BODY.specs[0], week: 2 }],
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({
      statusCode: 400,
      error: 'Bad Request',
      message: "Macrocycle length 1 is shorter than the program's 2-week block.",
    });
  });
});
