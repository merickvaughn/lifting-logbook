import { createSign, generateKeyPairSync, KeyObject, randomUUID } from 'node:crypto';
import { Logger, UnauthorizedException } from '@nestjs/common';
import { ClerkAuthProvider } from './clerk-auth.adapter';

// The real @clerk/backend verifies here, with keys made for the test (#1753): with CLERK_JWT_KEY
// set, a token with a key id Clerk has never seen is checked locally and never fetches Clerk's
// signing keys. The last test shows the same token does fetch them without the key.

function rsaKeys() {
  return generateKeyPairSync('rsa', { modulusLength: 2048 });
}

function base64url(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function signToken(privateKey: KeyObject, kid: string): string {
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${base64url({ alg: 'RS256', typ: 'JWT', kid })}.${base64url({
    sub: 'user_1',
    email: 'a@example.com',
    iat: now,
    nbf: now - 5,
    exp: now + 60,
  })}`;
  const signature = createSign('RSA-SHA256').update(unsigned).sign(privateKey).toString('base64url');
  return `${unsigned}.${signature}`;
}

describe('ClerkAuthProvider networkless verification (#1753)', () => {
  const instance = rsaKeys();
  const stranger = rsaKeys();
  const pem = instance.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const realEnv = process.env;
  let fetchSpy: jest.SpyInstance;

  beforeEach(() => {
    // jest.env.setup.js discards writes to CLERK_SECRET_KEY, and Clerk fetches keys only with
    // one, so each test gets a copy of the environment that has it.
    process.env = { ...realEnv, CLERK_SECRET_KEY: 'sk_test_networkless' };
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ keys: [] }), { status: 200, headers: { 'content-type': 'application/json' } }),
    );
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    process.env = realEnv;
  });

  it('rejects a token signed by another key, with a random key id, without fetching keys', async () => {
    process.env.CLERK_JWT_KEY = pem;
    const token = signToken(stranger.privateKey, `ins_${randomUUID()}`);
    await expect(new ClerkAuthProvider().verifyToken(token)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('accepts a token signed by the instance key without fetching keys', async () => {
    process.env.CLERK_JWT_KEY = pem;
    const token = signToken(instance.privateKey, `ins_${randomUUID()}`);
    await expect(new ClerkAuthProvider().verifyToken(token)).resolves.toMatchObject({ id: 'user_1' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('fetches keys for an unknown key id when CLERK_JWT_KEY is unset', async () => {
    delete process.env.CLERK_JWT_KEY;
    const token = signToken(stranger.privateKey, `ins_${randomUUID()}`);
    await expect(new ClerkAuthProvider().verifyToken(token)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0][0])).toContain('api.clerk.com');
  });
});
