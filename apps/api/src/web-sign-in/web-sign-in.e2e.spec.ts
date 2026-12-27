import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createTestApp } from '../testing/create-test-app';

// spec: requirement-300
describe('Web sign-in tokens HTTP (e2e, in-memory adapters, #2997)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  const post = (headers: Record<string, string>) => app.inject({ method: 'POST', url: '/web-sign-in-tokens', headers });

  it('issues a token for the caller, and only the caller', async () => {
    const res = await post({ authorization: 'Bearer web-sign-in-lifter' });
    expect(res.statusCode).toBe(201);
    // The dev issuer names the user it signs in: the verified caller, whatever else is sent.
    expect(res.json()).toEqual({ token: 'dev-sign-in-token:web-sign-in-lifter' });
  });

  it('refuses a request with no session token', async () => {
    expect((await post({})).statusCode).toBe(401);
  });
});
