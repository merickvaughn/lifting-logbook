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
        activation: 'Band Pull-Apart',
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

  // #1739: a day's rows with one group letter are a superset; the letter is stored, read back by
  // the editor and the spec, and kept by an update that leaves it out.
  describe('groups (#1739)', () => {
    const ROW = BODY.specs[0];
    const superset = [
      { ...ROW, group: 'A' },
      { ...ROW, lift: 'Barbell Row', order: 2, group: 'A' },
      { ...ROW, lift: 'Squat', order: 3 },
    ];

    it('stores a group, returns it to the editor and the spec, and keeps it on an update that leaves it out', async () => {
      const created = await request('POST', '/programs/custom', { ...BODY, specs: superset });
      expect(created.statusCode).toBe(201);
      const { id } = created.json();
      const groups = (rows: Array<{ group?: string }>) => rows.map((r) => r.group);
      expect(groups(created.json().specs)).toEqual(['A', 'A', undefined]);
      expect(groups((await request('GET', `/programs/custom/${id}`)).json().specs)).toEqual(['A', 'A', undefined]);
      expect(groups((await request('GET', `/programs/${id}/spec`)).json())).toEqual(['A', 'A', undefined]);

      const kept = await request('PUT', `/programs/custom/${id}`, { specs: superset.map(({ group: _g, ...row }) => row) });
      expect(kept.statusCode).toBe(200);
      expect(groups(kept.json().specs)).toEqual(['A', 'A', undefined]);
    });

    it('refuses a group with one row on its day with a 400 naming the day, on create and update', async () => {
      const message =
        'Week 1, offset 0: group A has only one lift. A group needs two or more: two make a superset, three or more a circuit.';
      const lone = await request('POST', '/programs/custom', { ...BODY, specs: [{ ...ROW, group: 'A' }] });
      expect(lone.statusCode).toBe(400);
      expect(lone.json()).toEqual({ statusCode: 400, error: 'Bad Request', message });

      // An update that clears one member's group leaves the other's kept group alone in it.
      const { id } = (await request('POST', '/programs/custom', { ...BODY, specs: superset })).json();
      const cleared = await request('PUT', `/programs/custom/${id}`, {
        specs: [{ ...ROW }, { ...superset[1], group: null }, superset[2]],
      });
      expect(cleared.statusCode).toBe(400);
      expect(cleared.json()).toEqual({ statusCode: 400, error: 'Bad Request', message });
    });

    it('refuses a group that is not one capital letter with a 400', async () => {
      const res = await request('POST', '/programs/custom', { ...BODY, specs: [{ ...ROW, group: 'a' }] });
      expect(res.statusCode).toBe(400);
      expect(res.json().message).toEqual(['specs.0.group must be one letter, A to Z']);
    });
  });

  // #2697: a warm-up is a ramp name or sets, and what its percentages are of is the program's,
  // one value on every row.
  describe('warm-ups (#2697)', () => {
    const ROW = BODY.specs[0];
    const rows = [
      { ...ROW, warmUpPct: 'Medium', warmUpBasis: 'training_max' },
      { ...ROW, lift: 'Squat', order: 2, warmUpPct: '40x5, 60x3', warmUpBasis: 'training_max' },
    ];

    it('stores a training-max basis, returns it to the editor and the spec, and keeps it on an update that leaves it out', async () => {
      const created = await request('POST', '/programs/custom', { ...BODY, specs: rows });
      expect(created.statusCode).toBe(201);
      const { id } = created.json();
      const bases = (specs: Array<{ warmUpBasis?: string }>) => specs.map((r) => r.warmUpBasis);
      expect(bases(created.json().specs)).toEqual(['training_max', 'training_max']);
      expect(bases((await request('GET', `/programs/${id}/spec`)).json())).toEqual(['training_max', 'training_max']);

      const kept = await request('PUT', `/programs/custom/${id}`, { specs: rows.map(({ warmUpBasis: _b, ...row }) => row) });
      expect(kept.statusCode).toBe(200);
      expect(bases(kept.json().specs)).toEqual(['training_max', 'training_max']);

      // A row added without a basis takes the program's, so leaving it out stays a keep, not a 400.
      const added = { ...ROW, lift: 'Deadlift', order: 3, warmUpPct: 'Light' };
      const grown = await request('PUT', `/programs/custom/${id}`, { specs: [...rows, added] });
      expect(grown.statusCode).toBe(200);
      expect(bases(grown.json().specs)).toEqual(['training_max', 'training_max', 'training_max']);

      // The top set is the default, so a response leaves it out.
      const topSet = await request('PUT', `/programs/custom/${id}`, { specs: rows.map((r) => ({ ...r, warmUpBasis: 'top_set' })) });
      expect(bases(topSet.json().specs)).toEqual([undefined, undefined]);
    });

    it('refuses rows that disagree on the basis with a 400', async () => {
      const res = await request('POST', '/programs/custom', { ...BODY, specs: [rows[0], { ...rows[1], warmUpBasis: null }] });
      expect(res.statusCode).toBe(400);
      expect(res.json().message).toBe(
        'Warm-up percentages must be of the same thing on every row of a program: the top set or the training max',
      );
    });

    it('refuses a warm-up that is not one, naming the field and the format', async () => {
      const res = await request('POST', '/programs/custom', { ...BODY, specs: [{ ...ROW, warmUpPct: '40x' }] });
      expect(res.statusCode).toBe(400);
      expect(res.json().message).toEqual([expect.stringMatching(/^specs\.0\.warmUpPct: Warm-Up % must be None, Light, Medium, Heavy/)]);
    });
  });

  // #1740: a row's plan for its last working set is stored, read back by the editor and the spec,
  // kept by an update that leaves it out, and cleared by null.
  describe('last-set plans (#1740)', () => {
    const ROW = BODY.specs[0];
    const PLAN = { style: 'rest_pause', stages: 2, reps: 3, restSeconds: 15, rule: 'all' };

    it('stores a plan, returns it to the editor and the spec, keeps it when left out, and clears it on null', async () => {
      const created = await request('POST', '/programs/custom', { ...BODY, specs: [{ ...ROW, lastSet: PLAN }] });
      expect(created.statusCode).toBe(201);
      const { id } = created.json();
      expect(created.json().specs[0].lastSet).toEqual(PLAN);
      expect((await request('GET', `/programs/custom/${id}`)).json().specs[0].lastSet).toEqual(PLAN);
      expect((await request('GET', `/programs/${id}/spec`)).json()[0].lastSet).toEqual(PLAN);

      const kept = await request('PUT', `/programs/custom/${id}`, { specs: [ROW] });
      expect(kept.statusCode).toBe(200);
      expect(kept.json().specs[0].lastSet).toEqual(PLAN);

      const cleared = await request('PUT', `/programs/custom/${id}`, { specs: [{ ...ROW, lastSet: null }] });
      expect(cleared.statusCode).toBe(200);
      expect(cleared.json().specs[0]).not.toHaveProperty('lastSet');
    });

    it('refuses a plan that does not hold together with a 400 naming the field', async () => {
      const res = await request('POST', '/programs/custom', {
        ...BODY,
        specs: [{ ...ROW, lastSet: { style: 'drop', stages: 2, reps: null, rule: 'first' } }],
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().message).toEqual(['specs.0.lastSet: A drop set needs a Drop %, a whole number from 1 to 90.']);
    });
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
