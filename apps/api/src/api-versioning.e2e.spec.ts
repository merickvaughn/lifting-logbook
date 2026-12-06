import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createTestApp } from './testing/create-test-app';

// Route versioning (#1658, ADR-052): configureApp serves every route under /v1/, and, until
// #1709, at its old unversioned path too. The probes and the Cloud Tasks endpoint are
// version-neutral, so they answer only at their old paths.
describe('API route versioning (e2e, in-memory adapters)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  const inject = (method: 'GET' | 'POST', url: string, token?: string) =>
    app
      .getHttpAdapter()
      .getInstance()
      .inject({ method, url, headers: token ? { authorization: `Bearer ${token}` } : {} });

  it('serves an API route under /v1', async () => {
    const res = await inject('GET', '/v1/users/me/settings', 'versioning-user');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toHaveProperty('activeProgram');
  });

  it('still serves the unversioned path during the web deploy window (#1709 removes it)', async () => {
    const res = await inject('GET', '/users/me/settings', 'versioning-user');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toHaveProperty('activeProgram');
  });

  it('answers a version it does not serve with 404', async () => {
    expect((await inject('GET', '/v2/users/me/settings', 'versioning-user')).statusCode).toBe(404);
  });

  it.each(['/health', '/version'])('keeps %s unversioned', async (path) => {
    expect((await inject('GET', path)).statusCode).toBe(200);
    expect((await inject('GET', `/v1${path}`)).statusCode).toBe(404);
  });

  it('keeps /readyz unversioned', async () => {
    // With no database in this suite /readyz answers 503 rather than 200; either way the route exists.
    expect((await inject('GET', '/readyz')).statusCode).not.toBe(404);
    expect((await inject('GET', '/v1/readyz')).statusCode).toBe(404);
  });

  it('keeps the Cloud Tasks endpoint unversioned, so queued tasks keep their URL', async () => {
    // No OIDC token, so the guard refuses it: a 401 shows the route is there.
    expect((await inject('POST', '/internal/supplement-sheet-mirror')).statusCode).toBe(401);
    expect((await inject('POST', '/v1/internal/supplement-sheet-mirror')).statusCode).toBe(404);
  });
});
