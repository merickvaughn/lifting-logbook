import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { MAX_LIFT_OCCURRENCE } from '@lifting-logbook/core';
import { CustomLiftResponse, ProgramDayGroupResponse } from '@lifting-logbook/types';
import { injectPage } from '../testing/macrocycle-id';
import { createTestApp } from '../testing/create-test-app';

// Leangains plans days at offsets 0, 2 and 4; Day A (offset 0) has Bench Press and Cable Row.
const PROGRAM = 'leangains';
const BASE = `/programs/${PROGRAM}/day-groups`;
const PUSH_PULL = [{ lift: 'Bench Press' }, { lift: 'Cable Row' }];

describe('Program-day groups HTTP (e2e, in-memory adapters, #1743)', () => {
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

  async function create(request: ReturnType<typeof as>, offset = 0, lifts: unknown = PUSH_PULL): Promise<ProgramDayGroupResponse> {
    const res = await request('POST', BASE, { offset, lifts });
    expect(res.statusCode).toBe(201);
    return res.json() as ProgramDayGroupResponse;
  }

  it("creates, lists and deletes a preset program's day group", async () => {
    const user = as('day-group-crud');
    const created = await create(user);
    expect(created).toMatchObject({
      program: PROGRAM,
      offset: 0,
      lifts: [
        { lift: 'Bench Press', name: 'Bench Press' },
        { lift: 'Cable Row', name: 'Cable Row' },
      ],
    });
    const day2 = await create(user, 2, [{ lift: 'Squat' }, { lift: 'Leg Curl' }]);
    expect((await user('GET', BASE)).json()).toEqual([created, day2]);
    // Another program's list doesn't have them.
    expect((await user('GET', '/programs/rpt/day-groups')).json()).toEqual([]);

    expect((await user('DELETE', `${BASE}/${created.id}`)).statusCode).toBe(204);
    expect((await user('GET', BASE)).json()).toEqual([day2]);
  });

  it('stores a custom lift by its id, and the occurrence a member names', async () => {
    const user = as('day-group-custom');
    const lift = (await user('POST', '/lifts/custom', { name: 'Zercher Lunge', classification: 'accessory' })).json() as CustomLiftResponse;
    const created = await create(user, 0, [{ lift: 'Bench Press', occurrence: 1 }, { lift: 'Zercher Lunge' }]);
    expect(created.lifts).toEqual([
      { lift: 'Bench Press', name: 'Bench Press', occurrence: 1 },
      { lift: lift.id, name: 'Zercher Lunge' },
    ]);

    // A deleted lift is kept (#1137), so the member keeps its name (#1293).
    expect((await user('DELETE', `/lifts/custom/${lift.id}`)).statusCode).toBe(204);
    const listed = (await user('GET', `/programs/${PROGRAM}/day-groups`)).json() as { lifts: unknown[] }[];
    expect(listed[0]?.lifts).toContainEqual({ lift: lift.id, name: 'Zercher Lunge' });
  });

  it.each([
    ['one lift', { offset: 0, lifts: [{ lift: 'Bench Press' }] }, /2 to 10 lifts/],
    ['eleven lifts', { offset: 0, lifts: Array.from({ length: 11 }, (_, i) => ({ lift: `Lift ${i}` })) }, /2 to 10 lifts/],
    ['a lift twice', { offset: 0, lifts: [{ lift: 'Bench Press' }, { lift: 'Bench Press', occurrence: 1 }] }, /Bench Press is in the group twice/],
    ['an unknown lift', { offset: 0, lifts: [{ lift: 'Bench Press' }, { lift: 'Bnech Press' }] }, /'Bnech Press' is not a lift/],
    ['a negative occurrence', { offset: 0, lifts: [{ lift: 'Bench Press', occurrence: -1 }, { lift: 'Cable Row' }] }, /occurrence/],
    [
      'an occurrence above the limit',
      { offset: 0, lifts: [{ lift: 'Bench Press', occurrence: MAX_LIFT_OCCURRENCE + 1 }, { lift: 'Cable Row' }] },
      new RegExp(`occurrence must not be greater than ${MAX_LIFT_OCCURRENCE}`),
    ],
    // The members check's own message is in program-day-group.dto.spec.ts: the response carries
    // only the nested errors, which Nest puts in place of the list's own.
    ['names in place of members', { offset: 0, lifts: ['Bench Press', 'Cable Row'] }, /lifts must be either object or array/],
    ['an offset the program has no day at', { offset: 1, lifts: PUSH_PULL }, /no day at offset 1/],
  ])('refuses %s with a 400', async (label, body, message) => {
    const user = as(`day-group-invalid-${label}`);
    const res = await user('POST', BASE, body);
    expect(res.statusCode).toBe(400);
    expect(JSON.stringify(res.json())).toMatch(message);
    // Not a core message about members it couldn't read, such as " is in the group twice."
    expect(JSON.stringify(res.json())).not.toMatch(/" is in the group twice/);
    expect((await user('GET', BASE)).json()).toEqual([]);
  });

  // The message names the lift as the new group has it.
  it.each([
    ['a custom lift by its name, then by its id', 'Zercher Lunge', (id: string) => id, 'Zercher Lunge'],
    ['a catalog lift, then by an alias', 'Bench Press', () => 'Flat Bench Press', 'Flat Bench Press'],
  ])('refuses %s in another group of the day with a 409', async (label, first, second, named) => {
    const user = as(`day-group-overlap-${label}`);
    const lift = (await user('POST', '/lifts/custom', { name: 'Zercher Lunge', classification: 'accessory' })).json() as CustomLiftResponse;
    await create(user, 0, [{ lift: first }, { lift: 'Cable Row' }]);
    const overlap = await user('POST', BASE, { offset: 0, lifts: [{ lift: second(lift.id) }, { lift: 'Weighted Pull-ups' }] });
    expect(overlap.statusCode).toBe(409);
    expect(overlap.json()).toMatchObject({ code: 'program-day-group-overlap', message: `${named} is already in a group on this day` });
  });

  it("refuses a lift another group of the day has, at the same occurrence, with a 409", async () => {
    const user = as('day-group-overlap');
    await create(user);
    const overlap = await user('POST', BASE, { offset: 0, lifts: [{ lift: 'Weighted Pull-ups' }, { lift: 'Bench Press' }] });
    expect(overlap.statusCode).toBe(409);
    expect(overlap.json()).toMatchObject({ code: 'program-day-group-overlap', message: 'Bench Press is already in a group on this day' });
    // Another occurrence of the lift, or another day, is free.
    await create(user, 0, [{ lift: 'Weighted Pull-ups' }, { lift: 'Bench Press', occurrence: 1 }]);
    await create(user, 2, PUSH_PULL);
  });

  it('answers 404 for an unknown program, and 400 for the reserved non-cycle program', async () => {
    const user = as('day-group-program');
    const unknown = await user('POST', '/programs/no-such-program/day-groups', { offset: 0, lifts: PUSH_PULL });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toMatchObject({ code: 'program-not-found' });
    const reserved = await user('POST', '/programs/non-cycle/day-groups', { offset: 0, lifts: PUSH_PULL });
    expect(reserved.statusCode).toBe(400);
    expect(reserved.json()).toMatchObject({ code: 'program-reserved' });
    for (const [method, url] of [
      ['GET', '/programs/non-cycle/day-groups'],
      ['DELETE', '/programs/non-cycle/day-groups/00000000-0000-4000-8000-000000000000'],
    ] as const) {
      const res = await user(method, url);
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ code: 'program-reserved' });
    }
  });

  it("answers 404 for an unknown id, another program's group and another user's, and lists none of theirs", async () => {
    const owner = as('day-group-owner');
    const intruder = as('day-group-intruder');
    const mine = await create(owner);
    const missing = '00000000-0000-4000-8000-000000000000';
    const unknown = await owner('DELETE', `${BASE}/${missing}`);
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toMatchObject({ code: 'program-day-group-not-found' });
    expect((await owner('DELETE', `/programs/rpt/day-groups/${mine.id}`)).statusCode).toBe(404);

    expect((await intruder('GET', BASE)).json()).toEqual([]);
    expect((await intruder('DELETE', `${BASE}/${mine.id}`)).statusCode).toBe(404);
    expect((await owner('GET', BASE)).json()).toEqual([mine]);
  });
});
