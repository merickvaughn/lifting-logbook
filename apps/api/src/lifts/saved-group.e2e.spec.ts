import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { CustomLiftResponse, SavedGroupResponse } from '@lifting-logbook/types';
import { injectPage } from '../testing/macrocycle-id';
import { createTestApp } from '../testing/create-test-app';

const PUSH_PULL = ['Bench Press', 'Barbell Row'];
const ARM_CIRCUIT = ['Dip', 'Face Pull', 'Hammer Curl'];

describe('Saved groups HTTP (e2e, in-memory adapters, #1742)', () => {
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

  async function create(request: ReturnType<typeof as>, name: string, lifts = PUSH_PULL): Promise<SavedGroupResponse> {
    const res = await request('POST', '/lifts/groups', { name, lifts });
    expect(res.statusCode).toBe(201);
    return res.json() as SavedGroupResponse;
  }

  it('creates, lists, edits and deletes a group', async () => {
    const user = as('group-crud');
    const created = await create(user, ' Push Pull ');
    expect(created).toMatchObject({
      name: 'Push Pull',
      lifts: [
        { lift: 'Bench Press', name: 'Bench Press' },
        { lift: 'Barbell Row', name: 'Barbell Row' },
      ],
    });
    expect((await user('GET', '/lifts/groups')).json()).toEqual([created]);

    const edited = await user('PATCH', `/lifts/groups/${created.id}`, { name: 'Arms', lifts: ARM_CIRCUIT });
    expect(edited.statusCode).toBe(200);
    expect(edited.json()).toMatchObject({ id: created.id, name: 'Arms', lifts: ARM_CIRCUIT.map((lift) => ({ lift })) });
    // A save that doesn't send the lifts keeps them.
    const renamed = await user('PATCH', `/lifts/groups/${created.id}`, { name: 'Arm circuit' });
    expect((renamed.json() as SavedGroupResponse).lifts.map((l) => l.lift)).toEqual(ARM_CIRCUIT);

    expect((await user('DELETE', `/lifts/groups/${created.id}`)).statusCode).toBe(204);
    expect((await user('GET', '/lifts/groups')).json()).toEqual([]);
  });

  it('stores a custom lift by its id and shows its name', async () => {
    const user = as('group-custom');
    const lift = (await user('POST', '/lifts/custom', { name: 'Zercher Lunge', classification: 'accessory' })).json() as CustomLiftResponse;
    const created = await create(user, 'Legs', ['Front Squat', 'Zercher Lunge']);
    expect(created.lifts).toEqual([
      { lift: 'Front Squat', name: 'Front Squat' },
      { lift: lift.id, name: 'Zercher Lunge' },
    ]);
  });

  it.each([
    ['one lift', { name: 'Solo', lifts: ['Bench Press'] }, /2 to 10 lifts/],
    ['eleven lifts', { name: 'Huge', lifts: Array.from({ length: 11 }, (_, i) => `Lift ${i}`) }, /2 to 10 lifts/],
    ['a lift twice', { name: 'Twice', lifts: ['Bench Press', 'Barbell Row', 'Bench Press'] }, /Bench Press is in the group twice/],
    ['a blank name', { name: '  ', lifts: PUSH_PULL }, /name/],
    ['an unknown lift', { name: 'Typo', lifts: ['Bench Press', 'Bnech Press'] }, /'Bnech Press' is not a lift/],
  ])('refuses %s with a 400, on create and on edit', async (_label, body, message) => {
    const user = as(`group-invalid-${_label}`);
    const created = await user('POST', '/lifts/groups', body);
    expect(created.statusCode).toBe(400);
    expect(JSON.stringify(created.json())).toMatch(message);
    const group = await create(user, 'Push Pull');
    const patched = await user('PATCH', `/lifts/groups/${group.id}`, body);
    expect(patched.statusCode).toBe(400);
  });

  it("answers 409 for another group's name in any case, on create and on rename", async () => {
    const user = as('group-name-taken');
    await create(user, 'Push Pull');
    const other = await create(user, 'Arms', ARM_CIRCUIT);
    const created = await user('POST', '/lifts/groups', { name: 'push pull', lifts: ARM_CIRCUIT });
    expect(created.statusCode).toBe(409);
    expect(created.json()).toMatchObject({ code: 'saved-group-exists' });
    expect((await user('PATCH', `/lifts/groups/${other.id}`, { name: 'PUSH PULL' })).statusCode).toBe(409);
    // Its own name, in another case, is a rename.
    const recased = await user('PATCH', `/lifts/groups/${other.id}`, { name: 'ARMS' });
    expect(recased.statusCode).toBe(200);
  });

  it("refuses a group named like a complex, and a complex named like a group, ignoring case", async () => {
    const user = as('group-complex-name');
    const complex = await user('POST', '/lifts/complexes', {
      name: 'Bear',
      components: [
        { lift: 'Deadlift', reps: 5 },
        { lift: 'Front Squat', reps: 5 },
      ],
    });
    expect(complex.statusCode).toBe(201);
    const group = await user('POST', '/lifts/groups', { name: 'bear', lifts: PUSH_PULL });
    expect(group.statusCode).toBe(409);
    expect(group.json()).toMatchObject({ code: 'barbell-complex-exists' });

    await create(user, 'Push Pull');
    const named = await user('POST', '/lifts/complexes', {
      name: 'PUSH PULL',
      components: [
        { lift: 'Bench Press', reps: 5 },
        { lift: 'Barbell Row', reps: 5 },
      ],
    });
    expect(named.statusCode).toBe(409);
    expect(named.json()).toMatchObject({
      code: 'saved-group-exists',
      message: "A superset or circuit named 'PUSH PULL' already exists",
    });
  });

  it('refuses renaming a group to a complex’s name, and a complex to a group’s, ignoring case', async () => {
    const user = as('group-complex-rename');
    const complex = await user('POST', '/lifts/complexes', {
      name: 'Bear',
      components: [
        { lift: 'Deadlift', reps: 5 },
        { lift: 'Front Squat', reps: 5 },
      ],
    });
    expect(complex.statusCode).toBe(201);
    const group = await create(user, 'Push Pull');

    const groupRenamed = await user('PATCH', `/lifts/groups/${group.id}`, { name: 'BEAR' });
    expect(groupRenamed.statusCode).toBe(409);
    expect(groupRenamed.json()).toMatchObject({ code: 'barbell-complex-exists' });

    const complexRenamed = await user('PATCH', `/lifts/complexes/${(complex.json() as { id: string }).id}`, { name: 'push pull' });
    expect(complexRenamed.statusCode).toBe(409);
    expect(complexRenamed.json()).toMatchObject({ code: 'saved-group-exists' });

    // Neither was renamed.
    expect(((await user('GET', '/lifts/groups')).json() as SavedGroupResponse[]).map((g) => g.name)).toEqual(['Push Pull']);
    // The lifter's own: the list also holds the built-in complexes (#1818).
    const own = ((await user('GET', '/lifts/complexes')).json() as { name: string; builtIn?: true }[]).filter((c) => !c.builtIn);
    expect(own.map((c) => c.name)).toEqual(['Bear']);
  });

  it("answers 404 for an unknown id and for another user's group, and lists none of theirs", async () => {
    const owner = as('group-owner');
    const intruder = as('group-intruder');
    const mine = await create(owner, 'Push Pull');
    const missing = '00000000-0000-4000-8000-000000000000';
    expect((await owner('PATCH', `/lifts/groups/${missing}`, { name: 'Pull Push' })).statusCode).toBe(404);
    expect((await owner('DELETE', `/lifts/groups/${missing}`)).statusCode).toBe(404);

    expect((await intruder('GET', '/lifts/groups')).json()).toEqual([]);
    const patched = await intruder('PATCH', `/lifts/groups/${mine.id}`, { name: 'Mine' });
    expect(patched.statusCode).toBe(404);
    expect(patched.json()).toMatchObject({ code: 'saved-group-not-found' });
    expect((await intruder('DELETE', `/lifts/groups/${mine.id}`)).statusCode).toBe(404);
    // Both users may use one name.
    await create(intruder, 'Push Pull');
    expect((await owner('GET', '/lifts/groups')).json()).toEqual([mine]);
  });
});
