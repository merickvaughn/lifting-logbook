import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { Medication, MedicationsResponse } from '@lifting-logbook/types';
import { createTestApp } from '../testing/create-test-app';

describe('Medications HTTP (e2e, in-memory adapters)', () => {
  let app: NestFastifyApplication;
  let userCount = 0;

  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
  });

  function newUser() {
    const headers = { authorization: `Bearer medications-e2e-${++userCount}` };
    return (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, body?: unknown) =>
      app.inject({
        method,
        url,
        headers: body === undefined ? headers : { 'content-type': 'application/json', ...headers },
        ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
      });
  }

  it('creates, lists, updates and deletes a medication', async () => {
    const inject = newUser();
    expect((await inject('GET', '/medications')).json<MedicationsResponse>()).toEqual({ medications: [] });

    const created = await inject('POST', '/medications', { name: '  Example antibiotic ', drugClass: 'quinolone-antibiotic' });
    expect(created.statusCode).toBe(201);
    const med = created.json<Medication>();
    expect(med).toEqual({ id: expect.any(String), name: 'Example antibiotic', drugClass: 'quinolone-antibiotic' });

    const updated = await inject('PUT', `/medications/${med.id}`, { name: 'Example blood thinner', drugClass: 'anticoagulant' });
    expect(updated.statusCode).toBe(200);
    expect(updated.json<Medication>()).toEqual({ id: med.id, name: 'Example blood thinner', drugClass: 'anticoagulant' });
    expect((await inject('GET', '/medications')).json<MedicationsResponse>().medications).toEqual([updated.json()]);

    expect((await inject('DELETE', `/medications/${med.id}`)).statusCode).toBe(204);
    expect((await inject('GET', '/medications')).json<MedicationsResponse>().medications).toEqual([]);
  });

  it('refuses a blank name, an unknown class and an overlong name', async () => {
    const inject = newUser();
    for (const body of [
      { name: '   ', drugClass: 'other' },
      { name: 'x', drugClass: 'not-a-class' },
      { name: 'x'.repeat(101), drugClass: 'other' },
      { drugClass: 'other' },
    ]) {
      expect((await inject('POST', '/medications', body)).statusCode).toBe(400);
    }
  });

  it("keeps each user's list private, and 404s on another user's id", async () => {
    const alice = newUser();
    const bob = newUser();
    const med = (await alice('POST', '/medications', { name: 'Mine', drugClass: 'other' })).json<Medication>();
    expect((await bob('GET', '/medications')).json<MedicationsResponse>().medications).toEqual([]);
    expect((await bob('PUT', `/medications/${med.id}`, { name: 'Taken', drugClass: 'other' })).statusCode).toBe(404);
    expect((await bob('DELETE', `/medications/${med.id}`)).statusCode).toBe(404);
    expect((await alice('GET', '/medications')).json<MedicationsResponse>().medications).toEqual([med]);
  });
});
