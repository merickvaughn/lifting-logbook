import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { BarbellComplexResponse } from '@lifting-logbook/types';
import { IRepositoryFactory } from '../ports/factory';
import { REPOSITORY_FACTORY } from '../ports/tokens';
import { injectPage } from '../testing/macrocycle-id';
import { createTestApp } from '../testing/create-test-app';

const BEAR_COMPONENTS = [
  { lift: 'Deadlift', reps: 5 },
  { lift: 'Front Squat', reps: 5 },
  { lift: 'Push Press', reps: 5 },
];

describe('Barbell complexes HTTP (e2e, in-memory adapters, #1495)', () => {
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

  /** The lifter's own complexes from GET /lifts/complexes, which also lists the built-in ones (#1818). */
  async function ownComplexes(request: ReturnType<typeof as>): Promise<BarbellComplexResponse[]> {
    return ((await request('GET', '/lifts/complexes')).json() as BarbellComplexResponse[]).filter((c) => !c.builtIn);
  }

  async function create(request: ReturnType<typeof as>, name: string): Promise<BarbellComplexResponse> {
    const res = await request('POST', '/lifts/complexes', { name, components: BEAR_COMPONENTS });
    expect(res.statusCode).toBe(201);
    return res.json() as BarbellComplexResponse;
  }

  describe('interval timing (#1556)', () => {
    const TIMING = { workSeconds: 60, restSeconds: 30, rounds: 10 };

    it('stores, keeps and clears a complex’s timing', async () => {
      const user = as('complex-interval');
      expect((await create(user, 'Untimed')).interval).toBeNull();

      const res = await user('POST', '/lifts/complexes', {
        name: 'Row complex',
        components: BEAR_COMPONENTS,
        interval: TIMING,
      });
      expect(res.statusCode).toBe(201);
      const created = res.json() as BarbellComplexResponse;
      expect(created.interval).toEqual(TIMING);
      const listed = (await user('GET', '/lifts/complexes')).json() as BarbellComplexResponse[];
      expect(listed.find((c) => c.id === created.id)?.interval).toEqual(TIMING);

      // A save that doesn't send the timing keeps it.
      const renamed = await user('PATCH', `/lifts/complexes/${created.id}`, { name: 'Row, Clean, Press, Front Squat' });
      expect(renamed.statusCode).toBe(200);
      expect(renamed.json()).toMatchObject({ name: 'Row, Clean, Press, Front Squat', interval: TIMING });

      const changed = await user('PATCH', `/lifts/complexes/${created.id}`, {
        interval: { workSeconds: 45, restSeconds: 15, rounds: 8 },
      });
      expect(changed.json()).toMatchObject({ interval: { workSeconds: 45, restSeconds: 15, rounds: 8 } });

      const cleared = await user('PATCH', `/lifts/complexes/${created.id}`, { interval: null });
      expect(cleared.statusCode).toBe(200);
      expect((cleared.json() as BarbellComplexResponse).interval).toBeNull();
      const relisted = (await user('GET', '/lifts/complexes')).json() as BarbellComplexResponse[];
      expect(relisted.find((c) => c.id === created.id)?.interval).toBeNull();
    });

    it.each([
      ['no work', { ...TIMING, workSeconds: 0 }],
      ['no rounds', { ...TIMING, rounds: 0 }],
      ['no rest', { ...TIMING, restSeconds: 0 }],
      ['a fraction of a second', { ...TIMING, workSeconds: 60.5 }],
      ['work over the limit', { ...TIMING, workSeconds: 601 }],
      ['rounds over the limit', { ...TIMING, rounds: 26 }],
      // Three lifts take three set numbers a round, and set numbers stop at 50.
      ['more rounds than three lifts can log', { ...TIMING, rounds: 17 }],
      ['a missing field', { workSeconds: 60, restSeconds: 30 }],
      ['a number for the timing', 60],
    ])('refuses timing with %s', async (_label, interval) => {
      const user = as('complex-interval-refused');
      const created = await user('POST', '/lifts/complexes', { name: 'Bad timing', components: BEAR_COMPONENTS, interval });
      expect(created.statusCode).toBe(400);
      const existing = await create(user, `Timed later ${String(_label)}`);
      const patched = await user('PATCH', `/lifts/complexes/${existing.id}`, { interval });
      expect(patched.statusCode).toBe(400);
    });

    it('refuses a lift added to a timed complex when its rounds no longer fit', async () => {
      const user = as('complex-interval-lifts');
      const res = await user('POST', '/lifts/complexes', {
        name: 'Sixteen rounds',
        components: BEAR_COMPONENTS,
        interval: { ...TIMING, rounds: 16 },
      });
      expect(res.statusCode).toBe(201);
      const { id } = res.json() as BarbellComplexResponse;
      const fourLifts = [...BEAR_COMPONENTS, { lift: 'Back Squat', reps: 5 }];

      // Four lifts log at most 12 rounds.
      const added = await user('PATCH', `/lifts/complexes/${id}`, { components: fourLifts });
      expect(added.statusCode).toBe(400);
      expect(added.json()).toMatchObject({ message: 'A complex of 4 lifts can log at most 12 rounds' });
      const fewer = await user('PATCH', `/lifts/complexes/${id}`, {
        components: fourLifts,
        interval: { ...TIMING, rounds: 12 },
      });
      expect(fewer.statusCode).toBe(200);
    });
  });

  describe('own training max (#1571)', () => {
    it('stores, keeps and clears a complex’s own training max', async () => {
      const user = as('complex-own-max');
      expect((await create(user, 'No max')).trainingMax).toBeNull();

      const res = await user('POST', '/lifts/complexes', {
        name: 'Row complex',
        components: BEAR_COMPONENTS,
        trainingMax: 65,
      });
      expect(res.statusCode).toBe(201);
      const created = res.json() as BarbellComplexResponse;
      expect(created.trainingMax).toBe(65);
      const listed = (await user('GET', '/lifts/complexes')).json() as BarbellComplexResponse[];
      expect(listed.find((c) => c.id === created.id)?.trainingMax).toBe(65);

      // A save that doesn't send the max keeps it, and a fraction of a pound is kept as sent.
      const renamed = await user('PATCH', `/lifts/complexes/${created.id}`, { name: 'Renamed complex' });
      expect(renamed.json()).toMatchObject({ name: 'Renamed complex', trainingMax: 65 });
      const raised = await user('PATCH', `/lifts/complexes/${created.id}`, { trainingMax: 67.5 });
      expect(raised.statusCode).toBe(200);
      expect(raised.json()).toMatchObject({ trainingMax: 67.5 });

      const cleared = await user('PATCH', `/lifts/complexes/${created.id}`, { trainingMax: null });
      expect(cleared.statusCode).toBe(200);
      expect((cleared.json() as BarbellComplexResponse).trainingMax).toBeNull();
      const relisted = (await user('GET', '/lifts/complexes')).json() as BarbellComplexResponse[];
      expect(relisted.find((c) => c.id === created.id)?.trainingMax).toBeNull();
    });

    it('keeps its own max when its rounds are logged heavier: only the lifter changes it', async () => {
      const user = as('complex-own-max-logged');
      const res = await user('POST', '/lifts/complexes', { name: 'Row complex', components: BEAR_COMPONENTS, trainingMax: 67.5 });
      const { id } = res.json() as BarbellComplexResponse;
      const today = new Date().toISOString().slice(0, 10);
      const started = await user('POST', '/non-cycle-workouts', {
        date: today,
        lift: BEAR_COMPONENTS[0]?.lift,
        occurrence: 20,
        setNum: 1,
        weight: 95,
        reps: 8,
        complex: 'Row complex',
        complexRound: 1,
      });
      expect(started.statusCode).toBe(201);

      const listed = (await user('GET', '/lifts/complexes')).json() as BarbellComplexResponse[];
      expect(listed.find((c) => c.id === id)?.trainingMax).toBe(67.5);
    });

    it.each([
      ['zero', 0],
      ['a negative weight', -5],
      ['a weight over the limit', 10001],
      ['a string', '67.5'],
    ])('refuses a training max of %s', async (label, trainingMax) => {
      const user = as('complex-own-max-refused');
      const created = await user('POST', '/lifts/complexes', { name: 'Bad max', components: BEAR_COMPONENTS, trainingMax });
      expect(created.statusCode).toBe(400);
      const existing = await create(user, `Max later ${label}`);
      const patched = await user('PATCH', `/lifts/complexes/${existing.id}`, { trainingMax });
      expect(patched.statusCode).toBe(400);
    });
  });

  describe('built-in complexes (#1818)', () => {
    it("lists the built-in complexes after the lifter's own, read-only, planned from their weakest lift", async () => {
      const user = as('complex-built-ins');
      const bear = await create(user, 'Bear');
      const listed = (await user('GET', '/lifts/complexes')).json() as BarbellComplexResponse[];
      expect(listed[0]).toEqual(bear);
      expect(listed.slice(1)).toEqual([
        expect.objectContaining({
          id: 'javorek-1',
          name: 'Javorek Complex 1',
          builtIn: true,
          interval: null,
          trainingMax: null,
          components: expect.arrayContaining([{ lift: 'High-pull Snatch', reps: 6, name: 'High-pull Snatch' }]),
        }),
        expect.objectContaining({ id: 'javorek-2', name: 'Javorek Complex 2', builtIn: true }),
      ]);
      expect(bear).not.toHaveProperty('builtIn');
    });

    it("refuses a built-in's name in any case for a complex, a saved group and a custom lift", async () => {
      const user = as('complex-built-in-names');
      const bear = await create(user, 'Bear');
      expect((await user('POST', '/lifts/complexes', { name: 'javorek complex 1', components: BEAR_COMPONENTS })).statusCode).toBe(409);
      expect((await user('PATCH', `/lifts/complexes/${bear.id}`, { name: 'Javorek Complex 2' })).statusCode).toBe(409);
      expect(
        (await user('POST', '/lifts/groups', { name: 'Javorek Complex 1', lifts: ['Deadlift', 'Front Squat'] })).statusCode,
      ).toBe(409);
      expect((await user('POST', '/lifts/custom', { name: 'Javorek Complex 1' })).statusCode).toBe(400);
    });

    it("can't be edited or deleted: its id is no complex of the lifter's", async () => {
      const user = as('complex-built-in-edit');
      expect((await user('PATCH', '/lifts/complexes/javorek-1', { name: 'Mine' })).statusCode).toBe(404);
      expect((await user('DELETE', '/lifts/complexes/javorek-1')).statusCode).toBe(404);
      expect(((await user('GET', '/lifts/complexes')).json() as BarbellComplexResponse[]).map((c) => c.id)).toEqual([
        'javorek-1',
        'javorek-2',
      ]);
    });

    it("stays listed by id beside the lifter's own complex of its name, made before the name was taken", async () => {
      const id = 'complex-built-in-shadowed';
      const user = as(id);
      const repos = await app.get<IRepositoryFactory>(REPOSITORY_FACTORY).forUser({ id, email: `${id}@example.com`, provider: 'dev' });
      const own = await repos.barbellComplex.create({ name: 'javorek complex 1', components: BEAR_COMPONENTS, interval: null, trainingMax: null });
      const listed = (await user('GET', '/lifts/complexes')).json() as BarbellComplexResponse[];
      // The built-in stays, so a built-in program's complex:javorek-1 row still plans.
      expect(listed.map((c) => c.id)).toEqual([own.id, 'javorek-1', 'javorek-2']);
      // Its own name stays editable; another of the lifter's complexes can't take a built-in's name.
      expect((await user('PATCH', `/lifts/complexes/${own.id}`, { name: 'javorek complex 1' })).statusCode).toBe(200);
      expect((await user('POST', '/lifts/complexes', { name: 'Javorek Complex 2', components: BEAR_COMPONENTS })).statusCode).toBe(409);
    });
  });

  it('creates, lists, updates and deletes a complex, keeping its components in order', async () => {
    const user = as('complex-crud');
    const created = await create(user, '  Bear  ');
    expect(created).toMatchObject({ name: 'Bear', components: BEAR_COMPONENTS });
    expect(created).not.toHaveProperty('userId');

    expect(await ownComplexes(user)).toEqual([created]);

    const reordered = [
      { lift: 'Front Squat', reps: 3 },
      { lift: 'Deadlift', reps: 2 },
    ];
    const updated = await user('PATCH', `/lifts/complexes/${created.id}`, { name: 'Mini bear', components: reordered });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({ id: created.id, name: 'Mini bear', components: reordered });

    const renamedOnly = await user('PATCH', `/lifts/complexes/${created.id}`, { name: 'Bear' });
    expect(renamedOnly.json()).toMatchObject({ name: 'Bear', components: reordered });

    expect((await user('DELETE', `/lifts/complexes/${created.id}`)).statusCode).toBe(204);
    expect(await ownComplexes(user)).toEqual([]);
  });

  it('answers 409 for a name the user already has, on create and on rename', async () => {
    const user = as('complex-conflict');
    await create(user, 'Bear');
    const other = await create(user, 'Clean complex');
    expect((await user('POST', '/lifts/complexes', { name: 'Bear', components: BEAR_COMPONENTS })).statusCode).toBe(409);
    expect((await user('PATCH', `/lifts/complexes/${other.id}`, { name: 'Bear' })).statusCode).toBe(409);
  });

  it("answers 409 for another complex's name in any case, on create and on rename (#1532)", async () => {
    const user = as('complex-conflict-case');
    const bear = await create(user, 'Bear');
    const other = await create(user, 'Clean complex');
    const created = await user('POST', '/lifts/complexes', { name: ' bear ', components: BEAR_COMPONENTS });
    expect(created.statusCode).toBe(409);
    expect(created.json()).toMatchObject({ message: "A complex named 'bear' already exists" });
    expect((await user('PATCH', `/lifts/complexes/${other.id}`, { name: 'BEAR' })).statusCode).toBe(409);
    // A complex's own name in another case isn't another complex's.
    const recased = await user('PATCH', `/lifts/complexes/${bear.id}`, { name: 'BEAR' });
    expect(recased.statusCode).toBe(200);
    expect(recased.json()).toMatchObject({ name: 'BEAR' });
    // An unknown id is a 404 even with a name another complex holds.
    const missing = '00000000-0000-4000-8000-000000000000';
    expect((await user('PATCH', `/lifts/complexes/${missing}`, { name: 'bear' })).statusCode).toBe(404);
  });

  // A pair named before the check ignored case: the editor sends the name on every save.
  it('keeps complexes named before #1532 editable under their own names', async () => {
    const id = 'complex-case-pair-before-1532';
    const user = as(id);
    const repos = await app.get<IRepositoryFactory>(REPOSITORY_FACTORY).forUser({ id, email: `${id}@example.com`, provider: 'dev' });
    const upper = await repos.barbellComplex.create({ name: 'Bear', components: BEAR_COMPONENTS, interval: null, trainingMax: null });
    const lower = await repos.barbellComplex.create({ name: 'bear', components: BEAR_COMPONENTS, interval: null, trainingMax: null });

    const edited = await user('PATCH', `/lifts/complexes/${upper.id}`, {
      name: 'Bear',
      components: BEAR_COMPONENTS.slice(0, 2),
    });
    expect(edited.statusCode).toBe(200);
    expect(edited.json()).toMatchObject({ name: 'Bear', components: BEAR_COMPONENTS.slice(0, 2) });
    expect((await user('PATCH', `/lifts/complexes/${lower.id}`, { name: ' bear ' })).statusCode).toBe(200);
    // A changed name is still checked against the other.
    expect((await user('PATCH', `/lifts/complexes/${lower.id}`, { name: 'BEAR' })).statusCode).toBe(409);
    expect((await user('PATCH', `/lifts/complexes/${lower.id}`, { name: 'Little bear' })).statusCode).toBe(200);
  });

  it('answers 404 for an unknown id', async () => {
    const user = as('complex-not-found');
    const missing = '00000000-0000-4000-8000-000000000000';
    expect((await user('PATCH', `/lifts/complexes/${missing}`, { name: 'Bear' })).statusCode).toBe(404);
    expect((await user('DELETE', `/lifts/complexes/${missing}`)).statusCode).toBe(404);
  });

  it("keeps one user's complexes from another", async () => {
    const owner = as('complex-owner');
    const intruder = as('complex-intruder');
    const created = await create(owner, 'Bear');
    expect(await ownComplexes(intruder)).toEqual([]);
    expect((await intruder('PATCH', `/lifts/complexes/${created.id}`, { name: 'Mine' })).statusCode).toBe(404);
    expect((await intruder('DELETE', `/lifts/complexes/${created.id}`)).statusCode).toBe(404);
    // And a name is only taken per user.
    await create(intruder, 'Bear');
  });

  it('accepts any spelling of a lift and a custom lift, and refuses a name that is no lift', async () => {
    const user = as('complex-lifts');
    const custom = await user('POST', '/lifts/custom', { name: 'Hang Snatch Pull', classification: 'compound' });
    expect(custom.statusCode).toBe(201);
    const res = await user('POST', '/lifts/complexes', {
      name: 'Snatch complex',
      components: [
        { lift: 'bench-press', reps: 3 },
        { lift: 'Hang Snatch Pull', reps: 3 },
      ],
    });
    expect(res.statusCode).toBe(201);
    // A custom lift is stored by its id, where its training max lives (#1291), and shown by name.
    const customId = (custom.json() as { id: string }).id;
    expect((res.json() as BarbellComplexResponse).components).toEqual([
      { lift: 'bench-press', reps: 3, name: 'bench-press' },
      { lift: customId, reps: 3, name: 'Hang Snatch Pull' },
    ]);

    const unknown = await user('POST', '/lifts/complexes', {
      name: 'Nonsense',
      components: [
        { lift: 'Squat', reps: 5 },
        { lift: 'Underwater Basket Weaving', reps: 5 },
      ],
    });
    expect(unknown.statusCode).toBe(400);
    expect((unknown.json() as { message: string }).message).toBe("'Underwater Basket Weaving' is not a lift");
  });

  it('keeps a complex editable after its custom lift is renamed or deleted', async () => {
    const user = as('complex-stale-lift');
    const custom = (await user('POST', '/lifts/custom', { name: 'Hang Clean', classification: 'compound' })).json() as {
      id: string;
    };
    const created = (
      await user('POST', '/lifts/complexes', {
        name: 'Clean complex',
        components: [
          { lift: 'Hang Clean', reps: 3 },
          { lift: 'Front Squat', reps: 3 },
        ],
      })
    ).json() as BarbellComplexResponse;

    await user('PATCH', `/lifts/custom/${custom.id}`, { name: 'Hang Power Clean' });
    const renamed = (await user('GET', '/lifts/complexes')).json() as BarbellComplexResponse[];
    expect(renamed[0]?.components[0]).toEqual({ lift: custom.id, reps: 3, name: 'Hang Power Clean' });

    expect((await user('DELETE', `/lifts/custom/${custom.id}`)).statusCode).toBe(204);
    // A deleted lift is kept (#1137), so the component keeps its name (#1293).
    const listed = (await user('GET', '/lifts/complexes')).json() as BarbellComplexResponse[];
    expect(listed.find((c) => c.id === created.id)?.components[0]).toEqual({ lift: custom.id, reps: 3, name: 'Hang Power Clean' });
    // The editor sends every component back; the one whose lift was deleted is kept as stored.
    const resent = created.components.map(({ lift, reps }) => ({ lift, reps: reps + 1 }));
    const saved = await user('PATCH', `/lifts/complexes/${created.id}`, { name: 'Old clean', components: resent });
    expect(saved.statusCode).toBe(200);
    expect((saved.json() as BarbellComplexResponse).components).toEqual([
      { lift: custom.id, reps: 4, name: 'Hang Power Clean' },
      { lift: 'Front Squat', reps: 4, name: 'Front Squat' },
    ]);
    // A lift that is new to the complex is still checked.
    const added = await user('PATCH', `/lifts/complexes/${created.id}`, {
      components: [...resent, { lift: 'Underwater Basket Weaving', reps: 1 }],
    });
    expect(added.statusCode).toBe(400);
  });

  it("refuses a complex named after a lift, which a plan would read as that lift", async () => {
    const user = as('complex-lift-name');
    const res = await user('POST', '/lifts/complexes', { name: 'Squat', components: BEAR_COMPONENTS });
    expect(res.statusCode).toBe(400);
    expect((res.json() as { message: string }).message).toBe("'Squat' is a lift's name; give the complex another");
    const created = await create(user, 'Bear');
    expect((await user('PATCH', `/lifts/complexes/${created.id}`, { name: 'Front Squat' })).statusCode).toBe(400);
  });

  it("refuses a lift's name in any case, a catalog lift's and a custom lift's (#1506)", async () => {
    const user = as('complex-lift-name-case');
    const lower = await user('POST', '/lifts/complexes', { name: 'squat', components: BEAR_COMPONENTS });
    expect(lower.statusCode).toBe(400);
    expect((lower.json() as { message: string }).message).toBe("'squat' is a lift's name; give the complex another");
    expect((await user('POST', '/lifts/custom', { name: 'Zercher Squat', classification: 'compound' })).statusCode).toBe(201);
    expect((await user('POST', '/lifts/complexes', { name: 'ZERCHER SQUAT', components: BEAR_COMPONENTS })).statusCode).toBe(
      400,
    );
  });

  it("refuses a custom lift named after a complex in any case, on create and on rename (#1506)", async () => {
    const user = as('custom-lift-complex-name');
    await create(user, 'Bear');
    const res = await user('POST', '/lifts/custom', { name: 'bear', classification: 'compound' });
    expect(res.statusCode).toBe(400);
    expect((res.json() as { message: string }).message).toBe("'bear' is a complex's name; give the lift another");
    const lift = (await user('POST', '/lifts/custom', { name: 'Grizzly', classification: 'compound' })).json() as {
      id: string;
    };
    expect((await user('PATCH', `/lifts/custom/${lift.id}`, { name: 'BEAR' })).statusCode).toBe(400);
    expect((await user('PATCH', `/lifts/custom/${lift.id}`, { name: 'Grizzly Bear' })).statusCode).toBe(200);
  });

  // A pair named before the checks ignored case: the editors send the name on every save.
  it('keeps a complex and a custom lift named before #1506 editable', async () => {
    const id = 'case-collision-before-1506';
    const user = as(id);
    const repos = await app.get<IRepositoryFactory>(REPOSITORY_FACTORY).forUser({ id, email: `${id}@example.com`, provider: 'dev' });
    const complex = await repos.barbellComplex.create({ name: 'bear crawl', components: BEAR_COMPONENTS, interval: null, trainingMax: null });
    const lift = await repos.customLift.create({ name: 'Bear Crawl', classification: 'compound' });

    const edited = await user('PATCH', `/lifts/complexes/${complex.id}`, {
      name: 'bear crawl',
      components: BEAR_COMPONENTS.slice(0, 2),
    });
    expect(edited.statusCode).toBe(200);
    expect((await user('PATCH', `/lifts/custom/${lift.id}`, { name: 'Bear Crawl' })).statusCode).toBe(200);
    // A changed name is still checked, either way round.
    expect((await user('PATCH', `/lifts/complexes/${complex.id}`, { name: 'BEAR CRAWL' })).statusCode).toBe(400);
    expect((await user('PATCH', `/lifts/complexes/${complex.id}`, { name: 'Bench Press' })).statusCode).toBe(400);
  });

  it('refuses a custom lift whose name a program row would read as a complex', async () => {
    const user = as('complex-reserved-prefix');
    expect((await user('POST', '/lifts/custom', { name: 'complex:EMOM', classification: 'compound' })).statusCode).toBe(409);
    const lift = (await user('POST', '/lifts/custom', { name: 'EMOM', classification: 'compound' })).json() as { id: string };
    expect((await user('PATCH', `/lifts/custom/${lift.id}`, { name: 'complex:EMOM' })).statusCode).toBe(409);
  });

  describe('validation', () => {
    const component = { lift: 'Squat', reps: 5 };
    it.each([
      ['a blank name', { name: '   ', components: [component, component] }],
      ['a name over 100 characters', { name: 'x'.repeat(101), components: [component, component] }],
      ['one component', { name: 'Short', components: [component] }],
      ['eleven components', { name: 'Long', components: Array(11).fill(component) }],
      ['zero reps', { name: 'Zero', components: [component, { lift: 'Squat', reps: 0 }] }],
      ['101 reps', { name: 'Many', components: [component, { lift: 'Squat', reps: 101 }] }],
      ['fractional reps', { name: 'Half', components: [component, { lift: 'Squat', reps: 2.5 }] }],
      ['a blank lift', { name: 'Blank', components: [component, { lift: ' ', reps: 5 }] }],
      ['an undeclared field', { name: 'Extra', components: [component, component], weight: 95 }],
    ])('refuses %s with a 400', async (_label, body) => {
      const res = await as('complex-validation')('POST', '/lifts/complexes', body);
      expect(res.statusCode).toBe(400);
    });

    it('refuses a null name or components on update', async () => {
      const user = as('complex-validation-update');
      const created = await create(user, 'Bear');
      expect((await user('PATCH', `/lifts/complexes/${created.id}`, { name: null })).statusCode).toBe(400);
      expect((await user('PATCH', `/lifts/complexes/${created.id}`, { components: null })).statusCode).toBe(400);
      expect((await user('PATCH', `/lifts/complexes/${created.id}`, { components: [component] })).statusCode).toBe(400);
    });
  });
});
