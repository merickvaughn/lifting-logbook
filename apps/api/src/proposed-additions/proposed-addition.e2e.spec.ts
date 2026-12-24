// spec: requirement-237, requirement-242, requirement-243, requirement-253
import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { CustomLiftResponse, ProposedAdditionResponse } from '@lifting-logbook/types';
import { PROPOSED_ADDITION_LIMITS } from '@lifting-logbook/types/values';
import { injectPage } from '../testing/macrocycle-id';
import { createTestApp } from '../testing/create-test-app';

const ROW = {
  week: 1,
  offset: 0,
  lift: 'Squat',
  increment: 5,
  order: 1,
  sets: 3,
  reps: 5,
  amrap: false,
  warmUpPct: '0.4,0.5,0.6',
  wtDecrementPct: 0.1,
  activation: 'n/a',
};

describe('Proposed additions HTTP (e2e, in-memory adapters, #2853)', () => {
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

  /** A two-day program: days 1 and 2 are the rows at offsets 0 and 1. */
  async function program(request: ReturnType<typeof as>, name = 'LG'): Promise<string> {
    const res = await request('POST', '/programs/custom', { name, specs: [ROW, { ...ROW, offset: 1, lift: 'Bench Press' }] });
    expect(res.statusCode).toBe(201);
    return (res.json() as { id: string }).id;
  }

  async function create(request: ReturnType<typeof as>, body: unknown): Promise<ProposedAdditionResponse> {
    const res = await request('POST', '/proposed-additions', body);
    expect(res.statusCode).toBe(201);
    return res.json() as ProposedAdditionResponse;
  }

  it('creates, lists, edits and deletes an entry', async () => {
    const user = as('pa-crud');
    const programId = await program(user);
    const created = await create(user, { lift: 'Face Pull', programId, day: 2, note: ' after the press ' });
    expect(created).toMatchObject({ lift: 'Face Pull', liftName: 'Face Pull', programId, day: 2, note: 'after the press' });
    expect((await user('GET', '/proposed-additions')).json()).toEqual([created]);

    const edited = await user('PATCH', `/proposed-additions/${created.id}`, { lift: 'Spider Curl', day: 1 });
    expect(edited.statusCode).toBe(200);
    expect(edited.json()).toMatchObject({ lift: 'Spider Curl', programId, day: 1, note: 'after the press' });

    // Clearing the program clears the day; an empty note is no note.
    const cleared = await user('PATCH', `/proposed-additions/${created.id}`, { programId: null, note: '' });
    expect(cleared.json()).toMatchObject({ programId: null, day: null, note: null });

    expect((await user('DELETE', `/proposed-additions/${created.id}`)).statusCode).toBe(204);
    expect((await user('GET', '/proposed-additions')).json()).toEqual([]);
  });

  it('stores a catalog lift by its catalog name and a custom lift by its id', async () => {
    const user = as('pa-lifts');
    const custom = (await user('POST', '/lifts/custom', { name: 'Zercher Lunge', classification: 'accessory' })).json() as CustomLiftResponse;
    expect(await create(user, { lift: 'OHP' })).toMatchObject({ lift: 'Overhead Press', liftName: 'Overhead Press' });
    expect(await create(user, { lift: 'Zercher Lunge' })).toMatchObject({ lift: custom.id, liftName: 'Zercher Lunge' });
  });

  it.each([
    ['an unknown lift', { lift: 'Bnech Press' }, /'Bnech Press' is not a lift/],
    ['a day without a program', { lift: 'Face Pull', day: 1 }, /A day needs a program/],
    ['a day below 1', { lift: 'Face Pull', programId: 'x', day: 0 }, /day must not be less than 1/],
    ['an unknown program', { lift: 'Face Pull', programId: 'no-such-program' }, /is not one of your programs/],
    ['a note over 500 characters', { lift: 'Face Pull', note: 'x'.repeat(501) }, /note must be shorter than or equal to 500/],
    ['no lift', { note: 'hi' }, /lift/],
  ])('refuses %s with a 400', async (label, body, message) => {
    const res = await as(`pa-invalid-${label}`)('POST', '/proposed-additions', body);
    expect(res.statusCode).toBe(400);
    expect(JSON.stringify(res.json())).toMatch(message);
  });

  it('refuses a day the program does not have, on create and on edit', async () => {
    const user = as('pa-missing-day');
    const programId = await program(user);
    const res = await user('POST', '/proposed-additions', { lift: 'Face Pull', programId, day: 3 });
    expect(res.statusCode).toBe(400);
    expect(JSON.stringify(res.json())).toMatch(/'LG' has no day 3/);
    const entry = await create(user, { lift: 'Face Pull', programId, day: 2 });
    const edit = await user('PATCH', `/proposed-additions/${entry.id}`, { day: 3_000_000_000 });
    expect(edit.statusCode).toBe(400);
    expect((await user('GET', '/proposed-additions')).json()).toEqual([entry]);
  });

  it('refuses an entry past the limit a lifter can keep', async () => {
    const user = as('pa-limit');
    for (let i = 0; i < PROPOSED_ADDITION_LIMITS.MAX_ENTRIES; i++) await create(user, { lift: 'Face Pull' });
    const res = await user('POST', '/proposed-additions', { lift: 'Face Pull' });
    expect(res.statusCode).toBe(400);
    expect(JSON.stringify(res.json())).toMatch(/up to 100 proposed additions/);
  });

  it("refuses another lifter's program, and hides another lifter's entries", async () => {
    const alice = as('pa-alice');
    const bob = as('pa-bob');
    const alicesProgram = await program(alice);
    const entry = await create(alice, { lift: 'Face Pull', programId: alicesProgram, day: 1 });

    const res = await bob('POST', '/proposed-additions', { lift: 'Face Pull', programId: alicesProgram });
    expect(res.statusCode).toBe(400);
    expect((await bob('GET', '/proposed-additions')).json()).toEqual([]);
    for (const [method, body] of [['PATCH', { note: 'mine' }], ['DELETE', undefined]] as const) {
      const other = await bob(method, `/proposed-additions/${entry.id}`, body);
      expect(other.statusCode).toBe(404);
      expect(other.json()).toMatchObject({ code: 'proposed-addition-not-found' });
    }
    expect((await alice('GET', '/proposed-additions')).json()).toEqual([entry]);
  });

  it('keeps an entry with no program and no day once its program is deleted', async () => {
    const user = as('pa-program-deleted');
    const programId = await program(user);
    const entry = await create(user, { lift: 'Face Pull', programId, day: 2, note: 'keep me' });
    expect((await user('DELETE', `/programs/custom/${programId}`)).statusCode).toBe(204);
    expect((await user('GET', '/proposed-additions')).json()).toEqual([{ ...entry, programId: null, day: null }]);
  });
});
